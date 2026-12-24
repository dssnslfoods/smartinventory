import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import type { ProdStatus } from '@/hooks/useFishProduction';
import type { SoStatus } from '@/hooks/useFishOrders';
import type { SpecTier } from '@/lib/fishOrderDraft';

// ── Fish MRP flow v2, R6: weighing, issue, output (migration_v61) ─────────────
//
// v2_production_orders: one row per production order (one delivery schedule)
// with customer, site, lot, class and spec, but no price. production,
// ho_sales, executive and admin read all; sales their own orders. Weights in
// fish_piece_weights follow the production order. Every change is an fn2_* RPC.

export interface ProductionOrderRowV2 {
  po_id:         string;
  po_no:         string;
  status:        ProdStatus;
  so_id:         string;
  so_no:         string;
  so_status:     SoStatus;
  customer_name: string;
  delivery_date: string;
  site_name:     string;
  lot_no:        string;
  species:       string;
  weight_class:  string;
  pcs:           number;
  tier1:         string | null;
  tier2:         string | null;
  tier3:         string | null;
  packing:       string | null;
  weighed_pcs:   number;
  weighed_kg:    number;
  issued_pcs:    number;
  issued_kg:     number;
  output_kg:     number | null;
  byproduct_kg:  number | null;
  output_note:   string | null;
  yield_pct:     number | null;
  started_at:    string | null;
  completed_at:  string | null;
  created_at:    string;
  /** v76 — the weigh sheet was printed, which closed the order */
  printed_at:      string | null;
  printed_by_name: string | null;
}

export interface PieceWeight {
  id:        string;
  po_id:     string;
  seq:       number;
  weight_kg: number;
  issued_at: string | null;
}

const KEY = ['fish', 'production-v2'] as const;

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function normalise(raw: Record<string, unknown>): ProductionOrderRowV2 {
  return {
    ...(raw as unknown as ProductionOrderRowV2),
    pcs: num(raw.pcs), weighed_pcs: num(raw.weighed_pcs), weighed_kg: num(raw.weighed_kg),
    issued_pcs: num(raw.issued_pcs), issued_kg: num(raw.issued_kg),
    output_kg: numOrNull(raw.output_kg), byproduct_kg: numOrNull(raw.byproduct_kg), yield_pct: numOrNull(raw.yield_pct),
    printed_at: (raw.printed_at as string | null | undefined) ?? null,
    printed_by_name: (raw.printed_by_name as string | null | undefined) ?? null,
  };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

/** Every production order the caller may read, or those of one sales order. */
export function useProductionOrdersV2(soId?: string) {
  return useQuery({
    queryKey: [...KEY, 'list', soId ?? 'all'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => {
        let q = supabase.from('v2_production_orders').select('*');
        if (soId) q = q.eq('so_id', soId);
        return q.order('delivery_date').order('po_no').range(from, to);
      });
      return data.map(r => normalise(r as Record<string, unknown>));
    },
  });
}

export function useProductionOrderV2(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('v2_production_orders').select('*').eq('po_id', id as string).maybeSingle();
      if (error) throw error;
      return data ? normalise(data as Record<string, unknown>) : null;
    },
  });
}

/** Orders per spec request: 25 leaves room for 40 options each. */
const SPEC_PART = 25;

/** v64 — every spec option of a production order, with its detail. */
export interface PoSpecRow {
  po_id:      string;
  tier:       SpecTier;
  option_id:  string;
  name:       string;
  detail:     string | null;
  sort_order: number;
}

/**
 * The full spec (Tier 1–3, packing, documents, special processes) of
 * production orders, through fn2_po_spec_rows: production and logistics
 * cannot read the order's option rows themselves. Asked for in parts: an order
 * has a row per option, and one response holds at most 1,000 rows.
 */
