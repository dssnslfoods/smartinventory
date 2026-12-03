import { describe, expect, it } from 'vitest';
import { daysSince, fmtBaht, fmtDate, fmtDateTime, fmtKg, fmtKgSigned, toCsv, todayBangkok } from './fishFormat';
import { bySpecies, marginPct, presetRange } from './fishReport';
import { ERROR_CODES, ERROR_MESSAGES, errorMessage } from './errors';
import { groupProduction, remainingToIssue, yieldPct, type ProductionRow } from '@/hooks/useFishProduction';
import { countsForDemand, effectiveStatus } from '@/hooks/useFishAllocations';
import { defaultPlanDate, isValidProof } from '@/hooks/useFishDeliveries';
import { parseDraft, type LotDraft } from '@/components/fish/lotDraft';
import { fetchAllRows, PAGE_SIZE } from './fetchAllRows';
import { caseSteps, errorFixes, flowSteps, roleGuides } from '@/i18n/fishManual';
import { FISH_ROLES } from '@/types/modules';
import { compareBy } from '@/components/fish/fishUiShared';

describe('formats', () => {
  it('weights 3 decimals, money 2, dash for nothing', () => {
    expect(fmtKg(98)).toBe('98.000');
    expect(fmtBaht(1234.5)).toBe('1,234.50');
    expect(fmtKg(null)).toBe('–');
    expect([fmtKgSigned(2), fmtKgSigned(-10)]).toEqual(['+2.000', '-10.000']);
  });
  it('dates are Bangkok, and a bare DATE is never shifted', () => {
    expect(fmtDate('2026-11-28')).toBe('28/11/2026');
    expect(fmtDate('2026-11-27T18:30:00Z')).toBe('28/11/2026');
    expect(fmtDateTime('2026-11-27T18:30:00Z')).toBe('28/11/2026 01:30');
    expect(todayBangkok(new Date('2026-11-27T18:30:00Z'))).toBe('2026-11-28');
    expect(daysSince('2026-11-25T00:00:00Z', new Date('2026-11-28T01:00:00Z'))).toBe(3);
    // Calendar days in Bangkok, not full 24 h: 14:00 yesterday → 09:50 today is 1.
    expect(daysSince('2026-12-02T07:00:00Z', new Date('2026-12-03T02:50:00Z'))).toBe(1);
    // Same Bangkok day is 0; 23:30 Bangkok (16:30Z) to 00:10 next day is 1.
    expect(daysSince('2026-12-03T00:00:00Z', new Date('2026-12-03T10:00:00Z'))).toBe(0);
    expect(daysSince('2026-12-02T16:30:00Z', new Date('2026-12-02T17:10:00Z'))).toBe(1);
    expect(daysSince('2026-12-05T00:00:00Z', new Date('2026-12-03T00:00:00Z'))).toBe(0);
  });
  it('CSV quotes what needs quoting', () => {
    expect(toCsv(['a', 'b'], [['x,y', 'he said "hi"'], [null, 1]])).toBe('a,b\r\n"x,y","he said ""hi"""\r\n,1');
  });
  it('sort puts nulls last either way', () => {
    const rows = [{ v: 2 }, { v: null }, { v: 1 }];
    expect([...rows].sort(compareBy(r => r.v, 'asc')).map(r => r.v)).toEqual([1, 2, null]);
    expect([...rows].sort(compareBy(r => r.v, 'desc')).map(r => r.v)).toEqual([2, 1, null]);
  });
});

describe('errors (FR-0.6)', () => {
  it('every code has Thai text and raw text never leaks', () => {
    for (const c of ERROR_CODES) expect(errorMessage({ message: c })).toBe(ERROR_MESSAGES[c]);
    expect(errorMessage({ message: 'relation "x" does not exist' })).not.toContain('relation');
  });
});

