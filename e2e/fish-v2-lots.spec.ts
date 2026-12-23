import { expect, test, type Browser, type Page } from '@playwright/test';

// v57 (SmartFishFlow v2, R2) and v71 (R15): the OTHER company runs flow v2
// (e2e/seed.sql). purchase2 records a lot bought by the kg, split by weight
// class with a price per kg, receives it by counting each group (R19), and
// the pool shows pieces and average kg per group. NSL stays on v1.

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

test('a v2 lot is bought by the kg per weight class, received by the piece and shown in the pool', async ({ browser }) => {
  const p = await login(browser, 'purchase2');
  await p.goto('/fish/lots/new');

  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  // The lot has no total kg of its own: each group counts at its class average.
  await expect(p.getByLabel('น้ำหนักรวม (กก.)', { exact: true })).toHaveCount(0);

  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 1–3 กก. (1.000–3.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill('20');

  // A group with no price per kg is refused before the RPC.
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(p.getByRole('alert')).toContainText('ราคา/กก. ของแต่ละกลุ่ม');
  await p.getByLabel('ราคา/กก. (บาท) 1', { exact: true }).fill('100');

  await p.getByRole('button', { name: 'เพิ่มกลุ่ม' }).click();
  await p.getByLabel('กลุ่มน้ำหนัก 2', { exact: true }).selectOption({ label: 'ทูน่า 3–6 กก. (3.000–6.000 กก.)' });
  await p.getByLabel('จำนวนตัว 2', { exact: true }).fill('10');
  await p.getByLabel('ราคา/กก. (บาท) 2', { exact: true }).fill('200');
  const form = p.getByRole('region', { name: 'กลุ่มน้ำหนัก' });
  await expect(form.getByRole('row', { name: /รวมทุกกลุ่ม/ })).toContainText('30');
  await expect(form.getByRole('row', { name: /รวมทุกกลุ่ม/ })).toContainText('13,000.00');   // 20 × 2 kg × 100 + 10 × 4.5 kg × 200

  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await p.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const lotUrl = p.url();
  const h1 = p.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^LOT-\d{8}-\d{3}$/);
  const lotNo = (await h1.innerText()).trim();
  const groups = p.getByRole('table', { name: 'กลุ่มน้ำหนัก' });
  await expect(groups.getByRole('row', { name: /ทูน่า 1–3 กก\./ })).toContainText('4,000.00');

  // Receive: one fish short in the small group; only pieces are asked for, and the
  // purchase takes each fish at the middle of its class.
  await p.getByRole('button', { name: 'รับเข้า Pool' }).click();
  const d = dialog(p);
  await d.getByLabel('จำนวนตัวรับจริง ทูน่า 1–3 กก.').fill('19');
  await expect(d.getByRole('spinbutton')).toHaveCount(2);   // one count per group, no weight
  await expect(d.getByRole('row', { name: /ทูน่า 1–3 กก\./ })).toContainText('เฉลี่ย 2.000 กก./ตัว');
  await expect(d.getByText('มูลค่าตามน้ำหนักเฉลี่ย 12,800.00 บาท')).toBeVisible();   // 19 × 2 × 100 + 10 × 4.5 × 200
  await d.getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(d).toBeHidden();
  await expect(p.getByText('อยู่ใน Pool').first()).toBeVisible();
  const small = groups.getByRole('row', { name: /ทูน่า 1–3 กก\./ });
  await expect(small).toContainText('19');
  await expect(small).toContainText('38.000');
  await expect(small).toContainText('100.00');

  // The pool counts pieces per group, with the kg at the class average.
  await p.goto('/fish/pool');
  const row = p.getByRole('table', { name: 'รายล็อตและกลุ่มน้ำหนัก' }).getByRole('row', { name: new RegExp(`${lotNo}.*ทูน่า 1–3`) });
  await expect(row).toContainText('19');
  await expect(row).toContainText('38.000');
  await expect(row).toContainText('2.000');

  // A click on a row opens the lot over the pool, and over the lot list; the
  // page behind stays where it was.
  await row.click();
  const pop = dialog(p);
  await expect(pop.getByRole('heading', { name: `รายละเอียดล็อต ${lotNo}` })).toBeVisible();
  await expect(pop.getByRole('table', { name: 'กลุ่มน้ำหนัก' }).getByRole('row', { name: /ทูน่า 1–3 กก\./ })).toContainText('19');
  await expect(pop).toContainText('12,800.00');
  await expect(p).toHaveURL(/\/fish\/pool$/);
  await p.keyboard.press('Escape');
  await expect(pop).toBeHidden();

  await p.goto('/fish/lots');
  await p.getByPlaceholder('ค้นหาเลขที่ล็อต').fill(lotNo);
  await p.getByRole('button', { name: lotNo }).press('Enter');
  await expect(pop.getByRole('heading', { name: `รายละเอียดล็อต ${lotNo}` })).toBeVisible();
  await expect(p).toHaveURL(/\/fish\/lots$/);
  await pop.getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(pop).toBeHidden();
  await expect(p.getByPlaceholder('ค้นหาเลขที่ล็อต')).toHaveValue(lotNo);

  // v67 (R11): purchase has no adjustment; admin2 writes one fish off, with a
  // reason, and cannot give back more than it took.
  await p.goto(lotUrl);
  await expect(p.getByRole('button', { name: 'ปรับยอด' })).toHaveCount(0);

  const a = await login(browser, 'admin2');
  await a.goto(lotUrl);
  const smallA = a.getByRole('table', { name: 'กลุ่มน้ำหนัก' }).getByRole('row', { name: /ทูน่า 1–3 กก\./ });
  await smallA.getByRole('button', { name: 'ปรับยอด' }).click();
  const ad = dialog(a);
  await expect(ad.getByRole('status')).toContainText('คงคลัง 19 ตัว');
  await ad.getByLabel('จำนวน (ตัว)').fill('1');
  await ad.getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(ad.getByRole('alert')).toContainText('กรุณาระบุเหตุผล');
  await ad.getByLabel('เหตุผล').fill('ปลาตาย 1 ตัว');
  await ad.getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(ad).toBeHidden();
  await expect(smallA).toContainText('18');
  await expect(a.getByRole('row', { name: /ปรับปรุง.*-1.*ปลาตาย 1 ตัว/ })).toBeVisible();

  await smallA.getByRole('button', { name: 'ปรับยอด' }).click();
  await dialog(a).getByRole('button', { name: 'คืนเข้า' }).click();
  await dialog(a).getByLabel('จำนวน (ตัว)').fill('2');
  await dialog(a).getByLabel('เหตุผล').fill('นับผิด');
  await dialog(a).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(a).getByRole('alert')).toContainText('จำนวนเกินที่ทำได้');
});

