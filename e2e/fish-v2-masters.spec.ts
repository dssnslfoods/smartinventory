import { expect, test, type Browser, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';

// v56 (SmartFishFlow v2, R1): the master data flow v2 reads — weight classes,
// cut options, label sizes, SAP codes with the Excel import, customer sites —
// and the flow version on the settings page.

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

function xlsx(rows: unknown[][]): { name: string; mimeType: string; buffer: Buffer } {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'customers');
  return {
    name: 'customers.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer,
  };
}

test('admin keeps weight classes; an overlapping range is refused', async ({ browser }) => {
  const admin = await login(browser, 'admin');
  await admin.goto('/fish/master/weight-classes');
  const add = async (name: string, min: string, max: string) => {
    await admin.getByRole('button', { name: 'เพิ่มกลุ่มน้ำหนัก' }).click();
    const d = dialog(admin);
    await d.getByLabel('ชนิดปลา').selectOption({ label: 'ปลากะพง' });
    await d.getByLabel('ชื่อกลุ่ม').fill(name);
    await d.getByLabel('ตั้งแต่ (กก.)').fill(min);
    await d.getByLabel('ถึงน้อยกว่า (กก.)').fill(max);
    await d.getByRole('button', { name: 'บันทึก' }).click();
    return d;
  };
  const d1 = await add('E2E 1–2 กก.', '1', '2');
  await expect(d1).toBeHidden();
  await expect(admin.getByRole('row', { name: /E2E 1–2 กก\./ })).toContainText('1 – < 2 กก.');
  const d2 = await add('E2E ซ้อน', '1.5', '3');
  await expect(d2.getByRole('alert')).toHaveText('ช่วงน้ำหนักนี้ซ้อนกับกลุ่มอื่นที่เปิดใช้อยู่ของชนิดปลาเดียวกัน');
  await d2.getByLabel('ตั้งแต่ (กก.)').fill('2');
  await d2.getByRole('button', { name: 'บันทึก' }).click();
  await expect(d2).toBeHidden();
});

test('admin sees the seeded cut options and adds one with a price adjustment', async ({ browser }) => {
  const admin = await login(browser, 'admin');
  await admin.goto('/fish/master/cut-options');
  await expect(admin.getByRole('heading', { name: 'Tier 1 — รูปแบบการแล่' })).toBeVisible();
  await expect(admin.getByRole('row', { name: /C-trim/ })).toContainText('ไม่ปรับ');
  const tier3 = admin.locator('section', { has: admin.getByRole('heading', { name: /Tier 3/ }) });
  await tier3.getByRole('button', { name: 'เพิ่มตัวเลือก' }).click();
  const d = dialog(admin);
  await d.getByLabel('ชื่อตัวเลือก').fill('E2E ขอหัวอย่างเดียว');
  await d.getByLabel('ปรับราคา (บาท/กก.)').fill('-5');
  await d.getByRole('button', { name: 'บันทึก' }).click();
  await expect(d).toBeHidden();
  await expect(tier3.getByRole('row', { name: /E2E ขอหัวอย่างเดียว/ })).toContainText('-5.00');
});

test('admin sees the default 100 × 75 label and the flow version', async ({ browser }) => {
  const admin = await login(browser, 'admin');
  await admin.goto('/fish/master/labels');
  await expect(admin.getByRole('row', { name: /ค่าเริ่มต้น/ })).toContainText('100 × 75 มม.');
  await admin.goto('/fish/settings');
  await expect(admin.getByTestId('flow-version')).toContainText('v1 — flow เดิม');
});

