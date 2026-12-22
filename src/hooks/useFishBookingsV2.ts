import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import type { LinePayload, SchedulePayload } from '@/lib/fishBookingDraft';

// ── Fish MRP flow v2, R4: bookings in pieces (migration_v59) ──────────────────
//
// fish_bookings: purchase, ho_sales, executive and admin read every booking;
// sales its own (RLS). Lines come through v2_booking_lines, which adds the lot,
// class and the estimated amount that sales cannot read from fish_lot_groups.
// Nothing here carries cost. Every change is an fn2_* RPC.

export type BookingStatus = 'OPEN' | 'CLOSED' | 'CANCELLED';

export interface Booking {
  id:            string;
  company_id:    string;
  booking_no:    string;
  customer_id:   string;
  sales_user_id: string | null;
  status:        BookingStatus;
  note:          string | null;
  cancel_reason: string | null;
  created_at:    string;
  customer:      { code: string; name: string; sap_code: string | null } | null;
}

export interface BookingLine {
  line_id:        string;
  booking_id:     string;
  booking_no:     string;
  booking_status: BookingStatus;
  customer_id:    string;
  sales_user_id:  string | null;
  lot_group_id:   string;
  lot_id:         string;
  lot_no:         string;
  species:        string;
  weight_class:   string;
  min_kg:         number;
  pcs:            number;
  released_pcs:   number;
  open_pcs:       number;
  /** the purchase side's price, locked by the booking */
  price_per_kg:   number;
  /** v74 — the customer's price sales set; null on a booking made before it */
  sale_price_per_kg: number | null;
  price_round_id: string;
  round_no:       number;
  avg_kg:         number | null;
  est_amount:     number | null;
  release_note:   string | null;
  created_at:     string;
  /** pieces in sales orders that are not cancelled (v60) */
  in_so_pcs:      number;
  /** open pieces no order holds: what may be re-planned, given back or ordered */
  free_pcs:       number;
}

export interface BookingSchedule {
  id:              string;
  booking_line_id: string;
  delivery_date:   string;
  site_id:         string;
  pcs:             number;
  site:            { name: string } | null;
}

const KEY = ['fish', 'bookings'] as const;

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function normaliseLine(raw: Record<string, unknown>): BookingLine {
  return {
    ...(raw as unknown as BookingLine),
    min_kg: num(raw.min_kg), pcs: num(raw.pcs), released_pcs: num(raw.released_pcs),
    open_pcs: num(raw.open_pcs), price_per_kg: num(raw.price_per_kg), sale_price_per_kg: numOrNull(raw.sale_price_per_kg), round_no: num(raw.round_no),
    avg_kg: numOrNull(raw.avg_kg), est_amount: numOrNull(raw.est_amount),
    in_so_pcs: num(raw.in_so_pcs), free_pcs: num(raw.free_pcs),
  };
}

// ── Reads ─────────────────────────────────────────────────────────────────────

export function useBookings() {
  return useQuery({
    queryKey: [...KEY, 'list'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_bookings')
        .select('id, company_id, booking_no, customer_id, sales_user_id, status, note, cancel_reason, created_at, '
              + 'customer:customers(code, name, sap_code)')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data as unknown as Booking[];
    },
  });
}

export function useBooking(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_bookings')
        .select('id, company_id, booking_no, customer_id, sales_user_id, status, note, cancel_reason, created_at, '
              + 'customer:customers(code, name, sap_code)')
        .eq('id', id as string)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as unknown as Booking | null;
    },
  });
}

/** Lines of one booking, or of every booking the caller may read. */
export function useBookingLines(bookingId?: string) {
  return useQuery({
    queryKey: [...KEY, 'lines', bookingId ?? 'all'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => {
        let q = supabase.from('v2_booking_lines').select('*');
        if (bookingId) q = q.eq('booking_id', bookingId);
        return q.order('created_at').order('line_id').range(from, to);
      });
      return data.map(r => normaliseLine(r as Record<string, unknown>));
    },
  });
}

export function useBookingSchedules(lineIds: string[]) {
  const ids = [...lineIds].sort();
  return useQuery({
    queryKey: [...KEY, 'schedules', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_schedules')
        .select('id, booking_line_id, delivery_date, site_id, pcs, site:fish_customer_sites(name)')
        .in('booking_line_id', ids)
        .order('delivery_date')
        .order('id')
        .range(from, to));
      return (data as unknown as BookingSchedule[]).map(s => ({ ...s, pcs: num(s.pcs) }));
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useBookingMutation<TVars, TOut>(fn: (vars: TVars) => Promise<TOut>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      // Held pieces changed: the sellable list and the pool.
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });
      qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
      qc.invalidateQueries({ queryKey: ['fish', 'workflow'] });
      qc.invalidateQueries({ queryKey: ['fish', 'orders-v2'] });
    },
  });
}

/** FR2-3.1–3.4 — book every line or none, oldest lot first (v73); returns the new booking id. */
export function useBook() {
  return useBookingMutation(async (v: { customerId: string; lines: LinePayload[]; note: string }) => {
    const { data, error } = await supabase.rpc('fn2_book_species', {
      p_customer_id: v.customerId, p_lines: v.lines, p_note: v.note.trim() || null,
    });
    if (error) throw error;
    return (data as { id: string }).id;
  });
}

/**
 * FR2-3.5 — one delivery plan for the booking's lines of one size; a plan short
 * of the free pieces gives the rest back, newest lot first (v73).
 */
export function useSetBookingPlan() {
  return useBookingMutation(async (v: { lineIds: string[]; schedules: SchedulePayload[]; reason: string }) => {
    const { error } = await supabase.rpc('fn2_set_booking_plan', {
      p_line_ids: v.lineIds, p_schedules: v.schedules, p_reason: v.reason.trim() || null,
    });
    if (error) throw error;
  });
}

/** FR2-3.5 / BR2-16 — cancel the booking; every free piece goes back, what orders hold stays. */
export function useCancelBooking() {
  return useBookingMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn2_cancel_booking', { p_booking_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}
