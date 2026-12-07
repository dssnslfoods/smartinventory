import { expect, type Browser, type Page } from '@playwright/test';

// Shared steps of the SmartFishFlow v2 specs (the OTHER company runs v2).

export async function login(browser: Browser, role: string): Promise<Page> {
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
export const dialog = (p: Page) => p.getByRole('dialog');

/** A received, priced v2 lot: 10 TUNA 3–6 kg, 25 kg arrive (2.5 kg a piece), approved at 48 baht/kg. */
export async function pricedLot(browser: Browser): Promise<string> {
  const p = await login(browser, 'purchase2');
  await p.goto('/fish/lots/new');
  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  await p.getByLabel('จำนวนตัวรวม', { exact: true }).fill('10');
  await p.getByLabel('น้ำหนักรวม (กก.)', { exact: true }).fill('50');
  await p.getByLabel('ราคา/กก. (บาท)').fill('20');
  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 3–6 กก. (3.000–6.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill('10');
  await p.getByLabel('น้ำหนักรวม (กก.) 1', { exact: true }).fill('50');
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await p.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const h1 = p.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^LOT-\d{8}-\d{3}$/);
  const lotNo = (await h1.innerText()).trim();
  await p.getByRole('button', { name: 'รับเข้า Pool' }).click();
  await dialog(p).getByLabel('จำนวนตัวรับจริง ทูน่า 3–6 กก.').fill('10');
  await dialog(p).getByLabel('น้ำหนักรับจริง (กก.) ทูน่า 3–6 กก.').fill('25');
  await dialog(p).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(p)).toBeHidden();

  await p.goto('/fish/pricing');
  const row = p.getByRole('row', { name: new RegExp(`${lotNo}.*ทูน่า 3–6`) });
  await row.getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(p).getByLabel('ราคา/กก. (บาท)').fill('48');
  await dialog(p).getByRole('button', { name: 'ขอราคา' }).click();
  await expect(dialog(p)).toBeHidden();
  await p.context().close();

  const h = await login(browser, 'hosales2');
  await h.goto('/fish/pricing');
  await h.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'อนุมัติ' }).click();
  await dialog(h).getByLabel('ราคา/กก. (บาท)').fill('48');
  await dialog(h).getByRole('button', { name: 'อนุมัติ' }).click();
  await expect(dialog(h)).toBeHidden();
  await h.context().close();
  return lotNo;
}
