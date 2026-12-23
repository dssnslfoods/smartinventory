import { th } from '@/i18n/th';
import { fmtBaht } from '@/lib/fishFormat';
import { parsePrice } from '@/lib/fishPriceRounds';

// Flow v2, R4 (migration_v59) — the booking form's draft and its checks.
// fn2_book_species checks every rule again under the group locks; these only spare
// the user a round trip and point at the row to fix.

export interface ScheduleDraft {
  date:   string;   // yyyy-mm-dd
  siteId: string;
  pcs:    string;
}

export interface LineDraft {
  key:       string;
  /** the weight class booked (v73: one item per species and size) */
  sizeId:    string;
  pcs:       string;
  /** v74 — the price per kg this customer pays */
  sale:      string;
  schedules: ScheduleDraft[];
}

export interface SchedulePayload {
  delivery_date: string;
  site_id:       string;
  pcs:           number;
}

export interface LinePayload {
  weight_class_id: string;
  pcs:          number;
  sale_price_per_kg: number;
  schedules:    SchedulePayload[];
}

/** What the form knows of a size it may book. */
export interface SizeInfo {
  label:     string;
  available: number;
  /** the purchase side's price per kg: the floor of the sale price */
  price:     number;
}

const B = th.fish.bookings;

/** A whole number of pieces above zero, or null. */
export function parsePcs(raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && Number.isSafeInteger(n) ? n : null;
}

/** Pieces planned so far; rows not yet a whole number count as 0. */
export function plannedPcs(rows: ScheduleDraft[]): number {
  return rows.reduce((n, r) => n + (parsePcs(r.pcs) ?? 0), 0);
}

/**
 * One line's delivery plan: every row complete, no date before today, whole
 * pieces. Returns the rows and their sum; the caller compares the sum.
 */
export function parseSchedules(
  rows: ScheduleDraft[],
  today: string,
): { error: string } | { schedules: SchedulePayload[]; sum: number } {
  const out: SchedulePayload[] = [];
  for (const r of rows) {
    const pcs = parsePcs(r.pcs);
    if (!r.date || !r.siteId || pcs === null) return { error: B.needSchedule };
    if (r.date < today) return { error: B.pastDate };
    out.push({ delivery_date: r.date, site_id: r.siteId, pcs });
  }
  return { schedules: out, sum: out.reduce((n, s) => n + s.pcs, 0) };
}

/**
 * The sale price per kg sales set, at or above its floor: the purchase side's
 * price when booking, the booking's price on the sales order (v74).
 */
export function parseSalePrice(
  raw: string, floor: number, tooLow: (floor: string) => string,
): { error: string } | { price: number } {
  const price = parsePrice(raw);
  if (price === null) return { error: th.fish.ordersV2.salePriceFormat };
  if (price < floor) return { error: tooLow(fmtBaht(floor)) };
  return { price };
}

/** True once a complete price under the floor is typed; an empty or unfinished one is not a warning yet. */
export function isBelowFloor(raw: string, floor: number): boolean {
  const price = parsePrice(raw);
  return price !== null && price < floor;
}

export function parseBookingDraft(
  customerId: string | null,
  lines: LineDraft[],
  sizes: Map<string, SizeInfo>,
  today: string,
): { error: string } | { lines: LinePayload[] } {
  if (!customerId) return { error: B.needCustomer };
  if (lines.length === 0) return { error: B.needLine };
  const seen = new Set<string>();
  const out: LinePayload[] = [];
  for (const l of lines) {
    const g = sizes.get(l.sizeId);
    if (!l.sizeId || !g) return { error: B.needGroup };
    if (seen.has(l.sizeId)) return { error: B.dupGroup };
    seen.add(l.sizeId);
    const pcs = parsePcs(l.pcs);
    if (pcs === null) return { error: B.pcsWhole };
    if (pcs > g.available) return { error: B.overAvail(g.label, g.available) };
    if (!l.sale.trim()) return { error: B.needSale(g.label) };
    const sale = parseSalePrice(l.sale, g.price, f => B.saleTooLow(g.label, f));
    if ('error' in sale) return sale;
    if (l.schedules.length === 0) return { error: B.needSchedule };
    const s = parseSchedules(l.schedules, today);
    if ('error' in s) return s;
    if (s.sum !== pcs) return { error: B.sumMismatch(g.label, s.sum, pcs) };
    out.push({ weight_class_id: l.sizeId, pcs, sale_price_per_kg: sale.price, schedules: s.schedules });
  }
  return { lines: out };
}

/** pieces × average kg a piece × price per kg, to the satang; null when unknown. */
export function estAmount(pcs: number, avgKg: number | null, pricePerKg: number | null): number | null {
  if (avgKg === null || pricePerKg === null || !Number.isFinite(pcs)) return null;
  return Math.round(pcs * avgKg * pricePerKg * 100) / 100;
}
