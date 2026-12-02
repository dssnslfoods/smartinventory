import { beforeEach, describe, expect, it, vi } from 'vitest';

// The importer must name its company on every lookup: RLS shows a super_admin
// every company's rows. It deletes nothing itself: fn_import_commit does, for
// the caller's own company (supabase/tests/inventory/v42_import.sql). This stand-in does the same — filters
// decide what a read returns, nothing else.
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  deletes: [] as string[],
  upserts: [] as { table: string; rows: Record<string, unknown>[] }[],
}));
vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    let del = false;
    const label: string[] = [];
    const tests: ((r: Row) => boolean)[] = [];
    const b: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => {
        if (del) db.deletes.push(`${table}:${label.join('&')}`);
        const data = del ? [] : (db.rows[table] ?? []).filter(r => tests.every(t => t(r)));
        return Promise.resolve({ data, error: null }).then(ok);
      },
    };
    b.select = () => b;
    b.insert = () => b;
    b.gt = () => b;
    b.neq = () => b;
    b.upsert = (rows: Row[] | Row) => { db.upserts.push({ table, rows: [rows].flat() }); return b; };
    b.delete = () => { del = true; return b; };
    b.eq = (c: string, v: unknown) => { label.push(`${c}=${v}`); tests.push(r => r[c] === v); return b; };
    b.in = (c: string, vs: unknown[]) => { tests.push(r => vs.includes(r[c])); return b; };
    return b;
  };
  const rpc = async (name: string) => ({ error: null, data:
    name === 'fn_import_check' ? { total: 0 } : name === 'fn_import_commit' ? { ok: true } : 'imp-1' });
  return { supabase: { from: chain, rpc }, isSupabaseConfigured: () => true };
});

import { useAuthStore } from '@/stores/authStore';
import { executeComprehensiveImport, type SheetConfigKey } from '@/services/importService';

const none = { warehouses: [], item_groups: [], items: [], stock_thresholds: [], inventory_transactions: [], inventory_lots: [] };
const include = (k: SheetConfigKey) =>
  Object.fromEntries(Object.keys(none).map(x => [x, x === k])) as Record<SheetConfigKey, boolean>;
const tx = { ...none, inventory_transactions: [{ trans_type: 20, warehouse: 'W1', item_code: 'I1' }] };
const lots = { ...none, inventory_lots: [{ warehouse: 'W1', item_code: 'I1', snapshot_date: '2026-11-30' }] };
const added = (table: string) => db.upserts.filter(u => u.table === table).flatMap(u => u.rows);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db.rows = { transaction_types: [{ trans_type: 20 }] };
  db.deletes.length = 0;
  db.upserts.length = 0;
  useAuthStore.setState({ profile: { role: 'super_admin', company_id: 'co-1' } as never });
});

describe('importer deletes', () => {
  for (const [sheet, data] of [['inventory_transactions', tx], ['inventory_lots', lots]] as const) {
    it(`${sheet}: no delete leaves the client`, async () => {
      expect(await executeComprehensiveImport(data, include(sheet), 'replace', () => {})).toEqual({ success: true });
      expect(db.deletes).toEqual([]);
    });
  }
  it('no company means no import', async () => {
    useAuthStore.setState({ profile: { role: 'super_admin', company_id: null } as never });
    const r = await executeComprehensiveImport(tx, include('inventory_transactions'), 'replace', () => {});
    expect(r.success).toBe(false);
    expect(db.deletes).toEqual([]);
  });
});

describe('importer lookups', () => {
  const holding = (company_id: string) => ({
    transaction_types: [{ trans_type: 20 }],
    warehouses: [{ company_id, code: 'W1' }],
    items: [{ company_id, item_code: 'I1' }],
  });
  for (const [sheet, data] of [['inventory_transactions', tx], ['inventory_lots', lots]] as const) {
    it(`${sheet}: a code only another company has is added`, async () => {
      db.rows = holding('co-2');
      await executeComprehensiveImport(data, include(sheet), 'append', () => {});
      expect(added('warehouses')).toMatchObject([{ company_id: 'co-1', code: 'W1' }]);
      expect(added('items')).toMatchObject([{ company_id: 'co-1', item_code: 'I1' }]);
    });
    it(`${sheet}: a code the company has is left alone`, async () => {
      db.rows = holding('co-1');
      await executeComprehensiveImport(data, include(sheet), 'append', () => {});
      expect(added('warehouses')).toEqual([]);
      expect(added('items')).toEqual([]);
    });
  }
});
