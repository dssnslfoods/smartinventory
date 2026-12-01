import { expect, test, type Browser, type Page } from '@playwright/test';

// A save that the server refuses must say so, and a value a form cannot use
// must not be sent. Smart Inventory's tables are answered here.
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const NSL = '00000000-0000-0000-0000-000000000001';

async function open(browser: Browser, user: string, path: string, before?: (p: Page) => Promise<void>): Promise<Page> {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  await before?.(page);
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(`${user}@e2e.test`);
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => !u.pathname.startsWith('/login'));
  await page.goto(path);
  return page;
}
/** Answers every write to a table with a row-level security refusal: an error, or no rows. */
async function refuse(page: Page, table: string, how: 'error' | 'no rows') {
  await page.route(new RegExp(`/rest/v1/${table}\\b`), r => {
    const m = r.request().method();
    if (m !== 'POST' && m !== 'PATCH') return r.fallback();
    return how === 'error'
      ? r.fulfill({ status: 403, headers: cors, json: { code: '42501', message: 'new row violates row-level security policy' } })
      : r.fulfill({ status: 204, headers: { ...cors, 'content-range': '*/0' } });
  });
}
/** The lists the local backend has no columns for. The profile read at sign-in goes through. */
async function lists(page: Page) {
  const at = '2026-01-01T00:00:00Z';
  await page.route(/\/rest\/v1\/user_profiles\?.*order=/, r => r.fulfill({ status: 200, headers: cors, json: [{ id: '10000000-0000-0000-0000-000000000022', email: 'invsupervisor@e2e.test',
    full_name: 'inv supervisor', role: 'supervisor', company_id: NSL, is_active: true, must_change_password: false, created_at: at }] }));
  await page.route(/\/rest\/v1\/companies\?.*order=/, r => r.fulfill({ status: 200, headers: cors, json: [{ id: NSL, name: 'NSL', slug: 'nsl', description: null, is_active: true, created_at: at }] }));
}
const DENIED = 'บันทึกไม่สำเร็จ: คุณไม่มีสิทธิ์ทำรายการนี้';

test('role permissions: a refused save is shown', async ({ browser }) => {
  const page = await open(browser, 'invadmin', '/admin/permissions');
  await refuse(page, 'role_permissions', 'error');
  await page.locator('input[type=checkbox]').first().click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByRole('alert')).toHaveText(DENIED);
  await expect(page.getByRole('button', { name: 'Save Changes' })).toBeEnabled();
});

test('users: a refused edit is shown and stays open', async ({ browser }) => {
  const admin = await open(browser, 'invadmin', '/admin/users', async p => {
    await lists(p);
    await p.route(/functions\/v1\/admin-users/, r => r.request().method() === 'OPTIONS'
      ? r.fulfill({ status: 200, headers: cors }) : r.fulfill({ status: 403, headers: cors, json: { error: 'ทำไม่ได้' } }));
  });
  const row = admin.locator('tr').filter({ hasText: 'invsupervisor@e2e.test' });
  await row.getByRole('button', { name: 'Edit' }).click();
  await row.getByRole('button').first().click();
  await expect(row.getByRole('alert')).toContainText('บันทึกไม่สำเร็จ');
  await expect(row.locator('select')).toBeVisible();

  const sup = await open(browser, 'invsuper', '/superadmin/users', lists);
  await refuse(sup, 'user_profiles', 'no rows');
  const r2 = sup.locator('tr').filter({ hasText: 'invsupervisor@e2e.test' });
  await r2.getByRole('button', { name: 'Edit' }).click();
  await r2.getByRole('button').first().click();
  await expect(r2.getByRole('alert')).toHaveText(DENIED);
  await expect(r2.locator('select').first()).toBeVisible();
});

