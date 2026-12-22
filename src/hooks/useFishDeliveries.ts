import { useEffect, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useAuthStore } from '@/stores/authStore';
import type { LatLng } from '@/lib/geo';
import { GoogleRoutesError, hasGoogleMaps, roadMatrix, roadRoute } from '@/lib/googleRoutes';

// ── Fish MRP P7: Module 6.0 deliveries (migration_v32) ───────────────────────
//
// deliveries / delivery_events follow RLS: logistics, ho_sales, executive,
// admin see the company's, sales the deliveries of its own SOs.
// v_so_for_delivery adds customer, address and lines without price or cost.
// Every change is an RPC; the proof photo goes to a private bucket.

export type DeliveryStatus = 'PLANNED' | 'DISPATCHED' | 'IN_TRANSIT' | 'DELIVERED' | 'FAILED';

export interface Delivery {
  id:            string;
  company_id:    string;
  delivery_no:   string;
  so_id:         string;
  route_name:    string | null;
  vehicle_plate: string | null;
  driver_name:   string | null;
  stop_seq:      number | null;
  planned_date:  string;
  status:        DeliveryStatus;
  dispatched_at: string | null;
  delivered_at:  string | null;
  received_by:   string | null;
  fail_reason:   string | null;
  proof_path:    string | null;
  created_at:    string;
}

export interface DeliveryEvent {
  id:          string;
  delivery_id: string;
  status:      DeliveryStatus;
  note:        string | null;
  event_at:    string;
}

interface SoDeliveryRow {
  so_id:            string;
  so_no:            string;
  so_status:        'READY_TO_SHIP' | 'IN_DELIVERY' | 'DELIVERED';
  customer_name:    string;
  contact_name:     string | null;
  phone:            string | null;
  delivery_address: string | null;
  delivery_date:    string;
  so_note:          string | null;
  so_line_id:       string;
  line_no:          number;
  species:          string;
  lot_no:           string;
  ordered_qty_kg:   number;
  output_qty_kg:    number | null;
  output_note:      string | null;
}

export interface SoForDelivery extends Omit<SoDeliveryRow,
  'so_line_id' | 'line_no' | 'species' | 'lot_no' | 'ordered_qty_kg' | 'output_qty_kg' | 'output_note'> {
  lines: SoDeliveryRow[];
}

const KEY = ['fish', 'deliveries'] as const;

export const PROOF_BUCKET = 'delivery-proof';
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;
const PROOF_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/**
 * Planned date a new delivery starts with: the SO's delivery date, so it lands
 * on that day's route; today when that date has passed or is missing.
 * Both are 'YYYY-MM-DD', which compare as strings.
 */
export function defaultPlanDate(dueDate: string | null | undefined, today: string): string {
  return dueDate && dueDate >= today ? dueDate : today;
}

/** Mirrors the bucket's own limits, so a bad file is caught before upload. */
export function isValidProof(f: Pick<File, 'type' | 'size'>): boolean {
  return f.type in PROOF_EXT && f.size <= PROOF_MAX_BYTES;
}

// ── Reads ─────────────────────────────────────────────────────────────────────

/** FR-6.3 — live status: postgres_changes under the table's RLS. */
export function useDeliveryFeed() {
  const qc = useQueryClient();
  const companyId = useAuthStore(s => s.profile?.company_id ?? null);
  useEffect(() => {
    if (!companyId) return;
    // A fresh topic per mount: callbacks cannot be added to a joined channel.
    const channel = supabase
      .channel(`fish-deliveries-${crypto.randomUUID()}`)
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'deliveries', filter: `company_id=eq.${companyId}` },
        () => {
          qc.invalidateQueries({ queryKey: KEY });
          qc.invalidateQueries({ queryKey: ['fish', 'orders'] });
        })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [companyId, qc]);
}

export function useDeliveries() {
  return useQuery({
    queryKey: [...KEY, 'list'],
    refetchInterval: 60_000,            // fallback when the socket drops
    queryFn: async () => {
      return fetchAllRows<Delivery>((from, to) => supabase
        .from('deliveries').select('*').order('planned_date', { ascending: false }).order('id').range(from, to));
    },
  });
}

export function useDeliveryEvents(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'events', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('delivery_events').select('*').eq('delivery_id', id!).order('event_at');
      if (error) throw error;
      return (data ?? []) as DeliveryEvent[];
    },
  });
}

