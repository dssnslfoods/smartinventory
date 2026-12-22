import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import type { PriceRound } from '@/lib/fishPriceRounds';
import { bySize, type SellableLotRow, type SellableSize } from '@/lib/fishSellableSizes';
import { usePriceBroadcast } from '@/hooks/useFishPricing';

// ── Fish MRP flow v2, R3: price rounds per weight-class group (migration_v58) ─
//
// fish_price_rounds carries cost (cost_per_kg_snapshot), so only purchase,
// ho_sales, executive and admin can read it (RLS). sales reads the current
// price through v2_sellable_groups, which has no cost. Since v73 a price is set
// per species and weight class, and the database copies it to every lot. Keys sit under ['fish','pricing'] so the price broadcast of v28
// (which v58 also sends) refetches them.

export type { SellableSize };

/** A price round of one species and weight class (fish_species_prices, v73). */
export interface SpeciesPrice {
  id:              string;
  company_id:      string;
  species_id:      string;
  weight_class_id: string;
  round_no:        number;
  price_per_kg:    number;
  note:            string | null;
  set_by:          string | null;
  set_at:          string;
  superseded_at:   string | null;
  species:         string;
  weight_class:    string;
}

export interface PriceRoundRow extends PriceRound {
  /** the species-and-size round this copy came from (v73) */
  species_price_id: string | null;
  weight_class_id:  string | null;
  lot_id:       string | null;
  lot_no:       string | null;
  species:      string | null;
  weight_class: string | null;
}

const KEY = ['fish', 'pricing', 'v2'] as const;

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function normaliseRound(raw: Record<string, unknown>): PriceRoundRow {
  const g = raw.lot_group as Record<string, unknown> | null | undefined;
  const lot = g?.lot as Record<string, unknown> | null | undefined;
  const sp = lot?.species as Record<string, unknown> | null | undefined;
  const wc = g?.weight_class as Record<string, unknown> | null | undefined;
  const { lot_group: _drop, ...rest } = raw;
  void _drop;
  return {
    ...(rest as unknown as PriceRound),
    round_no:               numOrNull(raw.round_no),
    requested_price_per_kg: numOrNull(raw.requested_price_per_kg),
    cost_per_kg_snapshot:   num(raw.cost_per_kg_snapshot),
    approved_price_per_kg:  numOrNull(raw.approved_price_per_kg),
    species_price_id: (raw.species_price_id as string | null) ?? null,
    weight_class_id:  (g?.weight_class_id as string | undefined) ?? null,
    lot_id:       (g?.lot_id as string | undefined) ?? null,
    lot_no:       (lot?.lot_no as string | undefined) ?? null,
    species:      (sp?.name_th as string | undefined) ?? null,
    weight_class: (wc?.name as string | undefined) ?? null,
  };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

/** Every round of the company, newest first (FR2-2.5 history included). */
export function usePriceRounds() {
  return useQuery({
    queryKey: [...KEY, 'rounds'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_price_rounds')
        .select('id, company_id, lot_group_id, round_no, source, status, requested_by, requested_price_per_kg, '
              + 'cost_per_kg_snapshot, approved_price_per_kg, decided_by, decided_at, reject_reason, decision_note, created_at, species_price_id, '
              + 'lot_group:fish_lot_groups(lot_id, weight_class_id, lot:auction_lots(lot_no, species:fish_species(name_th)), '
              + 'weight_class:fish_weight_classes(name))')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data.map(r => normaliseRound(r as unknown as Record<string, unknown>));
    },
  });
}

export interface GroupCost {
  /** v66 lots only: cost per piece of the group, set at receipt. */
  pcs: number | null;
  /** BR2-02: what a price/kg is compared with — cost per kg (v71), or for a
   *  per-piece lot its cost per piece ÷ the middle of the class's range. */
  kg:  number | null;
}

/** Cost of each received v2 group, by lot_group_id (cost roles only, RLS). */
export function useV2GroupCosts() {
  return useQuery({
    queryKey: [...KEY, 'group-costs'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_lot_groups')
        .select('id, cost_per_kg, cost_per_pcs, weight_class:fish_weight_classes(min_kg, max_kg)')
        .or('cost_per_kg.not.is.null,cost_per_pcs.not.is.null')
        .order('id')
        .range(from, to));
      return new Map(data.map(r => {
        const x = r as { id: string; cost_per_kg: unknown; cost_per_pcs: unknown; weight_class: { min_kg: unknown; max_kg: unknown } | null };
        const pcs = numOrNull(x.cost_per_pcs);
        const mid = x.weight_class ? (num(x.weight_class.min_kg) + num(x.weight_class.max_kg)) / 2 : 0;
        const kg = numOrNull(x.cost_per_kg)
          ?? (pcs !== null && mid > 0 ? Math.round((pcs / mid) * 10_000) / 10_000 : null);
        return [x.id, { pcs, kg } satisfies GroupCost] as const;
      }));
    },
  });
}

/** Every price round of every species and class, newest first (cost roles only, RLS). */
export function useSpeciesPrices() {
  return useQuery({
    queryKey: [...KEY, 'species-prices'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_species_prices')
        .select('id, company_id, species_id, weight_class_id, round_no, price_per_kg, note, set_by, set_at, superseded_at, '
              + 'species:fish_species(name_th), weight_class:fish_weight_classes(name)')
        .order('set_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data.map(raw => {
        const r = raw as unknown as Omit<SpeciesPrice, 'species' | 'weight_class'>
          & { species: { name_th: string } | null; weight_class: { name: string } | null };
        return {
          ...r, round_no: num(r.round_no), price_per_kg: num(r.price_per_kg),
          species: r.species?.name_th ?? '–', weight_class: r.weight_class?.name ?? '–',
        } satisfies SpeciesPrice;
      });
    },
  });
}

/**
 * What sales may offer: one row per species and weight class with pieces
 * available, cost-free. Live through the price broadcast, polled every 30 s
 * (or pollMs: the live booking board asks for 10 s) and on focus as a fallback.
 */
export function useSellableSizes(pollMs = 30_000) {
  usePriceBroadcast();
  return useQuery({
    queryKey: [...KEY, 'sellable'],
    refetchInterval: pollMs,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v2_sellable_groups')
        .select('*')
        .order('received_at', { ascending: true })
        .order('lot_group_id')
        .range(from, to));
      return bySize(data.map(raw => {
        const r = raw as unknown as SellableLotRow;
        return {
          ...r,
          min_kg: num(r.min_kg), max_kg: num(r.max_kg), class_sort: num(r.class_sort),
          available_pcs: num(r.available_pcs), on_hand_kg: num(r.on_hand_kg), avg_kg: numOrNull(r.avg_kg),
          price_per_kg: num(r.price_per_kg),
        };
      }));
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function usePriceV2Mutation<TVars>(fn: (vars: TVars) => Promise<void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });
      qc.invalidateQueries({ queryKey: ['fish', 'notifications'] });
      qc.invalidateQueries({ queryKey: ['fish', 'workflow'] });
    },
  });
}

/** v73 — purchase / admin; the class's one price, effective at once. */
export function useSetSpeciesPrice() {
  return usePriceV2Mutation(async (v: { weightClassId: string; price: number; note: string }) => {
    const { error } = await supabase.rpc('fn2_set_species_price', {
      p_weight_class_id: v.weightClassId, p_price_per_kg: v.price, p_note: v.note.trim() || null,
    });
    if (error) throw error;
  });
}
