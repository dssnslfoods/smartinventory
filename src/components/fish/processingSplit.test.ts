import { describe, expect, it } from 'vitest';
import { checkSplit, newSplitRow, rowsFromSaved } from './processingSplit';

// v52 — the split's arithmetic: several methods, each kg, together no more
// than the order sells; whatever is left is "not specified".

const row = (method: string, qty: string) => newSplitRow(method, qty);

describe('processing split', () => {
  it('adds the methods up and leaves the rest unspecified', () => {
    const c = checkSplit([row('fillet', '12.5'), row('cube', '10.25')], 30);
    expect(c.ok).toBe(true);
    expect(c.items).toEqual([{ method_id: 'fillet', qty_kg: 12.5 }, { method_id: 'cube', qty_kg: 10.25 }]);
    expect(c.totalKg).toBe(22.75);
    expect(c.remainingKg).toBe(7.25);
    expect(c.overKg).toBe(0);
  });

  it('allows exactly the order, in grams (no floating point drift)', () => {
    const c = checkSplit([row('a', '0.1'), row('b', '0.2')], 0.3);
    expect(c.ok).toBe(true);
    expect(c.remainingKg).toBe(0);
  });

  it('refuses a split bigger than the order and says by how much', () => {
    const c = checkSplit([row('a', '20'), row('b', '11.001')], 30);
    expect(c.ok).toBe(false);
    expect(c.overKg).toBe(1.001);
    expect(c.remainingKg).toBe(0);
  });

  it('flags a missing method, a repeated method and a bad kg per row', () => {
    const noMethod = row('', '5');
    const first = row('cube', '1');
    const dup = row('cube', '2');
    const zero = row('fillet', '0');
    const tooFine = row('whole', '1.0001');
    const c = checkSplit([noMethod, first, dup, zero, tooFine], 100);
    expect(c.rowErrors).toEqual({ [noMethod.key]: 'method', [dup.key]: 'dup', [zero.key]: 'qty', [tooFine.key]: 'qty' });
    expect(c.items).toEqual([{ method_id: 'cube', qty_kg: 1 }]);
    expect(c.ok).toBe(false);
  });

  it('ignores a row left wholly blank, so an empty split is fine', () => {
    const c = checkSplit([row('', '  ')], 10);
    expect(c.ok).toBe(true);
    expect(c.items).toEqual([]);
    expect(c.remainingKg).toBe(10);
  });

  it('turns a saved split back into rows with distinct keys', () => {
    const rows = rowsFromSaved([{ method_id: 'a', qty_kg: 3 }, { method_id: 'b', qty_kg: 4.5 }]);
    expect(rows.map(r => [r.method_id, r.qty])).toEqual([['a', '3'], ['b', '4.5']]);
    expect(new Set(rows.map(r => r.key)).size).toBe(2);
  });
});
