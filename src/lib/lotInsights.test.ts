import { describe, expect, it } from 'vitest';
import { allocSummary, isDepletedKg, lotFlow, pct, poolRank } from './lotInsights';
import type { PoolBalance } from '@/hooks/useFishLots';

const bal = (o: Partial<PoolBalance>): PoolBalance => ({
  lot_id: 'x', company_id: 'c', lot_no: 'LOT-X', species_id: 's1', species_code: 'S', species: 'S',
  auction_date: '2026-12-01', on_hand_kg: 0, held_kg: 0, available_kg: 0, received_at: '2026-12-01T00:00:00Z',
  ...o,
});

describe('isDepletedKg', () => {
  it('treats zero and rounding dust as used up, null as unknown', () => {
    expect(isDepletedKg(0)).toBe(true);
    expect(isDepletedKg(0.0004)).toBe(true);
    expect(isDepletedKg(0.001)).toBe(false);
    expect(isDepletedKg(null)).toBe(false);
  });
});

describe('lotFlow', () => {
  it('splits the ledger and keeps a running balance in time order', () => {
    const f = lotFlow([
      { movement: 'CONSUME', qty_kg: -30, created_at: '2026-12-02T10:00:00Z' },
      { movement: 'RECEIVE', qty_kg: 100, created_at: '2026-12-01T10:00:00Z' },
      { movement: 'ADJUST',  qty_kg: -5,  created_at: '2026-12-03T10:00:00Z' },
    ]);
    expect(f).toMatchObject({ received: 100, consumed: 30, adjusted: -5, onHand: 65 });
    expect(f.timeline.map(p => p.balance)).toEqual([100, 70, 65]);
  });
});

describe('allocSummary', () => {
  it('reads past-expiry as EXPIRED and counts only live bookings per sales person', () => {
    const s = allocSummary([
      { status: 'CONFIRMED', is_expired: false, qty_kg: 20, sales_name: 'A', sales_user_id: 'a' },
      { status: 'ALLOCATED', is_expired: true,  qty_kg: 10, sales_name: 'B', sales_user_id: 'b' },
      { status: 'CONSUMED',  is_expired: false, qty_kg: 15, sales_name: 'A', sales_user_id: 'a' },
      { status: 'CANCELLED', is_expired: false, qty_kg: 50, sales_name: null, sales_user_id: 'c' },
    ], '?');
    expect(s.byStatus.map(x => x.status)).toEqual(['CONFIRMED', 'CONSUMED', 'EXPIRED', 'CANCELLED']);
    expect(s.bySales).toEqual([{ name: 'A', kg: 35, count: 2 }]);
    expect(s.activeKg).toBe(35);
  });
});

describe('pct', () => {
  it('is safe for a zero whole and clamps', () => {
    expect(pct(5, 0)).toBe(0);
    expect(pct(150, 100)).toBe(100);
  });
});

describe('poolRank', () => {
  it('ranks by receive date among same-species lots with fish to allocate', () => {
    const a = bal({ lot_id: 'a', lot_no: 'A', available_kg: 100, received_at: '2026-12-01T00:00:00Z' });
    const b = bal({ lot_id: 'b', lot_no: 'B', available_kg: 300, received_at: '2026-12-02T00:00:00Z' });
    const gone = bal({ lot_id: 'g', lot_no: 'G', available_kg: 0, received_at: '2026-11-30T00:00:00Z' });
    const other = bal({ lot_id: 'o', species_id: 's2', available_kg: 999, received_at: '2026-11-01T00:00:00Z' });
    const all = [a, b, gone, other];
    expect(poolRank(a, all)).toEqual({ ageRank: 1, rankedOf: 2, speciesShare: 25 });
    expect(poolRank(b, all)).toEqual({ ageRank: 2, rankedOf: 2, speciesShare: 75 });
    expect(poolRank(gone, all)).toEqual({ ageRank: null, rankedOf: 2, speciesShare: 0 });
  });
});
