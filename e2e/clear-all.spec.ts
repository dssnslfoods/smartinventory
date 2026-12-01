import { expect, test, type Browser, type Page } from '@playwright/test';

// Clear All, its gate and its audit record. The local backend has no Smart
// Inventory tables, so their REST answers are supplied here — except audit_log,
// which is real there, with production's insert policy.
const CO = '00000000-0000-0000-0000-000000000001';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const TABLES = /\/rest\/v1\/(inventory_lots|inventory_transactions|stock_thresholds|items|purchase_orders|purchase_order_lines|item_groups|warehouses|import_logs|system_config|audit_log|rpc\/clear_all_data|v_stock_alerts)(\?|$)/;

type Opts = { rpc?: 'ok' | 'forbidden' | 'fk'; ordersLeft?: number | null; warehouses?: 'ok' | 'fk'; itemGroupUpdate?: number };
async function open(browser: Browser, user: string, opts: Opts = {}) {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)|ipify/, r => r.abort());
  const page = await ctx.newPage();
  const calls: { method: string; url: string; body: string }[] = [];
  const auditStatus: number[] = [];
  const counted: string[] = [];
  let cleared = false;
  await page.route(TABLES, async r => {
    const q = r.request(), m = q.method(), name = new URL(q.url()).pathname.replace('/rest/v1/', '');
    if (m === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
    if (m !== 'GET' && m !== 'HEAD') calls.push({ method: m, url: decodeURIComponent(q.url()), body: q.postData() ?? '' });
    if (name === 'audit_log' && m === 'POST') {
      const response = await r.fetch();
      auditStatus.push(response.status());
      return r.fulfill({ response });
    }
    const fk = { status: 409, headers: cors, json: { code: '23503', message: 'update or delete violates foreign key constraint' } };
    if (name === 'rpc/clear_all_data') {
      if (opts.rpc === 'forbidden') return r.fulfill({ status: 400, headers: cors, json: { code: 'P0001', message: 'E_FORBIDDEN' } });
      if (opts.rpc === 'fk') return r.fulfill(fk);
      cleared = true;
      return r.fulfill({ status: 204, headers: cors });
    }
    if (m === 'HEAD') counted.push(decodeURIComponent(q.url()));
    // ordersLeft: what the count after the clear answers; null = it fails.
    if (m === 'HEAD' && name === 'purchase_orders' && cleared) return opts.ordersLeft === null ? r.fulfill({ status: 500, headers: cors })
      : r.fulfill({ status: 200, headers: { ...cors, 'content-range': `*/${opts.ordersLeft ?? 0}` } });
    if (m === 'HEAD') return r.fulfill({ status: 200, headers: { ...cors, 'content-range': '*/7' } });
    if (m === 'DELETE') return name === 'warehouses' && opts.warehouses === 'fk' ? r.fulfill(fk)
      : r.fulfill({ status: 204, headers: { ...cors, 'content-range': '*/2' } });
    if (m === 'PATCH') return r.fulfill({ status: 204, headers: { ...cors, 'content-range': `*/${opts.itemGroupUpdate ?? 1}` } });
    if (m === 'POST') return r.fulfill({ status: 201, headers: cors });
    if (name === 'item_groups') return r.fulfill({ status: 200, headers: cors, json: [{ group_code: 1, group_name: 'G1', shelf_life_days: 30 }] });
    if (name === 'v_stock_alerts') return r.fulfill({ status: 200, headers: cors, json: [{ item_code: 'I1', itemname: 'Item 1', warehouse: 'W1',
      group_name: 'G1', uom: 'KG', status: 'critical', current_stock: 1, min_level: 5, reorder_point: 6, max_level: null, daily_avg_out: 0, days_remaining: null }] });
    return r.fulfill({ status: 200, headers: cors, json: [] });
  });
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(`${user}@e2e.test`);
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  const audit = () => calls.filter(c => c.url.includes('/audit_log')).map(c => JSON.parse(c.body));
  const deletes = () => calls.filter(c => c.method === 'DELETE').map(c => c.url);
  const rpcs = () => calls.filter(c => c.url.includes('clear_all_data')).length;
  return { page, calls, audit, auditStatus, deletes, rpcs, counted };
}
async function confirm(page: Page) {
  await page.getByRole('button', { name: 'Clear All Data' }).click();
  await page.getByRole('heading', { name: 'ล้างฐานข้อมูลทั้งหมด' }).waitFor();
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('.fixed.inset-0 input:not([type])').fill('CLEAR ALL');
  await page.getByRole('button', { name: 'ลบทั้งหมดถาวร' }).click();
}

