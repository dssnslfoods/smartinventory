import { describe, expect, it } from 'vitest';
import {
  emptySpec, parseSalePrice, parseSoLine, parseSpec, pickOption, setDetail, specAdj, specFromRows, takePlan, type SpecDraft,
} from './fishOrderDraft';
import { th } from '@/i18n/th';

const O = th.fish.ordersV2;
const today = '2026-12-07';
const plan = [
  { delivery_date: '2026-12-09', site_id: 's2', pcs: 2 },
  { delivery_date: '2026-12-08', site_id: 's1', pcs: 4 },
];

describe('takePlan', () => {
  it('takes the earliest dates first and stops at the pieces wanted', () => {
    expect(takePlan(plan, 5)).toEqual([
      { date: '2026-12-08', siteId: 's1', pcs: '4' },
      { date: '2026-12-09', siteId: 's2', pcs: '1' },
    ]);
  });
  it('takes no more than the plan holds', () => {
    expect(takePlan(plan, 9).reduce((n, r) => n + Number(r.pcs), 0)).toBe(6);
  });
  it('merges rows of the same date and site', () => {
    expect(takePlan([
      { delivery_date: '2026-12-08', site_id: 's1', pcs: 1 },
      { delivery_date: '2026-12-08', site_id: 's1', pcs: 2 },
    ], 3)).toEqual([{ date: '2026-12-08', siteId: 's1', pcs: '3' }]);
  });
  it('gives nothing for zero pieces', () => {
    expect(takePlan(plan, 0)).toEqual([]);
  });
});

const spec = (picks: SpecDraft['picks'], details: SpecDraft['details'] = {}): SpecDraft => ({ picks, details });

describe('parseSpec', () => {
  it('needs Tier 1 and packing', () => {
    expect(parseSpec(spec({ TIER1_CUT: ['a'] }))).toEqual({ error: O.needSpec });
    expect(parseSpec(spec({ PACKING: ['p'] }))).toEqual({ error: O.needSpec });
    expect(parseSpec(spec({ TIER1_CUT: ['a'], PACKING: [] }))).toEqual({ error: O.needSpec });
  });
  it('sends the picked options in group order and skips the empty groups', () => {
    expect(parseSpec(spec({ SPECIAL_PROCESS: ['x'], PACKING: ['p', 'q'], TIER1_CUT: ['a'], TIER2_PORTION: [] })))
      .toEqual({
        options: [
          { tier: 'TIER1_CUT', option_id: 'a' },
          { tier: 'PACKING', option_id: 'p' },
          { tier: 'PACKING', option_id: 'q' },
          { tier: 'SPECIAL_PROCESS', option_id: 'x' },
        ],
      });
  });
  it('takes one option in Tier 1–3', () => {
    expect(parseSpec(spec({ TIER1_CUT: ['a', 'b'], PACKING: ['p'] }))).toEqual({ error: O.oneOption });
  });
  it('wants the detail an "other" option asks for, trimmed', () => {
    const needs = (id: string) => id === 'other';
    const name = (id: string) => (id === 'other' ? 'อื่นๆ (ระบุ)' : id);
    expect(parseSpec(spec({ TIER1_CUT: ['other'], PACKING: ['p'] }, { other: '  ' }), needs, name))
      .toEqual({ error: O.needDetail('อื่นๆ (ระบุ)') });
    expect(parseSpec(spec({ TIER1_CUT: ['other'], PACKING: ['p'] }, { other: 'x'.repeat(501) }), needs, name))
      .toEqual({ error: O.detailTooLong(500) });
    expect(parseSpec(spec({ TIER1_CUT: ['other'], PACKING: ['p'] }, { other: ' ตามรูป ', p: 'ไม่ส่ง' }), needs, name))
      .toEqual({ options: [{ tier: 'TIER1_CUT', option_id: 'other', detail: 'ตามรูป' }, { tier: 'PACKING', option_id: 'p' }] });
  });
});

