// Flow v2 pricing helpers. Since v73 one price is set per species and weight
// class (fn2_set_species_price re-checks everything) and copied to each lot as
// a round; PriceRound is that per-lot copy.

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

const PRICE_RE = /^\d+(\.\d{1,2})?$/;

/** Baht per kg: a number ≥ 0 with at most two decimals, or null. */
export function parsePrice(s: string): number | null {
  const t = s.trim();
  return PRICE_RE.test(t) ? Number(t) : null;
}

/** Margin over cost, in percent of cost; null without a usable cost. */
export function marginPct(price: number | null, cost: number | null): number | null {
  if (price === null || cost === null || !(cost > 0)) return null;
  return Math.round(((price - cost) / cost) * 1000) / 10;
}

/** Change from an earlier price: baht/kg and percent of it (null when it was 0). */
export function priceChange(price: number | null, from: number | null): { baht: number; pct: number | null } | null {
  if (price === null || from === null) return null;
  return {
    baht: Math.round((price - from) * 100) / 100,
    pct:  from > 0 ? Math.round(((price - from) / from) * 1000) / 10 : null,
  };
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
