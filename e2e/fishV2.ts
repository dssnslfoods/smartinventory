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

/** A received, priced v2 lot: 10 TUNA 3–6 kg bought at 20 baht/kg, all 10 arrive weighing 45 kg, approved at 48 baht/kg. */
export async function pricedLot(browser: Browser): Promise<string> {
  const p = await login(browser, 'purchase2');
  await p.goto('/fish/lots/new');
  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 3–6 กก. (3.000–6.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill('10');
  await p.getByLabel('ราคา/กก. (บาท) 1', { exact: true }).fill('20');
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await p.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const h1 = p.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^LOT-\d{8}-\d{3}$/);
  const lotNo = (await h1.innerText()).trim();
  await p.getByRole('button', { name: 'รับเข้า Pool' }).click();
  await dialog(p).getByLabel('จำนวนตัวรับจริง ทูน่า 3–6 กก.').fill('10');
  await dialog(p).getByLabel('น้ำหนักรับจริง (กก.) ทูน่า 3–6 กก.').fill('45');
  await dialog(p).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(p)).toBeHidden();

  await p.goto('/fish/pricing');
  const row = p.getByRole('article', { name: new RegExp(`${lotNo}.*ทูน่า 3–6`) });
  await row.getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(p).getByLabel('ราคา/กก. (บาท)').fill('48');
  await dialog(p).getByRole('button', { name: 'ขอราคา' }).click();
  await expect(dialog(p)).toBeHidden();
  await p.context().close();

  const h = await login(browser, 'hosales2');
  await h.goto('/fish/pricing');
  await h.getByRole('article', { name: new RegExp(lotNo) }).getByRole('button', { name: 'อนุมัติ' }).click();
  await dialog(h).getByLabel('ราคา/กก. (บาท)').fill('48');
  await dialog(h).getByRole('button', { name: 'อนุมัติ' }).click();
  await expect(dialog(h)).toBeHidden();
  await h.context().close();
  return lotNo;
}

/**
 * A confirmed v2 sales order with one production order still to weigh:
 * salesv2 books 2 pieces of a priced lot for ร้านจองตัว · หน้าร้าน and
 * confirms (ขอดเกล็ด, ลังโฟม). Another customer can be named. Returns the SO
 * and lot numbers and the sales page left on the order.
 */
export async function confirmedOrder(
  browser: Browser,
  customer: { search: string; pick: RegExp } = { search: 'ร้านจอง', pick: /590001.*ร้านจองตัว/ },
): Promise<{ soNo: string; lotNo: string; sales: Page; orderUrl: string }> {
  const lotNo = await pricedLot(browser);
  const s = await login(browser, 'salesv2');
  await s.goto('/fish/bookings/new');
  await s.getByLabel('ลูกค้า', { exact: true }).fill(customer.search);
  await s.getByRole('button', { name: customer.pick }).click();
  await s.getByRole('combobox', { name: 'รายการ 1', exact: true })
    .selectOption({ label: `${lotNo} · ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 10 ตัว · 48.00 บ./กก.` });
  await s.getByLabel('จำนวน (ตัว) 1', { exact: true }).fill('2');
  await s.getByRole('button', { name: 'เพิ่มวันส่ง' }).click();
  await expect(s.getByText('วางแผนแล้ว 2/2 ตัว')).toBeVisible();
  await s.getByRole('button', { name: 'ยืนยันการจอง' }).click();
  await s.waitForURL(/\/fish\/bookings\/[0-9a-f-]{36}/);
  const bkH1 = s.getByRole('heading', { level: 1 });
  await expect(bkH1).toHaveText(/^BKG-\d{8}-\d{3}$/);
  const bookingNo = (await bkH1.innerText()).trim();

  await s.getByRole('button', { name: 'เปิดใบสั่งขาย' }).click();
  await s.waitForURL(/\/fish\/orders\/[0-9a-f-]{36}/);
  const soH1 = s.getByRole('heading', { level: 1 });
  await expect(soH1).toHaveText(/^SO-?\d/);
  const soNo = (await soH1.innerText()).trim();
  const orderUrl = s.url();
  await s.getByRole('button', { name: 'เพิ่มรายการ' }).click();
  await dialog(s).getByRole('combobox', { name: 'รายการจากการจอง' })
    .selectOption({ label: `${bookingNo} · ${lotNo} · ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 2 ตัว` });
  await dialog(s).getByRole('combobox', { name: 'Tier 1 — รูปแบบการแล่' }).selectOption({ label: 'ขอดเกล็ด' });
  await dialog(s).getByRole('group', { name: 'การบรรจุ' }).getByLabel('ลังโฟม', { exact: true }).check();
  await dialog(s).getByLabel('ราคาขาย/กก. (บาท)').fill('50');
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s)).toBeHidden();
  await s.getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await dialog(s).getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await expect(dialog(s)).toBeHidden();
  return { soNo, lotNo, sales: s, orderUrl };
}

/** production2 opens the order's production order and weighs 2.4 + 2.6 kg. */
export async function weighOrder(p: Page, soNo: string): Promise<void> {
  await p.goto('/fish/production');
  await p.getByRole('link').filter({ hasText: soNo }).click();
  await p.waitForURL(/\/fish\/production\/[0-9a-f-]{36}/);
  for (const w of ['2.4', '2.6']) {
    const kg = p.getByLabel('น้ำหนักตัวที่ชั่ง (กก.)');
    await kg.fill(w);
    await kg.press('Enter');
    await expect(p.getByRole('row').filter({ hasText: Number(w).toFixed(3) })).toBeVisible();
  }
}

/**
 * A closed v2 production order: a confirmed order that production2 weighs,
 * issues, records 4 kg output for and closes.
 */
export async function closedOrder(
  browser: Browser,
  customer?: { search: string; pick: RegExp },
): Promise<{ soNo: string; lotNo: string; sales: Page; orderUrl: string }> {
  const { soNo, lotNo, sales: s, orderUrl } = await confirmedOrder(browser, customer);
  const p = await login(browser, 'production2');
  await weighOrder(p, soNo);
  await p.getByRole('button', { name: 'เบิก 2 ตัวที่ชั่งแล้ว' }).click();
  await dialog(p).getByRole('button', { name: 'เบิก 2 ตัวที่ชั่งแล้ว' }).click();
  await expect(dialog(p)).toBeHidden();
  const out = p.getByRole('region', { name: 'ผลผลิต' });
  await out.getByLabel('น้ำหนักผลผลิต (กก.)').fill('4');
  await out.getByLabel('น้ำหนักเศษ/ผลพลอยได้ (กก.)').fill('0.8');
  await out.getByRole('button', { name: 'บันทึกผลผลิต' }).click();
  await expect(out.getByRole('status')).toHaveText('บันทึกผลผลิตแล้ว');
  await p.getByRole('button', { name: 'ปิดใบสั่งผลิต' }).click();
  await dialog(p).getByRole('button', { name: 'ปิดใบสั่งผลิต' }).click();
  await expect(dialog(p)).toBeHidden();
  await expect(p.getByText('ผลิตเสร็จ', { exact: true })).toBeVisible();
  await p.context().close();
  return { soNo, lotNo, sales: s, orderUrl };
}