describe('pickOption', () => {
  it('replaces the option of a single-pick group, and clears it with an empty pick', () => {
    let s = pickOption(emptySpec(), 'TIER1_CUT', 'a', true);
    s = pickOption(s, 'TIER1_CUT', 'b', true);
    expect(s.picks.TIER1_CUT).toEqual(['b']);
    expect(pickOption(s, 'TIER1_CUT', '', true).picks.TIER1_CUT).toEqual([]);
  });
  it('adds and drops options of a multi-pick group', () => {
    let s = pickOption(emptySpec(), 'PACKING', 'p', true);
    s = pickOption(s, 'PACKING', 'q', true);
    s = pickOption(s, 'PACKING', 'p', true);
    expect(s.picks.PACKING).toEqual(['p', 'q']);
    expect(pickOption(s, 'PACKING', 'p', false).picks.PACKING).toEqual(['q']);
  });
  it('keeps the details', () => {
    const s = setDetail(pickOption(emptySpec(), 'DOCUMENT', 'd', true), 'd', 'ใบขน');
    expect(s.details).toEqual({ d: 'ใบขน' });
  });
});

describe('specFromRows', () => {
  it('groups saved options and keeps their details', () => {
    expect(specFromRows([
      { tier: 'PACKING', option_id: 'p', detail: null },
      { tier: 'TIER1_CUT', option_id: 'a', detail: 'ตามรูป' },
      { tier: 'PACKING', option_id: 'q' },
    ])).toEqual({ picks: { PACKING: ['p', 'q'], TIER1_CUT: ['a'] }, details: { a: 'ตามรูป' } });
  });
});

describe('specAdj', () => {
  it('adds every picked option; none counts as 0', () => {
    const adj = new Map<string, number | null>([['a', 3], ['p', 2.5], ['q', 1], ['t2', null]]);
    expect(specAdj(spec({ TIER1_CUT: ['a'], PACKING: ['p', 'q'], TIER2_PORTION: ['t2'] }), adj)).toBe(6.5);
    expect(specAdj(emptySpec(), adj)).toBe(0);
  });
});

describe('parseSalePrice', () => {
  it('accepts a price above the purchase side\'s', () => {
    expect(parseSalePrice(' 300.01 ', 300)).toEqual({ price: 300.01 });
  });
  it('refuses the same price or less', () => {
    expect(parseSalePrice('300', 300)).toEqual({ error: O.salePriceTooLow('300.00') });
    expect(parseSalePrice('299.99', 300)).toEqual({ error: O.salePriceTooLow('300.00') });
  });
  it('refuses what is not a price in satang', () => {
    for (const raw of ['', 'abc', '-1', '300.001']) expect(parseSalePrice(raw, 300)).toEqual({ error: O.salePriceFormat });
  });
});

describe('parseSoLine', () => {
  const line = spec({ TIER1_CUT: ['a'], PACKING: ['p'] });
  const rows = [{ date: '2026-12-08', siteId: 's1', pcs: '3' }];
  it('accepts a whole line', () => {
    expect(parseSoLine('3', 5, line, rows, today)).toEqual({
      pcs: 3,
      options: [{ tier: 'TIER1_CUT', option_id: 'a' }, { tier: 'PACKING', option_id: 'p' }],
      schedules: [{ delivery_date: '2026-12-08', site_id: 's1', pcs: 3 }],
    });
  });
  it('wants whole pieces within what is free', () => {
    expect(parseSoLine('1.5', 5, line, rows, today)).toEqual({ error: th.fish.bookings.pcsWhole });
    expect(parseSoLine('6', 5, line, rows, today)).toEqual({ error: O.overFree(5) });
  });
  it('wants the spec', () => {
    expect(parseSoLine('3', 5, emptySpec(), rows, today)).toEqual({ error: O.needSpec });
  });
  it('wants a plan that adds up', () => {
    expect(parseSoLine('3', 5, line, [], today)).toEqual({ error: th.fish.bookings.needSchedule });
    expect(parseSoLine('4', 5, line, rows, today)).toEqual({ error: O.planMismatch(3, 4) });
    expect(parseSoLine('3', 5, line, [{ date: '2026-12-06', siteId: 's1', pcs: '3' }], today))
      .toEqual({ error: th.fish.bookings.pastDate });
  });
});
