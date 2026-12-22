// Flow v2 (v73): a booking of one species and size may hold a line per lot
// (oldest lot first). Sales see them as one item.

export interface SizedLine {
  line_id:      string;
  species:      string;
  weight_class: string;
  price_per_kg: number;
  /** v74 — null on a booking made before it */
  sale_price_per_kg: number | null;
  pcs:          number;
  released_pcs: number;
  open_pcs:     number;
  in_so_pcs:    number;
  free_pcs:     number;
  est_amount:   number | null;
  release_note: string | null;
}

export interface BookingSize {
  key:          string;
  line_ids:     string[];
  species:      string;
  weight_class: string;
  price_per_kg: number;
  sale_price_per_kg: number | null;
  pcs:          number;
  released_pcs: number;
  open_pcs:     number;
  in_so_pcs:    number;
  free_pcs:     number;
  est_amount:   number | null;
  release_notes: string[];
}

export function bookingSizes(lines: readonly SizedLine[]): BookingSize[] {
  const m = new Map<string, BookingSize>();
  for (const l of lines) {
    const key = `${l.species}|${l.weight_class}|${l.price_per_kg}|${l.sale_price_per_kg ?? ''}`;
    const s = m.get(key) ?? {
      key, line_ids: [], species: l.species, weight_class: l.weight_class, price_per_kg: l.price_per_kg,
      sale_price_per_kg: l.sale_price_per_kg,
      pcs: 0, released_pcs: 0, open_pcs: 0, in_so_pcs: 0, free_pcs: 0, est_amount: 0, release_notes: [],
    };
    s.line_ids.push(l.line_id);
    s.pcs += l.pcs;
    s.released_pcs += l.released_pcs;
    s.open_pcs += l.open_pcs;
    s.in_so_pcs += l.in_so_pcs;
    s.free_pcs += l.free_pcs;
    s.est_amount = s.est_amount === null || l.est_amount === null
      ? null : Math.round((s.est_amount + l.est_amount) * 100) / 100;
    if (l.release_note && !s.release_notes.includes(l.release_note)) s.release_notes.push(l.release_note);
    m.set(key, s);
  }
  return [...m.values()];
}

export interface PlanRow { delivery_date: string; site_id: string; pcs: number; site: { name: string } | null }

/** One plan from the plans of several lines: a row per date and site. */
export function mergePlans<T extends PlanRow>(rows: readonly T[]): T[] {
  const m = new Map<string, T>();
  for (const r of rows) {
    const key = `${r.delivery_date}|${r.site_id}`;
    const have = m.get(key);
    m.set(key, have ? { ...have, pcs: have.pcs + r.pcs } : { ...r });
  }
  return [...m.values()].sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.site_id.localeCompare(b.site_id));
}
