import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useAuthStore } from '@/stores/authStore';
import type { ImportCustomerRow } from '@/lib/fishCustomerImport';
import { MULTI_SPEC_TIERS, SPEC_TIERS } from '@/lib/fishOrderDraft';

// ── SmartFishFlow v2 master data (migration_v56, phase R1) ───────────────────
//
// Master tables are written directly, as in v1 (RLS: admin, and sales for
// customer sites); company_id comes from the column default, the value the
// write policy checks. The import, the search and the flow switch are RPCs.

// NUMERIC columns arrive as strings.
const num = (v: unknown): number => Number(v);
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

// ── Weight classes (FR2-0.1) ─────────────────────────────────────────────────

export interface WeightClass {
  id:         string;
  species_id: string;
  name:       string;
  min_kg:     number;
  max_kg:     number;
  /** v64 — the SAP product code of fish in this class, e.g. F10100002 */
  sap_item_code: string | null;
  sort_order: number;
  is_active:  boolean;
}

export function useWeightClasses() {
  return useQuery({
    queryKey: ['fish', 'weight-classes'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_weight_classes')
        .select('id, species_id, name, min_kg, max_kg, sap_item_code, sort_order, is_active')
        .order('sort_order')
        .order('min_kg');
      if (error) throw error;
      return (data ?? []).map(r => ({ ...r, min_kg: num(r.min_kg), max_kg: num(r.max_kg) })) as WeightClass[];
    },
  });
}

export function useSaveWeightClass() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<WeightClass, 'id'> & { id?: string }) => {
      const { id, ...row } = input;
      const { error } = id
        ? await supabase.from('fish_weight_classes').update(row).eq('id', id)
        : await supabase.from('fish_weight_classes').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'weight-classes'] }); },
  });
}

// ── Cut and packing options (FR2-0.6) ────────────────────────────────────────

export const CUT_TIERS = SPEC_TIERS;
export type CutTier = typeof CUT_TIERS[number];
/** v64 — groups a line may pick several options from; Tier 1–3 take one. */
export const MULTI_TIERS = MULTI_SPEC_TIERS;

export interface CutOption {
  id:               string;
  tier:             CutTier;
  name:             string;
  /** Baht per kg; null means the option does not change the price. */
  price_adj_per_kg: number | null;
  sort_order:       number;
  is_active:        boolean;
  /** v64 — an "อื่นๆ (ระบุ)" option: the order line must say what. */
  requires_detail:  boolean;
}

export function useCutOptions() {
  return useQuery({
    queryKey: ['fish', 'cut-options'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_cut_options')
        .select('id, tier, name, price_adj_per_kg, sort_order, is_active, requires_detail')
        .order('sort_order')
        .order('name');
      if (error) throw error;
      return (data ?? []).map(r => ({ ...r, price_adj_per_kg: numOrNull(r.price_adj_per_kg) })) as CutOption[];
    },
  });
}

export function useSaveCutOption() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<CutOption, 'id'> & { id?: string }) => {
      const { id, ...row } = input;
      const { error } = id
        ? await supabase.from('fish_cut_options').update(row).eq('id', id)
        : await supabase.from('fish_cut_options').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'cut-options'] }); },
  });
}

// ── Label formats (FR2-0.8) ──────────────────────────────────────────────────

/** Used when the company has no default label format (SRS v2 A2-07). */
export const DEFAULT_LABEL_MM = { width_mm: 100, height_mm: 75 } as const;

export interface LabelFormat {
  id:         string;
  name:       string;
  width_mm:   number;
  height_mm:  number;
  is_default: boolean;
}

export function useLabelFormats() {
  return useQuery({
    queryKey: ['fish', 'label-formats'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_label_formats')
        .select('id, name, width_mm, height_mm, is_default')
        .order('is_default', { ascending: false })
        .order('name');
      if (error) throw error;
      return (data ?? []).map(r => ({ ...r, width_mm: num(r.width_mm), height_mm: num(r.height_mm) })) as LabelFormat[];
    },
  });
}

