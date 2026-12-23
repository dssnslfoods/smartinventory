import type { FulfilmentRow, FulfilmentStage, PoolGroupRow } from '@/hooks/useFishDashboardV2';

// Pure helpers for the flow v2 executive dashboard (FR2-7.1, FR2-7.4).

export interface SpeciesPieces {
  species_id: string; species: string; groups: number;
  on_hand_pcs: number; held_pcs: number; available_pcs: number; value: number; oldest: number;
}

/** FR2-7.1 — group rows totalled by species, largest value first. */
export function bySpeciesV2(rows: PoolGroupRow[]): SpeciesPieces[] {
  const m = new Map<string, SpeciesPieces>();
  for (const r of rows) {
    const s = m.get(r.species_id) ?? {
      species_id: r.species_id, species: r.species, groups: 0,
      on_hand_pcs: 0, held_pcs: 0, available_pcs: 0, value: 0, oldest: 0,
    };
    s.groups += 1;
    s.on_hand_pcs += r.on_hand_pcs;
    s.held_pcs += r.held_pcs;
    s.available_pcs += r.available_pcs;
    s.value += r.stock_value ?? 0;
    s.oldest = Math.max(s.oldest, r.age_days);
    m.set(r.species_id, s);
  }
  return [...m.values()].sort((a, b) => b.value - a.value);
}

export const STAGES: FulfilmentStage[] = ['BOOKED', 'PRODUCTION', 'READY', 'SHIPPING', 'DELIVERED'];
/** v76 — the work ends with the printed weigh sheet; later stages show only where old deliveries fill them. */
export const MAIN_STAGES: readonly FulfilmentStage[] = ['BOOKED', 'PRODUCTION', 'READY'];

/** FR2-7.4 — schedules and pieces per stage; late ones that are still open, most late first. */
export function fulfilmentSummary(rows: FulfilmentRow[]) {
  const byStage = Object.fromEntries(STAGES.map(s => [s, { schedules: 0, pcs: 0 }])) as Record<FulfilmentStage, { schedules: number; pcs: number }>;
  for (const r of rows) {
    byStage[r.stage].schedules += 1;
    byStage[r.stage].pcs += r.pcs;
  }
  const open = rows.filter(r => r.stage !== 'DELIVERED' && r.stage !== 'READY');
  const late = open.filter(r => r.is_late).sort((a, b) => b.days_late - a.days_late || a.doc_no.localeCompare(b.doc_no));
  return { byStage, outstanding: open.length, outstandingPcs: open.reduce((n, r) => n + r.pcs, 0), late };
}
