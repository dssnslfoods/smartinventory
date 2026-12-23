import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import type { SoStatus } from '@/hooks/useFishOrders';
import type { ProdStatus } from '@/hooks/useFishProduction';
import type { SchedulePayload } from '@/lib/fishBookingDraft';
import type { OptionPayload, SpecTier } from '@/lib/fishOrderDraft';

// ── Fish MRP flow v2, R5: sales orders from bookings (migration_v60) ──────────
//
// A v2 order is a sales_orders row with flow_version 'v2' (same readers as v1:
// ho_sales, executive, admin; sales their own). Lines come through
// v2_so_lines, which adds the lot, class, spec adjustment, price and estimate.
// Production orders (one per delivery schedule) carry no price. Every change
// is an fn2_* RPC.

export interface SalesOrderV2 {
  id:            string;
  so_no:         string;
  customer_id:   string;
  sales_user_id: string;
  order_date:    string;
  delivery_date: string;
  status:        SoStatus;
  note:          string | null;
  confirmed_at:  string | null;
  cancel_reason: string | null;
  created_at:    string;
  customer:      { code: string; name: string; sap_code: string | null } | null;
}

export interface SoLineV2 {
  so_line_id:        string;
  so_id:             string;
  so_no:             string;
  so_status:         SoStatus;
  customer_id:       string;
  sales_user_id:     string;
  booking_line_id:   string;
  booking_id:        string;
  booking_no:        string;
  lot_group_id:      string;
  lot_no:            string;
  species:           string;
  weight_class:      string;
  pcs:               number;
  base_price_per_kg: number;
  adj_per_kg:        number;
  price_per_kg:      number;
  avg_kg:            number | null;
  est_amount:        number | null;
  /** v61 — pieces weighed by production, their kg, and kg × price/kg */
  weighed_pcs:       number;
  weighed_kg:        number;
  amount:            number;
  /** v72 — the price per kg sales set, before the spec; null until set (and on orders confirmed before v72) */
  sale_price_per_kg: number | null;
  /** v74 — the sale price may not go below this: the booking's price */
  min_sale_price_per_kg: number;
  /** v72 — on a live invoice: the price can no longer change */
  invoiced:          boolean;
  created_at:        string;
}

export interface SoLineOption {
  so_line_id: string;
  tier:       SpecTier;
  option_id:  string;
  /** v64 — what the sales user typed for an "อื่นๆ (ระบุ)" option */
  detail:     string | null;
}

export interface SoSchedule {
  id:            string;
  so_line_id:    string;
  delivery_date: string;
  site_id:       string;
  pcs:           number;
  site:          { name: string } | null;
}

export interface ProductionOrderV2 {
  /** v76 — the weigh sheet was printed, which closed the order */
  printed_at:      string | null;
  printed_by_name: string | null;
  id:          string;
  po_no:       string;
  so_line_id:  string;
  schedule_id: string;
  pcs:         number;
  status:      ProdStatus;
  schedule:    { delivery_date: string; site: { name: string } | null } | null;
}

const KEY = ['fish', 'orders-v2'] as const;
const ORDER_COLS = 'id, so_no, customer_id, sales_user_id, order_date, delivery_date, status, note, confirmed_at, '
                 + 'cancel_reason, created_at, customer:customers(code, name, sap_code)';

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

// ── Reads ─────────────────────────────────────────────────────────────────────

export function useOrdersV2() {
  return useQuery({
    queryKey: [...KEY, 'list'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('sales_orders')
        .select(ORDER_COLS)
        .eq('flow_version', 'v2')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data as unknown as SalesOrderV2[];
    },
  });
}

export function useOrderV2(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('sales_orders')
        .select(ORDER_COLS)
        .eq('id', id as string)
        .eq('flow_version', 'v2')
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as SalesOrderV2 | null;
    },
  });
}

/** Lines of one order, or of every v2 order the caller may read. */
export function useSoLines(soId?: string) {
  return useQuery({
    queryKey: [...KEY, 'lines', soId ?? 'all'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => {
        let q = supabase.from('v2_so_lines').select('*');
        if (soId) q = q.eq('so_id', soId);
        return q.order('created_at').order('so_line_id').range(from, to);
      });
      return data.map(r => {
        const raw = r as Record<string, unknown>;
        return {
          ...(raw as unknown as SoLineV2),
          pcs: num(raw.pcs), base_price_per_kg: num(raw.base_price_per_kg), adj_per_kg: num(raw.adj_per_kg),
          price_per_kg: num(raw.price_per_kg), avg_kg: numOrNull(raw.avg_kg), est_amount: numOrNull(raw.est_amount),
          weighed_pcs: num(raw.weighed_pcs), weighed_kg: num(raw.weighed_kg), amount: num(raw.amount),
          sale_price_per_kg: numOrNull(raw.sale_price_per_kg), invoiced: raw.invoiced === true,
          min_sale_price_per_kg: num(raw.min_sale_price_per_kg),
        };
      });
    },
  });
}

