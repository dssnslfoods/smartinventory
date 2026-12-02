import { expect, test, type Browser, type Page } from '@playwright/test';

// The create-SO page explains that a line needs a CONFIRMED allocation and
// opens the owner's allocations in a popup. A sales user must be able to
// confirm one there and carry on with the half-filled form, without ever
// leaving for /fish/allocations.

async function login(browser: Browser, role: string): Promise<Page> {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(`${role}@e2e.test`);
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(/\/(fish|modules)/);
  return page;
}
const dialog = (p: Page) => p.getByRole('dialog');

test('sales confirms an allocation from the create-SO popup and keeps the form', async ({ browser }) => {
  // A lot of its own, priced, so this spec does not lean on another one.
  const purchase = await login(browser, 'purchase');
  await purchase.goto('/fish/lots/new');
  await purchase.locator('select').first().selectOption({ label: 'SNAPPER · ปลากะพง' });
  await purchase.getByLabel('น้ำหนักประมูล (กก.)').fill('60');
  await purchase.getByLabel('ราคา/กก. (บาท)').fill('40');
  await purchase.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await purchase.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const lotNo = (await purchase.getByText(/LOT-\d{8}-\d{3}/).first().textContent())!
    .match(/LOT-\d{8}-\d{3}/)![0];
  await purchase.getByRole('button', { name: 'รับเข้า Pool' }).click();
  await dialog(purchase).getByRole('spinbutton').fill('60');
  await dialog(purchase).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(purchase)).toBeHidden();

  await purchase.goto('/fish/pricing');
  await purchase.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(purchase).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(purchase)).toBeHidden();

  const ho = await login(browser, 'ho_sales');
  await ho.goto('/fish/pricing');
  await ho.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await dialog(ho).getByRole('spinbutton').fill('70');
  await dialog(ho).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(dialog(ho)).toBeHidden();

  await ho.goto('/fish/allocations/new');
  await ho.locator('select').nth(0).selectOption({ label: 'sales' });
  const lotSelect = ho.locator('select').nth(2);
  const lotValue = await lotSelect.locator('option', { hasText: lotNo }).first().getAttribute('value');
  await lotSelect.selectOption(lotValue!);
  await ho.getByRole('spinbutton').fill('20');
  await ho.getByRole('button', { name: 'Allocate สิทธิ' }).click();
  await ho.waitForURL(/\/fish\/allocations$/);

  // sales goes straight to the order form — never to /fish/allocations
  const sales = await login(browser, 'sales');
  await sales.goto('/fish/orders/new');
  await sales.getByLabel('หมายเหตุ').fill('ร่างที่ค้างไว้');

  await sales.getByRole('button', { name: 'ดูสิทธิการจอง' }).click();
  await expect(dialog(sales).getByText(new RegExp(lotNo))).toBeVisible();
  await dialog(sales).getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await expect(dialog(sales).getByRole('button', { name: 'ยืนยันรับสิทธิ' })).toBeHidden();
  await dialog(sales).getByText('ปิด', { exact: true }).click();   // footer, not the header X
  await expect(dialog(sales)).toBeHidden();

  // still on the form, what was typed is still there, and the count went up
  await expect(sales).toHaveURL(/\/fish\/orders\/new$/);
  await expect(sales.getByLabel('หมายเหตุ')).toHaveValue('ร่างที่ค้างไว้');
  await expect(sales.getByText(/มีสิทธิที่ยืนยันแล้วและยังว่างอยู่/)).toBeVisible();
});
