import { describe, expect, it } from 'vitest';
import { boxLabels, ITEMS_PER_LABEL, type LabelOrder } from './boxLabel';

const o = (po_id: string, over: Partial<LabelOrder> = {}): LabelOrder =>
  ({ po_id, delivery_date: '2026-12-28', customer_name: 'ก', site_name: 'หน้าร้าน', pcs: 2, ...over });

describe('boxLabels', () => {
  it('makes one label per shop and delivery date, in the order given', () => {
    const r = boxLabels([o('1'), o('2', { customer_name: 'ข' }), o('3', { pcs: 5 }), o('4', { delivery_date: '2026-12-29' })], () => undefined);
    expect(r.map(l => [l.items.map(i => i.po_id).join(''), l.pcs, l.sheet, l.of])).toEqual([['13', 7, 1, 1], ['2', 2, 1, 1], ['4', 2, 1, 1]]);
  });
  it('keeps two shops of the same name apart by their id', () => {
    expect(boxLabels([o('1'), o('2')], id => `site-${id}`)).toHaveLength(2);
  });
  it('goes on to another sheet, with the total of the delivery on each', () => {
    const r = boxLabels(Array.from({ length: ITEMS_PER_LABEL + 1 }, (_, i) => o(String(i))), () => 's');
    expect(r.map(l => [l.items.length, l.sheet, l.of, l.pcs])).toEqual([[ITEMS_PER_LABEL, 1, 2, 14], [1, 2, 2, 14]]);
    expect(new Set(r.map(l => l.key)).size).toBe(2);
  });
});
