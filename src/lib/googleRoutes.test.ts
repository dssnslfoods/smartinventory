import { describe, expect, it, vi } from 'vitest';
import { decodePolyline, GoogleRoutesError, MATRIX_MAX_ELEMENTS, roadMatrix, roadRoute } from './googleRoutes';

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ lat: 13.7 + i / 100, lng: 100.5 }));

describe('decodePolyline', () => {
  it("decodes Google's reference example", () => {
    const p = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    expect(p).toHaveLength(3);
    expect(p[0].lat).toBeCloseTo(38.5, 5); expect(p[0].lng).toBeCloseTo(-120.2, 5);
    expect(p[1].lat).toBeCloseTo(40.7, 5); expect(p[1].lng).toBeCloseTo(-120.95, 5);
    expect(p[2].lat).toBeCloseTo(43.252, 5); expect(p[2].lng).toBeCloseTo(-126.453, 5);
  });
  it('is empty for nothing', () => { expect(decodePolyline('')).toEqual([]); });
});

describe('roadMatrix', () => {
  it('reads zero values that proto3 JSON leaves out, and no road as null', async () => {
    const f = vi.fn(() => ok([
      { destinationIndex: 1, condition: 'ROUTE_EXISTS', distanceMeters: 1200 },  // originIndex 0 left out
      { originIndex: 1, condition: 'ROUTE_EXISTS', distanceMeters: 1300 },       // destinationIndex 0 left out
      { originIndex: 1, destinationIndex: 2, condition: 'ROUTE_EXISTS' },        // 0 m left out
      { destinationIndex: 2, condition: 'ROUTE_NOT_FOUND' },
      { originIndex: 2, destinationIndex: 0, condition: 'ROUTE_NOT_FOUND' },
      { originIndex: 2, destinationIndex: 1, condition: 'ROUTE_EXISTS', distanceMeters: 700 },
    ]));
    const m = await roadMatrix(pts(3), 'k', f as unknown as typeof fetch);
    expect(m).toEqual([[0, 1200, null], [1300, 0, 0], [null, 700, 0]]);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('computeRouteMatrix');
    expect((init.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('k');
    const body = JSON.parse(init.body as string);
    expect(body.origins[0].waypoint.location.latLng).toEqual({ latitude: 13.7, longitude: 100.5 });
    expect(body.travelMode).toBe('DRIVE');
  });

  it('splits the origins so no request asks for more than 625 elements', async () => {
    const n = 40; // 15 origins × 40 = 600 per request → 3 requests
    const f = vi.fn((_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      expect(body.origins.length * body.destinations.length).toBeLessThanOrEqual(MATRIX_MAX_ELEMENTS);
      const out = [];
      for (let o = 0; o < body.origins.length; o++)
        for (let d = 0; d < n; d++) out.push({ originIndex: o, destinationIndex: d, condition: 'ROUTE_EXISTS', distanceMeters: 1 });
      return ok(out);
    });
    const m = await roadMatrix(pts(n), 'k', f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(3);
    expect(m[39][0]).toBe(1);
    expect(m.every((row, i) => row[i] === 0 && row.every(v => v !== null))).toBe(true);
  });

  it('fails when Google could not compute an element, rather than calling it unreachable', async () => {
    const f = vi.fn(() => ok([
      { destinationIndex: 1, condition: 'ROUTE_EXISTS', distanceMeters: 1200 },
      { originIndex: 1, status: { code: 13, message: 'internal' } },
    ]));
    await expect(roadMatrix(pts(2), 'k', f as unknown as typeof fetch)).rejects.toBeInstanceOf(GoogleRoutesError);
  });

  it('needs no request for one point', async () => {
    const f = vi.fn();
    expect(await roadMatrix(pts(1), 'k', f as unknown as typeof fetch)).toEqual([[0]]);
    expect(f).not.toHaveBeenCalled();
  });

  it('fails on an HTTP error or a network error', async () => {
    const bad = vi.fn(() => Promise.resolve(new Response('denied', { status: 403 })));
    await expect(roadMatrix(pts(2), 'k', bad as unknown as typeof fetch)).rejects.toBeInstanceOf(GoogleRoutesError);
    const down = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(roadMatrix(pts(2), 'k', down as unknown as typeof fetch)).rejects.toBeInstanceOf(GoogleRoutesError);
  });
});

describe('roadRoute', () => {
  it('returns each leg, the total and the line', async () => {
    const f = vi.fn(() => ok({ routes: [{
      distanceMeters: 3500, duration: '600s', polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' },
      legs: [{ distanceMeters: 1500, duration: '200s' }, { duration: '400s' }],
    }] }));
    const r = await roadRoute(pts(3), 'k', f as unknown as typeof fetch);
    expect(r?.legs).toEqual([{ meters: 1500, seconds: 200 }, { meters: 0, seconds: 400 }]);
    expect(r?.meters).toBe(3500);
    expect(r?.seconds).toBe(600);
    expect(r?.path).toHaveLength(2);
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.intermediates).toHaveLength(1);
  });

  it('asks nothing when there is nothing to drive or too many stops', async () => {
    const f = vi.fn();
    expect(await roadRoute(pts(1), 'k', f as unknown as typeof fetch)).toBeNull();
    expect(await roadRoute(pts(28), 'k', f as unknown as typeof fetch)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('fails when the legs do not match the stops', async () => {
    const f = vi.fn(() => ok({ routes: [{ legs: [{ distanceMeters: 1 }] }] }));
    await expect(roadRoute(pts(3), 'k', f as unknown as typeof fetch)).rejects.toBeInstanceOf(GoogleRoutesError);
  });
});