/** v_so_for_delivery grouped per SO. */
export function useSosForDelivery() {
  const q = useQuery({
    queryKey: [...KEY, 'sos'],
    refetchInterval: 60_000,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v_so_for_delivery').select('*').order('line_no').order('so_line_id').range(from, to));
      return data.map(r => {
        const x = r as SoDeliveryRow;
        return {
          ...x,
          ordered_qty_kg: Number(x.ordered_qty_kg),
          output_qty_kg: x.output_qty_kg === null ? null : Number(x.output_qty_kg),
        };
      });
    },
  });
  const sos = useMemo(() => {
    const m = new Map<string, SoForDelivery>();
    for (const r of q.data ?? []) {
      const so = m.get(r.so_id);
      if (so) so.lines.push(r);
      else m.set(r.so_id, {
        so_id: r.so_id, so_no: r.so_no, so_status: r.so_status, customer_name: r.customer_name,
        contact_name: r.contact_name, phone: r.phone, delivery_address: r.delivery_address,
        delivery_date: r.delivery_date, so_note: r.so_note, lines: [r],
      });
    }
    return m;
  }, [q.data]);
  return { ...q, sos };
}

/** Short-lived link to a private proof photo. */
export async function proofUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(PROOF_BUCKET).createSignedUrl(path, 120);
  if (error) throw error;
  return data.signedUrl;
}

// ── Writes ────────────────────────────────────────────────────────────────────

function useDeliveryMutation<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'orders'] });
      qc.invalidateQueries({ queryKey: ['fish', 'deliveries-v2'] });
    },
  });
}

/** Which routing RPCs to call: v1 deliveries (v54/v55) or v2 (v62). */
export type RouteFlow = 'v1' | 'v2';
const STOPS_RPC = { v1: 'fn_delivery_stops', v2: 'fn2_delivery_stops' } as const;
const ROUTE_RPC = { v1: 'fn_route_deliveries', v2: 'fn2_route_deliveries' } as const;
const ROAD_RPC  = { v1: 'fn_route_deliveries_by_road', v2: 'fn2_route_deliveries_by_road' } as const;

export interface PlanInput {
  planned_date:  string;
  route_name:    string;
  vehicle_plate: string;
  driver_name:   string;
  stop_seq:      number | null;
}

/** FR-6.1 plan a new delivery, or correct one that is still PLANNED. */
export function useSavePlan() {
  return useDeliveryMutation(async (v: PlanInput & { soId?: string; deliveryId?: string }) => {
    const plan = {
      p_planned_date: v.planned_date, p_route_name: v.route_name,
      p_vehicle_plate: v.vehicle_plate, p_driver_name: v.driver_name, p_stop_seq: v.stop_seq,
    };
    const { data, error } = v.deliveryId
      ? await supabase.rpc('fn_update_delivery_plan', { p_delivery_id: v.deliveryId, ...plan })
      : await supabase.rpc('fn_plan_delivery', { p_so_id: v.soId, ...plan });
    if (error) throw error;
    return data as Delivery;
  });
}

/** FR-6.3 */
export function useUpdateDeliveryStatus() {
  return useDeliveryMutation(async (v: { id: string; status: 'DISPATCHED' | 'IN_TRANSIT'; note: string }) => {
    const { error } = await supabase.rpc('fn_update_delivery_status', {
      p_delivery_id: v.id, p_status: v.status, p_note: v.note,
    });
    if (error) throw error;
  });
}

/** Thrown when the photo itself could not be stored, so the UI can say so. */
export class ProofUploadError extends Error {}

/** FR-6.4 — uploads the photo first, then confirms with its path. */
export function useConfirmDelivery() {
  return useDeliveryMutation(async (v: { delivery: Delivery; received_by: string; proof: File | null }) => {
    let path: string | null = null;
    if (v.proof) {
      path = `${v.delivery.company_id}/${v.delivery.id}/${crypto.randomUUID()}.${PROOF_EXT[v.proof.type]}`;
      const up = await supabase.storage.from(PROOF_BUCKET).upload(path, v.proof, { contentType: v.proof.type });
      if (up.error) throw new ProofUploadError(up.error.message);
    }
    const { error } = await supabase.rpc('fn_confirm_delivery', {
      p_delivery_id: v.delivery.id, p_received_by: v.received_by, p_proof_path: path,
    });
    if (error) throw error;
  });
}

