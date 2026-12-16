import { expect, test, type Browser } from '@playwright/test';
import * as XLSX from 'xlsx';

// The import page end to end. The local backend has no Smart Inventory tables,
// so the REST and RPC answers are supplied here; the database side of v42 is
// tested in supabase/tests/inventory/v42_import.sql.
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const TABLES = /\/rest\/v1\/(inventory_lots|inventory_transactions|stock_thresholds|items|item_groups|warehouses|import_logs|system_config|rpc\/fn_import_\w+)(\?|$)/;
const OK = { total: 0, transactions: 0, lots: 0, unknown_types: [], rows: [] };

function workbook(extraTx: unknown[][] = []) {
  const wb = XLSX.utils.book_new();
  const add = (n: string, rows: unknown[][]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), n);
  add('Warehouses', [['Warehouse Code', 'Warehouse Name'], ['W1', 'Main']]);
  add('Transactions', [['Transaction No', 'Date', 'Tx Type', 'Warehouse', 'Line Num', 'Item Code', 'In Qty', 'Out Qty', 'Total Amount', 'Direction'],
    [1, '2026-03-01', 20, 'W1', 0, 'I1', 5, 0, 50, 'In'], [2, '2026-03-01', null, '', 0, 'I1', 'abc', 0, 50, 'In'], ...extraTx]);
  add('Lots', [['Item Code', 'Warehouse', 'BatchNum', 'Quantity', 'Total Amount', 'ToDate'], ['I1', 'W1', 'B1', 5, 50, '2026-03-31']]);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

