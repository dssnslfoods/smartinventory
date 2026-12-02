import { expect, test, type Browser, type Page } from '@playwright/test';

// migration_v46: a sales user records a demand and books lots in one step.
// The plan takes the cheapest selling price first; when someone books part of
// a lot meanwhile, re-planning shows the new numbers, and what cannot be
// booked stays open on the demand.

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
const dialog = (p: Page) => p.getByRole('dialog').last();

/**
 * v48: an allocation takes its customer from the demand it is for, and a
 * sales order only reaches the bookings of its own customer. So the allocator
 * needs a demand to point at. Books no lot: the plan is cleared first.
 */
async function openDemand(sales: Page, customer: string): Promise<string> {
  await sales.goto('/fish/demands');
  await sales.getByRole('button', { name: 'บันทึกความต้องการ' }).click();
  const d = dialog(sales);
  await d.locator('select').first().selectOption({ label: 'SNAPPER · ปลากะพง' });
  await d.getByLabel('ต้องการ (กก.)').fill('100');
  await d.getByLabel('ลูกค้า').selectOption({ label: customer });
  for (const plan of await d.locator('input[aria-label^="จอง (กก.)"]').all()) await plan.fill('');
  await d.getByRole('button', { name: 'บันทึกความต้องการ' }).click();
  const no = (await d.getByText(/DMD-\d{8}-\d{3}/).first().textContent())!.match(/DMD-\d{8}-\d{3}/)![0];
  await d.getByText('ปิด', { exact: true }).click();   // the footer, not the header X
  await expect(d).toBeHidden();
  return no;
}

/** Point the open allocate form at that demand (it also picks the species). */
async function pickDemand(ho: Page, demandNo: string) {
  const sel = ho.locator('select').nth(1);
  await sel.selectOption((await sel.locator('option', { hasText: demandNo }).first().getAttribute('value'))!);
}


async function pricedLot(purchase: Page, ho: Page, kg: string, price: string): Promise<string> {
  await purchase.goto('/fish/lots/new');
  await purchase.locator('select').first().selectOption({ label: 'SNAPPER · ปลากะพง' });
  await purchase.getByLabel('น้ำหนักประมูล (กก.)').fill(kg);
  await purchase.getByLabel('ราคา/กก. (บาท)').fill('30');
  await purchase.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await purchase.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const lotNo = (await purchase.getByText(/LOT-\d{8}-\d{3}/).first().textContent())!.match(/LOT-\d{8}-\d{3}/)![0];
  await purchase.getByRole('button', { name: 'รับเข้า Pool' }).click();
  await dialog(purchase).getByRole('spinbutton').fill(kg);
  await dialog(purchase).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(purchase.getByRole('dialog')).toHaveCount(0);
  await purchase.goto('/fish/pricing');
  await purchase.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(purchase).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(purchase.getByRole('dialog')).toHaveCount(0);
  await ho.goto('/fish/pricing');
  await ho.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await dialog(ho).getByRole('spinbutton').fill(price);
  await dialog(ho).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(ho.getByRole('dialog')).toHaveCount(0);
  return lotNo;
}