test('super admin: refused switches are shown, and switching off asks first', async ({ browser }) => {
  const page = await open(browser, 'invsuper', '/superadmin/companies', lists);
  const asked: string[] = [];
  let answer = false;
  page.on('dialog', d => { asked.push(d.message()); return answer ? d.accept() : d.dismiss(); });
  let writes = 0;
  page.on('request', q => { if (['POST', 'PATCH'].includes(q.method()) && /rest\/v1\/compan/.test(q.url())) writes++; });
  await refuse(page, 'companies', 'no rows');
  await refuse(page, 'company_modules', 'error');
  await refuse(page, 'company_features', 'error');

  await page.getByTitle('Deactivate').first().click();
  await expect.poll(() => asked.length).toBe(1);
  expect(writes).toBe(0);
  answer = true;
  await page.getByTitle('Deactivate').first().click();
  await expect(page.getByRole('alert')).toHaveText(DENIED);

  // The slug
  await page.getByRole('button', { name: 'New Company' }).click();
  await page.getByPlaceholder('NSL Food Service').fill('ทดสอบ');
  for (const bad of ['มี', 'a/..', '-a', 'a--b']) {
    await page.getByPlaceholder('nsl-food-service').fill(bad);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Slug ใช้ได้เฉพาะ')).toBeVisible();
  }
  await page.route(/\/rest\/v1\/companies/, r => r.request().method() === 'POST'
    ? r.fulfill({ status: 409, headers: cors, json: { code: '23505', message: 'duplicate key value violates unique constraint "companies_slug_key"' } }) : r.fallback());
  await page.getByPlaceholder('nsl-food-service').fill('taken');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('มี Slug นี้อยู่แล้ว')).toBeVisible();

  await page.goto('/superadmin/features');
  await page.getByRole('button', { name: /NSL/ }).first().click();
  answer = false;
  writes = 0;
  await page.getByRole('button', { name: 'Disable All' }).click();
  expect(asked.at(-1)).toContain('ปิดทุก feature');
  expect(writes).toBe(0);
  answer = true;
  await page.getByRole('button', { name: 'Disable All' }).click();
  await expect(page.getByRole('alert')).toHaveText(DENIED);

  await page.goto('/superadmin/modules');
  await page.getByRole('button', { name: /NSL/ }).first().click();
  await page.locator('button[title="ปิด"], button[title="เปิด"]').first().click();
  await expect(page.getByRole('alert')).toHaveText(DENIED);
});

test('settings: shelf life takes whole days, per company', async ({ browser }) => {
  const posts: { url: string; body: unknown }[] = [];
  const page = await open(browser, 'invadmin', '/admin/settings', async p => {
    await p.route(/\/rest\/v1\/(system_config|item_groups)/, r => {
      const q = r.request();
      if (q.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
      if (q.method() !== 'GET') {
        posts.push({ url: q.url(), body: q.postDataJSON() });
        return r.fulfill({ status: 204, headers: { ...cors, 'content-range': '*/1' } });
      }
      return r.fulfill({ status: 200, headers: cors, json: q.url().includes('item_groups')
        ? [{ group_code: 901, group_name: 'G901', shelf_life_days: 10, company_id: NSL }] : [] });
    });
  });
  const save = page.getByRole('button', { name: 'บันทึก Global' });
  const days = page.locator('input[type=number]').last();
  for (const bad of ['1.5', '-5', '0', '36501', '']) {
    await days.fill(bad);
    await save.click();
    await expect(page.getByRole('alert')).toContainText('Shelf Life ต้องเป็นจำนวนเต็ม');
  }
  const row = page.locator('tr').filter({ hasText: 'G901' });
  for (const bad of ['1.5', '-9']) {
    await row.getByRole('spinbutton').fill(bad);
    await row.getByRole('button').click();
    await expect(page.getByRole('alert')).toContainText('Shelf Life ต้องเป็นจำนวนเต็ม');
  }
  expect(posts).toHaveLength(0);
  await days.fill('400');
  await save.click();
  await expect(page.getByRole('status')).toContainText('บันทึกแล้ว');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(posts[0].url).toContain('on_conflict=company_id%2Ckey');
  expect(posts[0].body).toEqual({ company_id: NSL, key: 'default_shelf_life_days', value: '400' });
  await row.getByRole('spinbutton').fill('20');
  await row.getByRole('button').click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1].body).toEqual({ shelf_life_days: 20 });
});

test('fish: a duplicate code is named, hold hours have a limit', async ({ browser }) => {
  const page = await open(browser, 'admin', '/fish/master/species');
  await page.getByRole('button', { name: 'เพิ่มชนิดปลา' }).click();
  await page.getByPlaceholder('เช่น SNAPPER').fill('snapper');
  await page.getByPlaceholder('เช่น ปลากะพง').fill('ซ้ำ');
  await page.getByRole('button', { name: 'บันทึก' }).click();
  await expect(page.getByText('มีรหัสนี้อยู่แล้ว กรุณาใช้รหัสอื่น')).toBeVisible();
  await page.goto('/fish/settings');
  await page.getByPlaceholder('ไม่หมดอายุ').fill('99999999999');
  await page.getByRole('button', { name: 'บันทึก' }).first().click();
  await expect(page.getByText('ระบุจำนวนชั่วโมงเป็นจำนวนเต็ม 1 ถึง 8,760')).toBeVisible();
});
