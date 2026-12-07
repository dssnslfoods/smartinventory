import { describe, it, expect } from 'vitest';
import {
  parsePcs, plannedPcs, parseSchedules, parseBookingDraft, estAmount, type LineDraft, type GroupInfo,
} from './fishBookingDraft';
import { th } from '@/i18n/th';

const B = th.fish.bookings;
const TODAY = '2026-12-07';
const groups = new Map<string, GroupInfo>([
  ['g1', { label: 'LOT-1 1–2 กก.', available: 10 }],
  ['g2', { label: 'LOT-1 2–4 กก.', available: 4 }],
]);
const line = (over: Partial<LineDraft>): LineDraft => ({
  key: 'k', groupId: 'g1', pcs: '6',
  schedules: [{ date: '2026-12-08', siteId: 's1', pcs: '4' }, { date: '2026-12-09', siteId: 's2', pcs: '2' }],
  ...over,
});

describe('parsePcs', () => {
  it('takes whole pieces above zero only', () => {
    expect(parsePcs(' 12 ')).toBe(12);
    expect(parsePcs('0')).toBeNull();
    expect(parsePcs('1.5')).toBeNull();
    expect(parsePcs('-2')).toBeNull();
    expect(parsePcs('')).toBeNull();
  });
});

describe('plannedPcs', () => {
  it('adds the rows that are whole numbers', () => {
    expect(plannedPcs([{ date: '', siteId: '', pcs: '3' }, { date: '', siteId: '', pcs: 'x' }, { date: '', siteId: '', pcs: '2' }])).toBe(5);
  });
});

describe('parseSchedules', () => {
  it('returns the rows and their sum', () => {
    const r = parseSchedules(line({}).schedules, TODAY);
    expect(r).toEqual({
      sum: 6,
      schedules: [
        { delivery_date: '2026-12-08', site_id: 's1', pcs: 4 },
        { delivery_date: '2026-12-09', site_id: 's2', pcs: 2 },
      ],
    });
  });
  it('refuses an incomplete row and a date before today, but takes today', () => {
    expect(parseSchedules([{ date: '2026-12-08', siteId: '', pcs: '1' }], TODAY)).toEqual({ error: B.needSchedule });
    expect(parseSchedules([{ date: '2026-12-06', siteId: 's', pcs: '1' }], TODAY)).toEqual({ error: B.pastDate });
    expect(parseSchedules([{ date: TODAY, siteId: 's', pcs: '1' }], TODAY)).toMatchObject({ sum: 1 });
  });
});

describe('parseBookingDraft', () => {
  it('builds the fn2_book payload', () => {
    const r = parseBookingDraft('c1', [line({}), line({ key: 'k2', groupId: 'g2', pcs: '1', schedules: [{ date: TODAY, siteId: 's1', pcs: '1' }] })], groups, TODAY);
    expect(r).toEqual({ lines: [
      { lot_group_id: 'g1', pcs: 6, schedules: [
        { delivery_date: '2026-12-08', site_id: 's1', pcs: 4 }, { delivery_date: '2026-12-09', site_id: 's2', pcs: 2 }] },
      { lot_group_id: 'g2', pcs: 1, schedules: [{ delivery_date: TODAY, site_id: 's1', pcs: 1 }] },
    ] });
  });
  it('names what is missing or wrong', () => {
    expect(parseBookingDraft(null, [line({})], groups, TODAY)).toEqual({ error: B.needCustomer });
    expect(parseBookingDraft('c1', [], groups, TODAY)).toEqual({ error: B.needLine });
    expect(parseBookingDraft('c1', [line({ groupId: '' })], groups, TODAY)).toEqual({ error: B.needGroup });
    expect(parseBookingDraft('c1', [line({ groupId: 'gone' })], groups, TODAY)).toEqual({ error: B.needGroup });
    expect(parseBookingDraft('c1', [line({}), line({ key: 'k2' })], groups, TODAY)).toEqual({ error: B.dupGroup });
    expect(parseBookingDraft('c1', [line({ pcs: '2.5' })], groups, TODAY)).toEqual({ error: B.pcsWhole });
    expect(parseBookingDraft('c1', [line({ groupId: 'g2', pcs: '5' })], groups, TODAY)).toEqual({ error: B.overAvail('LOT-1 2–4 กก.', 4) });
    expect(parseBookingDraft('c1', [line({ schedules: [] })], groups, TODAY)).toEqual({ error: B.needSchedule });
    expect(parseBookingDraft('c1', [line({ pcs: '7' })], groups, TODAY)).toEqual({ error: B.sumMismatch('LOT-1 1–2 กก.', 6, 7) });
  });
});

describe('estAmount', () => {
  it('is pieces × average kg × price, to the satang', () => {
    expect(estAmount(6, 1.5, 100)).toBe(900);
    expect(estAmount(3, 1.333, 99.99)).toBe(399.86);
    expect(estAmount(3, null, 100)).toBeNull();
  });
});
