import { describe, it, expect } from 'vitest';
import {
  parseGroups, parseReceive, groupTotals, parsePcs, costPerKg, avgKg, outsideClass,
} from './fishLotGroups';

const g = (weight_class_id: string, pcs: string, kg: string) => ({ weight_class_id, pcs, kg });
const r = (lot_group_id: string, pcs: string, kg: string) => ({ lot_group_id, pcs, kg });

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
  it('accepts groups whose pieces add up to the lot', () => {
    expect(parseGroups([g('a', '20', '30'), g('b', '10', '25.5')], 30)).toEqual({
      groups: [{ weight_class_id: 'a', pcs: 20, kg: 30 }, { weight_class_id: 'b', pcs: 10, kg: 25.5 }],
    });
  });
  it('rejects each broken rule', () => {
    expect(parseGroups([], 10)).toEqual({ error: 'none' });
    expect(parseGroups([g('', '10', '1')], 10)).toEqual({ error: 'class' });
    expect(parseGroups([g('a', '5', '1'), g('a', '5', '1')], 10)).toEqual({ error: 'duplicate' });
    expect(parseGroups([g('a', '2.5', '1')], 10)).toEqual({ error: 'pcs' });
    expect(parseGroups([g('a', '0', '1')], 10)).toEqual({ error: 'pcs' });
    expect(parseGroups([g('a', '10', '0')], 10)).toEqual({ error: 'kg' });
    expect(parseGroups([g('a', '10', 'x')], 10)).toEqual({ error: 'kg' });
    expect(parseGroups([g('a', '9', '1')], 10)).toEqual({ error: 'sum' });
  });
});

describe('groupTotals', () => {
  it('sums the rows that parse', () => {
    expect(groupTotals([{ pcs: '3', kg: '4.5' }, { pcs: '', kg: 'x' }, { pcs: '2', kg: '1' }])).toEqual({ pcs: 5, kg: 5.5 });
  });
});

describe('parseReceive', () => {
  it('allows a group that did not arrive', () => {
    expect(parseReceive([r('a', '19', '24'), r('b', '0', '0')])).toEqual({
      groups: [{ lot_group_id: 'a', pcs: 19, kg: 24 }, { lot_group_id: 'b', pcs: 0, kg: 0 }],
    });
  });
  it('rejects each broken rule', () => {
    expect(parseReceive([r('a', '1.5', '2')])).toEqual({ error: 'pcs' });
    expect(parseReceive([r('a', '', '2')])).toEqual({ error: 'pcs' });
    expect(parseReceive([r('a', '2', '-1')])).toEqual({ error: 'kg' });
    expect(parseReceive([r('a', '2', '0')])).toEqual({ error: 'pair' });
    expect(parseReceive([r('a', '0', '3')])).toEqual({ error: 'pair' });
    expect(parseReceive([r('a', '0', '0')])).toEqual({ error: 'empty' });
  });
});

describe('cost and averages', () => {
  it('rounds cost per kg like the database', () => {
    expect(costPerKg(1000, 3)).toBe(333.3333);
    expect(costPerKg(1000, 0)).toBeNull();
  });
  it('averages kg per piece', () => {
    expect(avgKg(24, 19)).toBe(1.263);
    expect(avgKg(5, 0)).toBeNull();
  });
  it('flags an average outside [min, max)', () => {
    expect(outsideClass(1.5, 1, 2)).toBe(false);
    expect(outsideClass(2, 1, 2)).toBe(true);
    expect(outsideClass(0.9, 1, 2)).toBe(true);
    expect(outsideClass(null, 1, 2)).toBe(false);
  });
});