export function usePoSpecRows(poIds: string[]) {
  const ids = [...new Set(poIds)].sort();
  return useQuery({
    queryKey: ['fish', 'po-spec', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: async () => {
      const parts: string[][] = [];
      for (let i = 0; i < ids.length; i += SPEC_PART) parts.push(ids.slice(i, i + SPEC_PART));
      const rows = await Promise.all(parts.map(async part => {
        const { data, error } = await supabase.rpc('fn2_po_spec_rows', { p_po_ids: part });
        if (error) throw error;
        return (data ?? []) as PoSpecRow[];
      }));
      return rows.flat();
    },
  });
}

/** Where the pieces of a production order go, for its box label. */
export interface PoShipTo {
  site_id:      string;
  /** the shop's own address, or its customer's */
  address:      string | null;
  contact_name: string | null;
  phone:        string | null;
}

interface ShipToRow {
  id: string;
  schedule: {
    site: { id: string; address: string | null; customer: { address: string | null; contact_name: string | null; phone: string | null } | null } | null;
  } | null;
}

export function usePoShipTo(poIds: string[]) {
  const ids = [...new Set(poIds)].sort();
  return useQuery({
    queryKey: ['fish', 'po-ship-to', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: async () => {
      const out = new Map<string, PoShipTo>();
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await supabase
          .from('fish_production_orders')
          .select('id, schedule:fish_schedules(site:fish_customer_sites(id, address, customer:customers(address, contact_name, phone)))')
          .in('id', ids.slice(i, i + 100));
        if (error) throw error;
        for (const r of (data ?? []) as unknown as ShipToRow[]) {
          const site = r.schedule?.site;
          if (!site) continue;
          out.set(r.id, {
            site_id: site.id,
            address: site.address?.trim() || site.customer?.address?.trim() || null,
            contact_name: site.customer?.contact_name?.trim() || null,
            phone: site.customer?.phone?.trim() || null,
          });
        }
      }
      return out;
    },
  });
}

/**
 * v70 — the selling price per kg of production orders (spec included, no
 * cost), by po_id. Asked for in parts: one response holds at most 1,000 rows.
 */
export function usePoPrices(poIds: string[]) {
  const ids = [...new Set(poIds)].sort();
  return useQuery({
    queryKey: ['fish', 'po-price', ids.join(',')],
    enabled: ids.length > 0,
    placeholderData: prev => prev,
    queryFn: async () => {
      const prices = new Map<string, number>();
      for (let i = 0; i < ids.length; i += 500) {
        const { data, error } = await supabase.rpc('fn2_po_price_rows', { p_po_ids: ids.slice(i, i + 500) });
        if (error) throw error;
        for (const r of (data ?? []) as { po_id: string; price_per_kg: number | string | null }[]) {
          if (r.price_per_kg !== null) prices.set(r.po_id, Number(r.price_per_kg));
        }
      }
      return prices;
    },
  });
}

export function usePieceWeights(poId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'weights', poId],
    enabled: !!poId,
    queryFn: async () => {
      // Paged: an order may hold more pieces than one response returns.
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_piece_weights')
        .select('id, po_id, seq, weight_kg, issued_at')
        .eq('po_id', poId as string)
        .order('seq')
        .range(from, to));
      return (data as unknown as PieceWeight[]).map(w => ({ ...w, weight_kg: num(w.weight_kg) }));
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useProductionMutation<TVars, TOut = void>(fn: (vars: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      // Weights price the sales order; an issue moves the pool.
      qc.invalidateQueries({ queryKey: ['fish', 'orders-v2'] });
      qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });
      qc.invalidateQueries({ queryKey: ['fish', 'workflow'] });
    },
  });
}

/** FR2-5.2 — weigh the next piece. */
export function useWeigh() {
  return useProductionMutation(async (v: { poId: string; kg: number }) => {
    const { error } = await supabase.rpc('fn2_weigh', { p_po_id: v.poId, p_kg: v.kg });
    if (error) throw error;
  });
}

/** BR2-11 — correct a weight (after the issue: admin only). */
export function useUpdateWeight() {
  return useProductionMutation(async (v: { weightId: string; kg: number }) => {
    const { error } = await supabase.rpc('fn2_update_weight', { p_weight_id: v.weightId, p_kg: v.kg });
    if (error) throw error;
  });
}

/** FR2-5.3 — issue every weighed piece not yet issued. */
export function useIssueV2() {
  return useProductionMutation(async (v: { poId: string }) => {
    const { error } = await supabase.rpc('fn2_issue', { p_po_id: v.poId });
    if (error) throw error;
  });
}

/** FR2-5.6 (v70) — issue the weighed pieces of many orders, all or none. */
export function useIssueManyV2() {
  return useProductionMutation(async (v: { poIds: string[] }) => {
    const { error } = await supabase.rpc('fn2_issue_many', { p_po_ids: v.poIds });
    if (error) throw error;
  });
}

/**
 * FR2-5.7 (v76) — record that the weigh sheets are printed: the pieces leave
 * the pool at their average weight and the orders close, all or none. An
 * order already printed is left as it is. Returns how many were printed for
 * the first time.
 */
export function usePrintWeighSheets() {
  return useProductionMutation(async (v: { poIds: string[] }) => {
    const { data, error } = await supabase.rpc('fn2_print_weigh_sheets', { p_po_ids: v.poIds });
    if (error) throw error;
    return Number(data);
  });
}

/** FR2-5.4 — output and by-product. */
export function useRecordOutputV2() {
  return useProductionMutation(async (v: { poId: string; outputKg: number; byproductKg: number | null; note: string }) => {
    const { error } = await supabase.rpc('fn2_record_output', {
      p_po_id: v.poId, p_output_kg: v.outputKg, p_byproduct_kg: v.byproductKg, p_note: v.note.trim() || null,
    });
    if (error) throw error;
  });
}

/** FR2-5.5 — close the order; its schedule is ready to ship. */
export function useCompleteProductionV2() {
  return useProductionMutation(async (v: { poId: string }) => {
    const { error } = await supabase.rpc('fn2_complete_production', { p_po_id: v.poId });
    if (error) throw error;
  });
}
