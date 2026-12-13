import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { fetchAllRows } from '@/lib/fetchAllRows';
import { useAuthStore } from '@/stores/authStore';
import type { FishRole } from '@/types/modules';

// ── Fish MRP data access (P1 Foundation) ─────────────────────────────────────
//
// Reads go straight to the tables; RLS (migration_v13) decides what comes back.
// Master tables are writable directly by the roles in SRS 6.7 — transaction
// tables in later phases go through RPCs instead.

export interface FishSpecies {
  id:         string;
  company_id: string;
  code:       string;
  name_th:    string;
  is_active:  boolean;
  created_at: string;
  updated_at: string;
}

export interface FishCustomer {
  id:           string;
  company_id:   string;
  code:         string;
  name:         string;
  address:      string | null;
  contact_name: string | null;
  phone:        string | null;
  /** v54 — a point on the map, both or neither. */
  lat:          number | null;
  lng:          number | null;
  /** v56 — SAP customer code; flow v2 books only customers that have one. */
  sap_code:     string | null;
  is_active:    boolean;
  created_at:   string;
  updated_at:   string;
}

export interface AppSetting {
  company_id: string;
  key:        string;
  value:      unknown;
  updated_at: string;
}

export interface FishNotification {
  id:         string;
  company_id: string;
  user_id:    string;
  title:      string;
  body:       string | null;
  link:       string | null;
  read_at:    string | null;
  created_at: string;
}

export interface FishAuditRow {
  id:         number;
  company_id: string | null;
  table_name: string;
  record_id:  string | null;
  action:     string;
  old_data:   Record<string, unknown> | null;
  new_data:   Record<string, unknown> | null;
  user_id:    string | null;
  at:         string;
}

/** The caller's Fish MRP role, as the database would compute it. */
export function useFishRole(): FishRole | null {
  const { moduleRole } = useAuthStore();
  return (moduleRole('fish_mrp') as FishRole | null) ?? null;
}

// ── Species ───────────────────────────────────────────────────────────────────

export function useFishSpecies() {
  return useQuery({
    queryKey: ['fish', 'species'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_species')
        .select('*')
        .order('code');
      if (error) throw error;
      return (data ?? []) as FishSpecies[];
    },
  });
}

export function useSaveSpecies() {
  const qc = useQueryClient();
  const { profile } = useAuthStore();

  return useMutation({
    mutationFn: async (input: Partial<FishSpecies> & { code: string; name_th: string }) => {
      if (input.id) {
        const { error } = await supabase
          .from('fish_species')
          .update({ code: input.code, name_th: input.name_th, is_active: input.is_active ?? true })
          .eq('id', input.id);
        if (error) throw error;
        return;
      }
      const { error } = await supabase.from('fish_species').insert({
        company_id: profile?.company_id,
        code:       input.code,
        name_th:    input.name_th,
        is_active:  input.is_active ?? true,
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'species'] }); },
  });
}

// ── Processing methods (v51) ──────────────────────────────────────────────────

/** v51 — how a line is to be cut (รูปแบบการแปรรูป); admin keeps the list. */
export interface ProcessingMethod {
  id:         string;
  company_id: string;
  code:       string;
  name_th:    string;
  sort_order: number;
  is_active:  boolean;
}

export function useProcessingMethods() {
  return useQuery({
    queryKey: ['fish', 'processing-methods'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_processing_methods')
        .select('id, company_id, code, name_th, sort_order, is_active')
        .order('sort_order')
        .order('code');
      if (error) throw error;
      return (data ?? []) as ProcessingMethod[];
    },
  });
}

export function useSaveProcessingMethod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<ProcessingMethod, 'id' | 'company_id'> & { id?: string }) => {
      const row = { code: input.code, name_th: input.name_th, sort_order: input.sort_order, is_active: input.is_active };
      // company_id comes from the column default (get_my_company_id), the
      // same value the write policy checks.
      const { error } = input.id
        ? await supabase.from('fish_processing_methods').update(row).eq('id', input.id)
        : await supabase.from('fish_processing_methods').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'processing-methods'] }); },
  });
}

// ── Depots (v54) ──────────────────────────────────────────────────────────────

/** v54 — where deliveries leave from (ต้นทางจัดส่ง); admin keeps the list. */
export interface FishDepot {
  id:         string;
  company_id: string;
  code:       string;
  name:       string;
  address:    string | null;
  lat:        number;
  lng:        number;
  /** v56 — printed on box labels. */
  origin_code: string | null;
  is_default: boolean;
  is_active:  boolean;
}

