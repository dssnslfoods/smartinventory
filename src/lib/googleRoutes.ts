import type { LatLng } from '@/lib/geo';

// v55 — driving distances from the Google Routes API, called from the browser
// with a key restricted to this app's domains (VITE_GOOGLE_MAPS_API_KEY).
// Only the depot and stop coordinates are sent — no names or addresses.
// The database still decides the order (fn_route_deliveries_by_road); this
// only fetches the distance table it orders by, and the road line drawn on
// the Google map. Google's results are shown on Google's map only.

export const GOOGLE_MAPS_KEY: string = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? '').trim();
export const hasGoogleMaps = () => GOOGLE_MAPS_KEY !== '';

const MATRIX_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
const ROUTE_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
/** Elements per computeRouteMatrix request (origins × destinations). */
export const MATRIX_MAX_ELEMENTS = 625;
/** Intermediate waypoints per computeRoutes request. */
export const ROUTE_MAX_INTERMEDIATES = 25;

export class GoogleRoutesError extends Error {}

type Fetch = typeof fetch;

const waypoint = (p: LatLng) => ({ waypoint: { location: { latLng: { latitude: p.lat, longitude: p.lng } } } });
const location = (p: LatLng) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });

async function post(url: string, fieldMask: string, body: unknown, key: string, f: Fetch): Promise<unknown> {
  let res: Response;
  try {
    res = await f(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fieldMask },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new GoogleRoutesError(`network: ${(e as Error).message}`);
  }
  if (!res.ok) throw new GoogleRoutesError(`HTTP ${res.status}`);
  return res.json();
}

/** "123s" → 123. */
const seconds = (d: unknown) => (typeof d === 'string' ? Number.parseFloat(d) || 0 : 0);

type MatrixElement = {
  originIndex?: number;
  destinationIndex?: number;
  condition?: string;
  distanceMeters?: number;
  status?: { code?: number };
};

/**
 * Driving metres between every pair of points: m[i][j] from i to j, null when
 * Google found no road. Proto3 JSON leaves out zero values, so a missing
 * index is 0 and a missing distance on a route that exists is 0 m.
 */
export async function roadMatrix(points: LatLng[], key = GOOGLE_MAPS_KEY, f: Fetch = fetch): Promise<(number | null)[][]> {
  const n = points.length;
  const m: (number | null)[][] = points.map((_, i) => points.map((__, j) => (i === j ? 0 : null)));
  if (n < 2) return m;
  if (n > MATRIX_MAX_ELEMENTS) throw new GoogleRoutesError('too many stops');
  const rows = Math.max(1, Math.floor(MATRIX_MAX_ELEMENTS / n));
  const chunks: number[] = [];
  for (let start = 0; start < n; start += rows) chunks.push(start);
  await Promise.all(chunks.map(async start => {
    const origins = points.slice(start, start + rows);
    const data = await post(MATRIX_URL, 'originIndex,destinationIndex,distanceMeters,condition,status', {
      origins: origins.map(waypoint),
      destinations: points.map(waypoint),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
    }, key, f);
    if (!Array.isArray(data)) throw new GoogleRoutesError('unexpected matrix response');
    for (const e of data as MatrixElement[]) {
      const i = start + (e.originIndex ?? 0);
      const j = e.destinationIndex ?? 0;
      if (i >= n || j >= n || i === j) continue;
      // An element error is Google failing to compute, not proof there is no
      // road: fail the whole table so the caller falls back to the straight line.
      if ((e.status?.code ?? 0) !== 0) throw new GoogleRoutesError(`element error ${e.status?.code}`);
      if (e.condition !== 'ROUTE_EXISTS') continue;
      m[i][j] = e.distanceMeters ?? 0;
    }
  }));
  return m;
}

export type RoadRoute = {
  /** Metres and seconds of each leg: depot → stop 1, stop 1 → stop 2, … */
  legs: { meters: number; seconds: number }[];
  meters: number;
  seconds: number;
  path: LatLng[];
};

/**
 * The road a van drives through the points in the order given (first = depot).
 * Null when there is nothing to drive or more stops than one request takes.
 */
export async function roadRoute(points: LatLng[], key = GOOGLE_MAPS_KEY, f: Fetch = fetch): Promise<RoadRoute | null> {
  if (points.length < 2 || points.length - 2 > ROUTE_MAX_INTERMEDIATES) return null;
  const data = await post(ROUTE_URL,
    'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.distanceMeters,routes.legs.duration', {
      origin: location(points[0]),
      destination: location(points[points.length - 1]),
      intermediates: points.slice(1, -1).map(location),
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_UNAWARE',
      polylineEncoding: 'ENCODED_POLYLINE',
    }, key, f) as { routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string }; legs?: { distanceMeters?: number; duration?: string }[] }[] };
  const r = data?.routes?.[0];
  if (!r) throw new GoogleRoutesError('no route');
  const legs = (r.legs ?? []).map(l => ({ meters: l.distanceMeters ?? 0, seconds: seconds(l.duration) }));
  if (legs.length !== points.length - 1) throw new GoogleRoutesError('unexpected legs');
  return {
    legs,
    meters: r.distanceMeters ?? legs.reduce((s, l) => s + l.meters, 0),
    seconds: seconds(r.duration),
    path: decodePolyline(r.polyline?.encodedPolyline ?? ''),
  };
}

/** Google's encoded polyline format, precision 5. */
export function decodePolyline(encoded: string): LatLng[] {
  const out: LatLng[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20); // past the end b is NaN, which stops the loop
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < encoded.length) {
    lat += next();
    lng += next();
    out.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return out;
}