type Reply = { status?: number; json?: unknown; abort?: boolean };
async function open(browser: Browser, rpc: Record<string, Reply[]>, extraTx: unknown[][] = []) {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)|ipify/, r => r.abort());
  const page = await ctx.newPage();
  const calls: { name: string; method: string; body: never }[] = [];
  const defaults: Record<string, unknown> = { begin: 'imp-1', stage: 1, check: OK, commit: { ok: true }, cancel: { status: 'cancelled' } };
  await page.route(TABLES, async r => {
    const q = r.request(), m = q.method(), name = new URL(q.url()).pathname.replace('/rest/v1/', '').replace('rpc/fn_import_', '');
    if (m === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
    if (m !== 'GET' && m !== 'HEAD') calls.push({ name, method: m, body: q.postDataJSON() as never });
    if (name in defaults) {
      const next = rpc[name]?.shift() ?? { json: defaults[name] };
      if (next.abort) return r.abort();
      return r.fulfill({ status: next.status ?? 200, headers: cors, json: next.json });
    }
    return m === 'GET' ? r.fulfill({ status: 200, headers: cors, json: [] }) : r.fulfill({ status: 201, headers: cors });
  });
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill('invadmin@e2e.test');
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto('/admin/import');
  await page.locator('input[type=file]').setInputFiles({ name: 'f.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: workbook(extraTx) });
  await page.getByRole('button', { name: 'Replace All' }).click();
  const start = page.getByRole('button', { name: /เริ่ม Import/ });
  if (extraTx.length === 0) await start.click();
  return { page, calls, start, names: () => calls.map(c => c.name) };
}

test('bad rows stop the import before anything is written', async ({ browser }) => {
  const { page, calls, names } = await open(browser, { check: [{ json: { total: 3, transactions: 3, lots: 0, unknown_types: [], rows: [
    { sheet: 'inventory_transactions', row: 3, field: 'in_qty', value: 'abc', reason: 'invalid' },
    { sheet: 'inventory_transactions', row: 3, field: 'trans_type', value: null, reason: 'blank' },
    { sheet: 'inventory_transactions', row: 3, field: 'warehouse', value: '', reason: 'blank' }] } }] });
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('พบข้อมูลผิด 3 จุด');
  await expect(alert).toContainText('Transactions แถว 3: In Qty รูปแบบไม่ถูกต้อง (abc)');
  await expect(alert).toContainText('Transactions แถว 3: Tx Type ว่าง');
  await expect(page.getByText('ค้าง/พลาด — ยังไม่บันทึก')).toHaveCount(1);
  await expect.poll(names).toEqual(['begin', 'stage', 'stage', 'check', 'cancel', 'import_logs']);
  expect(calls[0].body).toEqual({ p_mode: 'replace', p_tx_rows: 2, p_lot_rows: 1 });
  const tx = calls.find(c => c.name === 'stage' && (c.body as { p_sheet: string }).p_sheet === 'inventory_transactions')!.body as { p_rows: unknown[] };
  expect(tx.p_rows[1]).toMatchObject({ _row: 3, trans_type: null, warehouse: '', in_qty: 'abc' });
});

test('a good file is committed once and the page deletes nothing', async ({ browser }) => {
  const { page, calls, names } = await open(browser, {});
  await expect(page.getByText('✅ Import สำเร็จ')).toBeVisible();
  await expect(page.getByText('สำเร็จ — บันทึกแล้ว')).toHaveCount(3);
  expect(names().filter(n => n === 'commit')).toHaveLength(1);
  expect(names().indexOf('check')).toBeLessThan(names().indexOf('warehouses'));
  expect(calls.filter(c => c.method === 'DELETE' || /^inventory_/.test(c.name))).toEqual([]);
});

test('the answer to the commit is lost: the page finds out that it was saved', async ({ browser }) => {
  const { page, names } = await open(browser, { commit: [{ abort: true }], cancel: [{ json: { status: 'running' } }, { json: { status: 'committed' } }] });
  await expect(page.getByText('กำลังรอผลการบันทึก...')).toBeVisible();
  await expect(page.getByText('✅ Import สำเร็จ')).toBeVisible();
  expect(names().filter(n => n === 'commit')).toHaveLength(1);
});

test('a gateway timeout that did not save says so', async ({ browser }) => {
  const { page } = await open(browser, { commit: [{ status: 504, json: { message: 'upstream request timeout' } }] });
  await expect(page.getByRole('alert')).toContainText('ยังไม่มี Transactions หรือ Lot ถูกลบหรือบันทึก');
  await expect(page.getByText('ค้าง/พลาด — ยังไม่บันทึก')).toHaveCount(2);
});

test('a row without a key is listed before anything is written', async ({ browser }) => {
  const { page, start, names } = await open(browser, {}, [[null, '2026-03-01', 20, 'W1', 0, 'I1', 5, 0, 50, 'In']]);
  await expect(page.getByText('ขาดข้อมูลสำคัญ 1 จุด (แถว 4')).toBeVisible();
  await start.click();
  await expect(page.getByRole('alert')).toContainText('Transactions แถว 4: Transaction No ว่าง');
  await expect.poll(names).toEqual(['begin', 'stage', 'stage', 'check', 'cancel', 'import_logs']);
});

test('repeated transactions that differ must be accepted first', async ({ browser }) => {
  const { page, start, names } = await open(browser, {}, [[1, '2026-03-01', 67, 'W2', 0, 'I1', 0, 5, 50, 'Out']]);
  const box = page.getByTestId('tx-duplicates');
  await expect(box).toContainText('ข้อมูลต่างกัน 1 แถว');
  await expect(box).toContainText('คนละคลัง 1 แถว');
  await expect(box).toContainText('แถว 2 ไม่ถูกบันทึก (ใช้แถว 4): 1 / I1 / 0');
  // The cause and both rows are shown, so the file can be fixed at its source.
  await expect(page.getByTestId('tx-duplicate-causes')).toContainText('เอกสารต่างประเภทใช้เลขที่เดียวกัน 1 แถว');
  await expect(box).toContainText('ไม่บันทึก แถว 2: 2026-03-01 · Goods Receipt PO · W1 · เข้า 5');
  await expect(box).toContainText('ระบบเก็บ แถว 4: 2026-03-01 · Inventory Transfers · W2 · ออก 5');
  await expect(start).toBeDisabled();
  expect(names()).toEqual([]);
  await box.getByRole('checkbox').check();
  await start.click();
  await expect(page.getByText('✅ Import สำเร็จ')).toBeVisible();
});
