import { th } from '@/i18n/th';
import { fmtBaht } from '@/lib/fishFormat';
import { parsePrice } from '@/lib/fishPriceRounds';
import { parsePcs, parseSchedules, type ScheduleDraft, type SchedulePayload } from '@/lib/fishBookingDraft';

// Flow v2, R5 (migration_v60) — one sales order line's draft: pieces, cut
// spec and delivery plan. fn2_set_so_line and fn2_confirm_so check every rule
// again; these spare the user a round trip. v64 adds the document and
// special-process groups, several options per multi-pick group, and the
// detail an "อื่นๆ (ระบุ)" option asks for.

export const SPEC_TIERS = [
  'TIER1_CUT', 'TIER2_PORTION', 'TIER3_BYPRODUCT', 'PACKING', 'DOCUMENT', 'SPECIAL_PROCESS',
] as const;
export type SpecTier = typeof SPEC_TIERS[number];
/** Tier 1 and packing must be chosen (A-02); the other groups may stay empty. */
export const REQUIRED_TIERS: readonly SpecTier[] = ['TIER1_CUT', 'PACKING'];
/** v64 — packing, documents and special processes take several options; Tier 1–3 take one. */
export const MULTI_SPEC_TIERS: readonly SpecTier[] = ['PACKING', 'DOCUMENT', 'SPECIAL_PROCESS'];
/** The longest detail fn2_set_so_line keeps. */
export const DETAIL_MAX = 500;

/**
 * A line's spec while it is edited: the option ids picked per group (one at
 * most in a single-pick group), and the detail typed for each option that
 * asks for one ("อื่นๆ (ระบุ)"), by option id.
 */
export interface SpecDraft {
  picks:   Partial<Record<SpecTier, string[]>>;
  details: Record<string, string>;
}

export interface OptionPayload {
  tier:      SpecTier;
  option_id: string;
  detail?:   string;
}

export interface SoLinePayload {
  pcs:       number;
  options:   OptionPayload[];
  schedules: SchedulePayload[];
}

export const emptySpec = (): SpecDraft => ({ picks: {}, details: {} });

/** The draft of a saved line, from its option rows. */
export function specFromRows(rows: { tier: SpecTier; option_id: string; detail?: string | null }[]): SpecDraft {
  const spec = emptySpec();
  for (const r of rows) {
    spec.picks[r.tier] = [...(spec.picks[r.tier] ?? []), r.option_id];
    if (r.detail) spec.details[r.option_id] = r.detail;
  }
  return spec;
}

/**
 * Pick or drop one option. In a single-pick group a pick replaces the group's
 * option; '' clears the group.
 */
export function pickOption(spec: SpecDraft, tier: SpecTier, optionId: string, on: boolean): SpecDraft {
  const cur = spec.picks[tier] ?? [];
  let next: string[];
  if (!MULTI_SPEC_TIERS.includes(tier)) next = on && optionId ? [optionId] : [];
  else if (on) next = cur.includes(optionId) ? cur : [...cur, optionId];
  else next = cur.filter(id => id !== optionId);
  return { ...spec, picks: { ...spec.picks, [tier]: next } };
}

export function setDetail(spec: SpecDraft, optionId: string, text: string): SpecDraft {
  return { ...spec, details: { ...spec.details, [optionId]: text } };
}

/** Every picked option id, in group order. */
export function pickedIds(spec: SpecDraft): string[] {
  return SPEC_TIERS.flatMap(t => spec.picks[t] ?? []);
}

interface PlanRow {
  delivery_date: string;
  site_id:       string;
  pcs:           number;
}

const O = th.fish.ordersV2;

/**
 * The first plan for a new line: the booking's own plan, earliest date first,
 * cut off at the pieces wanted. Taking the booking's own rows means the
 * server takes them out of the booking as they are.
 */
export function takePlan(booking: PlanRow[], pcs: number): ScheduleDraft[] {
  const out: ScheduleDraft[] = [];
  let left = pcs;
  const sorted = [...booking].sort((a, b) => a.delivery_date.localeCompare(b.delivery_date));
  for (const s of sorted) {
    if (left <= 0) break;
    const n = Math.min(s.pcs, left);
    const same = out.find(r => r.date === s.delivery_date && r.siteId === s.site_id);
    if (same) same.pcs = String(Number(same.pcs) + n);
    else out.push({ date: s.delivery_date, siteId: s.site_id, pcs: String(n) });
    left -= n;
  }
  return out;
}

/**
 * The spec as the RPC wants it, or the first rule it breaks. nameOf names an
 * option in a message; needsDetail says whether it asks for a detail.
 */
export function parseSpec(
  spec: SpecDraft,
  needsDetail: (optionId: string) => boolean = () => false,
  nameOf: (optionId: string) => string = id => id,
): { error: string } | { options: OptionPayload[] } {
  for (const t of REQUIRED_TIERS) if (!(spec.picks[t] ?? []).length) return { error: O.needSpec };
  const options: OptionPayload[] = [];
  for (const t of SPEC_TIERS) {
    const ids = spec.picks[t] ?? [];
    if (ids.length > 1 && !MULTI_SPEC_TIERS.includes(t)) return { error: O.oneOption };
    for (const id of ids) {
      if (!needsDetail(id)) { options.push({ tier: t, option_id: id }); continue; }
      const detail = (spec.details[id] ?? '').trim();
      if (!detail) return { error: O.needDetail(nameOf(id)) };
      if (detail.length > DETAIL_MAX) return { error: O.detailTooLong(DETAIL_MAX) };
      options.push({ tier: t, option_id: id, detail });
    }
  }
  return { options };
}

/** v72 — the sale price per kg sales set: above the purchase side's price (the booked one). */
export function parseSalePrice(raw: string, floor: number): { error: string } | { price: number } {
  const price = parsePrice(raw);
  if (price === null) return { error: O.salePriceFormat };
  if (price <= floor) return { error: O.salePriceTooLow(fmtBaht(floor)) };
  return { price };
}

/** Baht per kg the picked options add; an option without an adjustment adds 0. */
export function specAdj(spec: SpecDraft, adjOf: Map<string, number | null>): number {
  let n = 0;
  for (const id of pickedIds(spec)) n += adjOf.get(id) ?? 0;
  return Math.round(n * 100) / 100;
}

export function parseSoLine(
  pcsRaw: string,
  free: number,
  spec: SpecDraft,
  rows: ScheduleDraft[],
  today: string,
  needsDetail?: (optionId: string) => boolean,
  nameOf?: (optionId: string) => string,
): { error: string } | SoLinePayload {
  const pcs = parsePcs(pcsRaw);
  if (pcs === null) return { error: th.fish.bookings.pcsWhole };
  if (pcs > free) return { error: O.overFree(free) };
  const s = parseSpec(spec, needsDetail, nameOf);
  if ('error' in s) return s;
  if (rows.length === 0) return { error: th.fish.bookings.needSchedule };
  const plan = parseSchedules(rows, today);
  if ('error' in plan) return plan;
  if (plan.sum !== pcs) return { error: O.planMismatch(plan.sum, pcs) };
  return { pcs, options: s.options, schedules: plan.schedules };
}
