// The detailed filter of the v2 production orders (cards and summary). Pure:
// the page keeps the filter, this file says which orders pass and what each
// picker still offers.

import { toIssue, type SummaryOrder } from './productionSummary';

export interface FilterOrder extends SummaryOrder {
  so_no:   string;
  tier3:   string | null;
  packing: string | null;
}

export const STAGES = ['UNWEIGHED', 'WEIGHING', 'WEIGHED', 'TO_ISSUE', 'ISSUED'] as const;
export type Stage = typeof STAGES[number];

/** Fields picked from a list: several values of one field mean "any of them". */
export const PICKS = ['tier1', 'tier2', 'tier3', 'customer', 'site', 'fish', 'lot', 'stage'] as const;
export type PickField = typeof PICKS[number];

export interface ProductionFilter extends Record<PickField, string[]> {
  q:        string;
  status:   string;   // 'OPEN' = not closed yet, '' = every status
  from:     string;
  to:       string;
  late:     boolean;
  priceMin: string;
  priceMax: string;
}

export const NO_FILTER: ProductionFilter = {
  q: '', status: 'OPEN', from: '', to: '', late: false, priceMin: '', priceMax: '',
  tier1: [], tier2: [], tier3: [], customer: [], site: [], fish: [], lot: [], stage: [],
};

/** A filter kept in the browser history, checked field by field. */
export function readFilter(saved: unknown): ProductionFilter {
  if (typeof saved !== 'object' || saved === null) return NO_FILTER;
  const from = saved as Record<string, unknown>;
  const out: Record<string, unknown> = { ...NO_FILTER };
  for (const [key, empty] of Object.entries(NO_FILTER)) {
    const v = from[key];
    if (Array.isArray(empty) ? Array.isArray(v) && v.every(x => typeof x === 'string') : typeof v === typeof empty) out[key] = v;
  }
  return out as unknown as ProductionFilter;
}

const isOpen = (o: FilterOrder) => o.status === 'PLANNED' || o.status === 'IN_PROGRESS';

export const inStatus = (o: FilterOrder, status: string) =>
  status === '' || (status === 'OPEN' ? isOpen(o) : o.status === status);

// A free-text option comes as "name: detail"; the picker offers the name.
const optionName = (tier: string | null) => (tier ?? '').split(': ')[0];

/** The order's values for a picker; '' stands for "not specified". */
function valuesOf(o: FilterOrder, field: PickField): string[] {
  switch (field) {
    case 'tier1': case 'tier2': case 'tier3': return [optionName(o[field])];
    case 'customer': return [o.customer_name];
    case 'site':     return [o.site_name];
    case 'fish':     return [`${o.species} ${o.weight_class}`];
    case 'lot':      return [o.lot_no];
    case 'stage': {
      const s: Stage[] = [o.weighed_pcs <= 0 ? 'UNWEIGHED' : o.weighed_pcs < o.pcs ? 'WEIGHING' : 'WEIGHED'];
      if (toIssue(o).pcs > 0) s.push('TO_ISSUE');
      if (o.issued_pcs >= o.pcs) s.push('ISSUED');
      return s;
    }
  }
}

/** A price typed by hand; empty, unfinished or negative = no limit. */
export function parseLimit(raw: string): number | null {
  const s = raw.trim().replace(/,/g, '');
  return /^\d+(\.\d*)?$/.test(s) ? Number(s) : null;
}

export interface FilterContext {
  today: string;
  /**
   * Selling price/kg by po_id. Left out where prices are not shown: the price
   * limits then do not apply. Prices not loaded are an empty map, so a limit
   * lets nothing through rather than everything.
   */
  prices?: ReadonlyMap<string, number>;
}

export interface FilterOption { value: string; count: number }

/**
 * The orders that pass, by delivery date then number, and each picker's
 * options with how many orders each would show given all the other filters.
 * A value already picked stays on offer even at 0.
 */
export function filterProduction<T extends FilterOrder>(
  orders: readonly T[], f: ProductionFilter, { today, prices }: FilterContext,
): { rows: T[]; options: Record<PickField, FilterOption[]> } {
  const needle = f.q.trim().toLowerCase();
  const min = prices ? parseLimit(f.priceMin) : null;
  const max = prices ? parseLimit(f.priceMax) : null;
  const passes = (o: T) => {
    if (!inStatus(o, f.status)) return false;
    if ((f.from && o.delivery_date < f.from) || (f.to && o.delivery_date > f.to)) return false;
    if (f.late && !(isOpen(o) && o.delivery_date < today)) return false;
    if (min !== null || max !== null) {
      const p = prices?.get(o.po_id);
      if (p === undefined || (min !== null && p < min) || (max !== null && p > max)) return false;
    }
    return !needle || [o.po_no, o.so_no, o.customer_name, o.site_name, o.lot_no, o.species, o.weight_class, o.tier1, o.tier2, o.tier3, o.packing]
      .some(t => t?.toLowerCase().includes(needle));
  };

  const counts = Object.fromEntries(PICKS.map(k => [k, new Map(f[k].map(v => [v, 0]))])) as Record<PickField, Map<string, number>>;
  const rows: T[] = [];
  for (const o of orders) {
    if (!passes(o)) continue;
    const values = PICKS.map(k => valuesOf(o, k));
    const missed = PICKS.filter((k, i) => f[k].length > 0 && !values[i].some(v => f[k].includes(v)));
    if (missed.length === 0) rows.push(o);
    // Counts for a picker leave out that picker's own choice only.
    PICKS.forEach((k, i) => {
      if (missed.every(m => m === k)) for (const v of values[i]) counts[k].set(v, (counts[k].get(v) ?? 0) + 1);
    });
  }
  rows.sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.po_no.localeCompare(b.po_no));

  const order = (k: PickField) => (a: FilterOption, b: FilterOption) =>
    k === 'stage' ? STAGES.indexOf(a.value as Stage) - STAGES.indexOf(b.value as Stage)
      : a.value === '' ? 1 : b.value === '' ? -1 : a.value.localeCompare(b.value, 'th', { numeric: true });
  const options = Object.fromEntries(PICKS.map(k =>
    [k, [...counts[k]].map(([value, count]) => ({ value, count })).sort(order(k))])) as Record<PickField, FilterOption[]>;
  return { rows, options };
}

export const hasPriceLimit = (f: ProductionFilter) => parseLimit(f.priceMin) !== null || parseLimit(f.priceMax) !== null;

/** A 'YYYY-MM-DD' some days later. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
