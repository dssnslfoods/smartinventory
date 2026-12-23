import { describe, expect, it } from 'vitest';
import { summariseByDate, toPrint, type SummaryOrder } from './productionSummary';

const o = (po_no: string, over: Partial<SummaryOrder> = {}): SummaryOrder => ({
  po_id: po_no, po_no, status: 'PLANNED', delivery_date: '2026-12-28', customer_name: 'ก', site_name: 'ร้าน 1',
  tier1: 'แล่', tier2: 'แบ่ง 4', lot_no: 'LOT-1', species: 'แซลมอน', weight_class: '5–6 กก.',
  pcs: 10, printed_at: null, ...over,
});

describe('summariseByDate', () => {
  it('groups by date, then Tier 1 and Tier 2 with no tier last, and adds up pieces', () => {
    const r = summariseByDate([
      o('1', { delivery_date: '2026-12-29' }), o('2', { tier2: null, pcs: 3 }), o('3'),
      o('4', { tier1: 'ขอดเกล็ด', pcs: 2 }), o('5', { customer_name: 'ข' }),
    ]);
    expect(r.map(d => [d.date, d.orders, d.pcs])).toEqual([['2026-12-28', 4, 25], ['2026-12-29', 1, 10]]);
    expect(r[0].cuts.map(c => [c.tier1, c.tier2, c.pcs, c.rows.map(x => x.po_no).join('')]))
      .toEqual([['ขอดเกล็ด', 'แบ่ง 4', 2, '4'], ['แล่', 'แบ่ง 4', 20, '35'], ['แล่', null, 3, '2']]);
  });
  it('keeps the dates asked for, both ends included', () => {
    const all = ['27', '28', '29', '30'].map(d => o(d, { delivery_date: `2026-12-${d}` }));
    expect(summariseByDate(all, '2026-12-28', '2026-12-29').map(d => d.date)).toEqual(['2026-12-28', '2026-12-29']);
    expect(summariseByDate(all, '', '2026-12-27')).toHaveLength(1);
  });
});

it('toPrint is an open order without a sheet', () => {
  expect([o('1'), o('2', { status: 'IN_PROGRESS' }), o('3', { status: 'COMPLETED', printed_at: 'x' }), o('4', { status: 'COMPLETED' }), o('5', { status: 'CANCELLED' })].map(toPrint))
    .toEqual([true, true, false, false, false]);
});
