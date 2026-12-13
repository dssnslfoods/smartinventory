import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';

// ── Fish MRP P2: Module 1.0 lots and the D2 pool (migration_v27) ─────────────
//
// Reads go to auction_lots / pool_ledger / v_pool_balance; RLS decides what
// comes back (production gets v_pool_balance only, sales gets nothing).
// Every write is an RPC — the API roles hold no write privilege on either table.

export type LotStatus = 'AUCTIONED' | 'IN_POOL' | 'CANCELLED';
export type PoolMovement = 'RECEIVE' | 'CONSUME' | 'ADJUST';

export interface AuctionLot {
  id:               string;
  company_id:       string;
  lot_no:           string;
  auction_date:     string;          // YYYY-MM-DD
  species_id:       string;
  source_name:      string | null;
  auctioned_qty_kg: number;
  unit_price:       number;
  other_cost:       number;
  total_cost:       number;
  received_qty_kg:  number | null;
  received_at:      string | null;
  cost_per_kg:      number | null;
  /** Flow v2 (v57): whole fish in the lot; set only on a v2 lot. */
  total_pcs?:       number | null;
  /** Flow v2 (v66): Σ pieces × baht/piece; other_cost then holds purchase + other costs. */
  purchase_cost?:   number | null;
  status:           LotStatus;
  note:             string | null;
  cancel_reason:    string | null;
  created_by:       string | null;
  created_at:       string;
  updated_at:       string;
  species?:         { code: string; name_th: string } | null;
}

export interface PoolBalance {
  lot_id:       string;
  company_id:   string;
  lot_no:       string;
  species_id:   string;
  species_code: string;
  species:      string;
  auction_date: string;
  on_hand_kg:   number;
  held_kg:      number;
  available_kg: number;
  received_at:  string | null;
}

export interface PoolLedgerRow {
  id:         number;
  company_id: string;
  lot_id:     string;
  movement:   PoolMovement;
  qty_kg:     number;
  ref_type:   string | null;
  ref_id:     string | null;
  note:       string | null;
  created_by: string | null;
  created_at: string;
}

export interface LotInput {
  auction_date:     string;
  species_id:       string;
  source_name:      string;
  auctioned_qty_kg: number;
  unit_price:       number;
  other_cost:       number;
  note:             string;
}

// PostgREST returns NUMERIC as a JSON number for these precisions, but coerce
// anyway so arithmetic in the UI never concatenates strings.
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function normaliseLot(r: Record<string, unknown>): AuctionLot {
  return {
    ...(r as unknown as AuctionLot),
    auctioned_qty_kg: num(r.auctioned_qty_kg),
    unit_price:       num(r.unit_price),
    other_cost:       num(r.other_cost),
    total_cost:       num(r.total_cost),
    received_qty_kg:  numOrNull(r.received_qty_kg),
    cost_per_kg:      numOrNull(r.cost_per_kg),
    purchase_cost:    numOrNull(r.purchase_cost),
  };
}

function normaliseBalance(r: Record<string, unknown>): PoolBalance {
  return {
    ...(r as unknown as PoolBalance),
    on_hand_kg:   num(r.on_hand_kg),
    held_kg:      num(r.held_kg),
    available_kg: num(r.available_kg),
  };
}

const KEY = ['fish', 'lots'] as const;

// ── Reads ─────────────────────────────────────────────────────────────────────

export function useAuctionLots(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'list'],
    enabled,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('auction_lots')
        .select('*, species:fish_species(code, name_th)')
        .order('auction_date', { ascending: false })
        .order('lot_no', { ascending: false })
        .order('id')
        .range(from, to));
      return data.map(r => normaliseLot(r as Record<string, unknown>));
    },
  });
}

export function useAuctionLot(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('auction_lots')
        .select('*, species:fish_species(code, name_th)')
        .eq('id', id!)
        .maybeSingle();
      if (error) throw error;
      return data ? normaliseLot(data as Record<string, unknown>) : null;
    },
  });
}

export function useLotLedger(lotId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'ledger', lotId],
    enabled: !!lotId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pool_ledger')
        .select('*')
        .eq('lot_id', lotId!)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (error) throw error;
      return (data ?? []).map(r => ({ ...(r as PoolLedgerRow), qty_kg: num((r as PoolLedgerRow).qty_kg) }));
    },
  });
}

export function usePoolBalance() {
  return useQuery({
    queryKey: [...KEY, 'pool'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v_pool_balance')
        .select('*')
        .order('received_at', { ascending: true })
        .order('lot_id')
        .range(from, to));
      return data.map(r => normaliseBalance(r as Record<string, unknown>));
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

/** FR-1.1 — returns the new lot. */
export function useCreateLot() {
  return useLotMutation(async (input: LotInput) => {
    const { data, error } = await supabase.rpc('fn_create_lot', {
      p_auction_date:     input.auction_date,
      p_species_id:       input.species_id,
      p_source_name:      input.source_name,
      p_auctioned_qty_kg: input.auctioned_qty_kg,
      p_unit_price:       input.unit_price,
      p_other_cost:       input.other_cost,
      p_note:             input.note,
    });
    if (error) throw error;
    return normaliseLot(data as Record<string, unknown>);
  });
}

/** FR-1.2 */
export function useUpdateLot() {
  return useLotMutation(async ({ id, ...input }: LotInput & { id: string }) => {
    const { error } = await supabase.rpc('fn_update_lot', {
      p_lot_id:           id,
      p_auction_date:     input.auction_date,
      p_species_id:       input.species_id,
      p_source_name:      input.source_name,
      p_auctioned_qty_kg: input.auctioned_qty_kg,
      p_unit_price:       input.unit_price,
      p_other_cost:       input.other_cost,
      p_note:             input.note,
    });
    if (error) throw error;
  });
}

/** FR-1.3 */
export function useReceiveLot() {
  return useLotMutation(async ({ id, qty }: { id: string; qty: number }) => {
    const { error } = await supabase.rpc('fn_receive_lot', {
      p_lot_id: id, p_received_qty_kg: qty,
    });
    if (error) throw error;
  });
}

/** FR-1.4 */
export function useCancelLot() {
  return useLotMutation(async ({ id, reason }: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn_cancel_lot', { p_lot_id: id, p_reason: reason });
    if (error) throw error;
  });
}

/** FR-1.4 ADJUST — admin only. */
export function useAdjustPool() {
  return useLotMutation(async ({ id, qty, reason }: { id: string; qty: number; reason: string }) => {
    const { error } = await supabase.rpc('fn_adjust_pool', {
      p_lot_id: id, p_qty_kg: qty, p_reason: reason,
    });
    if (error) throw error;
  });
}
