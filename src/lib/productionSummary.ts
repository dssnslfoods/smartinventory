// v70 — production orders summed up by delivery date, then by how the fish is
// cut, so one kind of work sits together.

export interface SummaryOrder {
  po_id:         string;
  po_no:         string;
  status:        string;
  delivery_date: string;
  customer_name: string;
  site_name:     string;
  tier1:         string | null;
  tier2:         string | null;
  lot_no:        string;
  species:       string;
  weight_class:  string;
  pcs:           number;
  printed_at:    string | null;
}

export interface CutGroup<T> { key: string; tier1: string | null; tier2: string | null; rows: T[]; pcs: number }
export interface DateGroup<T> { date: string; cuts: CutGroup<T>[]; orders: number; pcs: number }

const text = (a: string | null, b: string | null) =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'th');

export const isOpenOrder = (o: { status: string }) => o.status === 'PLANNED' || o.status === 'IN_PROGRESS';

/** Still waiting for its weigh sheet: open and not printed. */
export const toPrint = (o: SummaryOrder) => isOpenOrder(o) && !o.printed_at;

/** By date, then Tier 1, Tier 2, customer and shop. Empty from/to = open end. */
export function summariseByDate<T extends SummaryOrder>(orders: readonly T[], from = '', to = ''): DateGroup<T>[] {
  const rows = orders
    .filter(o => (!from || o.delivery_date >= from) && (!to || o.delivery_date <= to))
    .sort((a, b) =>
      a.delivery_date.localeCompare(b.delivery_date) || text(a.tier1, b.tier1) || text(a.tier2, b.tier2)
      || a.customer_name.localeCompare(b.customer_name, 'th') || a.site_name.localeCompare(b.site_name, 'th')
      || a.po_no.localeCompare(b.po_no));
  const out: DateGroup<T>[] = [];
  for (const o of rows) {
    let d = out[out.length - 1];
    if (d?.date !== o.delivery_date) out.push(d = { date: o.delivery_date, cuts: [], orders: 0, pcs: 0 });
    let c = d.cuts[d.cuts.length - 1];
    if (!c || c.tier1 !== o.tier1 || c.tier2 !== o.tier2) {
      d.cuts.push(c = { key: JSON.stringify([o.tier1, o.tier2]), tier1: o.tier1, tier2: o.tier2, rows: [], pcs: 0 });
    }
    c.rows.push(o); c.pcs += o.pcs;
    d.orders += 1; d.pcs += o.pcs;
  }
  return out;
}
