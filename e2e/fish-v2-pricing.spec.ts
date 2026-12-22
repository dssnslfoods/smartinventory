import { expect, test, type Browser, type Page } from '@playwright/test';

// v58 (SmartFishFlow v2, R3): the OTHER company runs flow v2 (e2e/seed.sql).
// purchase2 asks for a price on a weight-class group, hosales2 approves it,
// salesv2 sees it as round 1; a second round replaces the first and the
// group's history keeps both. NSL stays on v1.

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

/** A received v2 lot: 10 TUNA 3–6 kg at 40 baht/kg, all arrive weighing 45 kg (cost 40.00/kg). */
async function receivedLot(p: Page): Promise<string> {
  await p.goto('/fish/lots/new');
  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 3–6 กก. (3.000–6.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill('10');
  await p.getByLabel('ราคา/กก. (บาท) 1', { exact: true }).fill('40');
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
  return lotNo;
}

const groupRow = (p: Page, lotNo: string) => p.getByRole('article', { name: new RegExp(`${lotNo}.*ทูน่า 3–6`) });

async function approve(browser: Browser, lotNo: string, price: string) {
  const h = await login(browser, 'hosales2');
  await h.goto('/fish/pricing');
  await h.getByRole('article', { name: new RegExp(lotNo) }).getByRole('button', { name: 'อนุมัติ' }).click();
  await dialog(h).getByLabel('ราคา/กก. (บาท)').fill(price);
  await dialog(h).getByRole('button', { name: 'อนุมัติ' }).click();
  await expect(dialog(h)).toBeHidden();
  await h.context().close();
}

test('a group is priced in rounds: request, approve, seen by sales, replaced by round 2', async ({ browser }) => {
  const p = await login(browser, 'purchase2');
  const lotNo = await receivedLot(p);

  // Round 1: purchase asks for 50 baht/kg (cost 40.00/kg, so +25%).
  await p.goto('/fish/pricing');
  const row = groupRow(p, lotNo);
  await expect(row).toContainText('180.00');
  await expect(row).toContainText('≈ 40.00/กก.');
  await expect(row).toHaveAttribute('data-status', 'noprice');
  await expect(row).toContainText('รอตั้งราคา');
  await expect(row).toContainText('ยังไม่มีราคาขาย');
  await row.getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(p).getByLabel('ราคา/กก. (บาท)').fill('50');
  await expect(dialog(p).getByText('ส่วนต่างจากต้นทุน 25.0%')).toBeVisible();
  await dialog(p).getByRole('button', { name: 'ขอราคา' }).click();
  await expect(dialog(p)).toBeHidden();
  await expect(row).toHaveAttribute('data-status', 'pending');
  await expect(row).toContainText('ขอราคา 50.00 บาท/กก. โดย purchase2');
  // The status filters count the card where it is now.
  await p.getByRole('tab', { name: /รออนุมัติ/ }).click();
  await expect(row).toBeVisible();
  await p.getByRole('tab', { name: /รอตั้งราคา/ }).click();
  await expect(row).toHaveCount(0);
  await p.getByRole('tab', { name: /ทั้งหมด/ }).click();
  await expect(row.getByRole('button', { name: 'ขอราคา' })).toHaveCount(0);

  // Not sellable before approval.
  const s = await login(browser, 'salesv2');
  await s.goto('/fish/sellable');
  await expect(s.getByRole('heading', { level: 1 })).toHaveText('ปลาที่ขายได้');
  await expect(s.getByText(lotNo)).toHaveCount(0);

  await approve(browser, lotNo, '48');

  await s.reload();
  const sold = s.getByRole('row', { name: new RegExp(lotNo) });
  await expect(sold).toContainText('48.00');
  await expect(sold).toContainText('รอบ 1');
  await expect(sold).toContainText('10');

  // Round 2 replaces round 1; the booking price rule (R4) builds on this.
  await p.reload();
  await expect(groupRow(p, lotNo)).toHaveAttribute('data-status', 'priced');
  await expect(groupRow(p, lotNo).getByTestId('current-price')).toHaveText('48.00');
  await expect(groupRow(p, lotNo)).toContainText('พร้อมขาย');
  await groupRow(p, lotNo).getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(p).getByLabel('ราคา/กก. (บาท)').fill('45');
  await dialog(p).getByRole('button', { name: 'ขอราคา' }).click();
  await expect(dialog(p)).toBeHidden();

  await approve(browser, lotNo, '45');

  await s.reload();
  await expect(sold).toContainText('45.00');
  await expect(sold).toContainText('รอบ 2');

  await p.reload();
  // The card's own history lists both rounds, newest first.
  const mini = groupRow(p, lotNo).getByRole('list', { name: 'ประวัติการตั้งราคา' });
  await expect(mini.getByRole('listitem').first()).toContainText('รอบ 2');
  await expect(mini.getByRole('listitem').nth(1)).toContainText('รอบ 1');
  await groupRow(p, lotNo).getByRole('button', { name: 'ประวัติ', exact: true }).click();
  const hist = dialog(p);
  await expect(hist.getByRole('row', { name: /รอบ 1/ })).toContainText('ถูกแทนที่');
  await expect(hist.getByRole('row', { name: /รอบ 2/ })).toContainText('อนุมัติแล้ว');
  await expect(hist.getByRole('row', { name: /รอบ 2/ })).toContainText('hosales2');
});

test('a v1 company still gets the v1 pricing page', async ({ browser }) => {
  const p = await login(browser, 'purchase');
  await p.goto('/fish/pricing');
  await expect(p.getByRole('link', { name: 'หลักเกณฑ์ราคา' })).toBeVisible();
  await expect(p.getByRole('tab', { name: /พร้อมขาย/ })).toHaveCount(0);
});