/** FR-6.4 */
export function useFailDelivery() {
  return useDeliveryMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn_fail_delivery', { p_delivery_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}

// ── v54: routing one day ─────────────────────────────────────────────────────

/** One delivery of the day, with its customer's point (fn_delivery_stops). */
export interface DeliveryStop {
  delivery_id:      string;
  delivery_no:      string;
  so_no:            string;
  status:           DeliveryStatus;
  route_name:       string | null;
  stop_seq:         number | null;
  customer_name:    string;
  delivery_address: string | null;
  lat:              number | null;
  lng:              number | null;
}

export function useDeliveryStops(date: string, enabled = true, flow: RouteFlow = 'v1') {
  return useQuery({
    queryKey: [...KEY, 'stops', flow, date],
    enabled: enabled && !!date,
    queryFn: async () => {
      const { data, error } = await supabase.rpc(STOPS_RPC[flow], { p_date: date });
      if (error) throw error;
      return ((data ?? []) as DeliveryStop[]).map(s => ({
        ...s,
        lat: s.lat === null ? null : Number(s.lat),
        lng: s.lng === null ? null : Number(s.lng),
      }));
    },
  });
}

export type RoutedStop = { delivery_id: string; stop_seq: number; leg_km: number | null };
/** How the order was decided: by road (Google), or straight line (v54). */
export type RouteMode = 'road' | 'straight' | 'straight-fallback';

/**
 * Order the day's PLANNED deliveries nearest first (route_name '' = all).
 * With a Google key: by driving distance (v55), falling back to the straight
 * line (v54) when Google does not answer or v55 is not applied yet.
 */
export function useRouteDeliveries(flow: RouteFlow = 'v1') {
  return useDeliveryMutation(async (v: {
    date: string; route_name: string; depot: LatLng | null; stops: DeliveryStop[];
  }): Promise<{ rows: RoutedStop[]; mode: RouteMode }> => {
    const straight = async (mode: RouteMode) => {
      const { data, error } = await supabase.rpc(ROUTE_RPC[flow], {
        p_date: v.date, p_route_name: v.route_name || null,
      });
      if (error) throw error;
      return { rows: (data ?? []) as RoutedStop[], mode };
    };
    if (!hasGoogleMaps() || !v.depot) return straight('straight');

    // The stops the database expects in the table: PLANNED, on this route, with a point.
    const pts = v.stops
      .filter(s => s.status === 'PLANNED' && (!v.route_name || s.route_name === v.route_name)
        && s.lat !== null && s.lng !== null)
      .sort((a, b) => (a.stop_seq ?? 1e9) - (b.stop_seq ?? 1e9) || a.delivery_no.localeCompare(b.delivery_no));
    let meters: (number | null)[][];
    try {
      meters = await roadMatrix([v.depot, ...pts.map(s => ({ lat: s.lat!, lng: s.lng! }))]);
    } catch (e) {
      if (e instanceof GoogleRoutesError) return straight('straight-fallback');
      throw e;
    }
    const { data, error } = await supabase.rpc(ROAD_RPC[flow], {
      p_date: v.date, p_route_name: v.route_name || null,
      p_ids: pts.map(s => s.delivery_id), p_meters: meters,
    });
    // PGRST202: the function is not there — migration v55 not applied yet.
    if (error?.code === 'PGRST202') return straight('straight-fallback');
    if (error) throw error;
    return { rows: (data ?? []) as RoutedStop[], mode: 'road' };
  });
}

/**
 * v69 — flow v2 only: store the order set by hand. `ids` is every PLANNED
 * delivery of the day (on the route, '' = all), first stop first; the database
 * refuses a list that no longer matches the day (E_INVALID_STATE).
 */
export function useSetStopOrder() {
  return useDeliveryMutation(async (v: { date: string; route_name: string; ids: string[] }) => {
    const { error } = await supabase.rpc('fn2_set_stop_order', {
      p_date: v.date, p_route_name: v.route_name || null, p_ids: v.ids,
    });
    if (error) throw error;
  });
}

/**
 * The road through the points in order (first = depot), for the Google map and
 * the km/minutes beside each stop. Cached per set of points so a page view
 * asks Google once, not on every render.
 */
export function useRoadRoute(points: LatLng[]) {
  const key = points.map(p => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join(';');
  return useQuery({
    queryKey: ['fish', 'road-route', key],
    enabled: hasGoogleMaps() && points.length >= 2,
    staleTime: Infinity,
    gcTime: 60 * 60 * 1000,
    retry: false,
    queryFn: () => roadRoute(points),
  });
}
