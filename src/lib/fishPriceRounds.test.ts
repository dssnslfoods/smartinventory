import { describe, it, expect } from 'vitest';
import { parsePrice, roundsByGroup, marginPct, groupCardStatus, bookingTotals, type PriceRound } from './fishPriceRounds';

const round = (over: Partial<PriceRound>): PriceRound => ({
  id: 'r', company_id: 'c', lot_group_id: 'g', round_no: null, source: 'REQUEST', status: 'PENDING',
  requested_by: 'u', requested_price_per_kg: 100, cost_per_kg_snapshot: 80, approved_price_per_kg: null,
  decided_by: null, decided_at: null, reject_reason: null, decision_note: null,
  created_at: '2026-12-07T01:00:00Z', ...over,
});

describe('parsePrice', () => {
  it('takes baht with up to two decimals, zero included', () => {
    expect(parsePrice('200')).toBe(200);
    expect(parsePrice(' 199.5 ')).toBe(199.5);
    expect(parsePrice('0')).toBe(0);
    expect(parsePrice('1.234')).toBeNull();
    expect(parsePrice('-1')).toBeNull();
    expect(parsePrice('')).toBeNull();
    expect(parsePrice('abc')).toBeNull();
  });
});

describe('roundsByGroup', () => {
  it('finds the current price and the open request of each group', () => {
    const m = roundsByGroup([
      round({ id: 'b', status: 'APPROVED', round_no: 2, approved_price_per_kg: 180, created_at: '2026-12-07T03:00:00Z' }),
      round({ id: 'a', status: 'SUPERSEDED', round_no: 1, approved_price_per_kg: 200, created_at: '2026-12-07T02:00:00Z' }),
      round({ id: 'c', status: 'PENDING', created_at: '2026-12-07T04:00:00Z' }),
      round({ id: 'x', lot_group_id: 'h', status: 'REJECTED', reject_reason: 'no' }),
    ]);
    const g = m.get('g')!;
    expect(g.current?.id).toBe('b');
    expect(g.pending?.id).toBe('c');
    expect(g.rounds.map(r => r.id)).toEqual(['a', 'b', 'c']);
    expect(m.get('h')).toEqual({ current: null, pending: null, rounds: [expect.objectContaining({ id: 'x' })] });
  });
});

describe('marginPct', () => {
  it('is the margin over cost in percent, one decimal', () => {
    expect(marginPct(225, 180)).toBe(25);
    expect(marginPct(100, 120)).toBe(-16.7);
    expect(marginPct(null, 100)).toBeNull();
    expect(marginPct(100, 0)).toBeNull();
    expect(marginPct(100, null)).toBeNull();
  });
});

describe('groupCardStatus', () => {
  const r = (status: PriceRound['status']) => round({ status });
  it('an open request wins, even over a current price', () => {
    expect(groupCardStatus({ current: r('APPROVED'), pending: r('PENDING') })).toBe('pending');
    expect(groupCardStatus({ current: null, pending: r('PENDING') })).toBe('pending');
  });
  it('priced or not', () => {
    expect(groupCardStatus({ current: r('APPROVED'), pending: null })).toBe('priced');
    expect(groupCardStatus({ current: null, pending: null })).toBe('noprice');
    expect(groupCardStatus(undefined)).toBe('noprice');
  });
});

describe('bookingTotals', () => {
  const l = (booking_id: string, booking_status: string, pcs: number, released_pcs: number, in_so_pcs: number) =>
    ({ booking_id, booking_status, pcs, released_pcs, open_pcs: pcs - released_pcs, in_so_pcs });
  it('sums the live lines and counts bookings once', () => {
    expect(bookingTotals([l('b1', 'OPEN', 5, 1, 2), l('b1', 'OPEN', 3, 0, 3), l('b2', 'CLOSED', 4, 0, 4), l('b3', 'CANCELLED', 9, 9, 0)]))
      .toEqual({ bookings: 2, pcs: 12, released: 1, inSo: 9, open: 11 });
  });
  it('nothing booked', () => {
    expect(bookingTotals([])).toEqual({ bookings: 0, pcs: 0, released: 0, inSo: 0, open: 0 });
  });
});
