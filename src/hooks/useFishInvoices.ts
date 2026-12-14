import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

// ── Fish MRP flow v2, R12: an invoice per delivery (v68, FR2-6.7) ────────────
//
// fish_invoices is a snapshot of what was billed: the weighed pieces and kg of
// the delivery's production order × the line's price per kg, plus VAT 7 %.
// RLS shows an invoice exactly when its delivery is visible. Writes are the
// fn2_issue_invoice / fn2_void_invoice RPCs.

export type InvoiceStatus = 'ISSUED' | 'VOID';

export interface FishInvoice {
  id:            string;
  company_id:    string;
  invoice_no:    string;
  delivery_id:   string;
  so_id:         string;
  issue_date:    string;
  customer_name: string;
  sap_code:      string | null;
  site_name:     string | null;
  bill_address:  string | null;
  item_text:     string;
  spec_text:     string | null;
  pcs:           number;
  weight_kg:     number;
  price_per_kg:  number;
  subtotal:      number;
  vat_rate:      number;
  vat_amount:    number;
  total:         number;
  status:        InvoiceStatus;
  void_reason:   string | null;
  voided_at:     string | null;
  created_at:    string;
}

const KEY = ['fish', 'invoices'] as const;
const NUM = ['pcs', 'weight_kg', 'price_per_kg', 'subtotal', 'vat_rate', 'vat_amount', 'total'] as const;

function normalise(r: Record<string, unknown>): FishInvoice {
  const out = { ...r } as Record<string, unknown>;
  for (const k of NUM) out[k] = Number(r[k] ?? 0);
  return out as unknown as FishInvoice;
}

/** Every invoice of one delivery, newest first (at most one is ISSUED). */
export function useDeliveryInvoices(deliveryId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'delivery', deliveryId],
    enabled: !!deliveryId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('fish_invoices').select('*')
        .eq('delivery_id', deliveryId as string)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
      if (error) throw error;
      return (data ?? []).map(r => normalise(r as Record<string, unknown>));
    },
  });
}

export function useInvoice(id: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'one', id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase.from('fish_invoices').select('*').eq('id', id as string).maybeSingle();
      if (error) throw error;
      return data ? normalise(data as Record<string, unknown>) : null;
    },
  });
}

function useInvoiceMutation<TVars, TResult>(fn: (vars: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { qc.invalidateQueries({ queryKey: KEY }); },
  });
}

/** logistics / sales (own order) / admin. Returns the new invoice. */
export function useIssueInvoice() {
  return useInvoiceMutation(async ({ deliveryId }: { deliveryId: string }) => {
    const { data, error } = await supabase.rpc('fn2_issue_invoice', { p_delivery_id: deliveryId });
    if (error) throw error;
    return normalise(data as Record<string, unknown>);
  });
}

/** admin only, with a reason. */
export function useVoidInvoice() {
  return useInvoiceMutation(async ({ id, reason }: { id: string; reason: string }) => {
    const { error } = await supabase.rpc('fn2_void_invoice', { p_invoice_id: id, p_reason: reason });
    if (error) throw error;
  });
}
