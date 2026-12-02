import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';

// ── Fish MRP P5: Module 4.0 sales orders (migration_v30) ─────────────────────
//
// sales_orders / sales_order_lines: sales reads its own, ho_sales / executive /
// admin the company's (RLS). production_orders is not readable by sales; the
// UI shows it only to the roles that can see it. Every change is an RPC.

export type SoStatus =
  | 'DRAFT' | 'CONFIRMED' | 'IN_PRODUCTION' | 'READY_TO_SHIP' | 'IN_DELIVERY' | 'DELIVERED' | 'CANCELLED';

export interface SalesOrder {
  id:               string;
  company_id:       string;
  so_no:            string;
  customer_id:      string;
  sales_user_id:    string;
  order_date:       string;
  delivery_date:    string;
  delivery_address: string | null;
  status:           SoStatus;
  total_amount:     number;
  note:             string | null;
  confirmed_at:     string | null;
  cancel_reason:    string | null;
  created_by:       string | null;
  created_at:       string;
  customer?: { code: string; name: string } | null;
}

export interface SoLine {
  id:            string;
  so_id:         string;
  line_no:       number;
  allocation_id: string;
  lot_id:        string;
  species_id:    string;
  qty_kg:        number;
  price_per_kg:  number;
  line_amount:   number;
  species?: { code: string; name_th: string } | null;
  /** v51 — optional; set while the SO is DRAFT. */
  processing_method_id: string | null;
  processing?: { code: string; name_th: string } | null;
}

export interface ProductionOrderLite {
  id:     string;
  po_no:  string;
  so_id:  string;
  status: 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
}

const KEY = ['fish', 'orders'] as const;
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

// ── Reads ─────────────────────────────────────────────────────────────────────

export function useSalesOrders() {
  return useQuery({
    queryKey: [...KEY, 'list'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('sales_orders')
        .select('*, customer:customers(code, name)')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data.map(r => ({ ...(r as SalesOrder), total_amount: num((r as SalesOrder).total_amount) }));
    },
  });
}

export function useSalesOrder(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sales_orders')
        .select('*, customer:customers(code, name)')
        .eq('id', id!)
        .maybeSingle();
      if (error) throw error;
      return data ? { ...(data as SalesOrder), total_amount: num((data as SalesOrder).total_amount) } : null;
    },
  });
}

/** Every SO line the caller can read (used to hide already-bound allocations). */
export function useSoLines() {
  return useQuery({
    queryKey: [...KEY, 'lines'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('sales_order_lines')
        .select('*, species:fish_species(code, name_th), processing:fish_processing_methods(code, name_th)')
        .order('line_no')
        .order('id')
        .range(from, to));
      return data.map(r => {
        const l = r as SoLine;
        return { ...l, qty_kg: num(l.qty_kg), price_per_kg: num(l.price_per_kg), line_amount: num(l.line_amount) };
      });
    },
  });
}

/** Production order of an SO, for the roles that may read D6. */
export function useProductionOrderForSo(soId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'po', soId],
    enabled: !!soId && enabled,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('production_orders')
        .select('id, po_no, so_id, status')
        .eq('so_id', soId!)
        .maybeSingle();
      if (error) throw error;
      return (data as ProductionOrderLite | null) ?? null;
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useOrderMutation<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'allocations'] });
      qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });
    },
  });
}

/** FR-4.1 — returns the new SO. admin passes sales_user_id (migration_v30 decision 3). */
export function useCreateSo() {
  return useOrderMutation(async (v: {
    customer_id: string; delivery_date: string; delivery_address: string; note: string; sales_user_id: string | null;
  }) => {
    const { data, error } = await supabase.rpc('fn_create_so', {
      p_customer_id:      v.customer_id,
      p_delivery_date:    v.delivery_date,
      p_delivery_address: v.delivery_address,
      p_note:             v.note,
      p_order_date:       null,
      p_sales_user_id:    v.sales_user_id,
    });
    if (error) throw error;
    return data as SalesOrder;
  });
}

/** FR-4.2 — qty_kg up to what the allocation has free (migration_v45). */
export function useAddSoLine() {
  return useOrderMutation(async (v: { so_id: string; allocation_id: string; qty_kg: number }) => {
    const { error } = await supabase.rpc('fn_add_so_line', {
      p_so_id: v.so_id, p_allocation_id: v.allocation_id, p_qty_kg: v.qty_kg,
    });
    if (error) throw error;
  });
}

/** v52 — one row of a sales order's processing split. */
export interface SoProcessing {
  id:        string;
  so_id:     string;
  method_id: string;
  qty_kg:    number;
  method?:   { code: string; name_th: string; sort_order: number } | null;
}

/** v52 — the processing split of one SO, in the master list's order. */
export function useSoProcessing(soId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'processing', soId],
    enabled: !!soId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sales_order_processing')
        .select('id, so_id, method_id, qty_kg, method:fish_processing_methods(code, name_th, sort_order)')
        .eq('so_id', soId!);
      if (error) throw error;
      return (data as unknown as SoProcessing[])
        .map(r => ({ ...r, qty_kg: Number(r.qty_kg) }))
        .sort((x, y) => (x.method?.sort_order ?? 0) - (y.method?.sort_order ?? 0));
    },
  });
}

/**
 * v52 — replace a DRAFT SO's processing split. The kg of all methods together
 * may not exceed what the order sells; [] clears it.
 */
export function useSetSoProcessing() {
  return useOrderMutation(async (v: { so_id: string; items: { method_id: string; qty_kg: number }[] }) => {
    const { error } = await supabase.rpc('fn_set_so_processing', { p_so_id: v.so_id, p_items: v.items });
    if (error) throw error;
  });
}

export function useRemoveSoLine() {
  return useOrderMutation(async (lineId: string) => {
    const { error } = await supabase.rpc('fn_remove_so_line', { p_line_id: lineId });
    if (error) throw error;
  });
}

/** FR-4.3 — also creates the production order (BR-08). */
export function useConfirmSo() {
  return useOrderMutation(async (soId: string) => {
    const { error } = await supabase.rpc('fn_confirm_so', { p_so_id: soId });
    if (error) throw error;
  });
}

/** FR-4.4 */
export function useCancelSo() {
  return useOrderMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn_cancel_so', { p_so_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}
