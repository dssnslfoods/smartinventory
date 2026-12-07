import { th } from '@/i18n/th';
import { parsePcs, parseSchedules, type ScheduleDraft, type SchedulePayload } from '@/lib/fishBookingDraft';

// Flow v2, R5 (migration_v60) — one sales order line's draft: pieces, cut
// spec and delivery plan. fn2_set_so_line and fn2_confirm_so check every rule
// again; these spare the user a round trip.

export const SPEC_TIERS = ['TIER1_CUT', 'TIER2_PORTION', 'TIER3_BYPRODUCT', 'PACKING'] as const;
export type SpecTier = typeof SPEC_TIERS[number];
/** Tier 1 and packing must be chosen (A-02); Tier 2 and 3 may stay empty. */
export const REQUIRED_TIERS: readonly SpecTier[] = ['TIER1_CUT', 'PACKING'];

/** The option id picked per tier; '' or missing = none. */
export type SpecDraft = Partial<Record<SpecTier, string>>;

export interface OptionPayload {
  tier:      SpecTier;
  option_id: string;
}

export interface SoLinePayload {
  pcs:       number;
  options:   OptionPayload[];
  schedules: SchedulePayload[];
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

/** The spec as the RPC wants it, or the first rule it breaks. */
export function parseSpec(spec: SpecDraft): { error: string } | { options: OptionPayload[] } {
  for (const t of REQUIRED_TIERS) if (!spec[t]) return { error: O.needSpec };
  return {
    options: SPEC_TIERS.filter(t => !!spec[t]).map(t => ({ tier: t, option_id: spec[t] as string })),
  };
}

/** Baht per kg the picked options add; an option without an adjustment adds 0. */
export function specAdj(spec: SpecDraft, adjOf: Map<string, number | null>): number {
  let n = 0;
  for (const t of SPEC_TIERS) {
    const id = spec[t];
    if (id) n += adjOf.get(id) ?? 0;
  }
  return Math.round(n * 100) / 100;
}

export function parseSoLine(
  pcsRaw: string,
  free: number,
  spec: SpecDraft,
  rows: ScheduleDraft[],
  today: string,
): { error: string } | SoLinePayload {
  const pcs = parsePcs(pcsRaw);
  if (pcs === null) return { error: th.fish.bookings.pcsWhole };
  if (pcs > free) return { error: O.overFree(free) };
  const s = parseSpec(spec);
  if ('error' in s) return s;
  if (rows.length === 0) return { error: th.fish.bookings.needSchedule };
  const plan = parseSchedules(rows, today);
  if ('error' in plan) return plan;
  if (plan.sum !== pcs) return { error: O.planMismatch(plan.sum, pcs) };
  return { pcs, options: s.options, schedules: plan.schedules };
}
