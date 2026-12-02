import { describe, expect, it } from 'vitest';
import type { AllocationRow } from '@/hooks/useFishAllocations';
import { initialPicks, pickTotals, qtyOk, syncPicks, sortOptions, type PickOption } from './allocationPicks';

// The picker's arithmetic: what a tick plus a typed quantity adds up to, and
// what the average sale price over several lots comes to (FR-4.2 / BR-07).

function option(id: string, lot: string, free: number, price: number | null): PickOption {
  return {
    free,
    a: {
      id,
      lot_no: lot,
      allocation_no: `ALC-${id}`,
      species: 'ปลากะพง',
      approved_price_per_kg: price,
    } as unknown as AllocationRow,
  };
}

const A = option('a', 'LOT-2', 10, 400);
const B = option('b', 'LOT-1', 50, 300);
const NOPRICE = option('c', 'LOT-3', 5, null);

describe('allocation picks', () => {
  it('sorts by lot then booking number', () => {
    expect(sortOptions([A, B]).map(o => o.a.id)).toEqual(['b', 'a']);
  });

  it('ticks every priced option at all it has free', () => {
    const s = initialPicks([A, B, NOPRICE]);
    expect(s.picked).toEqual({ a: true, b: true, c: false });
    expect(s.qty).toEqual({ a: '10', b: '50', c: '5' });
  });

  it('accepts up to three decimals, and nothing over what is free', () => {
    const s = { picked: { a: true }, qty: { a: '1.001' } };
    expect(qtyOk(A, s)).toBe(true);
    expect(qtyOk(A, { picked: {}, qty: { a: '10' } })).toBe(true);
    expect(qtyOk(A, { picked: {}, qty: { a: '10.001' } })).toBe(false);
    expect(qtyOk(A, { picked: {}, qty: { a: '0' } })).toBe(false);
    expect(qtyOk(A, { picked: {}, qty: { a: '1.0001' } })).toBe(false);
    expect(qtyOk(A, { picked: {}, qty: { a: '' } })).toBe(false);
  });

  it('averages the sale price over the lots by weight', () => {
    const options = [A, B];
    const t = pickTotals(options, { picked: { a: true, b: true }, qty: { a: '10', b: '30' } });
    expect(t.kg).toBe(40);
    expect(t.amount).toBe(10 * 400 + 30 * 300);          // 13,000
    expect(t.avg).toBeCloseTo(325, 6);                   // not the plain mean, 350
    expect(t.lines.map(l => l.a.id)).toEqual(['a', 'b']);
    expect(t.allOk).toBe(true);
  });

  it('counts a ticked line with a bad quantity as not ready', () => {
    const t = pickTotals([A, B], { picked: { a: true, b: true }, qty: { a: '999', b: '30' } });
    expect(t.chosen).toHaveLength(2);
    expect(t.lines).toHaveLength(1);
    expect(t.allOk).toBe(false);
  });

  it('carries the processing method of each line, none when blank (v51)', () => {
    const t = pickTotals([A, B], { picked: { a: true, b: true }, qty: { a: '10', b: '30' }, proc: { a: 'm-fillet', b: '' } });
    expect(t.lines.map(l => l.proc)).toEqual(['m-fillet', null]);
    const synced = syncPicks({ picked: {}, qty: {}, proc: { a: 'm-cube' } }, [A, B]);
    expect(synced.proc).toEqual({ a: 'm-cube', b: '' });
  });

  it('is empty, and averages nothing, when nothing is ticked', () => {
    const t = pickTotals([A, B], { picked: {}, qty: {} });
    expect(t.allOk).toBe(false);
    expect(t.avg).toBe(0);
    expect(t.amount).toBe(0);
  });

  it('keeps what was typed, defaults what was not, and drops what is gone', () => {
    const s = syncPicks({ picked: { a: false }, qty: { a: '3' } }, [A, B]);
    expect(s).toEqual({ picked: { a: false, b: true }, qty: { a: '3', b: '50' }, proc: { a: '', b: '' } });
    expect(syncPicks(s, [B])).toEqual({ picked: { b: true }, qty: { b: '50' }, proc: { b: '' } });
  });
});
