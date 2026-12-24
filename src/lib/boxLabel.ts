// Box labels for the customer's boxes: one A4 label per shop and delivery
// date, listing every production order that goes there that day. Pure.

/** Items one label holds; a longer list goes on to another sheet. */
export const ITEMS_PER_LABEL = 6;

export interface LabelOrder { po_id: string; delivery_date: string; customer_name: string; site_name: string; pcs: number }

export interface BoxLabel<T> {
  key:   string;
  /** the first order: customer, shop and date are the same on all of them */
  head:  T;
  items: T[];
  /** pieces of the whole delivery, not of this sheet alone */
  pcs:   number;
  /** sheet i of n of the same delivery */
  sheet: number;
  of:    number;
}

/** siteId tells two shops of the same name apart; without one the names do. */
export function boxLabels<T extends LabelOrder>(orders: readonly T[], siteId: (poId: string) => string | undefined): BoxLabel<T>[] {
  const groups = new Map<string, T[]>();
  for (const o of orders) {
    const key = JSON.stringify([o.delivery_date, siteId(o.po_id) ?? [o.customer_name, o.site_name]]);
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  return [...groups].flatMap(([key, rows]) => {
    const of = Math.ceil(rows.length / ITEMS_PER_LABEL);
    const pcs = rows.reduce((n, r) => n + r.pcs, 0);
    return Array.from({ length: of }, (_, i) => ({
      key: `${key}#${i}`, head: rows[0], pcs, sheet: i + 1, of,
      items: rows.slice(i * ITEMS_PER_LABEL, (i + 1) * ITEMS_PER_LABEL),
    }));
  });
}
