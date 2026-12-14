// Flow v2 live booking board (client only, no backend change).
//
// The board reads v2_sellable_groups, which every booking role may read and
// which carries no cost. It gives the pieces still free to book, the kg on
// hand and the kg per piece on hand; pieces on hand are kg ÷ kg-per-piece, and
// pieces already booked are on hand − free. Snapshots taken as the realtime
// stock_changed broadcast refetches the list are compared to tell what moved.

export interface BoardSource {
  lot_group_id:  string;
  lot_id:        string;
  lot_no:        string;
  species:       string;
  weight_class:  string;
  min_kg:        number;
  available_pcs: number;
  on_hand_kg:    number;
  avg_kg:        number | null;
  price_per_kg:  number;
  round_no:      number;
}

export type Heat = 'hot' | 'low' | 'normal';

export interface BoardRow extends BoardSource {
  on_hand_pcs: number;
  booked_pcs:  number;
  /** booked share of on hand, 0–100 */
  booked_pct:  number;
  heat:        Heat;
}

/** Pieces on hand from kg ÷ kg per piece; never below what is still free. */
export function onHandPcs(s: Pick<BoardSource, 'available_pcs' | 'on_hand_kg' | 'avg_kg'>): number {
  const est = s.avg_kg && s.avg_kg > 0 ? Math.round(s.on_hand_kg / s.avg_kg) : s.available_pcs;
  return Math.max(est, s.available_pcs);
}

/** Running low: at most 3 pieces, or at most a fifth of what is on hand. */
export function heatOf(available: number, onHand: number, bookedPct: number): Heat {
  if (available <= 3 || (onHand > 0 && available / onHand <= 0.2)) return 'low';
  return bookedPct >= 50 ? 'hot' : 'normal';
}

export function boardRow(s: BoardSource): BoardRow {
  const on_hand_pcs = onHandPcs(s);
  const booked_pcs = Math.max(on_hand_pcs - s.available_pcs, 0);
  const booked_pct = on_hand_pcs > 0 ? Math.round((booked_pcs / on_hand_pcs) * 100) : 0;
  return { ...s, on_hand_pcs, booked_pcs, booked_pct, heat: heatOf(s.available_pcs, on_hand_pcs, booked_pct) };
}

export interface BoardTotals { groups: number; onHand: number; booked: number; available: number; pct: number }

export function boardTotals(rows: readonly BoardRow[]): BoardTotals {
  const onHand = rows.reduce((s, r) => s + r.on_hand_pcs, 0);
  const booked = rows.reduce((s, r) => s + r.booked_pcs, 0);
  const available = rows.reduce((s, r) => s + r.available_pcs, 0);
  return { groups: rows.length, onHand, booked, available, pct: onHand > 0 ? Math.round((booked / onHand) * 100) : 0 };
}

export type BoardEventKind = 'booked' | 'released' | 'opened' | 'closed' | 'price';

export interface BoardEvent {
  id:      string;
  kind:    BoardEventKind;
  groupId: string;
  label:   string;
  /** pieces moved (booked / released), or the new price (price) */
  value:   number;
  at:      number;
}

const labelOf = (r: BoardSource) => `${r.species} ${r.weight_class} · ${r.lot_no}`;

/**
 * What moved between two snapshots. A group leaving the list was booked out
 * (or left the pool); one joining it was priced or got pieces back.
 */
export function diffBoard(prev: ReadonlyMap<string, BoardSource>, next: readonly BoardSource[], at: number): BoardEvent[] {
  const out: BoardEvent[] = [];
  const ev = (kind: BoardEventKind, r: BoardSource, value: number) =>
    out.push({ id: `${at}-${r.lot_group_id}-${kind}`, kind, groupId: r.lot_group_id, label: labelOf(r), value, at });
  const seen = new Set<string>();
  for (const r of next) {
    seen.add(r.lot_group_id);
    const p = prev.get(r.lot_group_id);
    if (!p) { ev('opened', r, r.available_pcs); continue; }
    const d = p.available_pcs - r.available_pcs;
    if (d > 0) ev('booked', r, d);
    if (d < 0) ev('released', r, -d);
    if (p.price_per_kg !== r.price_per_kg) ev('price', r, r.price_per_kg);
  }
  for (const [id, p] of prev) if (!seen.has(id)) ev('closed', p, p.available_pcs);
  return out;
}
