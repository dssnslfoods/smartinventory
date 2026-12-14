import { describe, it, expect } from 'vitest';
import { onHandPcs, heatOf, boardRow, boardTotals, diffBoard, type BoardSource } from './fishBookingBoard';

const src = (over: Partial<BoardSource> = {}): BoardSource => ({
  lot_group_id: 'g1', lot_id: 'l1', lot_no: 'LOT-1', species: 'ปลาทูน่า', weight_class: '3–6 กก.', min_kg: 3,
  available_pcs: 6, on_hand_kg: 45, avg_kg: 4.5, price_per_kg: 48, round_no: 1, ...over,
});

describe('onHandPcs', () => {
  it('kg on hand ÷ kg per piece', () => { expect(onHandPcs(src())).toBe(10); });
  it('rounds the 3-decimal kg per piece back to whole pieces', () => {
    expect(onHandPcs({ available_pcs: 1, on_hand_kg: 7.4, avg_kg: 2.467 })).toBe(3);
  });
  it('never below what is free, and falls back to it without kg', () => {
    expect(onHandPcs({ available_pcs: 5, on_hand_kg: 4, avg_kg: 2 })).toBe(5);
    expect(onHandPcs({ available_pcs: 5, on_hand_kg: 0, avg_kg: null })).toBe(5);
  });
});

describe('boardRow / heatOf', () => {
  it('booked = on hand − free, with its share', () => {
    const r = boardRow(src());
    expect([r.on_hand_pcs, r.booked_pcs, r.booked_pct, r.heat]).toEqual([10, 4, 40, 'normal']);
  });
  it('hot from half booked, low when few are left', () => {
    expect(heatOf(5, 10, 50)).toBe('hot');
    expect(heatOf(3, 100, 97)).toBe('low');
    expect(heatOf(20, 100, 80)).toBe('low');
    expect(heatOf(21, 100, 79)).toBe('hot');
  });
});

describe('boardTotals', () => {
  it('sums groups', () => {
    const t = boardTotals([boardRow(src()), boardRow(src({ lot_group_id: 'g2', available_pcs: 10 }))]);
    expect(t).toEqual({ groups: 2, onHand: 20, booked: 4, available: 16, pct: 20 });
  });
  it('empty board', () => { expect(boardTotals([]).pct).toBe(0); });
});

describe('diffBoard', () => {
  const prev = new Map([['g1', src()], ['g2', src({ lot_group_id: 'g2', lot_no: 'LOT-2', available_pcs: 2 })]]);
  it('booked, released, price, opened, closed', () => {
    const ev = diffBoard(prev, [src({ available_pcs: 4, price_per_kg: 45 }), src({ lot_group_id: 'g3', available_pcs: 7 })], 1000);
    expect(ev.map(e => [e.kind, e.groupId, e.value])).toEqual([
      ['booked', 'g1', 2], ['price', 'g1', 45], ['opened', 'g3', 7], ['closed', 'g2', 2],
    ]);
    expect(ev[0].label).toBe('ปลาทูน่า 3–6 กก. · LOT-1');
    expect(diffBoard(prev, [src({ available_pcs: 9 }), src({ lot_group_id: 'g2', available_pcs: 2 })], 1)[0])
      .toMatchObject({ kind: 'released', value: 3 });
  });
  it('nothing moved', () => {
    expect(diffBoard(prev, [...prev.values()], 1)).toEqual([]);
  });
});
