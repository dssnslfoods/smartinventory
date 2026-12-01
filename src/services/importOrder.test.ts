import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Transactions and lots are staged, checked as a whole and committed by one
// database call (migration_v42). The client must not write anything before the
// check passed, must never delete, and must not guess when an answer is lost.
// This stand-in records the calls in order and answers the RPCs.
type Answer = { data?: unknown; error?: { code?: string; message?: string; details?: string } | null };
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  calls: [] as string[],
  staged: [] as { p_sheet: string; p_seq: number; p_rows: unknown[] }[],
  begin: null as unknown,
  fail: '' as string,
  rpc: {} as Record<string, Answer[]>,
}));
vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    let op = 'select';
    const b: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown) => {
        const call = `${op} ${table}`;
        if (op !== 'select') db.calls.push(call);
        const error = call === db.fail ? { code: 'XX000', message: 'boom' } : null;
        const data = op === 'select' && !error ? db.rows[table] ?? [] : null;
        return Promise.resolve({ data, error }).then(ok);
      },
    };
    for (const m of ['select', 'eq', 'in']) b[m] = () => b;
    for (const m of ['insert', 'upsert', 'delete']) b[m] = () => { op = m; return b; };
    return b;
  };
  const defaults: Record<string, unknown> = {
    fn_import_begin: 'imp-1', fn_import_stage: 1,
    fn_import_check: { total: 0, transactions: 0, lots: 0, unknown_types: [], rows: [] },
    fn_import_commit: { ok: true }, fn_import_cancel: { status: 'cancelled' },
  };
  const rpc = async (name: string, args: Record<string, unknown>) => {
    const short = name.replace('fn_import_', '');
    db.calls.push(short);
    if (short === 'begin') db.begin = args; else if (args.p_id !== 'imp-1') throw new Error('wrong id');
    if (short === 'stage') db.staged.push(args as never);
    const next = db.rpc[short]?.shift();
    return { data: next ? next.data ?? null : defaults[name], error: next?.error ?? null };
  };
  return { supabase: { from: chain, rpc }, isSupabaseConfigured: () => true };
});

import { useAuthStore } from '@/stores/authStore';
import { executeComprehensiveImport, type ParsedData, type SheetConfigKey } from '@/services/importService';

