import { describe, expect, it } from 'vitest';
import { bySize, type SellableLotRow } from './fishSellableSizes';

const row = (o: Partial<SellableLotRow>): SellableLotRow => ({
  species_id: 's', species: 'แซลมอน', weight_class_id: 'c56', weight_class: '5–6 กก.',
  min_kg: 5, max_kg: 6, class_sort: 2, available_pcs: 0, on_hand_kg: 0, avg_kg: 5.5,
  price_per_kg: 300, price_approved_at: '2026-12-22T01:00:00Z', ...o,
});

describe('bySize', () => {
  it('adds the lots of a class into one row and keeps classes apart', () => {
    const out = bySize([
      row({ available_pcs: 240, on_hand_kg: 1375 }),
      row({ available_pcs: 100, on_hand_kg: 550 }),
      row({ weight_class_id: 'c45', weight_class: '4–5 กก.', min_kg: 4, available_pcs: 280, on_hand_kg: 1260, avg_kg: 4.5, price_per_kg: 306 }),
    ]);
    expect(out.map(s => [s.weight_class_id, s.available_pcs, s.on_hand_kg, s.avg_kg, s.price_per_kg])).toEqual([
      ['c45', 280, 1260, 4.5, 306],
      ['c56', 340, 1925, 5.5, 300],
    ]);
  });

  it('takes the newest price should two lots differ', () => {
    const [s] = bySize([
      row({ available_pcs: 1, price_per_kg: 310, price_approved_at: '2026-12-22T02:00:00Z' }),
      row({ available_pcs: 1, price_per_kg: 300 }),
    ]);
    expect(s.price_per_kg).toBe(310);
  });
});
