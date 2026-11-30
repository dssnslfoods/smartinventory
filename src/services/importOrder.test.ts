import { beforeEach, describe, expect, it, vi } from 'vitest';

// Replace All and the lot snapshot replace delete and then insert in separate
// requests with no rollback. Everything that can be refused must be refused
// before the delete, so this stand-in records the order of the writes and can
// be told to fail one of them.
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  writes: [] as string[],
  fail: '' as string,
}));
vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    let op = 'select';
    const b: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => {
        const call = `${op} ${table}`;
        if (op !== 'select') db.writes.push(call);
        const error = call === db.fail ? { code: 'XX000', message: 'boom' } : null;
        const data = op === 'select' && !error ? db.rows[table] ?? [] : null;
        return Promise.resolve({ data, error }).then(ok);
      },
    };
    for (const m of ['select', 'eq', 'in']) b[m] = () => b;
    for (const m of ['insert', 'upsert', 'delete']) b[m] = () => { op = m; return b; };
    return b;
  };
  return { supabase: { from: chain }, isSupabaseConfigured: () => true };
});

import { useAuthStore } from '@/stores/authStore';
import { executeComprehensiveImport, type ParsedData, type SheetConfigKey } from '@/services/importService';

const file = (trans_types: number[], extra: Partial<ParsedData> = {}): ParsedData => ({
  warehouses: [], item_groups: [], items: [], stock_thresholds: [], inventory_lots: [],
  inventory_transactions: trans_types.map(trans_type => ({ trans_type, warehouse: 'W1', item_code: 'I1' })),
  ...extra,
});
const lots = [{ warehouse: 'W1', item_code: 'I1', snapshot_date: '2026-11-30' }];
const all: Record<SheetConfigKey, boolean> = {
  warehouses: true, item_groups: true, items: true, stock_thresholds: true,
  inventory_transactions: true, inventory_lots: true,
};
const status = vi.fn();
const run = (data: ParsedData, mode: 'replace' | 'append' = 'replace', include = all) =>
  executeComprehensiveImport(data, include, mode, () => {}, status);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  status.mockReset();
  db.rows = { transaction_types: [{ trans_type: 20 }, { trans_type: 0 }] };
  db.writes.length = 0;
  db.fail = '';
  useAuthStore.setState({ profile: { role: 'super_admin', company_id: 'co-1' } as never });
});

describe('unknown trans_type', () => {
  for (const mode of ['replace', 'append'] as const) {
    it(`${mode}: nothing is deleted or written, and the codes are named`, async () => {
      const r = await run(file([20, 202, 13, 202], { warehouses: [{ code: 'W1' }], inventory_lots: lots }), mode);
      expect(db.writes).toEqual([]);
      expect(r).toMatchObject({ success: false, failedSheet: 'inventory_transactions' });
      expect(r.error).toContain('ไม่รู้จักประเภทรายการ (Tx Type) ในไฟล์: 13, 202 —');
      expect(status.mock.calls).toEqual([['inventory_transactions', 'error']]);
    });
  }
  it('a value that is not a number is refused too', async () => {
    const r = await run(file([20, NaN]));
    expect(db.writes).toEqual([]);
    expect(r.error).toContain('(ไม่ใช่ตัวเลข)');
  });
  it('a long list is cut short', async () => {
    const r = await run(file(Array.from({ length: 25 }, (_, i) => 100 + i)));
    expect(r.error).toContain('119 และอีก 5 รหัส');
    expect(r.error).not.toContain('120');
  });
  it('is ignored when the transactions sheet is switched off', async () => {
    const r = await run(file([202], { inventory_lots: lots }), 'replace', { ...all, inventory_transactions: false });
    expect(r).toEqual({ success: true });
    expect(db.writes).not.toContain('delete inventory_transactions');
  });
});

describe('order of writes', () => {
  it('Replace All adds missing warehouses and items, then deletes, then saves', async () => {
    expect(await run(file([20, 0]))).toEqual({ success: true });
    expect(db.writes).toEqual([
      'upsert warehouses', 'upsert item_groups', 'upsert items',
      'delete inventory_transactions', 'upsert inventory_transactions',
      'upsert system_config',
    ]);
  });
  it('Append saves without a delete', async () => {
    expect(await run(file([20]), 'append')).toEqual({ success: true });
    expect(db.writes).not.toContain('delete inventory_transactions');
    expect(db.writes).toContain('upsert inventory_transactions');
  });
  it('the lot snapshot replace keeps the same order', async () => {
    expect(await run(file([], { inventory_lots: lots }))).toEqual({ success: true });
    expect(db.writes).toEqual([
      'upsert warehouses', 'upsert item_groups', 'upsert items',
      'delete inventory_lots', 'insert inventory_lots',
      'upsert system_config',
    ]);
  });
  for (const step of ['select transaction_types', 'select warehouses', 'upsert warehouses', 'select items', 'upsert items']) {
    for (const [name, data] of [['Replace All', file([20])], ['lot snapshot', file([], { inventory_lots: lots })]] as const) {
      if (name === 'lot snapshot' && step === 'select transaction_types') continue;
      it(`${name}: "${step}" failing deletes nothing`, async () => {
        db.fail = step;
        expect((await run(data)).success).toBe(false);
        expect(db.writes.filter(w => w.startsWith('delete'))).toEqual([]);
      });
    }
  }
});