test('admin imports customers from Excel: a bad file saves nothing, a good one adds sites', async ({ browser }) => {
  const admin = await login(browser, 'admin');
  await admin.goto('/fish/master/customers');
  await admin.getByRole('button', { name: 'นำเข้า Excel' }).click();
  const d = dialog(admin);
  const header = ['รหัส SAP', 'ชื่อลูกค้า', 'ที่อยู่', 'ผู้ติดต่อ', 'เบอร์โทร', 'ละติจูด', 'ลองจิจูด'];

  await d.locator('input[type=file]').setInputFiles(xlsx([
    header,
    ['E2E-SAP-1', 'ร้านนำเข้า หนึ่ง', 'สีลม', '', '', 13.7286, 100.534],
    ['E2E-SAP-2', '', '', '', '', '', ''],
  ]));
  await expect(d.getByTestId('import-summary')).toHaveText('2 แถว: เพิ่มใหม่ 1, อัปเดต 0, ผิด 1');
  await expect(d.getByRole('row', { name: /E2E-SAP-2/ })).toContainText('ไม่มีชื่อลูกค้า');
  await expect(d.getByRole('button', { name: 'ยืนยันนำเข้า 2 แถว' })).toBeDisabled();

  await d.locator('input[type=file]').setInputFiles(xlsx([
    header,
    ['E2E-SAP-1', 'ร้านนำเข้า หนึ่ง', 'สีลม', 'คุณเอ', '0810000001', 13.7286, 100.534],
    ['E2E-SAP-2', 'ร้านนำเข้า สอง', '', '', '', '', ''],
  ]));
  await expect(d.getByTestId('import-summary')).toHaveText('2 แถว: เพิ่มใหม่ 2, อัปเดต 0, ผิด 0');
  await d.getByRole('button', { name: 'ยืนยันนำเข้า 2 แถว' }).click();
  await expect(d).toBeHidden();
  await expect(admin.getByRole('status')).toHaveText('นำเข้าแล้ว: เพิ่มใหม่ 2, อัปเดต 0');

  const row = admin.getByRole('row', { name: /ร้านนำเข้า หนึ่ง/ });
  await expect(row).toContainText('E2E-SAP-1');
  await row.getByRole('button', { name: 'สถานที่ส่ง ร้านนำเข้า หนึ่ง' }).click();
  const s = dialog(admin);
  await expect(s.getByText('ที่อยู่หลัก')).toBeVisible();
  await expect(s.getByText('หลัก', { exact: true })).toBeVisible();
  await expect(s.getByText('สีลม')).toBeVisible();
});

test('sales adds a delivery site but cannot import', async ({ browser }) => {
  const sales = await login(browser, 'sales');
  await sales.goto('/fish/master/customers');
  await expect(sales.getByRole('heading', { name: 'ลูกค้า' })).toBeVisible();
  await expect(sales.getByRole('button', { name: 'นำเข้า Excel' })).toHaveCount(0);
  await sales.getByRole('button', { name: /^สถานที่ส่ง / }).first().click();
  const d = dialog(sales);
  await d.getByRole('button', { name: 'เพิ่มสถานที่' }).click();
  await d.getByLabel('ชื่อสถานที่').fill('E2E สาขาสอง');
  await d.getByLabel('ที่อยู่').fill('ลาดพร้าว');
  await d.getByRole('button', { name: 'บันทึก' }).click();
  await expect(d.getByText('E2E สาขาสอง')).toBeVisible();
});

test('admin deletes an unused customer; sales has no delete button', async ({ browser }) => {
  const admin = await login(browser, 'admin');
  await admin.goto('/fish/master/customers');
  await admin.getByRole('button', { name: 'เพิ่มลูกค้า' }).click();
  await admin.getByPlaceholder('เช่น C001').fill('E2E-DEL');
  await admin.getByPlaceholder('เช่น ร้านอาหารทะเลสด').fill('ร้านจะลบ');
  await admin.getByRole('button', { name: 'บันทึก' }).click();
  const row = admin.getByRole('row', { name: /ร้านจะลบ/ });
  await expect(row).toBeVisible();

  await row.getByRole('button', { name: 'ลบ ร้านจะลบ' }).click();
  const d = admin.getByRole('dialog', { name: 'ลบลูกค้า' });
  await expect(d).toContainText('ลบลูกค้า "ร้านจะลบ"');
  await d.getByRole('button', { name: 'ลบ', exact: true }).click();
  await expect(d).toBeHidden();
  await expect(admin.getByRole('status')).toHaveText('ลบลูกค้า "ร้านจะลบ" แล้ว');
  await expect(admin.getByRole('row', { name: /ร้านจะลบ/ })).toHaveCount(0);

  const sales = await login(browser, 'sales');
  await sales.goto('/fish/master/customers');
  await expect(sales.getByRole('button', { name: /^สถานที่ส่ง / }).first()).toBeVisible();
  await expect(sales.getByRole('button', { name: /^ลบ / })).toHaveCount(0);
});
