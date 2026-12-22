import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import type { GroupInput, ReceiveInput } from '@/lib/fishLotGroups';

// ── Fish MRP flow v2, R2/R10: lots split into weight-class groups (v57, v66) ─
//
// Lots stay in auction_lots (total_pcs set marks a v2 lot); groups live in
// fish_lot_groups; the pool per group comes from v2_pool_balance. Every write
// is an fn2_* RPC. Queries share the ['fish','lots'] prefix with the v1 hooks
// so one invalidation refreshes both.

export interface LotGroup {
  id:              string;
  lot_id:          string;
  weight_class_id: string;
  auctioned_pcs:   number;
  auctioned_kg:    number;
  received_pcs:    number | null;
  received_kg:     number | null;
  /** v71: baht per kg at the auction, and cost per kg set at receipt. */
  price_per_kg:    number | null;
  cost_per_kg:     number | null;
  /** v66: the same per piece, on lots bought by the piece. */
  price_per_pcs:   number | null;
  cost_per_pcs:    number | null;
  weight_class?:   { name: string; min_kg: number; max_kg: number; sort_order: number } | null;
}

export interface PoolGroupBalance {
  lot_group_id:    string;
  company_id:      string;
  lot_id:          string;
  lot_no:          string;
  auction_date:    string;
  received_at:     string | null;
  species_id:      string;
  species:         string;
  weight_class_id: string;
  weight_class:    string;
  min_kg:          number;
  max_kg:          number;
  class_sort:      number;
  on_hand_pcs:     number;
  held_pcs:        number;
  available_pcs:   number;
  on_hand_kg:      number;
  avg_kg:          number | null;
}

export interface LotV2Input {
  auction_date: string;
  species_id:   string;
  source_name:  string;
  other_cost:   number;
  note:         string;
}

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

const KEY = ['fish', 'lots'] as const;

function normaliseGroup(r: Record<string, unknown>): LotGroup {
  const wc = r.weight_class as Record<string, unknown> | null | undefined;
  return {
    ...(r as unknown as LotGroup),
    auctioned_pcs: num(r.auctioned_pcs),
    auctioned_kg:  num(r.auctioned_kg),
    received_pcs:  numOrNull(r.received_pcs),
    received_kg:   numOrNull(r.received_kg),
    price_per_kg:  numOrNull(r.price_per_kg),
    cost_per_kg:   numOrNull(r.cost_per_kg),
    price_per_pcs: numOrNull(r.price_per_pcs),
    cost_per_pcs:  numOrNull(r.cost_per_pcs),
    weight_class:  wc ? {
      name: String(wc.name), min_kg: num(wc.min_kg), max_kg: num(wc.max_kg), sort_order: num(wc.sort_order),
    } : null,
  };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

export function useLotGroups(lotId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'groups', lotId],
    enabled: !!lotId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_lot_groups')
        .select('id, lot_id, weight_class_id, auctioned_pcs, auctioned_kg, received_pcs, received_kg, price_per_kg, cost_per_kg, price_per_pcs, cost_per_pcs, '
              + 'weight_class:fish_weight_classes(name, min_kg, max_kg, sort_order)')
        .eq('lot_id', lotId!);
      if (error) throw error;
      return (data ?? [])
        .map(r => normaliseGroup(r as unknown as Record<string, unknown>))
        .sort((a, b) => (a.weight_class?.min_kg ?? 0) - (b.weight_class?.min_kg ?? 0));
    },
  });
}

export function usePoolGroupBalance() {
  return useQuery({
    queryKey: [...KEY, 'pool-v2'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v2_pool_balance')
        .select('*')
        .order('received_at', { ascending: true })
        .order('lot_group_id')
        .range(from, to));
      return data.map(raw => {
        const r = raw as Record<string, unknown>;
        return {
          ...(r as unknown as PoolGroupBalance),
          min_kg: num(r.min_kg), max_kg: num(r.max_kg), class_sort: num(r.class_sort),
          on_hand_pcs: num(r.on_hand_pcs), held_pcs: num(r.held_pcs), available_pcs: num(r.available_pcs),
          on_hand_kg: num(r.on_hand_kg), avg_kg: numOrNull(r.avg_kg),
        };
      });
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useLotMutation<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); },
  });
}

/** FR2-1.1 + 1.2 — returns the new lot's id. */
export function useCreateLotV2() {
  return useLotMutation(async ({ input, groups }: { input: LotV2Input; groups: GroupInput[] }) => {
    const { data, error } = await supabase.rpc('fn2_create_lot', {
      p_auction_date: input.auction_date,
      p_species_id:   input.species_id,
      p_source_name:  input.source_name,
      p_other_cost:   input.other_cost,
      p_note:         input.note,
      p_groups:       groups,
    });
    if (error) throw error;
    return (data as { id: string }).id;
  });
}

/** FR2-1.2 — header and groups together, while AUCTIONED. */
export function useUpdateLotV2() {
  return useLotMutation(async ({ id, input, groups }: { id: string; input: LotV2Input; groups: GroupInput[] }) => {
    const { error } = await supabase.rpc('fn2_update_lot', {
      p_lot_id:       id,
      p_auction_date: input.auction_date,
      p_source_name:  input.source_name,
      p_other_cost:   input.other_cost,
      p_note:         input.note,
      p_groups:       groups,
    });
    if (error) throw error;
  });
}

/** FR2-1.4 */
export function useReceiveLotV2() {
  return useLotMutation(async ({ id, groups }: { id: string; groups: ReceiveInput[] }) => {
    const { error } = await supabase.rpc('fn2_receive_lot', { p_lot_id: id, p_groups: groups });
    if (error) throw error;
  });
}

export function useCancelLotV2() {
  return useLotMutation(async ({ id, reason }: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn2_cancel_lot', { p_lot_id: id, p_reason: reason });
    if (error) throw error;
  });
}

/**
 * FR2-1.6 (v67): pieces each group's adjustments took out, net of give-backs —
 * the most a give-back may return. Reads every ADJUST row of the lot (paged),
 * not the ledger list on screen, which may be cut at the response cap.
 */
export function useAdjustedOut(lotId: string | undefined) {
  return useQuery({
    queryKey: ['fish', 'lots', 'adjusted-out', lotId],
    enabled: !!lotId,
    queryFn: async () => {
      const rows = await fetchAllRows<{ lot_group_id: string | null; qty_pcs: number | null }>((from, to) => supabase
        .from('pool_ledger')
        .select('lot_group_id, qty_pcs')
        .eq('lot_id', lotId!)
        .eq('movement', 'ADJUST')
        .order('id', { ascending: true })
        .range(from, to));
      const out = new Map<string, number>();
      for (const r of rows) {
        if (r.lot_group_id) out.set(r.lot_group_id, (out.get(r.lot_group_id) ?? 0) - Number(r.qty_pcs ?? 0));
      }
      return out;
    },
  });
}

/** FR2-1.6 (v67) — admin only; signed pieces on one group, with a reason. */
export function useAdjustPoolV2() {
  return useLotMutation(async ({ groupId, pcs, reason }: { groupId: string; pcs: number; reason: string }) => {
    const { error } = await supabase.rpc('fn2_adjust_pool', {
      p_lot_group_id: groupId, p_pcs: pcs, p_reason: reason,
    });
    if (error) throw error;
  });
}
