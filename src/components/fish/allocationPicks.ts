import type { AllocationRow } from '@/hooks/useFishAllocations';

// FR-4.2 / BR-07 — the state behind the allocation picker, kept out of the
// component file so fast refresh still works there. Quantities are held as
// typed text: the check runs on the text (up to 3 decimals) and in grams, so
// 1.001 is not lost to floating point. migration_v45 lets a line take part of
// an allocation, and v48 hands the rest back to the pool at once.

export type PickOption = { a: AllocationRow; free: number };
export type PickState = {
  picked: Record<string, boolean>;
  qty:    Record<string, string>;
  /** v51 — processing method id per option; missing or '' means none. */
  proc?:  Record<string, string>;
};

/** Lot, then booking number — a stable order the user can scan. */
export function sortOptions(options: PickOption[]): PickOption[] {
  return [...options].sort((x, y) =>
    x.a.lot_no.localeCompare(y.a.lot_no) || x.a.allocation_no.localeCompare(y.a.allocation_no));
}

/** Every priced option ticked, each preset to all it has free. */
export function initialPicks(options: PickOption[]): PickState {
  return {
    picked: Object.fromEntries(options.map(o => [o.a.id, o.a.approved_price_per_kg !== null])),
    qty:    Object.fromEntries(options.map(o => [o.a.id, String(o.free)])),
  };
}

/**
 * The picks for exactly the options on offer: what the user already typed is
 * kept, an option they have not touched comes in at its default, and one that
 * is gone (sold, or another customer's now) drops out.
 */
export function syncPicks(state: PickState, options: PickOption[]): PickState {
  const fresh = initialPicks(options);
  return {
    picked: Object.fromEntries(options.map(o => [o.a.id, state.picked[o.a.id] ?? fresh.picked[o.a.id]])),
    qty:    Object.fromEntries(options.map(o => [o.a.id, state.qty[o.a.id] ?? fresh.qty[o.a.id]])),
    proc:   Object.fromEntries(options.map(o => [o.a.id, state.proc?.[o.a.id] ?? ''])),
  };
}

export function qtyOk(o: PickOption, state: PickState): boolean {
  const text = (state.qty[o.a.id] ?? '').trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text)) return false;
  const g = Math.round(Number(text) * 1000);
  return g > 0 && g <= Math.round(o.free * 1000);
}

export type PickTotals = {
  /** Ticked options, in list order. */
  chosen: PickOption[];
  /** Ticked options whose typed quantity is valid. */
  lines:  { a: AllocationRow; qty: number; proc: string | null }[];
  allOk:  boolean;
  kg:     number;
  amount: number;
  /** Weighted average sale price per kg over the ticked lots, 0 when none. */
  avg:    number;
};

export function pickTotals(options: PickOption[], state: PickState): PickTotals {
  const chosen = options.filter(o => state.picked[o.a.id]);
  const valid = chosen.filter(o => qtyOk(o, state));
  const lines = valid.map(o => ({
    a: o.a, qty: Number((state.qty[o.a.id] ?? '').trim()), proc: state.proc?.[o.a.id] || null,
  }));
  const kg = lines.reduce((n, l) => n + l.qty, 0);
  const amount = lines.reduce((n, l) => n + l.qty * (l.a.approved_price_per_kg ?? 0), 0);
  return {
    chosen,
    lines,
    allOk: chosen.length > 0 && valid.length === chosen.length,
    kg,
    amount,
    avg: kg > 0 ? amount / kg : 0,
  };
}
