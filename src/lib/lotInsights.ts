// Pure figures behind the pool lot dashboard (FishPoolPage popup). No cost
// data on purpose: the pool page is cost-free, and production can open it.

import type { PoolBalance, PoolLedgerRow } from '@/hooks/useFishLots';
import type { AllocStatus, AllocationRow } from '@/hooks/useFishAllocations';

/** Below half a gram counts as nothing left (NUMERIC(12,3) rounding). */
export const DEPLETED_EPS = 0.0005;

export function isDepletedKg(kg: number | null | undefined): boolean {
  return kg !== null && kg !== undefined && kg <= DEPLETED_EPS;
}

export interface LotFlow {
  received: number;   // RECEIVE total
  consumed: number;   // CONSUME total, as a positive number
  adjusted: number;   // ADJUST total, signed
  onHand:   number;   // sum of the ledger
  /** Running balance after each ledger entry, oldest first. */
  timeline: { at: string; balance: number }[];
}

export function lotFlow(ledger: Pick<PoolLedgerRow, 'movement' | 'qty_kg' | 'created_at'>[]): LotFlow {
  const sorted = [...ledger].sort((a, b) => a.created_at.localeCompare(b.created_at));
  let received = 0, consumed = 0, adjusted = 0, balance = 0;
  const timeline: LotFlow['timeline'] = [];
  for (const e of sorted) {
    if (e.movement === 'RECEIVE') received += e.qty_kg;
    else if (e.movement === 'CONSUME') consumed += -e.qty_kg;
    else adjusted += e.qty_kg;
    balance += e.qty_kg;
    timeline.push({ at: e.created_at, balance });
  }
  return { received, consumed, adjusted, onHand: balance, timeline };
}

export interface AllocSummary {
  byStatus: { status: AllocStatus; count: number; kg: number }[];
  /** Active bookings (allocated, confirmed or consumed) per sales person, largest first. */
  bySales:  { name: string; kg: number; count: number }[];
  activeKg: number;
}

const STATUS_ORDER: AllocStatus[] = ['ALLOCATED', 'CONFIRMED', 'CONSUMED', 'EXPIRED', 'CANCELLED'];

export function allocSummary(
  rows: Pick<AllocationRow, 'status' | 'is_expired' | 'qty_kg' | 'sales_name' | 'sales_user_id'>[],
  unnamed: string,
): AllocSummary {
  const st = new Map<AllocStatus, { count: number; kg: number }>();
  const sales = new Map<string, { name: string; kg: number; count: number }>();
  let activeKg = 0;
  for (const a of rows) {
    // Same rule as effectiveStatus() in useFishAllocations: past expiry reads as EXPIRED.
    const s: AllocStatus = a.is_expired ? 'EXPIRED' : a.status;
    const cur = st.get(s) ?? { count: 0, kg: 0 };
    cur.count += 1; cur.kg += a.qty_kg;
    st.set(s, cur);
    if (s === 'ALLOCATED' || s === 'CONFIRMED' || s === 'CONSUMED') {
      activeKg += a.qty_kg;
      const p = sales.get(a.sales_user_id) ?? { name: a.sales_name ?? unnamed, kg: 0, count: 0 };
      p.kg += a.qty_kg; p.count += 1;
      sales.set(a.sales_user_id, p);
    }
  }
  return {
    byStatus: STATUS_ORDER.filter(s => st.has(s)).map(s => ({ status: s, ...st.get(s)! })),
    bySales: [...sales.values()].sort((a, b) => b.kg - a.kg),
    activeKg,
  };
}

/** Share of a whole, 0–100, safe for a zero whole. */
export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0;
}

export interface PoolRank {
  /** 1 = oldest among lots of the same species that still have fish to allocate. */
  ageRank:      number | null;
  rankedOf:     number;
  /** This lot's share of the species' available kg, 0–100. */
  speciesShare: number;
}

export function poolRank(lot: PoolBalance, all: PoolBalance[]): PoolRank {
  const peers = all.filter(r => r.species_id === lot.species_id && !isDepletedKg(r.available_kg));
  const speciesAvail = peers.reduce((t, r) => t + r.available_kg, 0);
  const ordered = [...peers].sort((a, b) =>
    (a.received_at ?? '').localeCompare(b.received_at ?? '') || a.lot_no.localeCompare(b.lot_no));
  const i = ordered.findIndex(r => r.lot_id === lot.lot_id);
  return {
    ageRank: i < 0 ? null : i + 1,
    rankedOf: ordered.length,
    speciesShare: isDepletedKg(lot.available_kg) ? 0 : pct(lot.available_kg, speciesAvail),
  };
}
