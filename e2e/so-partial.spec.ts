import { expect, test, type Browser, type Page } from '@playwright/test';

// migration_v45/v48: an SO line takes part of an allocation, and from v48 the
// part it leaves goes straight back to the pool. The sales user can also lower
// a booking by hand, or hand the whole of it back.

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

test('an SO line for 12 of 20 kg gives the other 8 back, and a booking can be lowered or cancelled', async ({ browser }) => {
  // A priced lot of its own.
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
  await lotSelect.selectOption((await lotSelect.locator('option', { hasText: lotNo }).first().getAttribute('value'))!);
  await ho.getByRole('spinbutton').fill('20');
  await ho.getByRole('button', { name: 'Allocate สิทธิ' }).click();
  await ho.waitForURL(/\/fish\/allocations$/);

  const sales = await login(browser, 'sales');
  await sales.goto('/fish/allocations');
  const row = sales.getByRole('row', { name: new RegExp(lotNo) });
  await sales.locator('div.rounded-xl', { hasText: lotNo }).getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await dialog(sales).getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await expect(dialog(sales)).toBeHidden();
  await expect(row.getByText('ว่าง 20.000 กก.')).toBeVisible();

  // SO with 12 of the 20 kg
  await sales.goto('/fish/orders/new');
  await sales.locator('select').first().selectOption({ label: 'E2E · ลูกค้าทดสอบ' });
  await sales.getByRole('button', { name: 'สร้างใบสั่งขาย' }).click();
  await sales.waitForURL(/\/fish\/orders\/[0-9a-f-]{36}/);
  await sales.getByRole('button', { name: 'เพิ่มรายการ' }).click();
  const pick = dialog(sales).locator('label', { hasText: lotNo });
  await pick.getByRole('checkbox').check();
  await pick.getByRole('spinbutton').fill('25');
  await dialog(sales).getByRole('button', { name: 'เพิ่ม 1 รายการ' }).click();
  await expect(dialog(sales).getByRole('alert')).toHaveText('จำนวนต้องมากกว่า 0 และไม่เกินที่ยังว่าง');
  await pick.getByRole('spinbutton').fill('12.0001');
  await dialog(sales).getByRole('button', { name: 'เพิ่ม 1 รายการ' }).click();
  await expect(dialog(sales).getByRole('alert')).toHaveText('จำนวนต้องมากกว่า 0 และไม่เกินที่ยังว่าง');
  await pick.getByRole('spinbutton').fill('12');
  await dialog(sales).getByRole('button', { name: 'เพิ่ม 1 รายการ' }).click();
  await expect(dialog(sales)).toBeHidden();
  await expect(sales.getByRole('cell', { name: '12.000' })).toBeVisible();
  await expect(sales.getByText('840.00').first()).toBeVisible();          // 12 × 70

  // v48: the 8 kg nobody sold went back by itself — the booking is 12 now.
  await sales.goto('/fish/allocations');
  await expect(row.getByRole('cell', { name: /^12\.000/ })).toBeVisible();
  await expect(row.getByText('ว่าง 0.000 กก.')).toBeVisible();
  await expect(row.getByRole('button', { name: 'คืนส่วนที่เหลือ' })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'แก้จำนวน' })).toHaveCount(0);
  await ho.goto('/fish/pool');
  await expect(ho.getByRole('row', { name: new RegExp(lotNo) }).getByText('48.000')).toBeVisible();

  // ── A second booking: lower it by hand, then cancel what is left ──
  await ho.goto('/fish/allocations/new');
  await ho.locator('select').nth(0).selectOption({ label: 'sales' });
  const lotSelect2 = ho.locator('select').nth(2);
  await lotSelect2.selectOption((await lotSelect2.locator('option', { hasText: lotNo }).first().getAttribute('value'))!);
  await ho.getByRole('spinbutton').fill('10');
  await ho.getByRole('button', { name: 'Allocate สิทธิ' }).click();
  await ho.waitForURL(/\/fish\/allocations$/);

  await sales.goto('/fish/allocations');
  await sales.locator('div.rounded-xl', { hasText: lotNo }).getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await dialog(sales).getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await expect(dialog(sales)).toBeHidden();
  const row10 = sales.getByRole('row', { name: new RegExp(lotNo) }).filter({ hasText: 'ว่าง 10.000 กก.' });

  await row10.getByRole('button', { name: 'แก้จำนวน' }).click();
  await dialog(sales).getByRole('spinbutton').fill('12');
  await dialog(sales).getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(dialog(sales).getByText('จำนวนใหม่ต้องน้อยกว่าเดิม')).toBeVisible();
  await dialog(sales).getByRole('spinbutton').fill('6');
  await expect(dialog(sales).getByText('คืนเข้า Pool 4.000 กก.')).toBeVisible();
  await dialog(sales).getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(dialog(sales)).toBeHidden();

  const row6 = sales.getByRole('row', { name: new RegExp(lotNo) }).filter({ hasText: 'ว่าง 6.000 กก.' });
  await expect(row6.getByRole('cell', { name: /^6\.000/ })).toBeVisible();
  await ho.goto('/fish/pool');
  await expect(ho.getByRole('row', { name: new RegExp(lotNo) }).getByText('42.000')).toBeVisible();

  // Nothing is on an order, so handing it all back cancels the booking.
  await sales.goto('/fish/allocations');
  await row6.getByRole('button', { name: 'ยกเลิกการจอง' }).click();
  await dialog(sales).getByRole('button', { name: 'ยกเลิกการจอง' }).click();
  await expect(dialog(sales)).toBeHidden();
  await expect(sales.getByRole('row', { name: new RegExp(lotNo) }).filter({ hasText: 'ยกเลิก' })).toBeVisible();
  await ho.goto('/fish/pool');
  await expect(ho.getByRole('row', { name: new RegExp(lotNo) }).getByText('48.000')).toBeVisible();
});