test('sales books the cheapest lots first, re-plans after someone else books, and leaves the shortfall open', async ({ browser }) => {
  const purchase = await login(browser, 'purchase');
  const ho = await login(browser, 'ho_sales');
  const cheap = await pricedLot(purchase, ho, '60', '41');
  const dear = await pricedLot(purchase, ho, '60', '49');

  const sales = await login(browser, 'sales');
  // v48: ho_sales allocates against a demand, so sales opens one up front.
  const spare = await openDemand(sales, 'E2E2 · ลูกค้าจอง');

  await sales.goto('/fish/demands');
  await sales.getByRole('button', { name: 'บันทึกความต้องการ' }).click();
  const d = dialog(sales);
  await d.locator('select').first().selectOption({ label: 'SNAPPER · ปลากะพง' });
  await d.getByLabel('ต้องการ (กก.)').fill('100');
  // v48: the booking must name the customer it is for.
  await d.getByRole('button', { name: 'บันทึกและจอง 100.000 กก.' }).click();
  await expect(d.getByText('กรอกชนิดปลา จำนวน วันที่ต้องการ และลูกค้าให้ครบ')).toBeVisible();
  await d.getByLabel('ลูกค้า').selectOption({ label: 'E2E2 · ลูกค้าจอง' });

  // The plan: 60 from the cheaper lot, the other 40 from the dearer one.
  await expect(d.getByLabel(`จอง (กก.) ${cheap}`)).toHaveValue('60');
  await expect(d.getByLabel(`จอง (กก.) ${dear}`)).toHaveValue('40');
  await expect(d.getByText('จอง 100.000 จาก 100.000 กก.')).toBeVisible();

  // The lot popup shows what is free now.
  await d.getByRole('button', { name: cheap }).click();
  await expect(dialog(sales).getByText('60.000 กก.')).toBeVisible();
  await dialog(sales).getByRole('button', { name: 'ปิด' }).click();

  // Meanwhile ho_sales gives 30 kg of the cheaper lot to sales.
  await ho.goto('/fish/allocations/new');
  await ho.locator('select').nth(0).selectOption({ label: 'sales' });
  await pickDemand(ho, spare);
  const lotSelect = ho.locator('select').nth(2);
  await lotSelect.selectOption((await lotSelect.locator('option', { hasText: cheap }).first().getAttribute('value'))!);
  await ho.getByRole('spinbutton').fill('30');
  await ho.getByRole('button', { name: 'Allocate สิทธิ' }).click();
  await ho.waitForURL(/\/fish\/allocations$/);

  // Re-plan: 30 left on the cheaper lot, all 60 of the dearer, 10 short.
  await d.getByRole('button', { name: 'จัดแผนใหม่' }).click();
  await expect(d.getByLabel(`จอง (กก.) ${cheap}`)).toHaveValue('30');
  await expect(d.getByLabel(`จอง (กก.) ${dear}`)).toHaveValue('60');
  await expect(d.getByText(/ขาด 10\.000 กก\./)).toBeVisible();

  await d.getByRole('button', { name: 'บันทึกและจอง 90.000 กก.' }).click();
  const result = dialog(sales);
  await expect(result.getByRole('status')).toContainText('จองได้ 90.000 จาก 100.000 กก. ยังขาด 10.000 กก.');
  // This demand, not the spare one opened for the allocator at the start.
  const booked = (await result.getByRole('status').textContent())!.match(/DMD-\d{8}-\d{3}/)![0];
  await result.getByRole('button', { name: 'ปิด', exact: true }).last().click();
  await expect(sales.getByRole('dialog')).toHaveCount(0);

  // The demand stays open with 10 kg to go; the allocations are already confirmed.
  const row = sales.getByRole('row', { name: new RegExp(booked) });
  await expect(row.getByText('10.000')).toBeVisible();
  await expect(row.getByRole('button', { name: 'จองล็อต' })).toBeVisible();
  await sales.goto('/fish/allocations');
  await expect(sales.getByRole('row', { name: new RegExp(dear) }).getByText('ยืนยันแล้ว')).toBeVisible();

  // Leave nothing behind for the other specs: no pending or free allocation.
  await sales.locator('div.rounded-xl', { hasText: cheap }).getByRole('button', { name: 'ปฏิเสธ' }).click();
  await dialog(sales).getByRole('textbox').fill('e2e cleanup');
  await dialog(sales).getByRole('button', { name: 'ปฏิเสธ' }).click();
  await expect(sales.getByRole('dialog')).toHaveCount(0);
  // Nothing of these bookings is on an order, so handing them back cancels them.
  for (const lotNo of [cheap, dear]) {
    await sales.getByRole('row', { name: new RegExp(lotNo) }).filter({ hasText: 'ยืนยันแล้ว' })
      .getByRole('button', { name: 'ยกเลิกการจอง' }).click();
    await dialog(sales).getByRole('button', { name: 'ยกเลิกการจอง' }).click();
    await expect(sales.getByRole('dialog')).toHaveCount(0);
  }
  await expect(sales.getByRole('button', { name: 'ยกเลิกการจอง' })).toHaveCount(0);
});
