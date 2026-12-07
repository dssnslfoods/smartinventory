import { expect, test, type Browser, type Page } from '@playwright/test';

// v59 (SmartFishFlow v2, R4): the OTHER company runs flow v2 (e2e/seed.sql).
// salesv2 books pieces of a priced group for a customer with an SAP code,
// plans the delivery by date and site, sees the price locked and the pieces
// held; then gives some back, and finally cancels, which returns them all.
// NSL stays on v1, where the menu still has demands and allocations.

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

/** A received, priced v2 lot: 10 TUNA 3–6 kg, 25 kg arrive (2.5 kg a piece), approved at 48 baht/kg. */
async function pricedLot(browser: Browser): Promise<string> {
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

test('sales book pieces with a delivery plan, give some back, then cancel', async ({ browser }) => {
  const lotNo = await pricedLot(browser);
  const s = await login(browser, 'salesv2');

  // Flow v2 menu: bookings, no demands or allocations.
  await s.goto('/fish/bookings');
  await expect(s.getByRole('heading', { level: 1 })).toHaveText('การจองปลา');
  await expect(s.getByRole('link', { name: 'ความต้องการปลา' })).toHaveCount(0);

  await s.getByRole('link', { name: 'จองปลา', exact: true }).click();
  await s.waitForURL(/\/fish\/bookings\/new$/);
  await s.getByLabel('ลูกค้า', { exact: true }).fill('ร้านจอง');
  await s.getByRole('button', { name: /590001.*ร้านจองตัว/ }).click();
  await expect(s.getByText('รหัส SAP 590001')).toBeVisible();

  const line = s.getByRole('combobox', { name: 'รายการ 1', exact: true });
  await line.selectOption({ label: `${lotNo} · ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 10 ตัว · 48.00 บ./กก.` });
  await s.getByLabel('จำนวน (ตัว) 1', { exact: true }).fill('4');
  await expect(s.getByText('ว่าง 10 ตัว', { exact: true })).toBeVisible();

  // Plan: 3 to the shop, 1 to the warehouse.
  await s.getByRole('button', { name: 'เพิ่มวันส่ง' }).click();
  await s.getByLabel('แผนส่ง จำนวน (ตัว) 1').fill('3');
  await s.getByRole('button', { name: 'เพิ่มวันส่ง' }).click();
  await s.getByLabel('สาขา 2').selectOption({ label: 'โกดังลาดพร้าว' });
  await expect(s.getByLabel('แผนส่ง จำนวน (ตัว) 2')).toHaveValue('1');
  await expect(s.getByText('วางแผนแล้ว 4/4 ตัว')).toBeVisible();
  // 4 pieces × 2.5 kg × 48 baht
  await expect(s.getByText('480.00').last()).toBeVisible();

  await s.getByRole('button', { name: 'ยืนยันการจอง' }).click();
  await s.waitForURL(/\/fish\/bookings\/[0-9a-f-]{36}/);
  await expect(s.getByRole('heading', { level: 1 })).toHaveText(/^BKG-\d{8}-\d{3}$/);
  await expect(s.getByText('จองอยู่', { exact: true }).first()).toBeVisible();
  const section = s.getByRole('region', { name: new RegExp(lotNo) });
  await expect(section).toContainText('48.00');
  await expect(section).toContainText('รอบ 1');
  await expect(section.getByRole('row', { name: /หน้าร้าน/ })).toContainText('3');
  await expect(section.getByRole('row', { name: /โกดังลาดพร้าว/ })).toContainText('1');
  const detail = s.url();

  // The pieces are held at once.
  await s.goto('/fish/sellable');
  await expect(s.getByRole('row', { name: new RegExp(lotNo) })).toContainText('6');

  // Give one back: plan 3 instead of 4, with a reason.
  await s.goto(detail);
  await section.getByRole('button', { name: 'แก้แผนส่ง' }).click();
  // Both rows share a date, so their order is not fixed: drop the warehouse one.
  const warehouseFirst = await dialog(s).getByLabel('สาขา 1', { exact: true })
    .evaluate(el => (el as HTMLSelectElement).selectedOptions[0]?.text === 'โกดังลาดพร้าว');
  await dialog(s).getByRole('button', { name: 'ลบ' }).nth(warehouseFirst ? 0 : 1).click();
  await expect(dialog(s).getByText('จะคืน 1 ตัวเข้า Pool')).toBeVisible();
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s).getByRole('alert')).toHaveText('ระบุเหตุผล');
  await dialog(s).getByLabel('เหตุผลที่คืน').fill('ลูกค้าลดจำนวน');
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(section).toContainText('ลูกค้าลดจำนวน');
  await expect(section.getByRole('row', { name: /โกดังลาดพร้าว/ })).toHaveCount(0);

  // Cancel: every piece goes back.
  await s.getByRole('button', { name: 'ยกเลิกการจอง' }).click();
  await dialog(s).getByLabel('เหตุผลที่ยกเลิก').fill('ลูกค้ายกเลิก');
  await dialog(s).getByRole('button', { name: 'ยกเลิกการจอง' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(s.getByText('เหตุผลที่ยกเลิก: ลูกค้ายกเลิก')).toBeVisible();
  await expect(s.getByRole('button', { name: 'ยกเลิกการจอง' })).toHaveCount(0);

  await s.goto('/fish/sellable');
  await expect(s.getByRole('row', { name: new RegExp(lotNo) })).toContainText('10');
});

test('a v1 company keeps demands and allocations and has no bookings page', async ({ browser }) => {
  const s = await login(browser, 'sales');
  await s.goto('/fish/demands');
  await expect(s.getByRole('link', { name: 'ความต้องการปลา' }).first()).toBeVisible();
  await expect(s.getByRole('link', { name: 'การจองปลา' })).toHaveCount(0);
  await s.goto('/fish/bookings');
  await s.waitForURL(/\/fish$/);
});