export function useSoLineDetails(lineIds: string[]) {
  const ids = [...lineIds].sort();
  return useQuery({
    queryKey: [...KEY, 'details', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: async () => {
      const [opts, plan] = await Promise.all([
        fetchAllRows((from, to) => supabase
          .from('fish_so_line_options')
          .select('so_line_id, tier, option_id, detail')
          .in('so_line_id', ids)
          .order('id')
          .range(from, to)),
        fetchAllRows((from, to) => supabase
          .from('fish_schedules')
          .select('id, so_line_id, delivery_date, site_id, pcs, site:fish_customer_sites(name)')
          .in('so_line_id', ids)
          .order('delivery_date')
          .order('id')
          .range(from, to)),
      ]);
      return {
        options:   opts as unknown as SoLineOption[],
        schedules: (plan as unknown as SoSchedule[]).map(s => ({ ...s, pcs: num(s.pcs) })),
      };
    },
  });
}

export function useSoProductionOrders(soId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'po', soId],
    enabled: !!soId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_production_orders')
        .select('id, po_no, so_line_id, schedule_id, pcs, status, printed_at, printed_by_name, '
              + 'schedule:fish_schedules(delivery_date, site:fish_customer_sites(name))')
        .eq('so_id', soId as string)
        .order('po_no');
      if (error) throw error;
      return ((data ?? []) as unknown as ProductionOrderV2[]).map(r => ({ ...r, pcs: num(r.pcs) }));
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useOrderMutation<TVars, TOut>(fn: (vars: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      // Pieces moved between a booking and its orders.
      qc.invalidateQueries({ queryKey: ['fish', 'bookings'] });
      qc.invalidateQueries({ queryKey: ['fish', 'workflow'] });
    },
  });
}

/** FR2-4.1 — a DRAFT order for the booking's customer; returns its id. */
export function useCreateOrderV2() {
  return useOrderMutation(async (v: { bookingId: string }) => {
    const { data, error } = await supabase.rpc('fn2_create_so', { p_booking_id: v.bookingId });
    if (error) throw error;
    return (data as { id: string }).id;
  });
}

/** FR2-4.2–4.4, 4.8 — add or replace the line for one booking line, with its sale price (v72). */
export function useSetSoLine() {
  return useOrderMutation(async (v: {
    soId: string; bookingLineId: string; pcs: number; options: OptionPayload[]; schedules: SchedulePayload[];
    salePrice: number;
  }) => {
    const { error } = await supabase.rpc('fn2_set_so_line_priced', {
      p_so_id: v.soId, p_booking_line_id: v.bookingLineId, p_pcs: v.pcs,
      p_options: v.options, p_schedules: v.schedules, p_sale_price: v.salePrice,
    });
    if (error) throw error;
  });
}

/** FR2-4.8 — the line's sale price per kg, until the line is invoiced (v72). */
export function useSetSalePrice() {
  return useOrderMutation(async (v: { lineId: string; price: number }) => {
    const { error } = await supabase.rpc('fn2_set_sale_price', { p_so_line_id: v.lineId, p_price: v.price });
    if (error) throw error;
  });
}

export function useRemoveSoLine() {
  return useOrderMutation(async (v: { lineId: string }) => {
    const { error } = await supabase.rpc('fn2_remove_so_line', { p_so_line_id: v.lineId });
    if (error) throw error;
  });
}

/** FR2-4.5 — fix the prices and open one production order per schedule. */
export function useConfirmOrderV2() {
  return useOrderMutation(async (v: { id: string }) => {
    const { error } = await supabase.rpc('fn2_confirm_so', { p_so_id: v.id });
    if (error) throw error;
  });
}

/** FR2-4.6 — cancel before production starts; pieces go back to the bookings. */
export function useCancelOrderV2() {
  return useOrderMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn2_cancel_so', { p_so_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}
