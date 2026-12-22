// Flow v2, R17 (migration_v73) — one selling price per species and weight
// class. v2_sellable_groups still has one row per lot and class; sales see one
// row per class, and fn2_book_species takes the pieces oldest lot first.

export interface SellableLotRow {
  species_id:        string;
  species:           string;
  weight_class_id:   string;
  weight_class:      string;
  min_kg:            number;
  max_kg:            number;
  class_sort:        number;
  available_pcs:     number;
  on_hand_kg:        number;
  avg_kg:            number | null;
  price_per_kg:      number;
  price_approved_at: string | null;
}

/** The same fields, over every lot of one weight class. */
export type SellableSize = SellableLotRow;

export function bySize(rows: readonly SellableLotRow[]): SellableSize[] {
  const m = new Map<string, { size: SellableSize; pcsOnHand: number; kgWithPcs: number }>();
  for (const r of rows) {
    const pcs = r.avg_kg && r.avg_kg > 0 ? r.on_hand_kg / r.avg_kg : 0;
    let a = m.get(r.weight_class_id);
    if (!a) {
      a = {
        size: {
          species_id: r.species_id, species: r.species,
          weight_class_id: r.weight_class_id, weight_class: r.weight_class,
          min_kg: r.min_kg, max_kg: r.max_kg, class_sort: r.class_sort,
          available_pcs: 0, on_hand_kg: 0, avg_kg: null,
          price_per_kg: r.price_per_kg, price_approved_at: r.price_approved_at,
        },
        pcsOnHand: 0, kgWithPcs: 0,
      };
      m.set(r.weight_class_id, a);
    }
    a.size.available_pcs += r.available_pcs;
    a.size.on_hand_kg = Math.round((a.size.on_hand_kg + r.on_hand_kg) * 1000) / 1000;
    a.pcsOnHand += pcs;
    if (pcs > 0) a.kgWithPcs += r.on_hand_kg;
    // Every lot carries the class's price; should one differ, the newest wins.
    if ((r.price_approved_at ?? '') > (a.size.price_approved_at ?? '')) {
      a.size.price_per_kg = r.price_per_kg;
      a.size.price_approved_at = r.price_approved_at;
    }
  }
  return [...m.values()]
    .map(a => ({ ...a.size, avg_kg: a.pcsOnHand > 0 ? Math.round((a.kgWithPcs / a.pcsOnHand) * 1000) / 1000 : null }))
    .sort((a, b) => a.species.localeCompare(b.species, 'th') || a.min_kg - b.min_kg);
}
