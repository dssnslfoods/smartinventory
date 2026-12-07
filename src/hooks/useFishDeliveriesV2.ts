import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useAuthStore } from '@/stores/authStore';
import type { SoStatus } from '@/hooks/useFishOrders';
import { PROOF_BUCKET, ProofUploadError, type DeliveryEvent, type DeliveryStatus } from '@/hooks/useFishDeliveries';

// ── Fish MRP flow v2, R7: one delivery per schedule (migration_v62) ──────────
//
// v2_ship_schedules: every closed production order (one schedule: date ×
// site) with its live delivery; ship_state READY means none yet.
// v2_deliveries: a delivery with what its note prints. Neither carries a
// price. logistics, ho_sales, executive, admin read the company's; sales
// their own orders'. Every change is an fn2_* RPC; proof photos go to the
// same private bucket as v1.

export type ShipState = 'READY' | DeliveryStatus;

export interface ShipSchedule {
  po_id:         string;
  po_no:         string;
  schedule_id:   string;
  so_id:         string;
  so_no:         string;
  so_status:     SoStatus;
  customer_name: string;
  site_name:     string;
  site_address:  string | null;
  delivery_date: string;
  lot_no:        string;
  species:       string;
  weight_class:  string;
  pcs:           number;
  output_kg:     number | null;
  packing:       string | null;
  completed_at:  string | null;
  delivery_id:   string | null;
  delivery_no:   string | null;
  planned_date:  string | null;
  ship_state:    ShipState;
}

export interface DeliveryV2 {
  id:               string;
  company_id:       string;
  delivery_no:      string;
  so_id:            string;
  po_id:            string;
  schedule_id:      string;
  route_name:       string | null;
  vehicle_plate:    string | null;
  driver_name:      string | null;
  stop_seq:         number | null;
  box_count:        number;
  planned_date:     string;
  status:           DeliveryStatus;
  dispatched_at:    string | null;
  delivered_at:     string | null;
  received_by:      string | null;
  fail_reason:      string | null;
  proof_path:       string | null;
  created_at:       string;
  so_no:            string;
  so_status:        SoStatus;
  customer_name:    string;
  customer_code:    string;
  sap_code:         string | null;
  contact_name:     string | null;
  phone:            string | null;
  site_name:        string;
  delivery_address: string | null;
  schedule_date:    string;
  po_no:            string;
  lot_no:           string;
  species:          string;
  weight_class:     string;
  pcs:              number;
  issued_kg:        number;
  output_kg:        number | null;
  tier1:            string | null;
  tier2:            string | null;
  tier3:            string | null;
  packing:          string | null;
}

export interface LabelRow {
  box_no:        number;
  box_count:     number;
  origin_code:   string;
  customer_name: string;
  site_name:     string;
  delivery_date: string;
  delivery_no:   string;
  so_no:         string;
  width_mm:      number;
  height_mm:     number;
}

const KEY = ['fish', 'deliveries-v2'] as const;
const PROOF_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

// ── Reads ─────────────────────────────────────────────────────────────────────

