import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';

// ── Fish MRP P6: Module 5.0 production (migration_v31) ───────────────────────
//
// Reads come from v_so_for_production (no price, no cost): one row per
// production-order line, for production / ho_sales / executive / admin.
// Issue, output and close are RPCs for production and admin.

export type ProdStatus = 'PLANNED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export interface ProductionRow {
  po_id:            string;
  company_id:       string;
  po_no:            string;
  po_status:        ProdStatus;
  started_at:       string | null;
  completed_at:     string | null;
  so_id:            string;
  so_no:            string;
  so_status:        string;
  customer_name:    string;
  delivery_date:    string;
  delivery_address: string | null;
  so_note:          string | null;
  po_line_id:       string;
  line_no:          number;
  lot_id:           string;
  lot_no:           string;
  species:          string;
  allocation_no:    string;
  planned_qty_kg:   number;
  issued_qty_kg:    number;
  output_qty_kg:    number | null;
  output_note:      string | null;
  lot_on_hand_kg:   number;
}

export interface ProductionOrderView {
  po_id:            string;
  po_no:            string;
  po_status:        ProdStatus;
  started_at:       string | null;
  completed_at:     string | null;
  so_id:            string;
  so_no:            string;
  customer_name:    string;
  delivery_date:    string;
  delivery_address: string | null;
  so_note:          string | null;
  lines:            ProductionRow[];
  planned:          number;
  issued:           number;
  /** FR-5.4 (migration_v31 decision 1): every line issued and output recorded. */
  readyToClose:     boolean;
}

const KEY = ['fish', 'production'] as const;
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/** Weight still to issue on a line, to the 3 decimals the database keeps. */
export function remainingToIssue(r: Pick<ProductionRow, 'planned_qty_kg' | 'issued_qty_kg'>): number {
  return Math.round((r.planned_qty_kg - r.issued_qty_kg) * 1000) / 1000;
}

/** Yield % = output ÷ issued (A-08). null until both are known. */
export function yieldPct(r: Pick<ProductionRow, 'issued_qty_kg' | 'output_qty_kg'>): number | null {
  if (r.output_qty_kg === null || r.issued_qty_kg <= 0) return null;
  return (r.output_qty_kg / r.issued_qty_kg) * 100;
}

export function groupProduction(rows: ProductionRow[]): ProductionOrderView[] {
  const m = new Map<string, ProductionOrderView>();
  for (const r of rows) {
    const po = m.get(r.po_id) ?? {
      po_id: r.po_id, po_no: r.po_no, po_status: r.po_status, started_at: r.started_at,
      completed_at: r.completed_at, so_id: r.so_id, so_no: r.so_no, customer_name: r.customer_name,
      delivery_date: r.delivery_date, delivery_address: r.delivery_address, so_note: r.so_note,
      lines: [], planned: 0, issued: 0, readyToClose: true,
    };
    po.lines.push(r);
    po.planned += r.planned_qty_kg;
    po.issued += r.issued_qty_kg;
    if (r.issued_qty_kg <= 0 || r.output_qty_kg === null) po.readyToClose = false;
    m.set(r.po_id, po);
  }
  for (const po of m.values()) po.lines.sort((a, b) => a.line_no - b.line_no);
  return [...m.values()];
}

/** Every production line, or only those of one order. */
export function useProductionRows(poId?: string) {
  return useQuery({
    queryKey: [...KEY, 'rows', poId ?? 'all'],
    queryFn: async () => {
      const data = await fetchAllRows<ProductionRow>((from, to) => {
        const q = supabase.from('v_so_for_production').select('*');
        return (poId ? q.eq('po_id', poId) : q)
          .order('delivery_date', { ascending: true })
          .order('po_line_id')
          .range(from, to);
      });
      return data.map(x => {
        return {
          ...x,
          planned_qty_kg: num(x.planned_qty_kg),
          issued_qty_kg:  num(x.issued_qty_kg),
          output_qty_kg:  x.output_qty_kg === null ? null : Number(x.output_qty_kg),
          lot_on_hand_kg: num(x.lot_on_hand_kg),
        };
      });
    },
  });
}

/**
 * v52 — the processing split of a production order's sales order (method and
 * kg). A separate view because production cannot read the sales order.
 */
export function useProductionOrderProcessing(poId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'processing', poId],
    enabled: !!poId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_production_order_processing')
        .select('processing_code, processing_name, qty_kg, sort_order')
        .eq('po_id', poId!)
        .order('sort_order');
      if (error) throw error;
      return (data ?? []).map(r => ({
        code: r.processing_code as string,
        name: r.processing_name as string,
        qty_kg: Number(r.qty_kg),
      }));
    },
  });
}

export function useProductionOrders(poId?: string) {
  const q = useProductionRows(poId);
  const orders = useMemo(() => groupProduction(q.data ?? []), [q.data]);
  return { ...q, orders };
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useProdMutation<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
      qc.invalidateQueries({ queryKey: ['fish', 'orders'] });
      qc.invalidateQueries({ queryKey: ['fish', 'allocations'] });
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });
    },
  });
}

/** FR-5.2 */
export function useIssueFish() {
  return useProdMutation(async (v: { po_line_id: string; qty_kg: number }) => {
    const { error } = await supabase.rpc('fn_issue_fish', { p_po_line_id: v.po_line_id, p_qty_kg: v.qty_kg });
    if (error) throw error;
  });
}

/** FR-5.3 */
export function useRecordOutput() {
  return useProdMutation(async (v: { po_line_id: string; output_qty_kg: number; note: string }) => {
    const { error } = await supabase.rpc('fn_record_output', {
      p_po_line_id: v.po_line_id, p_output_qty_kg: v.output_qty_kg, p_note: v.note,
    });
    if (error) throw error;
  });
}

/** FR-5.4 */
export function useCompleteProduction() {
  return useProdMutation(async (poId: string) => {
    const { error } = await supabase.rpc('fn_complete_production', { p_po_id: poId });
    if (error) throw error;
  });
}
