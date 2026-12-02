// v54 — straight-line distances for the delivery route. The database orders
// the stops (fn_route_deliveries); this only measures what is on screen, with
// the same formula, so the km shown match the order chosen.

export type LatLng = { lat: number; lng: number };

/** Bangkok, Democracy Monument — where a map with nothing on it opens. */
export const BANGKOK: LatLng = { lat: 13.7563, lng: 100.5018 };

/** Great-circle distance in km on a 6371 km sphere (haversine). */
export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * The leg into each stop, in the order given, starting from the depot. A stop
 * with no point has no leg, and the next leg starts from the last known point.
 */
export function routeLegs(depot: LatLng | null, stops: (LatLng | null)[]): { legs: (number | null)[]; totalKm: number } {
  let at = depot;
  let totalKm = 0;
  const legs = stops.map(p => {
    if (!p || !at) { if (p) at = p; return null; }
    const km = haversineKm(at, p);
    totalKm += km;
    at = p;
    return km;
  });
  return { legs, totalKm };
}

/** A typed latitude/longitude pair, or why it is not one. */
export function parseLatLng(lat: string, lng: string): { ok: true; value: LatLng | null } | { ok: false } {
  const a = lat.trim();
  const b = lng.trim();
  if (!a && !b) return { ok: true, value: null };
  const re = /^-?\d{1,3}(\.\d{1,6})?$/;
  if (!re.test(a) || !re.test(b)) return { ok: false };
  const value = { lat: Number(a), lng: Number(b) };
  if (Math.abs(value.lat) > 90 || Math.abs(value.lng) > 180) return { ok: false };
  return { ok: true, value };
}

/** Six decimals: what NUMERIC(9,6) keeps, about 10 cm. */
export const fmtCoord = (n: number) => n.toFixed(6);