/** FR2-6.5 — live status: postgres_changes on fish_deliveries under its RLS. */
export function useDeliveryFeedV2() {
  const qc = useQueryClient();
  const companyId = useAuthStore(s => s.profile?.company_id ?? null);
  useEffect(() => {
    if (!companyId) return;
    const channel = supabase
      .channel(`fish-deliveries-v2-${crypto.randomUUID()}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'fish_deliveries', filter: `company_id=eq.${companyId}` },
        () => {
          qc.invalidateQueries({ queryKey: KEY });
          qc.invalidateQueries({ queryKey: ['fish', 'orders-v2'] });
        })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [companyId, qc]);
}

/** FR2-6.1 — closed schedules and where each stands. */
export function useShipSchedules() {
  return useQuery({
    queryKey: [...KEY, 'schedules'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v2_ship_schedules').select('*').order('delivery_date').order('po_no').range(from, to));
      return data.map(r => {
        const x = r as Record<string, unknown>;
        return { ...(x as unknown as ShipSchedule), pcs: num(x.pcs), output_kg: numOrNull(x.output_kg) };
      });
    },
  });
}

function normalise(x: Record<string, unknown>): DeliveryV2 {
  return {
    ...(x as unknown as DeliveryV2),
    box_count: num(x.box_count), pcs: num(x.pcs), issued_kg: num(x.issued_kg), output_kg: numOrNull(x.output_kg),
    stop_seq: numOrNull(x.stop_seq),
  };
}

/** Every delivery the caller may read, or those of one sales order. */
export function useDeliveriesV2(soId?: string, enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'list', soId ?? 'all'],
    enabled,
    refetchInterval: 60_000,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => {
        let q = supabase.from('v2_deliveries').select('*');
        if (soId) q = q.eq('so_id', soId);
        return q.order('planned_date', { ascending: false }).order('delivery_no').range(from, to);
      });
      return data.map(r => normalise(r as Record<string, unknown>));
    },
  });
}

export function useDeliveryV2(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('v2_deliveries').select('*').eq('id', id as string).maybeSingle();
      if (error) throw error;
      return data ? normalise(data as Record<string, unknown>) : null;
    },
  });
}

export function useDeliveryEventsV2(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'events', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_delivery_events').select('*').eq('delivery_id', id as string).order('event_at');
      if (error) throw error;
      return (data ?? []) as DeliveryEvent[];
    },
  });
}

/** FR2-6.4 — one row per box. */
export function useLabelRows(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'labels', id],
    enabled: !!id,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn2_label_rows', { p_delivery_id: id as string });
      if (error) throw error;
      return ((data ?? []) as LabelRow[]).map(r => ({
        ...r, box_no: num(r.box_no), box_count: num(r.box_count), width_mm: num(r.width_mm), height_mm: num(r.height_mm),
      }));
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useDeliveryMutationV2<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'deliveries'] });
      qc.invalidateQueries({ queryKey: ['fish', 'orders-v2'] });
      qc.invalidateQueries({ queryKey: ['fish', 'workflow'] });
    },
  });
}

export interface PlanInputV2 {
  planned_date:  string;
  box_count:     number;
  route_name:    string;
  vehicle_plate: string;
  driver_name:   string;
  stop_seq:      number | null;
}

/** FR2-6.3 — plan a schedule's delivery, or correct one still PLANNED. */
export function useSavePlanV2() {
  return useDeliveryMutationV2(async (v: PlanInputV2 & { poId?: string; deliveryId?: string }) => {
    const plan = {
      p_planned_date: v.planned_date, p_box_count: v.box_count, p_route_name: v.route_name,
      p_vehicle_plate: v.vehicle_plate, p_driver_name: v.driver_name, p_stop_seq: v.stop_seq,
    };
    const { data, error } = v.deliveryId
      ? await supabase.rpc('fn2_update_delivery_plan', { p_delivery_id: v.deliveryId, ...plan })
      : await supabase.rpc('fn2_plan_delivery', { p_po_id: v.poId, ...plan });
    if (error) throw error;
    return data as { id: string; delivery_no: string };
  });
}

export function useUpdateDeliveryStatusV2() {
  return useDeliveryMutationV2(async (v: { id: string; status: 'DISPATCHED' | 'IN_TRANSIT'; note: string }) => {
    const { error } = await supabase.rpc('fn2_update_delivery_status', {
      p_delivery_id: v.id, p_status: v.status, p_note: v.note,
    });
    if (error) throw error;
  });
}

/** Uploads the photo first, then confirms with its path (as v1). */
export function useConfirmDeliveryV2() {
  return useDeliveryMutationV2(async (v: { delivery: Pick<DeliveryV2, 'id' | 'company_id'>; received_by: string; proof: File | null }) => {
    let path: string | null = null;
    if (v.proof) {
      path = `${v.delivery.company_id}/${v.delivery.id}/${crypto.randomUUID()}.${PROOF_EXT[v.proof.type]}`;
      const up = await supabase.storage.from(PROOF_BUCKET).upload(path, v.proof, { contentType: v.proof.type });
      if (up.error) throw new ProofUploadError(up.error.message);
    }
    const { error } = await supabase.rpc('fn2_confirm_delivery', {
      p_delivery_id: v.delivery.id, p_received_by: v.received_by, p_proof_path: path,
    });
    if (error) throw error;
  });
}

export function useFailDeliveryV2() {
  return useDeliveryMutationV2(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn2_fail_delivery', { p_delivery_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}
