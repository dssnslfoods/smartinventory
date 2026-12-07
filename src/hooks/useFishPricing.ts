import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useAuthStore } from '@/stores/authStore';

// ── Fish MRP P3: Module 2.0 pricing (migration_v28) ──────────────────────────
//
// price_requests carries cost (cost_per_kg_snapshot), so only purchase,
// ho_sales, executive and admin can read it (RLS). Sales reads prices through
// v_sellable_lots, which has none. Every request/decision is an RPC; rules are
// a master table written directly by ho_sales, executive and admin.

export type PriceReqStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED';
export type PriceMethod = 'markup_pct' | 'margin_per_kg';

export interface PriceRule {
  id:         string;
  company_id: string;
  name:       string;
  species_id: string | null;
  method:     PriceMethod;
  value:      number;
  is_active:  boolean;
  valid_from: string;
  valid_to:   string | null;
  created_at: string;
  updated_at: string;
}

export interface PriceRequest {
  id:                     string;
  company_id:             string;
  lot_id:                 string;
  requested_by:           string | null;
  source:                 'REQUEST' | 'DIRECT';
  cost_per_kg_snapshot:   number;
  rule_id:                string | null;
  suggested_price_per_kg: number | null;
  status:                 PriceReqStatus;
  approved_price_per_kg:  number | null;
  decided_by:             string | null;
  decided_at:             string | null;
  reject_reason:          string | null;
  decision_note:          string | null;
  created_at:             string;
  updated_at:             string;
  lot?:  { lot_no: string; species: { name_th: string } | null } | null;
  rule?: { name: string } | null;
}

export interface SellableLot {
  lot_id:                string;
  company_id:            string;
  lot_no:                string;
  species_id:            string;
  species_code:          string;
  species:               string;
  available_kg:          number;
  approved_price_per_kg: number;
  price_approved_at:     string | null;
  received_at:           string | null;
}

const KEY = ['fish', 'pricing'] as const;

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function normaliseRequest(r: Record<string, unknown>): PriceRequest {
  return {
    ...(r as unknown as PriceRequest),
    cost_per_kg_snapshot:   num(r.cost_per_kg_snapshot),
    suggested_price_per_kg: numOrNull(r.suggested_price_per_kg),
    approved_price_per_kg:  numOrNull(r.approved_price_per_kg),
  };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

/** Every price request of the company, newest first (FR-2.5 history included). */
export function usePriceRequests() {
  return useQuery({
    queryKey: [...KEY, 'requests'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('price_requests')
        .select('*, lot:auction_lots(lot_no, species:fish_species(name_th)), rule:price_rules(name)')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data.map(r => normaliseRequest(r as Record<string, unknown>));
    },
  });
}

/** One lot's price history, oldest first. */
export function useLotPriceHistory(lotId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'history', lotId],
    enabled: !!lotId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('price_requests')
        .select('*, rule:price_rules(name)')
        .eq('lot_id', lotId!)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []).map(r => normaliseRequest(r as Record<string, unknown>));
    },
  });
}

export function usePriceRules() {
  return useQuery({
    queryKey: [...KEY, 'rules'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('price_rules')
        .select('*')
        .order('is_active', { ascending: false })
        .order('valid_from', { ascending: false });
      if (error) throw error;
      return (data ?? []).map(r => ({ ...(r as PriceRule), value: num((r as PriceRule).value) }));
    },
  });
}

/**
 * FR-2.4 — cost-free. Live via the price and stock broadcasts (v28, v46),
 * polled every 30 s and on window focus in case the socket drops.
 */
export function useSellableLots() {
  usePriceBroadcast();
  return useQuery({
    queryKey: [...KEY, 'sellable'],
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v_sellable_lots')
        .select('*')
        .order('received_at', { ascending: true })
        .order('lot_id')
        .range(from, to));
      return data.map(r => ({
        ...(r as SellableLot),
        available_kg:          num((r as SellableLot).available_kg),
        approved_price_per_kg: num((r as SellableLot).approved_price_per_kg),
      }));
    },
  });
}

/**
 * Subscribes to the private topic 'fish:prices:<company_id>' (migration_v28).
 * 'price_changed' (v28) and 'stock_changed' (v46: a lot's on-hand or held
 * quantity moved) carry a lot id only, so each is a "something changed"
 * signal: the pricing, lot and allocation queries are simply refetched.
 */
export function usePriceBroadcast() {
  const qc = useQueryClient();
  const companyId = useAuthStore(s => s.profile?.company_id ?? null);

  useEffect(() => {
    if (!companyId) return;
    let cancelled = false;
    const topic = `fish:prices:${companyId}`;
    const channel = supabase.channel(topic, { config: { private: true } });

    // Private channels authorise with the user's JWT.
    supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        .on('broadcast', { event: 'price_changed' }, () => {
          qc.invalidateQueries({ queryKey: KEY });
          qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
        })
        .on('broadcast', { event: 'stock_changed' }, () => {
          qc.invalidateQueries({ queryKey: KEY });
          qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
          qc.invalidateQueries({ queryKey: ['fish', 'allocations'] });
          // v59: a flow v2 booking changed held pieces (booked-per-round totals).
          qc.invalidateQueries({ queryKey: ['fish', 'bookings'] });
        })
        .subscribe();
    });

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [companyId, qc]);
}

// ── Writes ────────────────────────────────────────────────────────────────────

function usePricingMutation<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'notifications'] });
    },
  });
}

/** FR-2.1 */
export function useRequestPrice() {
  return usePricingMutation(async (lotId: string) => {
    const { error } = await supabase.rpc('fn_request_price', { p_lot_id: lotId });
    if (error) throw error;
  });
}

/** FR-2.3 — approve with a price, or reject with a reason. */
export function useDecidePrice() {
  return usePricingMutation(async (v: { id: string; approve: boolean; price: number | null; reason: string }) => {
    const { error } = await supabase.rpc('fn_decide_price', {
      p_request_id:   v.id,
      p_approve:      v.approve,
      p_price_per_kg: v.price,
      p_reason:       v.reason,
    });
    if (error) throw error;
  });
}

/** FR-2.6 — executive / admin. */
export function useSetLotPrice() {
  return usePricingMutation(async (v: { lotId: string; price: number; reason: string }) => {
    const { error } = await supabase.rpc('fn_set_lot_price', {
      p_lot_id: v.lotId, p_price_per_kg: v.price, p_reason: v.reason,
    });
    if (error) throw error;
  });
}

export type PriceRuleInput = Omit<PriceRule, 'id' | 'company_id' | 'created_at' | 'updated_at'> & { id?: string };

/** FR-2.2 — direct write; RLS limits it to ho_sales, executive, admin. */
export function useSavePriceRule() {
  return usePricingMutation(async (input: PriceRuleInput) => {
    const payload = {
      name: input.name, species_id: input.species_id, method: input.method,
      value: input.value, is_active: input.is_active,
      valid_from: input.valid_from, valid_to: input.valid_to,
    };
    const { error } = input.id
      ? await supabase.from('price_rules').update(payload).eq('id', input.id)
      : await supabase.from('price_rules').insert(payload);
    if (error) throw error;
  });
}

export function useDeletePriceRule() {
  return usePricingMutation(async (id: string) => {
    const { error } = await supabase.from('price_rules').delete().eq('id', id);
    if (error) throw error;
  });
}
