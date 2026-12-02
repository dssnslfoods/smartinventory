import { describe, expect, it } from 'vitest';
import { parseKg, planBooking, sortForBooking, type PlanLot } from './lotPlan';

const lot = (lot_no: string, price: number, kg: number, received = '2026-12-01', species = 'SN'): PlanLot => ({
  lot_id: lot_no, lot_no, species_id: species, available_kg: kg, approved_price_per_kg: price, received_at: received,
});

describe('planBooking', () => {
  const lots = [lot('A', 400, 100), lot('B', 380, 250), lot('C', 395, 150), lot('G', 300, 500, '2026-12-01', 'GR')];

  it('takes the cheapest lots first until the quantity is met', () => {
    expect(planBooking(lots, 'SN', 400)).toEqual([{ lot_id: 'B', qty_kg: 250 }, { lot_id: 'C', qty_kg: 150 }]);
  });

  it('takes part of the last lot it needs', () => {
    expect(planBooking(lots, 'SN', 300)).toEqual([{ lot_id: 'B', qty_kg: 250 }, { lot_id: 'C', qty_kg: 50 }]);
  });

  it('books everything there is when there is not enough', () => {
    const plan = planBooking(lots, 'SN', 600);
    expect(plan.reduce((n, l) => n + l.qty_kg, 0)).toBe(500);
    expect(plan.map(l => l.lot_id)).toEqual(['B', 'C', 'A']);
  });

  it('ignores other species and empty lots', () => {
    expect(planBooking([...lots, lot('Z', 1, 0)], 'SN', 10)).toEqual([{ lot_id: 'B', qty_kg: 10 }]);
  });

  it('keeps grams exact', () => {
    expect(planBooking([lot('X', 1, 0.1), lot('Y', 2, 0.2)], 'SN', 0.3)).toEqual([
      { lot_id: 'X', qty_kg: 0.1 }, { lot_id: 'Y', qty_kg: 0.2 }]);
  });

  it('plans nothing without a species or a positive quantity', () => {
    expect(planBooking(lots, '', 10)).toEqual([]);
    expect(planBooking(lots, 'SN', 0)).toEqual([]);
  });
});

describe('sortForBooking', () => {
  it('breaks a price tie by the lot received first, then lot number', () => {
    const order = sortForBooking([lot('L3', 380, 1, '2026-12-02'), lot('L2', 380, 1, '2026-12-01'), lot('L1', 380, 1, '2026-12-01')]);
    expect(order.map(l => l.lot_no)).toEqual(['L1', 'L2', 'L3']);
  });
});

describe('parseKg', () => {
  it('accepts up to 3 decimals', () => {
    expect(parseKg('1.001')).toBe(1.001);
    expect(parseKg(' 12 ')).toBe(12);
  });
  it('refuses zero, negatives, junk and a 4th decimal', () => {
    for (const t of ['0', '-1', 'abc', '1.0001', '', '1e3']) expect(parseKg(t)).toBeNull();
  });
});
