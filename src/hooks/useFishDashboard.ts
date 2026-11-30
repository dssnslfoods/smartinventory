import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

// ── Fish MRP P8: Module 7.0 reports (migration_v33) ──────────────────────────
// Read-only. Every rpt_* checks the role itself (executive, ho_sales, admin).

export interface PoolSummaryRow {
  lot_id: string; lot_no: string; species_id: string; species: string;
  on_hand_kg: number; held_kg: number; available_kg: number;
  cost_per_kg: number; stock_value: number; received_at: string; age_days: number;
}
export type PipelineKind = 'demand' | 'allocation' | 'sales_order' | 'production_order' | 'delivery';
export interface PipelineRow { kind: PipelineKind; status: string; doc_count: number; qty_kg: number; amount: number | null }
export interface PipelineDoc { doc_id: string; doc_no: string; party: string; qty_kg: number | null; amount: number | null; created_on: string }
export type MarginGroup = 'species' | 'customer' | 'day' | 'week' | 'month';
export interface MarginRow {
  group_key: string; group_label: string; so_count: number; sold_kg: number; issued_kg: number;
  sales_amount: number; cost_amount: number; gross_profit: number;
}
export interface DeliveryStatusRow {
  so_id: string; so_no: string; customer_name: string; delivery_date: string; so_status: string;
  delivery_id: string | null; delivery_no: string | null; delivery_status: string | null;
  delivered_on: string | null; is_current: boolean; is_late: boolean; days_late: number;
}

const KEY = ['fish', 'dashboard'] as const;

/** Calls a report and turns its numeric columns into numbers. */
async function report<T>(fn: string, args: Record<string, unknown>, numeric: (keyof T)[]): Promise<T[]> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return ((data ?? []) as T[]).map(r => {
    const out = { ...r } as Record<string, unknown>;
    for (const k of numeric as string[]) if (out[k] !== null) out[k] = Number(out[k]);
    return out as T;
  });
}

export function usePoolSummary() {
  return useQuery({
    queryKey: [...KEY, 'pool'],
    queryFn: () => report<PoolSummaryRow>('rpt_pool_summary', {},
      ['on_hand_kg', 'held_kg', 'available_kg', 'cost_per_kg', 'stock_value', 'age_days']),
  });
}

export function usePipeline(from: string, to: string) {
  return useQuery({
    queryKey: [...KEY, 'pipeline', from, to],
    queryFn: () => report<PipelineRow>('rpt_pipeline_summary', { p_from: from || null, p_to: to || null },
      ['doc_count', 'qty_kg', 'amount']),
  });
}

export function usePipelineDocs(from: string, to: string, kind: PipelineKind, status: string) {
  return useQuery({
    queryKey: [...KEY, 'docs', from, to, kind, status],
    queryFn: () => report<PipelineDoc>('rpt_pipeline_documents',
      { p_from: from || null, p_to: to || null, p_kind: kind, p_status: status }, ['qty_kg', 'amount']),
  });
}

export function useMargin(from: string, to: string, group: MarginGroup) {
  return useQuery({
    queryKey: [...KEY, 'margin', from, to, group],
    queryFn: () => report<MarginRow>('rpt_margin', { p_from: from || null, p_to: to || null, p_group_by: group },
      ['so_count', 'sold_kg', 'issued_kg', 'sales_amount', 'cost_amount', 'gross_profit']),
  });
}

export function useDeliveryReport(from: string, to: string) {
  return useQuery({
    queryKey: [...KEY, 'delivery', from, to],
    queryFn: () => report<DeliveryStatusRow>('rpt_delivery_status', { p_from: from || null, p_to: to || null }, ['days_late']),
  });
}
