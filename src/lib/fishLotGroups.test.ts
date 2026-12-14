import { describe, it, expect } from 'vitest';
import { parseGroups, parseReceive, groupTotals, parsePcs, costPerPcs, kgRange, avgKg, parseAdjust } from './fishLotGroups';

const g = (weight_class_id: string, pcs: string, price: string) => ({ weight_class_id, pcs, price });
const r = (lot_group_id: string, pcs: string) => ({ lot_group_id, pcs });

describe('parsePcs', () => {
  it('takes whole numbers above zero only', () => {
    expect(parsePcs('12')).toBe(12);
    expect(parsePcs(' 3 ')).toBe(3);
    expect(parsePcs('0')).toBeNull();
    expect(parsePcs('1.5')).toBeNull();
    expect(parsePcs('-2')).toBeNull();
    expect(parsePcs('')).toBeNull();
  });
});

describe('parseGroups', () => {
  it('accepts pieces and a price per piece per group', () => {
    expect(parseGroups([g('a', '20', '200'), g('b', '10', '512.50')])).toEqual({
      groups: [{ weight_class_id: 'a', pcs: 20, price_per_pcs: 200 }, { weight_class_id: 'b', pcs: 10, price_per_pcs: 512.5 }],
    });
  });
  it('allows a free group', () => {
    expect(parseGroups([g('a', '2', '0')])).toEqual({ groups: [{ weight_class_id: 'a', pcs: 2, price_per_pcs: 0 }] });
  });
  it('rejects each broken rule', () => {
    expect(parseGroups([])).toEqual({ error: 'none' });
    expect(parseGroups([g('', '10', '1')])).toEqual({ error: 'class' });
    expect(parseGroups([g('a', '5', '1'), g('a', '5', '1')])).toEqual({ error: 'duplicate' });
    expect(parseGroups([g('a', '2.5', '1')])).toEqual({ error: 'pcs' });
    expect(parseGroups([g('a', '0', '1')])).toEqual({ error: 'pcs' });
    expect(parseGroups([g('a', '10', '')])).toEqual({ error: 'price' });
    expect(parseGroups([g('a', '10', '-1')])).toEqual({ error: 'price' });
    expect(parseGroups([g('a', '10', '1.234')])).toEqual({ error: 'price' });
  });
});

describe('groupTotals', () => {
  it('sums pieces and the purchase of the rows that parse', () => {
    expect(groupTotals([{ pcs: '3', price: '100.50' }, { pcs: '', price: 'x' }, { pcs: '2', price: '' }]))
      .toEqual({ pcs: 5, purchase: 301.5 });
  });
});

describe('parseReceive', () => {
  it('allows a group that did not arrive', () => {
    expect(parseReceive([r('a', '19'), r('b', '0')])).toEqual({
      groups: [{ lot_group_id: 'a', pcs: 19 }, { lot_group_id: 'b', pcs: 0 }],
    });
  });
  it('rejects each broken rule', () => {
    expect(parseReceive([r('a', '1.5')])).toEqual({ error: 'pcs' });
    expect(parseReceive([r('a', '')])).toEqual({ error: 'pcs' });
    expect(parseReceive([r('a', '0'), r('b', '0')])).toEqual({ error: 'empty' });
  });
});

describe('costPerPcs', () => {
  it('spreads other costs evenly over every piece received (as v66)', () => {
    expect(costPerPcs([
      { auctioned_pcs: 10, price_per_pcs: 200, received_pcs: 8 },
      { auctioned_pcs: 4,  price_per_pcs: 500, received_pcs: 4 },
    ], 280)).toEqual([273.3333, 523.3333]);
  });
  it('passes the purchase of an empty group to the pieces that arrived', () => {
    expect(costPerPcs([
      { auctioned_pcs: 5, price_per_pcs: 100, received_pcs: 5 },
      { auctioned_pcs: 2, price_per_pcs: 400, received_pcs: 0 },
    ], 0)).toEqual([260, null]);
  });
  it('has nothing to say when nothing arrived', () => {
    expect(costPerPcs([{ auctioned_pcs: 1, price_per_pcs: 1, received_pcs: 0 }], 0)).toEqual([null]);
  });
});

describe('kgRange / avgKg', () => {
  it('gives the kg a number of pieces may weigh', () => {
    expect(kgRange(10, 4, 5)).toEqual([40, 50]);
  });
  it('averages kg per piece', () => {
    expect(avgKg(4.5, 3)).toBe(1.5);
    expect(avgKg(1, 0)).toBeNull();
  });
});

describe('parseAdjust', () => {
  const lim = { available: 3, takenOut: 1 };
  it('takes pieces out as a negative count', () => {
    expect(parseAdjust('out', ' 2 ', ' ปลาตาย ', lim)).toEqual({ pcs: -2, reason: 'ปลาตาย' });
  });
  it('gives pieces back as a positive count', () => {
    expect(parseAdjust('back', '1', 'นับผิด', lim)).toEqual({ pcs: 1, reason: 'นับผิด' });
  });
  it('wants whole pieces above zero', () => {
    expect(parseAdjust('out', '0', 'x', lim)).toEqual({ error: 'pcs' });
    expect(parseAdjust('out', '1.5', 'x', lim)).toEqual({ error: 'pcs' });
    expect(parseAdjust('out', '-1', 'x', lim)).toEqual({ error: 'pcs' });
  });
  it('never takes booked pieces nor returns more than was taken', () => {
    expect(parseAdjust('out', '4', 'x', lim)).toEqual({ error: 'tooMany' });
    expect(parseAdjust('back', '2', 'x', lim)).toEqual({ error: 'tooMany' });
    expect(parseAdjust('back', '1', 'x', { available: 3, takenOut: 0 })).toEqual({ error: 'tooMany' });
  });
  it('needs a reason', () => {
    expect(parseAdjust('out', '1', '   ', lim)).toEqual({ error: 'reason' });
  });
});
