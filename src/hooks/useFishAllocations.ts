import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useFishRole, useFishSettings } from '@/hooks/useFishQuery';
import type { FishRole } from '@/types/modules';

// ── Fish MRP P4: Module 3.0 demands and allocations (migration_v29) ──────────
//
// fish_demands / allocations: sales reads its own rows, purchase / ho_sales /
// executive / admin read the company's (RLS). v_allocations adds lot number,
// species, price and names for the same rows. Every write is an RPC.

export type DemandStatus = 'OPEN' | 'FULFILLED' | 'CANCELLED';
export type AllocStatus = 'ALLOCATED' | 'CONFIRMED' | 'CONSUMED' | 'CANCELLED' | 'EXPIRED';

export interface FishDemand {
  id:            string;
  company_id:    string;
  demand_no:     string;
  sales_user_id: string;
  customer_id:   string | null;
  species_id:    string;
  qty_kg:        number;
  needed_date:   string;
  status:        DemandStatus;
  note:          string | null;
  cancel_reason: string | null;
  created_at:    string;
  species?:  { code: string; name_th: string } | null;
  customer?: { code: string; name: string } | null;
}

export interface AllocationRow {
  id:                    string;
  company_id:            string;
  allocation_no:         string;
  lot_id:                string;
  lot_no:                string;
  species_id:            string;
  species:               string;
  demand_id:             string | null;
  demand_no:             string | null;
  sales_user_id:         string;
  sales_name:            string | null;
  qty_kg:                number;
  issued_kg:             number;
  status:                AllocStatus;
  is_expired:            boolean;
  allocated_by:          string | null;
  allocated_by_name:     string | null;
  expires_at:            string | null;
  confirmed_at:          string | null;
  cancel_reason:         string | null;
  approved_price_per_kg: number | null;
  created_at:            string;
}

export interface DirectoryUser {
  id:         string;
  company_id: string;
  full_name:  string | null;
  role:       FishRole;
}

const KEY = ['fish', 'allocations'] as const;
const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/** Status as the user should read it: past expiry counts as EXPIRED (decision 3). */
export function effectiveStatus(a: Pick<AllocationRow, 'status' | 'is_expired'>): AllocStatus {
  return a.is_expired ? 'EXPIRED' : a.status;
}

/** Does this allocation still count towards its demand? (migration_v29 decision 1) */
export function countsForDemand(a: Pick<AllocationRow, 'status' | 'is_expired'>): boolean {
  const s = effectiveStatus(a);
  return s === 'ALLOCATED' || s === 'CONFIRMED' || s === 'CONSUMED';
}

/**
 * Roles an admin may name in allocator_roles. Only these can open the
 * allocation page and read the pool and user directory it needs.
 */
export const ALLOCATOR_CANDIDATES: readonly FishRole[] = ['ho_sales', 'purchase'];

/** A-01: admin, or a candidate role listed in app_settings.allocator_roles. */
export function useIsAllocator(): boolean {
  const role = useFishRole();
  const { data: settings = [] } = useFishSettings();
  if (!role) return false;
  if (role === 'admin') return true;
  const v = settings.find(s => s.key === 'allocator_roles')?.value;
  const roles = Array.isArray(v) ? (v as string[]) : ['ho_sales', 'purchase'];
  return ALLOCATOR_CANDIDATES.includes(role) && roles.includes(role);
}

// ── Reads ─────────────────────────────────────────────────────────────────────

export function useFishDemands() {
  return useQuery({
    queryKey: [...KEY, 'demands'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_demands')
        .select('*, species:fish_species(code, name_th), customer:customers(code, name)')
        .order('needed_date', { ascending: true })
        .order('demand_no', { ascending: true })
        .order('id')
        .range(from, to));
      return data.map(r => ({ ...(r as FishDemand), qty_kg: num((r as FishDemand).qty_kg) }));
    },
  });
}

export function useAllocations() {
  return useQuery({
    queryKey: [...KEY, 'list'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('v_allocations')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to));
      return data.map(r => {
        const a = r as AllocationRow;
        return {
          ...a,
          qty_kg: num(a.qty_kg),
          issued_kg: num(a.issued_kg),
          approved_price_per_kg: a.approved_price_per_kg === null ? null : Number(a.approved_price_per_kg),
        };
      });
    },
  });
}

/** Allocations of one lot (same RLS as useAllocations), for the pool lot popup. */
export function useLotAllocations(lotId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'lot', lotId],
    enabled: enabled && !!lotId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('v_allocations')
        .select('*')
        .eq('lot_id', lotId!)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []).map(r => {
        const a = r as AllocationRow;
        return { ...a, qty_kg: num(a.qty_kg), issued_kg: num(a.issued_kg) };
      });
    },
  });
}

export interface AllocationFree {
  allocation_id: string;
  free_kg:       number;
  customer_id:   string | null;
}

/**
 * migration_v45: what each allocation still has free for a new SO line (not
 * issued, not on an open SO), and the customer of its demand. Same rows as
 * useAllocations.
 */
