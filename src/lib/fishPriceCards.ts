// Flow v2 pricing (v73): one card per species and weight class, gathering the
// pool's lots of that size, their cost and the size's price rounds.

export interface CardLot {
  lot_group_id:    string;
  lot_no:          string;
  species:         string;
  weight_class_id: string;
  weight_class:    string;
  min_kg:          number;
  on_hand_pcs:     number;
  available_pcs:   number;
  on_hand_kg:      number;
}

export interface CardRound {
  weight_class_id: string;
  round_no:        number;
  superseded_at:   string | null;
}

export interface PriceCard<L extends CardLot, R extends CardRound> {
  weight_class_id: string;
  species:         string;
  weight_class:    string;
  min_kg:          number;
  on_hand_pcs:     number;
  available_pcs:   number;
  on_hand_kg:      number;
  lots:            L[];
  /** average cost of the stock on hand: per kg weighted by kg; per piece only
   *  when every lot was bought by the piece */
  cost:            { pcs: number | null; kg: number | null };
  current:         R | null;
  /** newest first */
  rounds:          R[];
}

type Cost = { pcs: number | null; kg: number | null };

export function priceCards<L extends CardLot, R extends CardRound>(
  pool: readonly L[], rounds: readonly R[], costs: ReadonlyMap<string, Cost>,
): PriceCard<L, R>[] {
  const bySize = new Map<string, L[]>();
  for (const g of pool) {
    if (g.on_hand_pcs <= 0) continue;
    bySize.set(g.weight_class_id, [...(bySize.get(g.weight_class_id) ?? []), g]);
  }
  return [...bySize.entries()].map(([id, lots]) => {
    const avg = (k: 'pcs' | 'kg') => {
      const known = lots.filter(l => (costs.get(l.lot_group_id)?.[k] ?? null) !== null);
      // A lot bought by the kg (v71) has no cost per piece: an average over
      // only the other lots would pass for the whole size.
      if (k === 'pcs' && known.length < lots.length) return null;
      const by = (l: L) => (k === 'kg' ? l.on_hand_kg : l.on_hand_pcs);
      const n = known.reduce((s, l) => s + by(l), 0);
      if (n === 0) return null;
      const total = known.reduce((s, l) => s + costs.get(l.lot_group_id)![k]! * by(l), 0);
      return Math.round((total / n) * 10_000) / 10_000;
    };
    const own = rounds.filter(r => r.weight_class_id === id).sort((a, b) => b.round_no - a.round_no);
    const first = lots[0];
    return {
      weight_class_id: id, species: first.species, weight_class: first.weight_class, min_kg: first.min_kg,
      on_hand_pcs:   lots.reduce((s, l) => s + l.on_hand_pcs, 0),
      available_pcs: lots.reduce((s, l) => s + l.available_pcs, 0),
      on_hand_kg:    Math.round(lots.reduce((s, l) => s + l.on_hand_kg, 0) * 1000) / 1000,
      lots: [...lots].sort((a, b) => a.lot_no.localeCompare(b.lot_no)),
      cost: { pcs: avg('pcs'), kg: avg('kg') },
      current: own.find(r => r.superseded_at === null) ?? null,
      rounds: own,
    };
  });
}