const file = (n: number, extra: Partial<ParsedData> = {}): ParsedData => ({
  warehouses: [], item_groups: [], items: [], stock_thresholds: [], inventory_lots: [],
  inventory_transactions: Array.from({ length: n }, (_, i) => ({ trans_num: i, trans_type: 20, warehouse: 'W1', item_code: 'I1' })),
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
const writes = () => db.calls.filter(c => c.includes(' '));
const LOST: Answer = { error: { code: '', message: 'TypeError: Failed to fetch' } };

beforeEach(() => {
  vi.useFakeTimers();
  // Waiting between attempts takes no time here.
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void) => { queueMicrotask(f); return 0; }) as never);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  status.mockReset();
  Object.assign(db, { rows: {}, fail: '', rpc: {}, begin: null });
  db.calls.length = 0;
  db.staged.length = 0;
  useAuthStore.setState({ profile: { role: 'super_admin', company_id: 'co-1' } as never });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('order of calls', () => {
  for (const mode of ['replace', 'append'] as const) {
    it(`${mode}: staged and checked before any write, then committed`, async () => {
      expect(await run(file(1, { warehouses: [{ code: 'W1' }], inventory_lots: lots }), mode)).toEqual({ success: true });
      expect(db.begin).toEqual({ p_mode: mode, p_tx_rows: 1, p_lot_rows: 1 });
      expect(db.calls).toEqual([
        'begin', 'stage', 'stage', 'check',
        'upsert warehouses', 'upsert warehouses', 'upsert item_groups', 'upsert items',
        'commit', 'upsert system_config',
      ]);
      expect(status.mock.calls.filter(c => c[1] === 'done').map(c => c[0])).toEqual(['warehouses', 'inventory_transactions', 'inventory_lots']);
    });
  }
  it('the client deletes and inserts nothing itself', async () => {
    await run(file(3, { inventory_lots: lots }));
    expect(writes().filter(w => /delete|inventory_/.test(w))).toEqual([]);
  });
  it('a file without transactions and lots opens no import', async () => {
    expect(await run(file(0, { warehouses: [{ code: 'W1' }] }))).toEqual({ success: true });
    expect(db.calls).toEqual(['upsert warehouses', 'upsert system_config']);
  });
  it('a sheet that is switched off is not sent', async () => {
    await run(file(5, { inventory_lots: lots }), 'replace', { ...all, inventory_transactions: false });
    expect(db.begin).toEqual({ p_mode: 'replace', p_tx_rows: 0, p_lot_rows: 1 });
    expect(db.staged.map(s => s.p_sheet)).toEqual(['inventory_lots']);
  });
  it('rows go out in numbered batches of 2,000', async () => {
    await run(file(4500));
    expect(db.staged.map(s => [s.p_seq, s.p_rows.length]).sort()).toEqual([[0, 2000], [1, 2000], [2, 500]]);
  });
});

describe('refusals before any write', () => {
  const refused = (mark: string) => {
    expect(writes()).toEqual([]);
    expect(db.calls).not.toContain('commit');
    expect(db.calls.at(-1)).toBe(mark);
  };
  it('bad rows are listed with sheet, row and field', async () => {
    db.rpc.check = [{ data: { total: 250, transactions: 249, lots: 1, unknown_types: [13, 202], rows: [
      { sheet: 'inventory_transactions', row: 7, field: 'warehouse', value: '', reason: 'blank' },
      { sheet: 'inventory_transactions', row: 9, field: 'trans_type', value: '202', reason: 'unknown' },
      { sheet: 'inventory_lots', row: 4, field: 'batch_num', value: 'B1', reason: 'duplicate' },
    ] } }];
    const r = await run(file(1, { warehouses: [{ code: 'W1' }], inventory_lots: lots }));
    refused('cancel');
    expect(r).toMatchObject({ success: false, failedSheet: 'inventory_transactions' });
    expect(r.error!.split('\n')).toEqual([
      'พบข้อมูลผิด 250 จุด — ยังไม่มี Transactions หรือ Lot ถูกลบหรือบันทึก กรุณาแก้ไฟล์แล้วนำเข้าใหม่',
      'ไม่รู้จักประเภทรายการ (Tx Type): 13, 202 — แก้ไฟล์ หรือแจ้ง Super Admin ให้เพิ่มประเภทรายการ',
      '• Transactions แถว 7: Warehouse ว่าง',
      '• Transactions แถว 9: Tx Type ไม่รู้จักรหัสนี้ (202)',
      '• Lot แถว 4: Batch ซ้ำกับแถวอื่นในไฟล์ (B1)',
      'และอีก 247 จุด',
    ]);
    expect(status.mock.calls).toEqual([['inventory_transactions', 'error'], ['inventory_lots', 'error']]);
  });
  it('only the sheet with bad rows is marked', async () => {
    db.rpc.check = [{ data: { total: 1, transactions: 0, lots: 1, unknown_types: [], rows: [] } }];
    expect((await run(file(1, { inventory_lots: lots }))).failedSheet).toBe('inventory_lots');
    expect(status.mock.calls).toEqual([['inventory_lots', 'error']]);
  });
  it('rows the parser could not use are refused together with the rest', async () => {
    db.rpc.check = [{ data: { total: 1, transactions: 0, lots: 1, unknown_types: [], rows: [{ sheet: 'inventory_lots', row: 4, field: 'qty', value: 'x', reason: 'invalid' }] } }];
    const r = await run(file(1, { inventory_lots: lots, warehouses: [{ code: 'W1' }], rejected: [
      { sheet: 'warehouses', row: 3, field: 'Warehouse Code', value: null, reason: 'blank' },
      { sheet: 'inventory_transactions', row: 9, field: 'Transaction No', value: null, reason: 'blank' }] }));
    refused('cancel');
    expect(r.error!.split('\n').slice(1)).toEqual([
      '• Warehouses แถว 3: Warehouse Code ว่าง', '• Transactions แถว 9: Transaction No ว่าง', '• Lot แถว 4: Quantity รูปแบบไม่ถูกต้อง (x)']);
    expect(r.error).toContain('พบข้อมูลผิด 3 จุด');
    expect(status.mock.calls).toEqual([['warehouses', 'error'], ['inventory_transactions', 'error'], ['inventory_lots', 'error']]);
  });
  it('a bad master row alone stops the import too', async () => {
    const r = await run(file(0, { warehouses: [{ code: 'W1' }], rejected: [{ sheet: 'items', row: 5, field: 'Item Code', value: null, reason: 'blank' }] }));
    expect(r).toMatchObject({ success: false, failedSheet: 'items' });
    expect(db.calls).toEqual([]);
  });
  it('a bad row of a sheet that is switched off does not matter', async () => {
    const data = file(1, { rejected: [{ sheet: 'items', row: 5, field: 'Item Code', value: null, reason: 'blank' }] });
    expect(await run(data, 'replace', { ...all, items: false })).toEqual({ success: true });
  });
  it('the list stops at 100 rows', async () => {
    const r = await run(file(0, { rejected: Array.from({ length: 130 }, (_, i) => ({ sheet: 'items' as const, row: i, field: 'Item Code', value: null, reason: 'blank' })) }));
    expect(r.error!.split('\n')).toHaveLength(102);
    expect(r.error).toContain('และอีก 30 จุด');
  });
  it('somebody else is importing', async () => {
    db.rpc.begin = [{ error: { code: 'P0001', message: 'E_IMPORT_BUSY', details: 'สมชาย' } }];
    expect((await run(file(1))).error).toContain('สมชาย กำลังนำเข้าข้อมูล');
    refused('begin');
  });
  it('the database has no v42 yet', async () => {
    db.rpc.begin = [{ error: { code: 'PGRST202', message: 'Could not find the function' } }];
    expect((await run(file(1))).error).toContain('ฐานข้อมูลยังไม่รองรับ');
    refused('begin');
  });
  it('raw database text is not shown', async () => {
    db.rpc.check = [{ error: { code: '22P02', message: 'invalid input syntax' } }];
    expect((await run(file(1))).error).toMatch(/^เกิดข้อผิดพลาดในระบบ \(22P02\)/);
    refused('cancel');
  });
  it('no permission, no call', async () => {
    useAuthStore.setState({ profile: { role: 'staff', company_id: 'co-1' } as never, permissions: new Set() as never });
    expect((await run(file(1))).success).toBe(false);
    expect(db.calls).toEqual([]);
  });
});

describe('connection trouble', () => {
  it('a batch that did not get through is sent again', async () => {
    db.rpc.stage = [LOST, LOST];
    expect(await run(file(1))).toEqual({ success: true });
    expect(db.calls.filter(c => c === 'stage')).toHaveLength(3);
  });
  it('gives up after four attempts, before any write', async () => {
    db.rpc.stage = [LOST, LOST, LOST, LOST];
    const r = await run(file(1));
    expect(r.error).toContain('การเชื่อมต่อขัดข้อง');
    expect(writes()).toEqual([]);
    expect(db.calls).not.toContain('check');
  });
  it('a raised refusal is not repeated', async () => {
    db.rpc.stage = [{ error: { code: 'P0001', message: 'E_IMPORT_CLOSED' } }];
    expect((await run(file(1))).error).toContain('ถูกปิดไปแล้ว');
    expect(db.calls.filter(c => c === 'stage')).toHaveLength(1);
  });
  it('lost answer, the commit went through', async () => {
    db.rpc.commit = [LOST];
    db.rpc.cancel = [LOST, { data: { status: 'running' } }, { data: { status: 'running' } }, { data: { status: 'committed' } }];
    expect(await run(file(1))).toEqual({ success: true });
    expect(status).toHaveBeenLastCalledWith('inventory_transactions', 'done');
    expect(db.calls.filter(c => c === 'commit')).toHaveLength(1);
  });
  it('gateway timeout, the commit did not go through', async () => {
    db.rpc.commit = [{ error: { message: 'upstream request timeout' } }];
    const r = await run(file(1));
    expect(r.success).toBe(false);
    expect(r.error).toContain('ยังไม่มี Transactions หรือ Lot ถูกลบหรือบันทึก');
    expect(status).toHaveBeenLastCalledWith('inventory_transactions', 'error');
  });
  it('a database timeout says so', async () => {
    db.rpc.commit = [{ error: { code: '57014', message: 'canceling statement' } }];
    expect((await run(file(1))).error).toContain('ใช้เวลานานเกินกำหนด');
  });
  it('never reached again: the result is called unknown, not failed', async () => {
    db.rpc.commit = [LOST];
    db.rpc.cancel = Array.from({ length: 100 }, () => LOST);
    const r = await run(file(1, { inventory_lots: lots }));
    expect(r.error).toContain('ไม่ทราบว่าบันทึกสำเร็จหรือไม่');
    expect(status.mock.calls.slice(-2)).toEqual([['inventory_transactions', 'unknown'], ['inventory_lots', 'unknown']]);
    expect(db.calls.filter(c => c === 'cancel')).toHaveLength(100);
    expect(db.calls).not.toContain('upsert system_config');
  });
  it('a refusal at commit is reported', async () => {
    db.rpc.commit = [{ data: { ok: false, problems: { total: 1, transactions: 1, lots: 0, unknown_types: [], rows: [
      { sheet: 'inventory_transactions', row: 3, field: 'item_code', value: 'IX', reason: 'unknown' }] } } }];
    expect((await run(file(1))).error).toContain('Transactions แถว 3: Item Code ไม่รู้จักรหัสนี้ (IX)');
    expect(db.calls.at(-1)).toBe('cancel');
  });
});

describe('a failing lookup or master upsert', () => {
  for (const step of ['select warehouses', 'upsert warehouses', 'select items', 'upsert items']) {
    it(`"${step}": nothing is committed and the staged rows are dropped`, async () => {
      db.fail = step;
      expect((await run(file(1))).success).toBe(false);
      expect(db.calls).not.toContain('commit');
      expect(db.calls.at(-1)).toBe('cancel');
    });
  }
});