test('Settings hides Clear All without action.import.clear', async ({ browser }) => {
  const { page } = await open(browser, 'invsupervisor');
  await page.goto('/admin/settings');
  await expect(page.getByText('Shelf Life ตามกลุ่มสินค้า').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Clear All Data' })).toHaveCount(0);
});

test('Settings clear goes through the RPC only and records success', async ({ browser }) => {
  const { page, audit, auditStatus, deletes, rpcs } = await open(browser, 'invadmin');
  await page.goto('/admin/settings');
  await confirm(page);
  await expect(page.getByRole('heading', { name: 'ล้างฐานข้อมูลทั้งหมด' })).toHaveCount(0);
  await expect.poll(() => audit().length).toBe(1);
  expect(audit()[0]).toMatchObject({ status: 'success', action: 'CLEAR_ALL_DATA_FROM_SETTINGS', payload: { deleted_counts: { items: 7 } },
    user_role: 'admin', company_id: CO });
  await expect.poll(() => auditStatus).toEqual([201]);
  expect(rpcs()).toBe(1);
  expect(deletes()).toEqual([]);
});

for (const [path, user] of [['/admin/settings', 'invadmin'], ['/admin/import', 'invsuper']] as const) {
  test(`${path} names purchase orders and records what was deleted`, async ({ browser }) => {
    const { page, audit, counted } = await open(browser, user, { ordersLeft: 2 });
    await page.goto(path);
    await page.getByRole('button', { name: 'Clear All Data' }).click();
    const item = page.getByText(/^Purchase Orders —/);
    await expect(item).toBeVisible();
    await expect(item).toContainText('ไม่ลบ Suppliers');
    await expect(item).toContainText('บริษัทอื่น');
    await page.screenshot({ path: `test-results/clear-confirm${path.replaceAll('/', '-')}.png` });
    await page.locator('input[type=password]').fill('e2e-fixture');
    await page.locator('.fixed.inset-0 input:not([type])').fill('CLEAR ALL');
    await page.getByRole('button', { name: 'ลบทั้งหมดถาวร' }).click();
    await expect.poll(() => audit().length).toBe(1);
    expect(audit()[0]).toMatchObject({ status: 'success', payload: { deleted_counts: { purchase_order_lines: 7, purchase_orders: 5, items: 7 } } });
    expect(audit()[0].resource).toContain('purchase_order_lines + purchase_orders');
    const po = counted.filter(u => u.includes('/purchase_order'));
    expect(po).toHaveLength(3);
    for (const url of po) expect(url).toContain(`company_id=eq.${CO}`);
  });
}

test('Clear records an unknown order count as unknown', async ({ browser }) => {
  const { page, audit } = await open(browser, 'invadmin', { ordersLeft: null });
  await page.goto('/admin/settings');
  await confirm(page);
  await expect.poll(() => audit().length).toBe(1);
  expect(audit()[0]).toMatchObject({ status: 'success', payload: { deleted_counts: { purchase_order_lines: 7, purchase_orders: null } } });
});

for (const [rpc, text] of [['forbidden', 'คุณไม่มีสิทธิ์ทำรายการนี้'], ['fk', 'ยังมีข้อมูลอื่นอ้างอิงอยู่']] as const) {
  test(`Settings clear refused (${rpc}) is shown and recorded as failed`, async ({ browser }) => {
    const { page, audit, auditStatus, deletes } = await open(browser, 'invadmin', { rpc });
    await page.goto('/admin/settings');
    await confirm(page);
    await expect(page.getByText(text)).toBeVisible();
    await page.screenshot({ path: `test-results/clear-${rpc}.png` });
    expect(audit()).toHaveLength(1);
    expect(audit()[0]).toMatchObject({ status: 'failed', user_role: 'admin', company_id: CO });
    expect(auditStatus).toEqual([201]);
    expect(deletes()).toEqual([]);
  });
}

test('Import clear by a super_admin names the company on every delete', async ({ browser }) => {
  const { page, audit, auditStatus, deletes } = await open(browser, 'invsuper');
  await page.goto('/admin/import');
  await confirm(page);
  await expect.poll(() => audit().length).toBe(1);
  expect(audit()[0]).toMatchObject({ status: 'success', payload: { deleted_counts: { items: 7, item_groups: 2, warehouses: 2 } },
    user_role: 'super_admin', company_id: CO });
  await expect.poll(() => auditStatus).toEqual([201]);
  expect(deletes()).toHaveLength(2);
  for (const url of deletes()) expect(url).toContain(`company_id=eq.${CO}`);
});

test('Import clear that fails halfway is recorded as failed with what is gone', async ({ browser }) => {
  const { page, audit } = await open(browser, 'invadmin', { warehouses: 'fk' });
  let alertText = '';
  page.on('dialog', d => { alertText = d.message(); void d.accept(); });
  await page.goto('/admin/import');
  await confirm(page);
  await expect.poll(() => alertText).toContain('ล้างข้อมูลไม่สำเร็จ');
  expect(audit()).toHaveLength(1);
  expect(audit()[0]).toMatchObject({ status: 'failed', payload: { deleted_counts: { items: 7, item_groups: 2 } } });
  expect(audit()[0].payload.deleted_counts.warehouses).toBeUndefined();
});

test('Shelf life save names the company and shows a refusal', async ({ browser }) => {
  const { page, calls } = await open(browser, 'invsuper', { itemGroupUpdate: 0 });
  let alertText = '';
  page.on('dialog', d => { alertText = d.message(); void d.accept(); });
  await page.goto('/admin/settings');
  await page.getByPlaceholder('เช่น 365').fill('40');
  await page.getByPlaceholder('เช่น 365').press('Enter');
  await expect.poll(() => alertText).toBe('บันทึกไม่สำเร็จ: คุณไม่มีสิทธิ์ทำรายการนี้');
  expect(calls.find(c => c.method === 'PATCH')!.url).toContain(`company_id=eq.${CO}`);
});

test('Threshold delete by a super_admin names the company', async ({ browser }) => {
  const { page, deletes } = await open(browser, 'invsuper');
  await page.goto('/alerts');
  page.on('dialog', d => d.accept());
  await page.getByTitle('Remove threshold').click();
  await expect.poll(() => deletes().length).toBe(1);
  expect(deletes()[0]).toContain(`company_id=eq.${CO}`);
});
