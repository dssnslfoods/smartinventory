import { beforeEach, describe, expect, it, vi } from 'vitest';

// Replace All and the lot snapshot replace must name the company: RLS lets a
// super_admin through to every company's rows.
const deletes: string[] = [];
vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    let del = false;
    const f: string[] = [];
    const b: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => {
        if (del) deletes.push(`${table}:${f.join('&')}`);
        return Promise.resolve({ data: [], error: null }).then(ok);
      },
    };
    for (const m of ['select', 'in', 'upsert', 'insert', 'gt', 'neq']) b[m] = () => b;
    b.delete = () => { del = true; return b; };
    b.eq = (c: string, v: unknown) => { f.push(`${c}=${v}`); return b; };
    return b;
  };
  return { supabase: { from: chain }, isSupabaseConfigured: () => true };
});

import { useAuthStore } from '@/stores/authStore';
import { executeComprehensiveImport, type SheetConfigKey } from '@/services/importService';

const none = { warehouses: [], item_groups: [], items: [], stock_thresholds: [], inventory_transactions: [], inventory_lots: [] };
const include = (k: SheetConfigKey) =>
  Object.fromEntries(Object.keys(none).map(x => [x, x === k])) as Record<SheetConfigKey, boolean>;

describe('importer deletes', () => {
  beforeEach(() => {
    deletes.length = 0;
    useAuthStore.setState({ profile: { role: 'super_admin', company_id: 'co-1' } as never });
  });
  it('Replace All is limited to the company', async () => {
    const data = { ...none, inventory_transactions: [{ trans_type: 20, warehouse: 'W1', item_code: 'I1' }] };
    const r = await executeComprehensiveImport(data, include('inventory_transactions'), 'replace', () => {});
    expect(r).toEqual({ success: true });
    expect(deletes).toEqual(['inventory_transactions:company_id=co-1']);
  });
  it('the lot snapshot replace is limited to the company', async () => {
    const data = { ...none, inventory_lots: [{ warehouse: 'W1', item_code: 'I1', snapshot_date: '2026-11-30' }] };
    const r = await executeComprehensiveImport(data, include('inventory_lots'), 'append', () => {});
    expect(r).toEqual({ success: true });
    expect(deletes).toEqual(['inventory_lots:company_id=co-1&snapshot_date=2026-11-30']);
  });
  it('no company means no delete', async () => {
    useAuthStore.setState({ profile: { role: 'super_admin', company_id: null } as never });
    const data = { ...none, inventory_transactions: [{ trans_type: 20, warehouse: 'W1', item_code: 'I1' }] };
    const r = await executeComprehensiveImport(data, include('inventory_transactions'), 'replace', () => {});
    expect(r.success).toBe(false);
    expect(deletes).toEqual([]);
  });
});
