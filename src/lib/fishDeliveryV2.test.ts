import { describe, expect, it } from 'vitest';
import { groupByDate, parseBoxes, parseStop } from './fishDeliveryV2';

describe('parseBoxes', () => {
  it('takes a whole number from 1 to 999', () => {
    expect(parseBoxes(' 3 ')).toBe(3);
    expect(parseBoxes('999')).toBe(999);
  });
  it('refuses anything else', () => {
    for (const t of ['', '0', '1000', '-1', '1.5', 'abc']) expect(parseBoxes(t)).toBeNull();
  });
});

describe('parseStop', () => {
  it('blank is no stop number', () => expect(parseStop(' ')).toBeNull());
  it('takes a whole number above zero', () => expect(parseStop('2')).toBe(2));
  it('refuses zero and fractions', () => {
    expect(parseStop('0')).toBeUndefined();
    expect(parseStop('1.5')).toBeUndefined();
  });
});

describe('groupByDate', () => {
  it('groups by date, earliest first, keeping the order inside a day', () => {
    const rows = [{ d: '2026-12-09', n: 1 }, { d: '2026-12-08', n: 2 }, { d: '2026-12-09', n: 3 }];
    expect(groupByDate(rows, r => r.d)).toEqual([
      ['2026-12-08', [{ d: '2026-12-08', n: 2 }]],
      ['2026-12-09', [{ d: '2026-12-09', n: 1 }, { d: '2026-12-09', n: 3 }]],
    ]);
  });
});
