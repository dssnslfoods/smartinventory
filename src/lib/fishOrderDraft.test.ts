import { describe, expect, it } from 'vitest';
import { parseSoLine, parseSpec, specAdj, takePlan } from './fishOrderDraft';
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

describe('parseSpec', () => {
  it('needs Tier 1 and packing', () => {
    expect(parseSpec({ TIER1_CUT: 'a' })).toEqual({ error: O.needSpec });
    expect(parseSpec({ PACKING: 'p' })).toEqual({ error: O.needSpec });
  });
  it('sends the picked tiers in tier order and skips the empty ones', () => {
    expect(parseSpec({ PACKING: 'p', TIER1_CUT: 'a', TIER2_PORTION: '' })).toEqual({
      options: [{ tier: 'TIER1_CUT', option_id: 'a' }, { tier: 'PACKING', option_id: 'p' }],
    });
  });
});

describe('specAdj', () => {
  it('adds the adjustments; none counts as 0', () => {
    const adj = new Map<string, number | null>([['a', 3], ['p', 2.5], ['t2', null]]);
    expect(specAdj({ TIER1_CUT: 'a', PACKING: 'p', TIER2_PORTION: 't2' }, adj)).toBe(5.5);
    expect(specAdj({}, adj)).toBe(0);
  });
});

describe('parseSoLine', () => {
  const spec = { TIER1_CUT: 'a', PACKING: 'p' };
  const rows = [{ date: '2026-12-08', siteId: 's1', pcs: '3' }];
  it('accepts a whole line', () => {
    expect(parseSoLine('3', 5, spec, rows, today)).toEqual({
      pcs: 3,
      options: [{ tier: 'TIER1_CUT', option_id: 'a' }, { tier: 'PACKING', option_id: 'p' }],
      schedules: [{ delivery_date: '2026-12-08', site_id: 's1', pcs: 3 }],
    });
  });
  it('wants whole pieces within what is free', () => {
    expect(parseSoLine('1.5', 5, spec, rows, today)).toEqual({ error: th.fish.bookings.pcsWhole });
    expect(parseSoLine('6', 5, spec, rows, today)).toEqual({ error: O.overFree(5) });
  });
  it('wants the spec', () => {
    expect(parseSoLine('3', 5, {}, rows, today)).toEqual({ error: O.needSpec });
  });
  it('wants a plan that adds up', () => {
    expect(parseSoLine('3', 5, spec, [], today)).toEqual({ error: th.fish.bookings.needSchedule });
    expect(parseSoLine('4', 5, spec, rows, today)).toEqual({ error: O.planMismatch(3, 4) });
    expect(parseSoLine('3', 5, spec, [{ date: '2026-12-06', siteId: 's1', pcs: '3' }], today))
      .toEqual({ error: th.fish.bookings.pastDate });
  });
});
