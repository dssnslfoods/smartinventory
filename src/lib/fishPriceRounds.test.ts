import { describe, it, expect } from 'vitest';
import { parsePrice, marginPct, priceChange, bookingTotals } from './fishPriceRounds';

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

describe('marginPct', () => {
  it('is the margin over cost in percent, one decimal', () => {
    expect(marginPct(225, 180)).toBe(25);
    expect(marginPct(100, 120)).toBe(-16.7);
    expect(marginPct(null, 100)).toBeNull();
    expect(marginPct(100, 0)).toBeNull();
    expect(marginPct(100, null)).toBeNull();
  });
});

describe('priceChange', () => {
  it('is the difference in baht and in percent of the earlier price', () => {
    expect(priceChange(330, 300)).toEqual({ baht: 30, pct: 10 });
    expect(priceChange(45, 50)).toEqual({ baht: -5, pct: -10 });
    expect(priceChange(100.1, 100)).toEqual({ baht: 0.1, pct: 0.1 });
    expect(priceChange(50, 50)).toEqual({ baht: 0, pct: 0 });
  });
  it('has no percent over a zero price, and nothing without both prices', () => {
    expect(priceChange(10, 0)).toEqual({ baht: 10, pct: null });
    expect(priceChange(10, null)).toBeNull();
    expect(priceChange(null, 10)).toBeNull();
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
