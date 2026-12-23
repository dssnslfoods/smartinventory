import { describe, it, expect } from 'vitest';
import {
  parsePcs, plannedPcs, parseSchedules, parseBookingDraft, parseSalePrice, isBelowFloor, estAmount, type LineDraft, type SizeInfo,
} from './fishBookingDraft';
import { th } from '@/i18n/th';

const B = th.fish.bookings;
const TODAY = '2026-12-07';
const groups = new Map<string, SizeInfo>([
  ['g1', { label: 'ปลา 1–2 กก.', available: 10, price: 300 }],
  ['g2', { label: 'ปลา 2–4 กก.', available: 4, price: 200 }],
]);
const line = (over: Partial<LineDraft>): LineDraft => ({
  key: 'k', sizeId: 'g1', pcs: '6', sale: '310',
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
  it('builds the fn2_book_species payload', () => {
    const r = parseBookingDraft('c1', [line({}), line({ key: 'k2', sizeId: 'g2', pcs: '1', sale: '200', schedules: [{ date: TODAY, siteId: 's1', pcs: '1' }] })], groups, TODAY);
    expect(r).toEqual({ lines: [
      { weight_class_id: 'g1', pcs: 6, sale_price_per_kg: 310, schedules: [
        { delivery_date: '2026-12-08', site_id: 's1', pcs: 4 }, { delivery_date: '2026-12-09', site_id: 's2', pcs: 2 }] },
      { weight_class_id: 'g2', pcs: 1, sale_price_per_kg: 200, schedules: [{ delivery_date: TODAY, site_id: 's1', pcs: 1 }] },
    ] });
  });
  it('names what is missing or wrong', () => {
    expect(parseBookingDraft(null, [line({})], groups, TODAY)).toEqual({ error: B.needCustomer });
    expect(parseBookingDraft('c1', [], groups, TODAY)).toEqual({ error: B.needLine });
    expect(parseBookingDraft('c1', [line({ sizeId: '' })], groups, TODAY)).toEqual({ error: B.needGroup });
    expect(parseBookingDraft('c1', [line({ sizeId: 'gone' })], groups, TODAY)).toEqual({ error: B.needGroup });
    expect(parseBookingDraft('c1', [line({}), line({ key: 'k2' })], groups, TODAY)).toEqual({ error: B.dupGroup });
    expect(parseBookingDraft('c1', [line({ pcs: '2.5' })], groups, TODAY)).toEqual({ error: B.pcsWhole });
    expect(parseBookingDraft('c1', [line({ sizeId: 'g2', pcs: '5' })], groups, TODAY)).toEqual({ error: B.overAvail('ปลา 2–4 กก.', 4) });
    expect(parseBookingDraft('c1', [line({ sale: ' ' })], groups, TODAY)).toEqual({ error: B.needSale('ปลา 1–2 กก.') });
    expect(parseBookingDraft('c1', [line({ sale: '299.99' })], groups, TODAY)).toEqual({ error: B.saleTooLow('ปลา 1–2 กก.', '300.00') });
    expect(parseBookingDraft('c1', [line({ schedules: [] })], groups, TODAY)).toEqual({ error: B.needSchedule });
    expect(parseBookingDraft('c1', [line({ pcs: '7' })], groups, TODAY)).toEqual({ error: B.sumMismatch('ปลา 1–2 กก.', 6, 7) });
  });
});

describe('isBelowFloor', () => {
  it('warns on a price under the floor only', () => {
    expect(isBelowFloor('339.99', 340)).toBe(true);
    expect(isBelowFloor('340', 340)).toBe(false);
    expect(isBelowFloor('340.01', 340)).toBe(false);
    for (const raw of ['', 'abc', '33.']) expect(isBelowFloor(raw, 340)).toBe(false);
  });
});

describe('parseSalePrice', () => {
  const low = (f: string) => `low ${f}`;
  it('accepts the floor itself and above', () => {
    expect(parseSalePrice('300', 300, low)).toEqual({ price: 300 });
    expect(parseSalePrice(' 300.01 ', 300, low)).toEqual({ price: 300.01 });
  });
  it('refuses less than the floor', () => {
    expect(parseSalePrice('299.99', 300, low)).toEqual({ error: 'low 300.00' });
  });
  it('refuses what is not a price in satang', () => {
    for (const raw of ['', 'abc', '-1', '300.001']) expect(parseSalePrice(raw, 300, low)).toEqual({ error: th.fish.ordersV2.salePriceFormat });
  });
});

describe('estAmount', () => {
  it('is pieces × average kg × price, to the satang', () => {
    expect(estAmount(6, 1.5, 100)).toBe(900);
    expect(estAmount(3, 1.333, 99.99)).toBe(399.86);
    expect(estAmount(3, null, 100)).toBeNull();
  });
});
