import { parseKg } from '@/lib/lotPlan';

// Flow v2, R6 (migration_v61) — what a production order lets you do next.
// The RPCs check the same rules again; these only decide which buttons show.

export interface PoProgress {
  status:       'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  pcs:          number;
  weighed_pcs:  number;
  issued_pcs:   number;
  output_kg:    number | null;
}

const open = (p: PoProgress) => p.status === 'PLANNED' || p.status === 'IN_PROGRESS';

/** BR2-11: another piece may be weighed. */
export const canWeigh = (p: PoProgress) => open(p) && p.weighed_pcs < p.pcs;
/** BR2-12: weighed pieces wait to be issued. */
export const canIssue = (p: PoProgress) => open(p) && p.weighed_pcs > p.issued_pcs;
/** FR2-5.4: output is recorded on an order in progress. */
export const canRecordOutput = (p: PoProgress) => p.status === 'IN_PROGRESS';
/** BR2-13: every piece issued and the output recorded. */
export const canComplete = (p: PoProgress) =>
  p.status === 'IN_PROGRESS' && p.issued_pcs >= p.pcs && p.output_kg !== null;

/** By-product kg: empty = not recorded (null), 0 allowed, else as parseKg; undefined when invalid. */
export function parseByproduct(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (/^0+(\.0{1,3})?$/.test(t)) return 0;
  return parseKg(t) ?? undefined;
}

/** Output ÷ issued kg as a percentage to 2 decimals; null when either is missing. */
export function yieldPct(outputKg: number | null, issuedKg: number): number | null {
  if (outputKg === null || !(issuedKg > 0)) return null;
  return Math.round((outputKg / issuedKg) * 10000) / 100;
}