test('a lot is received from its pop-up over the lot list', async ({ browser }) => {
  const p = await login(browser, 'purchase2');
  await p.goto('/fish/lots/new');
  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 1–3 กก. (1.000–3.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill('3');
  await p.getByLabel('ราคา/กก. (บาท) 1', { exact: true }).fill('10');
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await p.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const h1 = p.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^LOT-\d{8}-\d{3}$/);
  const lotNo = (await h1.innerText()).trim();

  await p.goto('/fish/lots');
  await p.getByRole('row', { name: new RegExp(lotNo) }).click();
  const pop = dialog(p).filter({ hasText: `รายละเอียดล็อต ${lotNo}` });
  await pop.getByRole('button', { name: 'รับเข้า Pool' }).click();
  const receive = dialog(p).filter({ has: p.getByLabel('จำนวนตัวรับจริง ทูน่า 1–3 กก.') });
  await receive.getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(receive).toBeHidden();
  await expect(pop).toContainText('อยู่ใน Pool');
  await expect(pop.getByRole('button', { name: 'รับเข้า Pool' })).toHaveCount(0);
});

test('a v1 company still gets the v1 lot form', async ({ browser }) => {
  const p = await login(browser, 'purchase');
  await p.goto('/fish/lots/new');
  await expect(p.getByLabel('น้ำหนักประมูล (กก.)')).toBeVisible();
  await expect(p.getByLabel('จำนวนตัวรวม', { exact: true })).toHaveCount(0);
});

test('a click anywhere on a fish date field opens the calendar', async ({ browser }) => {
  const p = await login(browser, 'purchase2');
  await p.goto('/fish/lots');
  const spy = () => p.evaluate(() => {
    const w = window as unknown as { pickerOpened: number };
    w.pickerOpened = 0;
    HTMLInputElement.prototype.showPicker = function () { w.pickerOpened += 1; };
  });
  const opened = () => p.evaluate(() => (window as unknown as { pickerOpened: number }).pickerOpened);

  // A list filter.
  await spy();
  await p.getByLabel('ตั้งแต่วันที่', { exact: true }).click({ position: { x: 12, y: 10 } });
  await expect.poll(opened).toBe(1);

  // A form field (DateField), clicked on its text rather than its icon.
  await p.goto('/fish/lots/new');
  await spy();
  await p.getByLabel('วันที่ประมูล', { exact: true }).click({ position: { x: 12, y: 10 } });
  await expect.poll(opened).toBe(1);
});
