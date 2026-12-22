import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { report } from '@/hooks/useFishDashboard';
import type { FishFlowVersion } from '@/hooks/useFishMasterV2';

// ── SmartFishFlow v2, R8: Module 7.0 reports and the flow switch (v63) ───────
// Read-only reports; every rpt2_* checks the role itself (executive,
// ho_sales, admin). The switch and its open-work check are admin only.

export interface PoolGroupRow {
  lot_group_id: string; lot_id: string; lot_no: string; species_id: string; species: string;
  weight_class: string; class_sort: number; min_kg: number; max_kg: number;
  on_hand_pcs: number; held_pcs: number; available_pcs: number;
  /** v71: stock is valued at kg × cost per kg; a v66 lot at pieces × cost per piece. */
  cost_per_kg: number | null; cost_per_pcs: number | null; stock_value: number | null; received_at: string | null; age_days: number;
}
export interface PriceRoundRow {
  round_id: string; lot_group_id: string; lot_no: string; species: string; weight_class: string;
  round_no: number; source: string; price_per_kg: number; decided_at: string; ended_at: string | null;
  booked_pcs: number; received_pcs: number | null; group_booked_pcs: number;
  first_round_at: string; sold_out_at: string | null; days_to_sell_out: number | null;
}
export type MarginGroupV2 = 'species' | 'customer' | 'spec' | 'day' | 'week' | 'month';
export interface MarginRowV2 {
  group_key: string; group_label: string; so_count: number; pcs: number; issued_kg: number;
  sales_amount: number; cost_amount: number; gross_profit: number;
}
export type FulfilmentStage = 'BOOKED' | 'PRODUCTION' | 'READY' | 'SHIPPING' | 'DELIVERED';
export interface FulfilmentRow {
  schedule_id: string; doc_id: string; doc_no: string; customer_name: string; site_name: string;
  delivery_date: string; pcs: number; stage: FulfilmentStage; po_no: string | null;
  delivery_no: string | null; delivery_status: string | null; delivered_on: string | null;
  is_late: boolean; days_late: number;
}
export interface OpenWork { kind: string; n: number }

const KEY = ['fish', 'dashboard-v2'] as const;
const range = (from: string, to: string) => ({ p_from: from || null, p_to: to || null });

export function usePoolSummaryV2() {
  return useQuery({
    queryKey: [...KEY, 'pool'],
    queryFn: () => report<PoolGroupRow>('rpt2_pool_summary', {},
      ['class_sort', 'min_kg', 'max_kg', 'on_hand_pcs', 'held_pcs', 'available_pcs', 'cost_per_kg', 'cost_per_pcs', 'stock_value', 'age_days'],
      ['received_at', 'lot_group_id']),
  });
}

export function usePriceRounds(from: string, to: string) {
  return useQuery({
    queryKey: [...KEY, 'rounds', from, to],
    queryFn: () => report<PriceRoundRow>('rpt2_price_rounds', range(from, to),
      ['round_no', 'price_per_kg', 'booked_pcs', 'received_pcs', 'group_booked_pcs', 'days_to_sell_out'],
      ['decided_at.desc', 'round_id']),
  });
}

export function useMarginV2(from: string, to: string, group: MarginGroupV2) {
  return useQuery({
    queryKey: [...KEY, 'margin', from, to, group],
    queryFn: () => report<MarginRowV2>('rpt2_margin', { ...range(from, to), p_group_by: group },
      ['so_count', 'pcs', 'issued_kg', 'sales_amount', 'cost_amount', 'gross_profit'], ['group_key']),
  });
}

export function useFulfilment(from: string, to: string) {
  return useQuery({
    queryKey: [...KEY, 'fulfilment', from, to],
    queryFn: () => report<FulfilmentRow>('rpt2_fulfilment', range(from, to),
      ['pcs', 'days_late'], ['delivery_date', 'schedule_id']),
  });
}

/** Open work of a flow in the caller's company (admin), for the switch. */
export function useFlowOpenWork(flow: FishFlowVersion, enabled: boolean) {
  return useQuery({
    queryKey: ['fish', 'flow-open-work', flow],
    enabled,
    queryFn: async (): Promise<OpenWork[]> => {
      const { data, error } = await supabase.rpc('fn_fish_flow_open_work', { p_flow: flow });
      if (error) throw error;
      return ((data ?? []) as OpenWork[]).map(r => ({ kind: r.kind, n: Number(r.n) }));
    },
  });
}

export function useSetFlowVersion() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (version: FishFlowVersion) => {
      const { data, error } = await supabase.rpc('fn_set_fish_flow_version', { p_version: version });
      if (error) throw error;
      return data as FishFlowVersion;
    },
    // Every Fish screen picks its flow from this setting.
    onSettled: () => qc.invalidateQueries({ queryKey: ['fish'] }),
  });
}
