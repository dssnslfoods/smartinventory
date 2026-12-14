// Flow v2 (R2, R10; FR2-1.1–1.4): a lot counts whole fish, split into
// weight-class groups, each bought at its own baht per piece. Nobody weighs the
// fish until production weighs each piece for a sales order, so a lot and its
// receipt are in pieces only. These helpers parse the form rows before the RPC
// call; fn2_create_lot / fn2_set_lot_groups / fn2_receive_lot re-check it all.

export type GroupDraft = { weight_class_id: string; pcs: string; price: string };
export type GroupInput = { weight_class_id: string; pcs: number; price_per_pcs: number };

export type ReceiveDraft = { lot_group_id: string; pcs: string };
export type ReceiveInput = { lot_group_id: string; pcs: number };

export type GroupError =
  | 'none'        // no group at all
  | 'class'       // a row without a weight class
  | 'duplicate'   // the same class twice
  | 'pcs'         // pieces not a whole number > 0
  | 'price';      // price per piece missing or negative

export type ReceiveError =
  | 'pcs'         // pieces not a whole number ≥ 0
  | 'empty';      // nothing received at all

const INT_RE   = /^\d+$/;
const MONEY_RE = /^\d+(\.\d{1,2})?$/;

export function emptyGroup(): GroupDraft {
  return { weight_class_id: '', pcs: '', price: '' };
}

/** Whole pieces > 0, or null. */
export function parsePcs(s: string): number | null {
  const t = s.trim();
  if (!INT_RE.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

const parseMoney = (s: string): number | null => {
  const t = s.trim();
  return MONEY_RE.test(t) ? Number(t) : null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Σ pieces and Σ pieces × baht/piece of the rows that parse; bad rows count as 0. */
export function groupTotals(rows: { pcs: string; price: string }[]): { pcs: number; purchase: number } {
  return rows.reduce((t, r) => {
    const pcs = INT_RE.test(r.pcs.trim()) ? Number(r.pcs) : 0;
    return { pcs: t.pcs + pcs, purchase: round2(t.purchase + pcs * (parseMoney(r.price) ?? 0)) };
  }, { pcs: 0, purchase: 0 });
}

/** BR2-01: every group names a distinct class, whole pieces > 0, baht/piece ≥ 0. */
export function parseGroups(rows: GroupDraft[]): { groups: GroupInput[] } | { error: GroupError } {
  if (rows.length === 0) return { error: 'none' };
  const seen = new Set<string>();
  const groups: GroupInput[] = [];
  for (const r of rows) {
    if (!r.weight_class_id) return { error: 'class' };
    if (seen.has(r.weight_class_id)) return { error: 'duplicate' };
    seen.add(r.weight_class_id);
    const pcs = parsePcs(r.pcs);
    if (pcs === null) return { error: 'pcs' };
    const price = parseMoney(r.price);
    if (price === null) return { error: 'price' };
    groups.push({ weight_class_id: r.weight_class_id, pcs, price_per_pcs: price });
  }
  return { groups };
}

/** FR2-1.4: one entry per group, whole pieces ≥ 0, and something arrived overall. */
export function parseReceive(rows: ReceiveDraft[]): { groups: ReceiveInput[] } | { error: ReceiveError } {
  const groups: ReceiveInput[] = [];
  for (const r of rows) {
    const t = r.pcs.trim();
    if (!INT_RE.test(t)) return { error: 'pcs' };
    groups.push({ lot_group_id: r.lot_group_id, pcs: Number(t) });
  }
  if (groups.reduce((s, g) => s + g.pcs, 0) <= 0) return { error: 'empty' };
  return { groups };
}

/**
 * BR2-02 (v66): cost per piece of each group, as fn2_receive_lot stores it —
 * the group's purchase ÷ its pieces received, plus an even share over every
 * piece received of the other costs and of the purchase of groups that
 * arrived empty. null for a group that arrived empty, or when nothing did.
 */
export function costPerPcs(
  groups: { auctioned_pcs: number; price_per_pcs: number; received_pcs: number }[],
  otherCost: number,
): (number | null)[] {
  const received = groups.reduce((s, g) => s + g.received_pcs, 0);
  if (!(received > 0)) return groups.map(() => null);
  const lost = groups.reduce((s, g) => s + (g.received_pcs === 0 ? g.auctioned_pcs * g.price_per_pcs : 0), 0);
  const spread = (otherCost + lost) / received;
  return groups.map(g => g.received_pcs > 0
    ? Math.round((g.auctioned_pcs * g.price_per_pcs / g.received_pcs + spread) * 10_000) / 10_000
    : null);
}

/** The kg a number of pieces may weigh, from the class range: [pcs × min, pcs × max]. */
export function kgRange(pcs: number, min: number, max: number): [number, number] {
  return [Math.round(pcs * min * 1000) / 1000, Math.round(pcs * max * 1000) / 1000];
}

/** Average kg per piece, or null when there is no piece. */
export function avgKg(kg: number, pcs: number): number | null {
  return pcs > 0 ? Math.round((kg / pcs) * 1000) / 1000 : null;
}

export type AdjustMode = 'out' | 'back';
export type AdjustError =
  | 'pcs'         // pieces not a whole number > 0
  | 'tooMany'     // more than the limit for the mode
  | 'reason';     // no reason given

/**
 * FR2-1.5 (v67): an admin adjustment of one group, as the signed pieces
 * fn2_adjust_pool takes. 'out' may take at most the group's free pieces
 * (on hand − held); 'back' may return at most what earlier adjustments took.
 * The RPC re-checks both limits under a lock.
 */
export function parseAdjust(
  mode: AdjustMode,
  pcsText: string,
  reason: string,
  limits: { available: number; takenOut: number },
): { pcs: number; reason: string } | { error: AdjustError } {
  const n = parsePcs(pcsText);
  if (n === null) return { error: 'pcs' };
  if (n > (mode === 'out' ? limits.available : limits.takenOut)) return { error: 'tooMany' };
  const r = reason.trim();
  if (!r) return { error: 'reason' };
  return { pcs: mode === 'out' ? -n : n, reason: r };
}
