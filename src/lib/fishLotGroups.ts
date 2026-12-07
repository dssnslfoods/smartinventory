// Flow v2 (R2, FR2-1.1–1.4): a lot counts whole fish and is split into
// weight-class groups. These helpers parse the form rows before the RPC call;
// fn2_create_lot / fn2_set_lot_groups / fn2_receive_lot re-check everything.

export type GroupDraft = { weight_class_id: string; pcs: string; kg: string };
export type GroupInput = { weight_class_id: string; pcs: number; kg: number };

export type ReceiveDraft = { lot_group_id: string; pcs: string; kg: string };
export type ReceiveInput = { lot_group_id: string; pcs: number; kg: number };

export type GroupError =
  | 'none'        // no group at all
  | 'class'       // a row without a weight class
  | 'duplicate'   // the same class twice
  | 'pcs'         // pieces not a whole number > 0
  | 'kg'          // kg not > 0
  | 'sum';        // pieces do not add up to the lot

export type ReceiveError =
  | 'pcs'         // pieces not a whole number ≥ 0
  | 'kg'          // kg negative or not a number
  | 'pair'        // pieces and kg must both be zero or both be more than zero
  | 'empty';      // nothing received at all

const INT_RE = /^\d+$/;
const KG_RE  = /^\d+(\.\d{1,3})?$/;

export function emptyGroup(): GroupDraft {
  return { weight_class_id: '', pcs: '', kg: '' };
}

/** Whole pieces > 0, or null. */
export function parsePcs(s: string): number | null {
  const t = s.trim();
  if (!INT_RE.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

const parseKg = (s: string): number | null => {
  const t = s.trim();
  return KG_RE.test(t) ? Number(t) : null;
};

/** Σ of the rows that parse; blank or bad rows count as 0. */
export function groupTotals(rows: { pcs: string; kg: string }[]): { pcs: number; kg: number } {
  return rows.reduce((t, r) => ({
    pcs: t.pcs + (INT_RE.test(r.pcs.trim()) ? Number(r.pcs) : 0),
    kg:  t.kg  + (parseKg(r.kg) ?? 0),
  }), { pcs: 0, kg: 0 });
}

/**
 * BR2-01: every group names a distinct class, whole pieces > 0, kg > 0, and
 * the pieces add up to the lot's total.
 */
export function parseGroups(rows: GroupDraft[], totalPcs: number): { groups: GroupInput[] } | { error: GroupError } {
  if (rows.length === 0) return { error: 'none' };
  const seen = new Set<string>();
  const groups: GroupInput[] = [];
  for (const r of rows) {
    if (!r.weight_class_id) return { error: 'class' };
    if (seen.has(r.weight_class_id)) return { error: 'duplicate' };
    seen.add(r.weight_class_id);
    const pcs = parsePcs(r.pcs);
    if (pcs === null) return { error: 'pcs' };
    const kg = parseKg(r.kg);
    if (kg === null || kg <= 0) return { error: 'kg' };
    groups.push({ weight_class_id: r.weight_class_id, pcs, kg });
  }
  if (groups.reduce((s, g) => s + g.pcs, 0) !== totalPcs) return { error: 'sum' };
  return { groups };
}

/**
 * FR2-1.4: one entry per group, pieces ≥ 0, kg ≥ 0, a group either arrived
 * (both > 0) or did not (both 0), and something arrived overall.
 */
export function parseReceive(rows: ReceiveDraft[]): { groups: ReceiveInput[] } | { error: ReceiveError } {
  const groups: ReceiveInput[] = [];
  for (const r of rows) {
    const pt = r.pcs.trim();
    if (!INT_RE.test(pt)) return { error: 'pcs' };
    const kg = parseKg(r.kg);
    if (kg === null) return { error: 'kg' };
    const pcs = Number(pt);
    if ((pcs === 0) !== (kg === 0)) return { error: 'pair' };
    groups.push({ lot_group_id: r.lot_group_id, pcs, kg });
  }
  if (groups.reduce((s, g) => s + g.kg, 0) <= 0) return { error: 'empty' };
  return { groups };
}

/** BR2-02: cost per kg = total cost ÷ kg received, 4 places as stored. */
export function costPerKg(totalCost: number, receivedKg: number): number | null {
  if (!(receivedKg > 0)) return null;
  return Math.round((totalCost / receivedKg) * 10_000) / 10_000;
}

/** Average kg per piece, or null when there is no piece. */
export function avgKg(kg: number, pcs: number): number | null {
  return pcs > 0 ? Math.round((kg / pcs) * 1000) / 1000 : null;
}

/** Whether an average weight sits outside the class range [min, max). */
export function outsideClass(avg: number | null, min: number, max: number): boolean {
  return avg !== null && (avg < min || avg >= max);
}