export function useAllocationFree() {
  return useQuery({
    queryKey: [...KEY, 'free'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .rpc('fn_allocation_free_rows')
        .order('allocation_id')
        .range(from, to));
      return new Map(data.map(r => {
        const f = r as AllocationFree;
        return [f.allocation_id, { ...f, free_kg: num(f.free_kg) }] as const;
      }));
    },
  });
}

/** v_user_directory — readable by admin, purchase, ho_sales, executive. */
export function useUserDirectory(enabled = true) {
  return useQuery({
    queryKey: [...KEY, 'directory'],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('v_user_directory').select('*').order('full_name');
      if (error) throw error;
      return (data ?? []) as DirectoryUser[];
    },
  });
}

// ── Writes (RPC only) ────────────────────────────────────────────────────────

function useAllocMutation<TVars, TResult = void>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'lots'] });        // pool balance
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });     // sellable lots
      qc.invalidateQueries({ queryKey: ['fish', 'notifications'] });
    },
  });
}

/** FR-3.1 — sales only. */
export function useCreateDemand() {
  return useAllocMutation(async (v: { species_id: string; qty_kg: number; needed_date: string; customer_id: string | null; note: string }) => {
    const { error } = await supabase.rpc('fn_create_demand', {
      p_species_id: v.species_id, p_qty_kg: v.qty_kg, p_needed_date: v.needed_date,
      p_customer_id: v.customer_id, p_note: v.note,
    });
    if (error) throw error;
  });
}

export function useCancelDemand() {
  return useAllocMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn_cancel_demand', { p_demand_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}

/** FR-3.2 — allocator roles + admin. */
export function useAllocate() {
  return useAllocMutation(async (v: { lot_id: string; sales_user_id: string; qty_kg: number; demand_id: string | null }) => {
    const { error } = await supabase.rpc('fn_allocate', {
      p_lot_id: v.lot_id, p_sales_user_id: v.sales_user_id, p_qty_kg: v.qty_kg, p_demand_id: v.demand_id,
    });
    if (error) throw error;
  });
}

export interface BookLineResult {
  lot_id:        string;
  lot_no:        string;
  requested_kg:  number;
  booked_kg:     number;
  allocation_id: string | null;
  allocation_no: string | null;
}

export interface BookResult {
  demand_id:     string;
  demand_no:     string;
  demand_status: DemandStatus;
  requested_kg:  number;
  booked_kg:     number;
  short_kg:      number;
  lines:         BookLineResult[];
}

/**
 * migration_v46 — a sales user books lots for a demand in one call: a new
 * demand (species, qty, date, customer, note) or more for an OPEN one
 * (demand_id). Each lot gives what it has now, at most what was asked.
 */
export function useBookLots() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      lines: { lot_id: string; qty_kg: number }[];
      demand_id?: string | null;
      species_id?: string; qty_kg?: number; needed_date?: string; customer_id?: string | null; note?: string;
    }): Promise<BookResult> => {
      const { data, error } = await supabase.rpc('fn_book_lots', {
        p_lines: v.lines,
        p_demand_id: v.demand_id ?? null,
        p_species_id: v.species_id ?? null,
        p_qty_kg: v.qty_kg ?? null,
        p_needed_date: v.needed_date ?? null,
        p_customer_id: v.customer_id ?? null,
        p_note: v.note ?? null,
      });
      if (error) throw error;
      const r = data as BookResult;
      return {
        ...r,
        requested_kg: num(r.requested_kg), booked_kg: num(r.booked_kg), short_kg: num(r.short_kg),
        lines: r.lines.map(l => ({ ...l, requested_kg: num(l.requested_kg), booked_kg: num(l.booked_kg) })),
      };
    },
    // Refetch whether it worked or not: a refusal often means the stock moved.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ['fish', 'lots'] });
      qc.invalidateQueries({ queryKey: ['fish', 'pricing'] });
      qc.invalidateQueries({ queryKey: ['fish', 'notifications'] });
    },
  });
}

/** FR-3.3 — the owning sales user only. */
export function useConfirmAllocation() {
  return useAllocMutation(async (id: string) => {
    const { error } = await supabase.rpc('fn_confirm_allocation', { p_id: id });
    if (error) throw error;
  });
}

export function useRejectAllocation() {
  return useAllocMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn_reject_allocation', { p_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}

/** FR-3.5 — admin. */
export function useCancelAllocation() {
  return useAllocMutation(async (v: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn_cancel_allocation', { p_id: v.id, p_reason: v.reason });
    if (error) throw error;
  });
}

/**
 * migration_v45 — the owning sales user or admin hands the free part back to
 * the pool. migration_v48 — `qty_kg` hands back only that much and keeps the
 * rest; leaving it out still releases everything that is free.
 */
export function useReleaseAllocation() {
  return useAllocMutation(async (v: { id: string; reason: string; qty_kg?: number }) => {
    const { error } = await supabase.rpc('fn_release_allocation', {
      p_id: v.id, p_reason: v.reason || null, p_qty_kg: v.qty_kg ?? null,
    });
    if (error) throw error;
  });
}

/** FR-3.5 — admin; returns how many allocations were marked EXPIRED. */
export function useExpireAllocations() {
  return useAllocMutation<void, number>(async () => {
    const { data, error } = await supabase.rpc('fn_expire_allocations');
    if (error) throw error;
    return Number(data ?? 0);
  });
}
