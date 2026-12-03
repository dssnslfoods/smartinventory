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

  // sales goes straight to the order form — never to /fish/allocations
  const sales = await login(browser, 'sales');
  const dmd = await openDemand(sales, 'E2E4 · ลูกค้าป๊อปอัป');

  await ho.goto('/fish/allocations/new');
  await ho.locator('select').nth(0).selectOption({ label: 'sales' });
  await pickDemand(ho, dmd);
  const lotSelect = ho.locator('select').nth(2);
  const lotValue = await lotSelect.locator('option', { hasText: lotNo }).first().getAttribute('value');
  await lotSelect.selectOption(lotValue!);
  await ho.getByRole('spinbutton').fill('20');
  await ho.getByRole('button', { name: 'Allocate สิทธิ' }).click();
  await ho.waitForURL(/\/fish\/allocations$/);

  await sales.goto('/fish/orders/new');
  // The side table lists what sales booked and has not put on an SO yet,
  // per customer — this one still waiting for sales to confirm it.
  const open = sales.getByRole('complementary', { name: 'การจองที่ยังไม่ออกใบสั่งขาย' });
  const group = open.locator('div.rounded-lg', { hasText: 'ลูกค้าป๊อปอัป' });
  await expect(group.getByRole('row', { name: new RegExp(lotNo) })).toContainText('20.000');
  await expect(group.getByRole('row', { name: new RegExp(lotNo) })).toContainText('รอยืนยัน');
  await sales.screenshot({ path: test.info().outputPath('open-bookings.png'), fullPage: true });
  // The popup is per customer (v48), so the order names one first — picked
  // here from the side table.
  await group.getByRole('button', { name: 'เลือก', exact: true }).click();
  await expect(sales.locator('select').first().locator('option:checked')).toHaveText('E2E4 · ลูกค้าป๊อปอัป');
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

  // The popup also picks the lines: tick, part of the 20 kg booked, and the
  // summary prices the pick at the approved 70 บาท/กก.
  await sales.getByRole('button', { name: 'ดูสิทธิการจอง' }).click();
  const picker = dialog(sales);
  await picker.getByRole('spinbutton').first().fill('12');
  await expect(picker.getByText('เลือกแล้ว 1 รายการ')).toBeVisible();
  await expect(picker.getByText('840.00')).toBeVisible();          // 12 × 70
  await expect(picker.getByText(/ส่วนที่เหลือ 8.000 กก./)).toBeVisible();
  await picker.getByRole('button', { name: 'ยืนยันจำนวนสั่ง' }).click();
  await expect(picker).toBeHidden();
  await expect(sales.getByText(/จะสร้างพร้อม 1 รายการ รวม 12.000 กก./)).toBeVisible();
  // The form lists each picked line before creating.
  const picked = sales.getByRole('list', { name: 'รายการที่จะสร้าง' });
  await expect(picked.getByRole('listitem')).toHaveCount(1);
  await expect(picked).toContainText(lotNo);

  // v52: the order's 12 kg is split over several methods; more than 12 is refused.
  await sales.getByLabel('รูปแบบการแปรรูป 1', { exact: true }).selectOption({ label: 'แล่ฟิเล่ (Fillet)' });
  await sales.getByLabel('กก. รูปแบบที่ 1', { exact: true }).fill('8');
  await sales.getByRole('button', { name: 'เพิ่มรูปแบบการแปรรูป' }).click();
  await sales.getByLabel('รูปแบบการแปรรูป 2', { exact: true }).selectOption({ label: 'หั่นเต๋า' });
  await sales.getByLabel('กก. รูปแบบที่ 2', { exact: true }).fill('5');
  await expect(sales.getByText('เกินที่สั่งขาย 1.000 กก.')).toBeVisible();
  await sales.getByRole('button', { name: 'สร้างใบสั่งขาย + 1 รายการ' }).click();
  await expect(sales.getByText('แก้รูปแบบการแปรรูปให้ถูกต้องก่อน')).toBeVisible();
  await expect(sales).toHaveURL(/\/fish\/orders\/new$/);
  await sales.getByLabel('กก. รูปแบบที่ 2', { exact: true }).fill('3');
  await expect(sales.getByText('แปรรูปรวม 11.000 จาก 12.000 กก.')).toBeVisible();
  await expect(sales.getByText('ยังขาด 1.000 กก.')).toBeVisible();

  // Creating the order now brings the line with it — no second step.
  await sales.getByRole('button', { name: 'สร้างใบสั่งขาย + 1 รายการ' }).click();
  await sales.waitForURL(/\/fish\/orders\/[0-9a-f-]{36}/);
  await expect(sales.getByRole('row', { name: new RegExp(lotNo) })).toContainText('12.000');
  await expect(sales.getByRole('row', { name: new RegExp(lotNo) })).toContainText('840.00');
  // The split came with it, and can still be changed while the order is DRAFT.
  await expect(sales.getByLabel('รูปแบบการแปรรูป 1', { exact: true }).locator('option:checked')).toHaveText('แล่ฟิเล่ (Fillet)');
  await expect(sales.getByLabel('กก. รูปแบบที่ 1', { exact: true })).toHaveValue('8');
  // v53: 11 of 12 kg saved — the confirm waits for the last kilogram.
  await expect(sales.getByText('ระบุรูปแบบการแปรรูปให้ครบทุก กก. ก่อนยืนยันใบสั่งขาย (ยังขาด 1.000 กก.)')).toBeVisible();
  await expect(sales.getByRole('button', { name: 'ยืนยันใบสั่งขาย' })).toBeDisabled();
  await expect(sales.getByLabel('รูปแบบการแปรรูป 2', { exact: true }).locator('option:checked')).toHaveText('หั่นเต๋า');
  await sales.getByLabel('กก. รูปแบบที่ 2', { exact: true }).fill('4');
  // An unsaved edit holds the confirm back, so it cannot be lost.
  await expect(sales.getByRole('button', { name: 'ยืนยันใบสั่งขาย' })).toBeDisabled();
  await expect(sales.getByText('บันทึกรูปแบบการแปรรูปก่อนยืนยันใบสั่งขาย')).toBeVisible();
  await sales.getByRole('button', { name: 'บันทึกรูปแบบการแปรรูป' }).click();
  await expect(sales.getByText('บันทึกแล้ว')).toBeVisible();
  await expect(sales.getByText('แปรรูปรวม 12.000 จาก 12.000 กก.')).toBeVisible();
  await expect(sales.getByText(/ยังขาด/)).toHaveCount(0);

  // Confirmed, it is read only: one pill per method.
  await sales.getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await dialog(sales).getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await expect(dialog(sales)).toBeHidden();
  const split = sales.getByRole('list', { name: 'รูปแบบการแปรรูป' });
  await expect(split).toContainText('แล่ฟิเล่ (Fillet)8.000 กก.');
  await expect(split).toContainText('หั่นเต๋า4.000 กก.');
});
