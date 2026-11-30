import { expect, test } from '@playwright/test';

// A refused threshold save or delete must reach the user. The local backend has
// no Smart Inventory tables, so their REST answers are supplied here, in the
// form PostgREST gives them under migration_v35.

test('a refused threshold save and delete are shown on the alerts page', async ({ browser }) => {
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

  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill('invexecutive@e2e.test');
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto('/alerts');

  await page.getByRole('button', { name: 'Set Threshold' }).click();
  await page.getByPlaceholder('e.g. F10100002').fill('I1');
  await page.locator('select').filter({ hasText: 'Select...' }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toHaveText('บันทึก Threshold ไม่สำเร็จ: คุณไม่มีสิทธิ์ทำรายการนี้');
  await expect(page.getByPlaceholder('e.g. F10100002')).toHaveValue('I1');
  await page.screenshot({ path: 'test-results/threshold-refused.png' });

  await page.getByTitle('Remove threshold').click();
  await expect(page.getByRole('alert')).toContainText('ลบ Threshold ไม่สำเร็จ');

  refuse = false;
  await page.getByTitle('Remove threshold').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByPlaceholder('e.g. F10100002')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
