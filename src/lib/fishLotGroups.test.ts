import { describe, it, expect } from 'vitest';
import { parseGroups, parseReceive, groupTotals, parsePcs, costPerKg, estKg, avgKg, parseAdjust } from './fishLotGroups';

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
  it('accepts pieces and a price per kg per group', () => {
    expect(parseGroups([g('a', '20', '200'), g('b', '10', '512.50')])).toEqual({
      groups: [{ weight_class_id: 'a', pcs: 20, price_per_kg: 200 }, { weight_class_id: 'b', pcs: 10, price_per_kg: 512.5 }],
    });
  });
  it('allows a free group', () => {
    expect(parseGroups([g('a', '2', '0')])).toEqual({ groups: [{ weight_class_id: 'a', pcs: 2, price_per_kg: 0 }] });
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
  const range = (id: string) => (id === 'a' ? { min_kg: 1, max_kg: 2 } : undefined);
  it('estimates kg and purchase from the middle of each class', () => {
    expect(groupTotals([g('a', '3', '100.50'), g('a', '', 'x'), g('', '2', '10')], range))
      .toEqual({ pcs: 5, kg: 4.5, purchase: 452.25 });
  });
  it('rounds the middle of the class as the database does', () => {
    expect(estKg(10, 1, 1.001)).toBe(10.01);
  });
});

describe('parseReceive', () => {
  const range = (id: string) => (id === 'a' ? { min_kg: 5, max_kg: 6 } : id === 'b' ? { min_kg: 1, max_kg: 1.001 } : null);
  it('takes pieces only: the kg is pieces × the middle of the class', () => {
    expect(parseReceive([r('a', '100'), r('b', '10')], range)).toEqual({
      groups: [{ lot_group_id: 'a', pcs: 100, kg: 550 }, { lot_group_id: 'b', pcs: 10, kg: 10.01 }],
    });
  });
  it('allows a group that did not arrive', () => {
    expect(parseReceive([r('a', '19'), r('x', '0')], range)).toEqual({
      groups: [{ lot_group_id: 'a', pcs: 19, kg: 104.5 }, { lot_group_id: 'x', pcs: 0, kg: 0 }],
    });
  });
  it('rejects each broken rule', () => {
    expect(parseReceive([r('a', '1.5')], range)).toEqual({ error: 'pcs' });
    expect(parseReceive([r('a', '')], range)).toEqual({ error: 'pcs' });
    expect(parseReceive([r('x', '2')], range)).toEqual({ error: 'class' });
    expect(parseReceive([r('a', '0'), r('b', '0')], range)).toEqual({ error: 'empty' });
  });
});

describe('costPerKg', () => {
  it('adds an even share of the other costs to each price per kg (as v71)', () => {
    expect(costPerKg([{ price_per_kg: 100, received_kg: 12 }, { price_per_kg: 200, received_kg: 13 }], 250))
      .toEqual([110, 210]);
  });
  it('has nothing to say for a group that did not arrive', () => {
    expect(costPerKg([{ price_per_kg: 1, received_kg: 0 }], 10)).toEqual([null]);
  });
});

describe('avgKg', () => {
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