describe('dashboard', () => {
  it('ranges: day, Monday week across months, month end, leap year', () => {
    expect(presetRange('day', '2026-11-29')).toEqual({ from: '2026-11-29', to: '2026-11-29' });
    expect(presetRange('week', '2026-11-29')).toEqual({ from: '2026-11-23', to: '2026-11-29' });
    expect(presetRange('week', '2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(presetRange('month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
  it('species totals and margin', () => {
    const base = { lot_no: '', species: 'A', held_kg: 1, available_kg: 1, cost_per_kg: 1, received_at: '' };
    const s = bySpecies([
      { ...base, lot_id: '1', species_id: 'a', on_hand_kg: 2, stock_value: 10, age_days: 3 },
      { ...base, lot_id: '2', species_id: 'a', on_hand_kg: 3, stock_value: 5, age_days: 9 },
      { ...base, lot_id: '3', species_id: 'b', species: 'B', on_hand_kg: 1, stock_value: 99, age_days: 0 },
    ]);
    expect(s.map(x => x.species)).toEqual(['B', 'A']);
    expect(s[1]).toMatchObject({ lots: 2, on_hand: 5, value: 15, oldest: 9 });
    expect(marginPct(4000, 1000)).toBe(25);
    expect(marginPct(0, 0)).toBeNull();
  });
});

describe('workflow helpers', () => {
  const row = (o: Partial<ProductionRow>) => ({ po_id: 'p', line_no: 1, planned_qty_kg: 40, issued_qty_kg: 0, output_qty_kg: null, ...o }) as ProductionRow;
  it('production: remaining, yield, ready to close', () => {
    expect(remainingToIssue(row({ planned_qty_kg: 0.3, issued_qty_kg: 0.1 }))).toBe(0.2);
    expect(yieldPct(row({ issued_qty_kg: 40, output_qty_kg: 30 }))).toBe(75);
    expect(yieldPct(row({}))).toBeNull();
    expect(groupProduction([row({ issued_qty_kg: 38, output_qty_kg: 35 }), row({ line_no: 2 })])[0].readyToClose).toBe(false);
    expect(groupProduction([row({ issued_qty_kg: 38, output_qty_kg: 0 })])[0].readyToClose).toBe(true);
  });
  it('an allocation past expiry reads as EXPIRED and stops counting', () => {
    expect(effectiveStatus({ status: 'ALLOCATED', is_expired: true })).toBe('EXPIRED');
    expect(countsForDemand({ status: 'ALLOCATED', is_expired: true })).toBe(false);
    expect(countsForDemand({ status: 'CONSUMED', is_expired: false })).toBe(true);
  });
  it('proof photos: type and size', () => {
    expect(isValidProof({ type: 'image/png', size: 100 })).toBe(true);
    expect(isValidProof({ type: 'application/pdf', size: 100 })).toBe(false);
    expect(isValidProof({ type: 'image/png', size: 6 * 1024 * 1024 })).toBe(false);
  });
  it('lot form validation', () => {
    const d: LotDraft = { auction_date: '2026-11-29', species_id: 's', source_name: '', auctioned_qty_kg: '10', unit_price: '5', other_cost: '', note: '' };
    expect(parseDraft(d)).toMatchObject({ input: { auctioned_qty_kg: 10, other_cost: 0 } });
    expect(parseDraft({ ...d, auctioned_qty_kg: '0' })).toHaveProperty('error');
    expect(parseDraft({ ...d, unit_price: '-1' })).toHaveProperty('error');
    expect(parseDraft({ ...d, species_id: '' })).toHaveProperty('error');
  });
});

describe('fetchAllRows', () => {
  const server = (n: number) => (from: number, to: number) =>
    Promise.resolve({ data: Array.from({ length: n }, (_, i) => i).slice(from, to + 1), error: null });
  it('reads past the row cap, each row once', async () => {
    for (const n of [0, 1, PAGE_SIZE, PAGE_SIZE + 1, PAGE_SIZE * 2 + 5]) {
      const rows = await fetchAllRows<number>(server(n));
      expect(rows.length).toBe(n);
      expect(new Set(rows).size).toBe(n);
    }
  });
  it('throws the error of any page', async () => {
    await expect(fetchAllRows(() => Promise.resolve({ data: null, error: new Error('x') }))).rejects.toThrow('x');
  });
});

describe('user manual', () => {
  it('covers every role and every error code', () => {
    expect(Object.keys(roleGuides).sort()).toEqual([...FISH_ROLES].sort());
    for (const c of ERROR_CODES) expect(errorFixes[c]).toBeTruthy();
  });
  it('who does a step can open its page', () => {
    for (const s of flowSteps) for (const r of s.roles) expect(s.open, `${s.no} ${r}`).toContain(r);
  });
  it('worked example: available = on hand − held, and the figures add up', () => {
    for (const { pool } of caseSteps) if (pool) expect(Number(pool.available)).toBe(Number(pool.onHand) - Number(pool.held));
    const cost = Math.round((5200 / 98) * 1e4) / 1e4;
    const text = caseSteps.map(s => s.result).join(' ');
    for (const n of [cost.toFixed(2), (cost * 1.5).toFixed(2), fmtBaht(50 * cost), fmtBaht(4000 - Math.round(5000 * cost) / 100), fmtBaht(48 * cost)]) expect(text).toContain(n);
  });
});

describe('defaultPlanDate', () => {
  it("starts a new delivery on the SO's delivery date, or today once it has passed", () => {
    expect(defaultPlanDate('2026-12-09', '2026-12-03')).toBe('2026-12-09');
    expect(defaultPlanDate('2026-12-03', '2026-12-03')).toBe('2026-12-03');
    expect(defaultPlanDate('2026-12-01', '2026-12-03')).toBe('2026-12-03');
    expect(defaultPlanDate(null, '2026-12-03')).toBe('2026-12-03');
  });
});
