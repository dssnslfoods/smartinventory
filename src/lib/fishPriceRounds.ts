// Flow v2 (R3, FR2-2.1–2.5): a weight-class group is priced in rounds. These
// helpers shape the rounds for the pricing page; fn2_request_price,
// fn2_decide_price and fn2_set_group_price re-check everything.

export type RoundStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';

export interface PriceRound {
  id:                     string;
  company_id:             string;
  lot_group_id:           string;
  round_no:               number | null;
  source:                 'REQUEST' | 'DIRECT';
  status:                 RoundStatus;
  requested_by:           string | null;
  requested_price_per_kg: number | null;
  cost_per_kg_snapshot:   number;
  approved_price_per_kg:  number | null;
  decided_by:             string | null;
  decided_at:             string | null;
  reject_reason:          string | null;
  decision_note:          string | null;
  created_at:             string;
}

export interface GroupPriceState<T extends PriceRound = PriceRound> {
  /** the APPROVED round, if any */
  current: T | null;
  /** the open request, if any */
  pending: T | null;
  /** every round of the group, oldest first */
  rounds:  T[];
}

const PRICE_RE = /^\d+(\.\d{1,2})?$/;

/** Baht per kg: a number ≥ 0 with at most two decimals, or null. */
export function parsePrice(s: string): number | null {
  const t = s.trim();
  return PRICE_RE.test(t) ? Number(t) : null;
}

/** BR2-03: one current price and one open request per group. */
export function roundsByGroup<T extends PriceRound>(rounds: readonly T[]): Map<string, GroupPriceState<T>> {
  const m = new Map<string, GroupPriceState<T>>();
  const sorted = [...rounds].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  for (const r of sorted) {
    const s: GroupPriceState<T> = m.get(r.lot_group_id) ?? { current: null, pending: null, rounds: [] };
    s.rounds.push(r);
    if (r.status === 'APPROVED') s.current = r;
    if (r.status === 'PENDING')  s.pending = r;
    m.set(r.lot_group_id, s);
  }
  return m;
}

/** Margin over cost, in percent of cost; null without a usable cost. */
export function marginPct(price: number | null, cost: number | null): number | null {
  if (price === null || cost === null || !(cost > 0)) return null;
  return Math.round(((price - cost) / cost) * 1000) / 10;
}

/** The pricing card's status: an open request first, then whether a price is in force. */
export type GroupCardStatus = 'pending' | 'noprice' | 'priced';

export function groupCardStatus(state: Pick<GroupPriceState, 'current' | 'pending'> | undefined): GroupCardStatus {
  if (state?.pending) return 'pending';
  return state?.current ? 'priced' : 'noprice';
}

/** Totals of the booking lines taken at one or more price rounds (cancelled bookings left out). */
export function bookingTotals(lines: readonly {
  booking_id: string; booking_status: string; pcs: number; released_pcs: number; open_pcs: number; in_so_pcs: number;
}[]): { bookings: number; pcs: number; released: number; inSo: number; open: number } {
  const live = lines.filter(l => l.booking_status !== 'CANCELLED');
  return {
    bookings: new Set(live.map(l => l.booking_id)).size,
    pcs:      live.reduce((s, l) => s + l.pcs, 0),
    released: live.reduce((s, l) => s + l.released_pcs, 0),
    inSo:     live.reduce((s, l) => s + l.in_so_pcs, 0),
    open:     live.reduce((s, l) => s + l.open_pcs, 0),
  };
}
