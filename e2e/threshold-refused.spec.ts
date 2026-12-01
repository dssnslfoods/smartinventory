import { expect, test } from '@playwright/test';

// A refused threshold save or delete must reach the user. The local backend has
// no Smart Inventory tables, so their REST answers are supplied here, in the
// form PostgREST gives them under migration_v35.

test('a threshold is checked before it is sent, and a refused save or delete is shown', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  const alert = { item_code: 'I1', itemname: 'Item 1', warehouse: 'W1', group_name: 'G-1', uom: 'KG', status: 'critical',
    current_stock: 1, min_level: 5, reorder_point: 6, max_level: null, daily_avg_out: 0, days_remaining: null };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  await page.route(/\/rest\/v1\/v_stock_alerts/, r => r.request().method() === 'OPTIONS'
    ? r.fulfill({ status: 200, headers: cors }) : r.fulfill({ json: [alert], headers: cors }));
  let refuse = true;
  await page.route(/\/rest\/v1\/stock_thresholds/, r => {
    const m = r.request().method();
    if (m === 'POST' && refuse) return r.fulfill({ status: 403, headers: cors,
      json: { code: '42501', message: 'new row violates row-level security policy for table "stock_thresholds"' } });
    if (m === 'POST') return r.fulfill({ status: 201, headers: cors });
    if (m === 'DELETE') return r.fulfill({ status: 204, headers: { ...cors, 'content-range': refuse ? '*/0' : '*/1' } });
    return r.fulfill({ status: 200, json: [], headers: cors });
  });

  const codes = ['P8-RM01', 'W1'];
  await page.route(/\/rest\/v1\/warehouses/, r => r.request().method() === 'OPTIONS' ? r.fulfill({ status: 200, headers: cors }) : r.fulfill({ headers: cors,
    json: [...codes.map(code => ({ code, whs_name: code, is_active: true, sort_order: 1, company_id: '00000000-0000-0000-0000-000000000001' })),
      { code: 'OTHER-CO', whs_name: 'x', is_active: true, sort_order: 1, company_id: '00000000-0000-0000-0000-000000000002' }] }));
  let posts = 0;
  page.on('request', q => { if (q.method() === 'POST' && q.url().includes('/stock_thresholds')) posts++; });
  const asked: string[] = [];
  page.on('dialog', d => { asked.push(d.message()); return asked.length === 1 ? d.dismiss() : d.accept(); });

  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill('invadmin@e2e.test');
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto('/alerts');

  await page.getByRole('button', { name: 'Set Threshold' }).click();
  // Nothing incomplete or impossible is sent.
  const num = page.locator('input[type=number]');
  const refuseWith = async (text: string) => {
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert')).toContainText(text);
  };
  await refuseWith('กรุณาระบุ Item Code');
  await page.getByPlaceholder('e.g. F10100002').fill(' I1 ');
  await refuseWith('กรุณาเลือก Warehouse');
  // The company's own warehouses, from the database.
  const wh = page.getByLabel('Warehouse', { exact: true });
  await expect(wh.locator('option')).toHaveText(['Select...', ...codes]);
  await wh.selectOption('P8-RM01');
  await num.nth(0).fill('-1');
  await refuseWith('ไม่ติดลบ');
  await num.nth(0).fill('50');
  await num.nth(1).fill('10');
  await refuseWith('Reorder Point ต้องไม่น้อยกว่า');
  await num.nth(1).fill('60');
  await num.nth(2).fill('1');
  await refuseWith('Max Level ต้องไม่น้อยกว่า');
  await num.nth(2).fill('');
  expect(posts).toBe(0);

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText('บันทึก Threshold ไม่สำเร็จ: คุณไม่มีสิทธิ์ทำรายการนี้');
  await expect(page.getByPlaceholder('e.g. F10100002')).toHaveValue(' I1 ');
  await page.screenshot({ path: 'test-results/threshold-refused.png' });

  // Asked first: the first answer is no.
  await page.getByTitle('Remove threshold').click();
  await expect.poll(() => asked.length).toBe(1);
  await expect(page.getByRole('alert')).toContainText('บันทึก Threshold');
  await page.getByTitle('Remove threshold').click();
  await expect(page.getByRole('alert')).toContainText('ลบ Threshold ไม่สำเร็จ');

  refuse = false;
  await page.getByTitle('Remove threshold').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByPlaceholder('e.g. F10100002')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a role without the permission has no threshold buttons', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill('invexecutive@e2e.test');
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto('/alerts');
  await expect(page.getByRole('button', { name: 'Export' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set Threshold' })).toHaveCount(0);
});