export function useFishDepots() {
  return useQuery({
    queryKey: ['fish', 'depots'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_depots')
        .select('id, company_id, code, name, address, lat, lng, origin_code, is_default, is_active')
        .order('is_default', { ascending: false })
        .order('code');
      if (error) throw error;
      return (data ?? []).map(d => ({ ...d, lat: Number(d.lat), lng: Number(d.lng) })) as FishDepot[];
    },
  });
}

export function useSaveDepot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<FishDepot, 'id' | 'company_id'> & { id?: string }) => {
      const row = {
        code: input.code, name: input.name, address: input.address, lat: input.lat, lng: input.lng,
        origin_code: input.origin_code, is_default: input.is_default, is_active: input.is_active,
      };
      // Only one default per company (a unique index): clear the old one first.
      if (input.is_default) {
        let q = supabase.from('fish_depots').update({ is_default: false }).eq('is_default', true);
        if (input.id) q = q.neq('id', input.id);
        const { error } = await q;
        if (error) throw error;
      }
      // company_id comes from the column default, the value the policy checks.
      const { error } = input.id
        ? await supabase.from('fish_depots').update(row).eq('id', input.id)
        : await supabase.from('fish_depots').insert(row);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'depots'] }); },
  });
}

// ── Customers ─────────────────────────────────────────────────────────────────

export function useFishCustomers() {
  return useQuery({
    queryKey: ['fish', 'customers'],
    queryFn: async () => {
      const data = await fetchAllRows((from, to) => supabase
        .from('customers')
        .select('*')
        .order('code')
        .order('id')
        .range(from, to));
      // NUMERIC arrives as a string; the map wants numbers.
      return (data as FishCustomer[]).map(c => ({
        ...c,
        lat: c.lat === null ? null : Number(c.lat),
        lng: c.lng === null ? null : Number(c.lng),
      }));
    },
  });
}

/** A Fish admin deletes a customer (v65). RLS hides the row from anyone
 *  else, so a delete that removes nothing is refused here rather than
 *  reported as done. A customer a document names fails with 23503. */
export function useDeleteCustomer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('customers').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw { code: '42501', message: 'not deleted' };
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'customers'] }); },
  });
}

export function useSaveCustomer() {
  const qc = useQueryClient();
  const { profile } = useAuthStore();

  return useMutation({
    mutationFn: async (input: Partial<FishCustomer> & { code: string; name: string }) => {
      const payload = {
        code:         input.code,
        name:         input.name,
        address:      input.address ?? null,
        contact_name: input.contact_name ?? null,
        phone:        input.phone ?? null,
        lat:          input.lat ?? null,
        lng:          input.lng ?? null,
        sap_code:     input.sap_code ?? null,
        is_active:    input.is_active ?? true,
      };
      if (input.id) {
        const { error } = await supabase.from('customers').update(payload).eq('id', input.id);
        if (error) throw error;
        return;
      }
      const { error } = await supabase
        .from('customers')
        .insert({ ...payload, company_id: profile?.company_id });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'customers'] }); },
  });
}

// ── Settings (SRS appendix C) ────────────────────────────────────────────────

export function useFishSettings() {
  return useQuery({
    queryKey: ['fish', 'settings'],
    queryFn: async () => {
      const { data, error } = await supabase.from('app_settings').select('*').order('key');
      if (error) throw error;
      return (data ?? []) as AppSetting[];
    },
  });
}

export function useSaveSetting() {
  const qc = useQueryClient();
  const { profile, user } = useAuthStore();

  return useMutation({
    mutationFn: async ({ key, value }: { key: string; value: unknown }) => {
      const { error } = await supabase
        .from('app_settings')
        .upsert(
          { company_id: profile?.company_id, key, value, updated_by: user?.id },
          { onConflict: 'company_id,key' }
        );
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'settings'] }); },
  });
}

// ── Notifications (FR-0.5) ───────────────────────────────────────────────────

export function useFishNotifications() {
  return useQuery({
    queryKey: ['fish', 'notifications'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as FishNotification[];
    },
    // The SRS asks for a live unread count; polling keeps P1 simple and the
    // Realtime subscription lands with the events that produce notifications.
    refetchInterval: 60_000,
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (ids.length === 0) return;
      const { error } = await supabase
        .from('notifications')
        .update({ read_at: new Date().toISOString() })
        .in('id', ids)
        .is('read_at', null);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['fish', 'notifications'] }); },
  });
}

// ── Audit log (FR-0.4, admin only) ───────────────────────────────────────────

export function useFishAuditLog() {
  return useQuery({
    queryKey: ['fish', 'audit'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_audit_log')
        .select('*')
        .order('at', { ascending: false })
        .limit(300);
      if (error) throw error;
      return (data ?? []) as FishAuditRow[];
    },
  });
}
