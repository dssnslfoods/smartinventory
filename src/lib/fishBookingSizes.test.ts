import { describe, expect, it } from 'vitest';
import { bookingSizes, mergePlans, type SizedLine } from './fishBookingSizes';

const line = (o: Partial<SizedLine>): SizedLine => ({
  line_id: 'a', species: 'แซลมอน', weight_class: '5–6 กก.', price_per_kg: 300, sale_price_per_kg: 310,
  pcs: 0, released_pcs: 0, open_pcs: 0, in_so_pcs: 0, free_pcs: 0, est_amount: 0, release_note: null, ...o,
});

describe('bookingSizes', () => {
  it('shows the lines of several lots as one item per size and price', () => {
    const out = bookingSizes([
      line({ pcs: 3, open_pcs: 3, free_pcs: 3, est_amount: 4950 }),
      line({ line_id: 'b', pcs: 1, open_pcs: 1, free_pcs: 1, est_amount: 1650 }),
      line({ line_id: 'c', weight_class: '4–5 กก.', pcs: 2 }),
    ]);
    expect(out.map(s => [s.weight_class, s.line_ids, s.pcs, s.free_pcs, s.est_amount])).toEqual([
      ['5–6 กก.', ['a', 'b'], 4, 4, 6600],
      ['4–5 กก.', ['c'], 2, 0, 0],
    ]);
  });
});

describe('mergePlans', () => {
  it('adds rows of the same date and site, earliest first', () => {
    const row = (delivery_date: string, site_id: string, pcs: number) => ({ delivery_date, site_id, pcs, site: null });
    expect(mergePlans([row('2026-12-24', 's', 1), row('2026-12-23', 's', 2), row('2026-12-24', 's', 1)])
      .map(r => [r.delivery_date, r.pcs])).toEqual([['2026-12-23', 2], ['2026-12-24', 2]]);
  });
});
