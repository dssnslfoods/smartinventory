import { describe, expect, it } from 'vitest';
import { haversineKm, parseLatLng, routeLegs } from './geo';

describe('haversineKm', () => {
  it('one degree of latitude is about 111.2 km', () => {
    expect(haversineKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.19, 1);
  });
  it('is zero to itself', () => {
    expect(haversineKm({ lat: 13.75, lng: 100.5 }, { lat: 13.75, lng: 100.5 })).toBe(0);
  });
});

describe('routeLegs', () => {
  const depot = { lat: 13.803, lng: 100.537 };
  const ari = { lat: 13.7797, lng: 100.5446 };
  const silom = { lat: 13.7286, lng: 100.534 };

  it('measures each leg from the stop before, starting at the depot', () => {
    const { legs, totalKm } = routeLegs(depot, [ari, silom]);
    expect(legs[0]).toBeCloseTo(haversineKm(depot, ari), 6);
    expect(legs[1]).toBeCloseTo(haversineKm(ari, silom), 6);
    expect(totalKm).toBeCloseTo(legs[0]! + legs[1]!, 6);
  });
  it('a stop with no point has no leg and does not move the van', () => {
    const { legs } = routeLegs(depot, [ari, null, silom]);
    expect(legs[1]).toBeNull();
    expect(legs[2]).toBeCloseTo(haversineKm(ari, silom), 6);
  });
  it('with no depot the first stop has no leg', () => {
    const { legs, totalKm } = routeLegs(null, [ari, silom]);
    expect(legs[0]).toBeNull();
    expect(totalKm).toBeCloseTo(haversineKm(ari, silom), 6);
  });
});

describe('parseLatLng', () => {
  it('both blank is no point', () => {
    expect(parseLatLng(' ', '')).toEqual({ ok: true, value: null });
  });
  it('reads up to six decimals', () => {
    expect(parseLatLng('13.756300', '100.501800')).toEqual({ ok: true, value: { lat: 13.7563, lng: 100.5018 } });
  });
  it('refuses one without the other, too many decimals, or out of range', () => {
    expect(parseLatLng('13.7', '').ok).toBe(false);
    expect(parseLatLng('13.1234567', '100').ok).toBe(false);
    expect(parseLatLng('91', '100').ok).toBe(false);
    expect(parseLatLng('13', '181').ok).toBe(false);
    expect(parseLatLng('abc', '100').ok).toBe(false);
  });
});
