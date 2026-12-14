import { expect, test, type Browser, type Page } from '@playwright/test';

// v54: admin keeps the depot (ต้นทางจัดส่ง) and puts customers on the map;
// logistics sees the day's route on the deliveries page. Map tiles are
// blocked: the map works without them, and the test needs no network.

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

test('admin adds a depot by clicking the map and puts a customer on it', async ({ browser }) => {
  const admin = await login(browser, 'admin');
  await admin.goto('/fish/master/depots');
  await admin.getByRole('button', { name: 'เพิ่มต้นทาง' }).click();
  const d = dialog(admin);
  await d.getByLabel('รหัส', { exact: true }).fill('e2e-dc');
  await d.getByLabel('ชื่อต้นทาง').fill('คลัง E2E');
  // No point yet: saving is refused with a reason.
  await d.getByRole('button', { name: 'บันทึก' }).click();
  await expect(d.getByText('ปักหมุดตำแหน่งต้นทางบนแผนที่')).toBeVisible();
  // A click on the map drops the pin and fills both fields.
  await d.getByRole('application', { name: 'แผนที่สำหรับปักหมุด' }).click({ position: { x: 150, y: 120 } });
  await expect(d.getByLabel('ละติจูด')).toHaveValue(/^\d+\.\d{6}$/);
  await expect(d.getByLabel('ลองจิจูด')).toHaveValue(/^\d+\.\d{6}$/);
  // Typing wins over the click; half a pair is refused.
  await d.getByLabel('ลองจิจูด').fill('');
  await expect(d.getByText('พิกัดไม่ถูกต้อง', { exact: false })).toBeVisible();
  await expect(d.getByRole('button', { name: 'บันทึก' })).toBeDisabled();
  await d.getByLabel('ละติจูด').fill('13.8094');
  await d.getByLabel('ลองจิจูด').fill('100.5374');
  await d.getByRole('button', { name: 'บันทึก' }).click();
  await expect(d).toBeHidden();
  const row = admin.getByRole('row', { name: /E2E-DC/ });
  await expect(row).toContainText('ต้นทางหลัก');   // the first depot becomes the default
  await expect(row).toContainText('13.809400, 100.537400');
  // No origin code on the default depot: the page says labels cannot print and where to fix it.
  await expect(row).toContainText('ยังไม่ได้กรอก — พิมพ์ label ไม่ได้');
  const banner = admin.getByRole('alert').filter({ hasText: 'ยังพิมพ์ label หน้ากล่องไม่ได้' });
  await expect(banner).toContainText('ต้นทางหลัก "คลัง E2E" ยังไม่มี "รหัสต้นทาง"');
  await banner.getByRole('button', { name: 'ตั้งรหัสต้นทาง' }).click();
  await expect(d.getByLabel('รหัสต้นทาง')).toBeFocused();
  await expect(d.getByText('ต้นทางหลักยังไม่มีรหัสต้นทาง: กรอกช่องนี้แล้วบันทึก')).toBeVisible();
  await d.getByLabel('รหัสต้นทาง').fill('E2E');
  await expect(d.getByText('ต้นทางหลักยังไม่มีรหัสต้นทาง: กรอกช่องนี้แล้วบันทึก')).toHaveCount(0);
  await d.getByRole('button', { name: 'ยกเลิก' }).click();

  // A customer gets a point the same way.
  await admin.goto('/fish/master/customers');
  await admin.getByRole('row', { name: /ลูกค้าทดสอบ/ }).first().getByTitle('แก้ไข').click();
  await admin.getByLabel('ละติจูด').fill('13.7799');
  await admin.getByLabel('ลองจิจูด').fill('100.5446');
  await admin.getByRole('button', { name: 'บันทึก' }).click();
  await expect(admin.getByRole('row', { name: /ลูกค้าทดสอบ/ }).first().getByLabel('มีพิกัดบนแผนที่')).toBeVisible();
});

test('logistics sees the route panel; sales does not', async ({ browser }) => {
  const log = await login(browser, 'logistics');
  await log.goto('/fish/deliveries');
  await expect(log.getByRole('heading', { name: 'เส้นทางจัดส่ง' })).toBeVisible();
  await expect(log.getByRole('application', { name: 'แผนที่เส้นทางจัดส่ง' })).toBeVisible();
  await expect(log.getByRole('button', { name: 'จัดเส้นทางอัตโนมัติ' })).toBeVisible();

  const sales = await login(browser, 'sales');
  await sales.goto('/fish/deliveries');
  await expect(sales.getByRole('heading', { name: 'การขนส่ง' })).toBeVisible();
  await expect(sales.getByRole('heading', { name: 'เส้นทางจัดส่ง' })).toHaveCount(0);
});
