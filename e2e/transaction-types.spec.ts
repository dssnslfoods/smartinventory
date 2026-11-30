import { expect, test, type Browser } from '@playwright/test';

// The local backend has no Smart Inventory tables, so the answers for
// transaction_types are supplied here, in the form PostgREST gives them.
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

async function open(browser: Browser, user: string) {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  const rows = [{ trans_type: 20, trans_name: 'Goods Receipt PO', direction: 'In' }];
  const posts: { url: string; body: unknown; prefer: string }[] = [];
  const answer = { error: null as null | { code: string; message: string } };
  await page.route(/\/rest\/v1\/transaction_types/, r => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
    if (q.method() !== 'POST') return r.fulfill({ status: 200, headers: cors, json: rows });
    posts.push({ url: q.url(), body: q.postDataJSON(), prefer: q.headers()['prefer'] ?? '' });
    if (answer.error) return r.fulfill({ status: answer.error.code === '23505' ? 409 : 403, headers: cors, json: answer.error });
    rows.push(q.postDataJSON());
    return r.fulfill({ status: 201, headers: cors });
  });
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(`${user}@e2e.test`);
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto('/superadmin/transaction-types');
  return { page, posts, answer };
}

test('a super_admin adds a transaction type', async ({ browser }) => {
  const { page, posts, answer } = await open(browser, 'invsuper');
  await expect(page.getByRole('cell', { name: 'Goods Receipt PO' })).toBeVisible();
  const add = page.getByRole('button', { name: 'เพิ่ม' });
  const code = page.getByLabel('รหัส'), name = page.getByLabel('ชื่อ'), dir = page.getByLabel('ทิศทาง');

  // Nothing incomplete is sent.
  for (const bad of ['', '-1', '1.5', 'x', '2147483648']) {
    await code.fill(bad);
    await add.click();
    await expect(page.getByRole('alert')).toContainText('รหัสต้องเป็นจำนวนเต็ม');
  }
  await code.fill('310');
  await add.click();
  await expect(page.getByRole('alert')).toHaveText('กรุณาระบุชื่อ');
  await name.fill('  Inventory Opening  ');
  await add.click();
  await expect(page.getByRole('alert')).toHaveText('กรุณาเลือกทิศทาง');
  await dir.selectOption('In');
  expect(posts).toEqual([]);

  // Refusals are in Thai and keep what was typed.
  answer.error = { code: '42501', message: 'new row violates row-level security policy' };
  await add.click();
  await expect(page.getByRole('alert')).toHaveText('คุณไม่มีสิทธิ์ทำรายการนี้');
  answer.error = { code: '23505', message: 'duplicate key value' };
  await add.click();
  await expect(page.getByRole('alert')).toHaveText('มีรหัสนี้อยู่แล้ว');
  await expect(code).toHaveValue('310');

  answer.error = null;
  await add.click();
  await expect(page.getByRole('status')).toContainText('310 — Inventory Opening');
  await expect(page.getByRole('cell', { name: 'Inventory Opening' })).toBeVisible();
  await expect(code).toHaveValue('');
  expect(posts.at(-1)!.body).toEqual({ trans_type: 310, trans_name: 'Inventory Opening', direction: 'In' });
  for (const p of posts) expect(`${p.url} ${p.prefer}`).not.toMatch(/on_conflict|merge-duplicates/);
  await page.screenshot({ path: 'test-results/transaction-types.png' });
});

test('other roles are sent away from the page', async ({ browser }) => {
  const { page } = await open(browser, 'invsupervisor');
  await expect(page).not.toHaveURL(/superadmin/);
  await expect(page.getByRole('button', { name: 'เพิ่ม', exact: true })).toHaveCount(0);
});
