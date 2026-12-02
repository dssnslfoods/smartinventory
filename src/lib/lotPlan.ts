// Booking plan for a sales user (migration_v46): which sellable lots to book
// for a wanted quantity. The cheapest approved selling price goes first; at
// the same price the lot received first goes first, then by lot number. All
// arithmetic is in grams so 3-decimal kilograms never drift.

export interface PlanLot {
  lot_id:                string;
  lot_no:                string;
  species_id:            string;
  available_kg:          number;
  approved_price_per_kg: number;
  received_at:           string | null;
}

export interface PlanLine {
  lot_id: string;
  qty_kg: number;
}

export const toGrams = (kg: number): number => Math.round(kg * 1000);
export const fromGrams = (g: number): number => g / 1000;

/** The order lots are offered in. */
export function sortForBooking<T extends PlanLot>(lots: T[]): T[] {
  return [...lots].sort((a, b) =>
    a.approved_price_per_kg - b.approved_price_per_kg
    || (a.received_at ?? '').localeCompare(b.received_at ?? '')
    || a.lot_no.localeCompare(b.lot_no));
}

/** Fill `wantKg` from the cheapest lots of one species; lines in booking order. */
export function planBooking(lots: PlanLot[], speciesId: string, wantKg: number): PlanLine[] {
  let left = toGrams(wantKg);
  const out: PlanLine[] = [];
  if (!speciesId || !(left > 0)) return out;
  for (const lot of sortForBooking(lots.filter(l => l.species_id === speciesId))) {
    if (left <= 0) break;
    const take = Math.min(left, toGrams(lot.available_kg));
    if (take <= 0) continue;
    out.push({ lot_id: lot.lot_id, qty_kg: fromGrams(take) });
    left -= take;
  }
  return out;
}

/** A typed kilogram amount: up to 3 decimals and positive, else null. */
export function parseKg(text: string): number | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}
