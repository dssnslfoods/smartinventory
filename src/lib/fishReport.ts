import type { PoolSummaryRow } from '@/hooks/useFishDashboard';

// Pure helpers for the executive dashboard (FR-7.1, FR-7.2).

export type RangePreset = 'day' | 'week' | 'month' | 'custom';
export interface DateRange { from: string; to: string }

/** Range containing `today` (YYYY-MM-DD). Weeks start on Monday. */
export function presetRange(preset: Exclude<RangePreset, 'custom'>, today: string): DateRange {
  const d = new Date(`${today}T00:00:00Z`);
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  if (preset === 'day') return { from: today, to: today };
  if (preset === 'week') {
    const monday = new Date(d);
    monday.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return { from: iso(monday), to: iso(sunday) };
  }
  return {
    from: iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))),
    to:   iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))),
  };
}

export interface SpeciesSummary {
  species_id: string; species: string; lots: number;
  on_hand: number; held: number; available: number; value: number; oldest: number;
}

/** FR-7.1 — pool rows totalled by species, largest value first. */
export function bySpecies(rows: PoolSummaryRow[]): SpeciesSummary[] {
  const m = new Map<string, SpeciesSummary>();
  for (const r of rows) {
    const s = m.get(r.species_id) ?? {
      species_id: r.species_id, species: r.species, lots: 0, on_hand: 0, held: 0, available: 0, value: 0, oldest: 0,
    };
    s.lots += 1;
    s.on_hand += r.on_hand_kg;
    s.held += r.held_kg;
    s.available += r.available_kg;
    s.value += r.stock_value;
    s.oldest = Math.max(s.oldest, r.age_days);
    m.set(r.species_id, s);
  }
  return [...m.values()].sort((a, b) => b.value - a.value);
}

/** Gross margin %, null when nothing was sold. */
export function marginPct(sales: number, profit: number): number | null {
  return sales > 0 ? (profit / sales) * 100 : null;
}
