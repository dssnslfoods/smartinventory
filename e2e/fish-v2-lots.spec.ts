import { expect, test, type Browser, type Page } from '@playwright/test';

// v57 (SmartFishFlow v2, R2): the OTHER company runs flow v2 (e2e/seed.sql).
// purchase2 records a lot in pieces split by weight class, receives it per
// group, and the pool shows pieces and kg per group. NSL stays on v1.

async function login(browser: Browser, role: string): Promise<Page> {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  await ctx.route(/tile\.openstreetmap\.org/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(`${role}@e2e.test`);
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(/\/(fish|modules)/);
  return page;
}
const dialog = (p: Page) => p.getByRole('dialog');

test('a v2 lot is split by weight class, received per group and shown in the pool', async ({ browser }) => {
  const p = await login(browser, 'purchase2');
  await p.goto('/fish/lots/new');

  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  await p.getByLabel('จำนวนตัวรวม', { exact: true }).fill('30');
  await p.getByLabel('น้ำหนักรวม (กก.)', { exact: true }).fill('100');
  await p.getByLabel('ราคา/กก. (บาท)').fill('200');

  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 1–3 กก. (1.000–3.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill('20');
  await p.getByLabel('น้ำหนักรวม (กก.) 1', { exact: true }).fill('40');
  await expect(p.getByRole('status')).toHaveText('ยังไม่ได้แบ่งอีก 10 ตัว');

  // Pieces short of the lot are refused before the RPC.
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(p.getByRole('alert')).toHaveText('จำนวนตัวทุกกลุ่มรวมกันต้องเท่ากับจำนวนตัวของล็อต');

  await p.getByRole('button', { name: 'เพิ่มกลุ่ม' }).click();
  await p.getByLabel('กลุ่มน้ำหนัก 2', { exact: true }).selectOption({ label: 'ทูน่า 3–6 กก. (3.000–6.000 กก.)' });
  await p.getByLabel('จำนวนตัว 2', { exact: true }).fill('10');
  await p.getByLabel('น้ำหนักรวม (กก.) 2', { exact: true }).fill('45');
  await expect(p.getByText('จำนวนตัวครบตามล็อตแล้ว')).toBeVisible();

  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await p.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const h1 = p.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^LOT-\d{8}-\d{3}$/);
  const lotNo = (await h1.innerText()).trim();
  const groups = p.getByRole('table', { name: 'กลุ่มน้ำหนัก' });
  await expect(groups.getByRole('row', { name: /ทูน่า 1–3 กก\./ })).toContainText('20');

  // Receive: one fish short in the small group.
  await p.getByRole('button', { name: 'รับเข้า Pool' }).click();
  const d = dialog(p);
  await d.getByLabel('จำนวนตัวรับจริง ทูน่า 1–3 กก.').fill('19');
  await d.getByLabel('น้ำหนักรับจริง (กก.) ทูน่า 1–3 กก.').fill('38');
  await expect(d.getByText('240.96')).toBeVisible();                     // 20000 ÷ 83
  await d.getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(d).toBeHidden();
  await expect(p.getByText('อยู่ใน Pool').first()).toBeVisible();
  await expect(groups.getByRole('row', { name: /ทูน่า 1–3 กก\./ })).toContainText('19');

  // The pool counts pieces per group.
  await p.goto('/fish/pool');
  const row = p.getByRole('table', { name: 'รายล็อตและกลุ่มน้ำหนัก' }).getByRole('row', { name: new RegExp(`${lotNo}.*ทูน่า 1–3`) });
  await expect(row).toContainText('19');
  await expect(row).toContainText('38.000');
  await expect(row).toContainText('2.000');                              // 38 ÷ 19
});

test('a v1 company still gets the v1 lot form', async ({ browser }) => {
  const p = await login(browser, 'purchase');
  await p.goto('/fish/lots/new');
  await expect(p.getByLabel('น้ำหนักประมูล (กก.)')).toBeVisible();
  await expect(p.getByLabel('จำนวนตัวรวม', { exact: true })).toHaveCount(0);
});