export function useSaveLabelFormat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<LabelFormat, 'id'> & { id?: string }) => {
      const { id, ...row } = input;
      // One default per company (a unique index): clear the old one first.
      if (row.is_default) {
        let q = supabase.from('fish_label_formats').update({ is_default: false }).eq('is_default', true);
        if (id) q = q.neq('id', id);
        const { error } = await q;
        if (error) throw error;
      }
      const { error } = id
        ? await supabase.from('fish_label_formats').update(row).eq('id', id)
        : await supabase.from('fish_label_formats').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'label-formats'] }); },
  });
}

// ── Customer sites (FR2-0.5) ─────────────────────────────────────────────────

export interface CustomerSite {
  id:          string;
  customer_id: string;
  name:        string;
  address:     string | null;
  lat:         number | null;
  lng:         number | null;
  is_primary:  boolean;
  is_active:   boolean;
}

export function useCustomerSites(customerId: string | null) {
  return useQuery({
    queryKey: ['fish', 'customer-sites', customerId],
    enabled: !!customerId,
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('fish_customer_sites')
        .select('id, customer_id, name, address, lat, lng, is_primary, is_active')
        .eq('customer_id', customerId as string)
        .order('is_primary', { ascending: false })
        .order('name')
        .order('id')
        .range(from, to));
      return (data as CustomerSite[]).map(r => ({ ...r, lat: numOrNull(r.lat), lng: numOrNull(r.lng) }));
    },
  });
}

export function useSaveCustomerSite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<CustomerSite, 'id'> & { id?: string }) => {
      const { id, ...row } = input;
      // One primary per customer (a unique index): clear the old one first.
      if (row.is_primary) {
        let q = supabase.from('fish_customer_sites').update({ is_primary: false })
          .eq('customer_id', row.customer_id).eq('is_primary', true);
        if (id) q = q.neq('id', id);
        const { error } = await q;
        if (error) throw error;
      }
      const { error } = id
        ? await supabase.from('fish_customer_sites').update(row).eq('id', id)
        : await supabase.from('fish_customer_sites').insert(row);
      if (error) throw error;
    },
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: ['fish', 'customer-sites', v.customer_id] }); },
  });
}

// ── Customer import (FR2-0.3) ────────────────────────────────────────────────

export function useImportCustomers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (rows: ImportCustomerRow[]) => {
      const { data, error } = await supabase.rpc('fn2_import_customers', { p_rows: rows });
      if (error) throw error;
      return data as { inserted: number; updated: number };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fish', 'customers'] });
      qc.invalidateQueries({ queryKey: ['fish', 'customer-sites'] });
    },
  });
}

// ── Customer search (FR2-0.4) ────────────────────────────────────────────────

export interface CustomerHit {
  id:       string;
  sap_code: string;
  code:     string;
  name:     string;
  address:  string | null;
}

/** Text-clue search; the server answers only from two characters up. */
export function useSearchCustomers(q: string) {
  const term = q.trim();
  return useQuery({
    queryKey: ['fish', 'customer-search', term],
    enabled: term.length >= 2,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn2_search_customers', { p_q: term });
      if (error) throw error;
      return (data ?? []) as CustomerHit[];
    },
  });
}

// ── Flow version (FR2-0.9) ───────────────────────────────────────────────────

export type FishFlowVersion = 'v1' | 'v2';

/** Anything but an explicit "v2" — no row, a read failure — means v1. */
export function flowVersionOf(value: unknown): FishFlowVersion {
  return value === 'v2' ? 'v2' : 'v1';
}

export function useFishFlowVersion() {
  const companyId = useAuthStore(s => s.profile?.company_id ?? null);
  return useQuery({
    queryKey: ['fish', 'flow-version', companyId],
    enabled: !!companyId,
    queryFn: async (): Promise<FishFlowVersion> => {
      const { data, error } = await supabase
        .from('app_settings')
        .select('value')
        .eq('company_id', companyId as string)
        .eq('key', 'fish_flow_version')
        .maybeSingle();
      if (error) return 'v1';
      return flowVersionOf(data?.value);
    },
  });
}
