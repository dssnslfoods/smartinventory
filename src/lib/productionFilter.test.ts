import { describe, expect, it } from 'vitest';
import { addDays, filterProduction, NO_FILTER, parseLimit, readFilter, type FilterOrder, type ProductionFilter } from './productionFilter';

const o = (po_no: string, over: Partial<FilterOrder> = {}): FilterOrder => ({
  po_id: po_no, po_no, so_no: `SO-${po_no}`, status: 'PLANNED', delivery_date: '2026-12-28', customer_name: 'ก', site_name: 'ร้าน 1',
  tier1: 'แล่', tier2: 'แบ่ง 4', tier3: null, packing: 'ลังโฟม', lot_no: 'LOT-1', species: 'แซลมอน', weight_class: '5–6 กก.',
  pcs: 10, weighed_pcs: 0, weighed_kg: 0, issued_pcs: 0, issued_kg: 0, ...over,
});
const run = (orders: FilterOrder[], f: Partial<ProductionFilter>, prices?: Map<string, number>) =>
  filterProduction(orders, { ...NO_FILTER, ...f }, { today: '2026-12-28', prices });
const nos = (orders: FilterOrder[], f: Partial<ProductionFilter>, prices?: Map<string, number>) =>
  run(orders, f, prices).rows.map(r => r.po_no).join('');

describe('filterProduction', () => {
  it('takes any value within a field and every field together', () => {
    const all = [o('1'), o('2', { tier1: 'ขอดเกล็ด' }), o('3', { tier1: 'ควัก', customer_name: 'ข' }), o('4', { customer_name: 'ข' })];
    expect(nos(all, { tier1: ['แล่', 'ขอดเกล็ด'] })).toBe('124');
    expect(nos(all, { tier1: ['แล่', 'ขอดเกล็ด'], customer: ['ข'] })).toBe('4');
  });
  it('counts options under the other filters, keeps a picked one at 0, not specified last', () => {
    const all = [o('1'), o('2', { tier2: null }), o('3', { tier2: 'แบ่ง 5', customer_name: 'ข' })];
    const r = run(all, { tier2: ['แบ่ง 5'], customer: ['ก'] });
    expect(r.rows).toEqual([]);
    expect(r.options.tier2).toEqual([{ value: 'แบ่ง 4', count: 1 }, { value: 'แบ่ง 5', count: 0 }, { value: '', count: 1 }]);
    expect(r.options.customer).toEqual([{ value: 'ก', count: 0 }, { value: 'ข', count: 1 }]);
    expect(nos(all, { tier2: [''] })).toBe('2');
  });
  it('offers an option with a typed detail by its name', () => {
    const all = [o('1', { tier1: 'อื่นๆ (ระบุ): หนา 2 ซม.' }), o('2', { tier1: 'อื่นๆ (ระบุ): บาง' }), o('3')];
    expect(run(all, {}).options.tier1).toContainEqual({ value: 'อื่นๆ (ระบุ)', count: 2 });
    expect(nos(all, { tier1: ['อื่นๆ (ระบุ)'] })).toBe('12');
  });
  it('tells the work stages apart', () => {
    const all = [
      o('1'), o('2', { weighed_pcs: 4, weighed_kg: 20 }), o('3', { weighed_pcs: 10, weighed_kg: 50, issued_pcs: 4, issued_kg: 20 }),
      o('4', { weighed_pcs: 10, weighed_kg: 50, issued_pcs: 10, issued_kg: 50 }),
    ];
    expect(nos(all, { stage: ['UNWEIGHED'] })).toBe('1');
    expect(nos(all, { stage: ['WEIGHING'] })).toBe('2');
    expect(nos(all, { stage: ['WEIGHED'] })).toBe('34');
    expect(nos(all, { stage: ['TO_ISSUE'] })).toBe('23');
    expect(nos(all, { stage: ['ISSUED'] })).toBe('4');
  });
  it('filters by status, dates with both ends, and late open orders', () => {
    const all = [o('1', { delivery_date: '2026-12-27' }), o('2'), o('3', { delivery_date: '2026-12-29' }),
      o('4', { delivery_date: '2026-12-26', status: 'COMPLETED' })];
    expect(nos(all, {})).toBe('123');
    expect(nos(all, { status: '' })).toBe('4123');
    expect(nos(all, { from: '2026-12-28', to: '2026-12-29' })).toBe('23');
    expect(nos(all, { status: '', late: true })).toBe('1');
  });
  it('limits the selling price, ends included, only when prices are given', () => {
    const all = [o('1'), o('2'), o('3')];
    const prices = new Map([['1', 342], ['2', 351]]);
    expect(nos(all, { priceMin: '342', priceMax: '350' }, prices)).toBe('1');
    expect(nos(all, { priceMin: '351' }, prices)).toBe('2');
    expect(nos(all, { priceMin: '351' })).toBe('123');
    expect(nos(all, { priceMin: 'x' }, prices)).toBe('123');
    // Prices not loaded: a limit lets nothing through, no limit everything.
    expect(nos(all, { priceMin: '1' }, new Map())).toBe('');
    expect(nos(all, {}, new Map())).toBe('123');
  });
  it('searches shop, lot and spec too', () => {
    const all = [o('1', { site_name: 'สวนกุหลาบ' }), o('2', { lot_no: 'LOT-9' }), o('3', { packing: 'ถุงรายตัว' })];
    expect(nos(all, { q: 'กุหลาบ' })).toBe('1');
    expect(nos(all, { q: 'lot-9 ' })).toBe('2');
    expect(nos(all, { q: 'ถุง' })).toBe('3');
  });
});

it('parseLimit reads a price or nothing', () => {
  expect(['1,250.5', '340.', ' 0 ', '', '-1', 'a'].map(parseLimit)).toEqual([1250.5, 340, 0, null, null, null]);
});
it('readFilter keeps only fields of the right kind', () => {
  expect(readFilter(null)).toEqual(NO_FILTER);
  expect(readFilter({ q: 'a', tier1: ['x'], tier2: [1], late: 'yes', other: 1 })).toEqual({ ...NO_FILTER, q: 'a', tier1: ['x'] });
});
it('addDays crosses months and years', () => {
  expect([addDays('2026-12-28', 7), addDays('2026-02-28', 1), addDays('2026-12-28', 0)]).toEqual(['2027-01-04', '2026-03-01', '2026-12-28']);
});
