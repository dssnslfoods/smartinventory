import { expect, test, type Browser, type Page } from '@playwright/test';

// SRS section 10: the golden path through the real UI, one browser context per
// role, then the visibility rules that a browser user could probe.

const API = 'http://127.0.0.1:55437';

async function login(browser: Browser, role: string): Promise<Page> {
  const ctx = await browser.newContext();
  // Nothing may ever leave for a real project.
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill(`${role}@e2e.test`);
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  // /home can decide before the module list has loaded and show the launcher.
  await page.waitForURL(/\/(fish|modules)/);
  await page.goto('/fish');
  await expect(page).toHaveURL(/\/fish$/);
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

/** The first document number of a kind on screen. */
const firstText = async (p: Page, re: RegExp) => (await p.getByText(re).first().textContent())!.match(re)![0];

test('golden path: auction → delivery → dashboard', async ({ browser }) => {
  // 1. purchase records and receives a lot
  const purchase = await login(browser, 'purchase');
  await purchase.goto('/fish/lots/new');
  await purchase.locator('select').first().selectOption({ label: 'SNAPPER · ปลากะพง' });
  await purchase.getByLabel('น้ำหนักประมูล (กก.)').fill('100');
  await purchase.getByLabel('ราคา/กก. (บาท)').fill('50');
  await purchase.getByLabel('ค่าใช้จ่ายอื่น (บาท)').fill('200');
  await purchase.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await purchase.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const lotNo = await firstText(purchase, /LOT-\d{8}-\d{3}/);
  await purchase.getByRole('button', { name: 'รับเข้า Pool' }).click();
  await dialog(purchase).getByRole('spinbutton').fill('98');
  await dialog(purchase).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(purchase)).toBeHidden();
  await expect(purchase.getByText('53.06').first()).toBeVisible();           // 5200 ÷ 98

  // 2. purchase asks for a price, ho_sales approves
  await purchase.goto('/fish/pricing');
  await purchase.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'ขอราคา' }).click();
  await dialog(purchase).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(purchase)).toBeHidden();
  const ho = await login(browser, 'ho_sales');
  await ho.goto('/fish/pricing');
  await ho.getByRole('row', { name: new RegExp(lotNo) }).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await dialog(ho).getByRole('spinbutton').fill('80');
  await dialog(ho).getByRole('button', { name: 'อนุมัติ', exact: true }).click();
  await expect(dialog(ho)).toBeHidden();

  // FR-2.4 sales sees the price, not the cost
  const sales = await login(browser, 'sales');
  await sales.goto('/fish/sellable');
  await expect(sales.getByText(lotNo)).toBeVisible();
  await expect(sales.getByText('80.00')).toBeVisible();

  // v48: the demand names the customer the allocation is for.
  const dmd = await openDemand(sales, 'E2E · ลูกค้าทดสอบ');

  // 3. ho_sales allocates 50 kg → available 48 at once
  await ho.goto('/fish/allocations/new');
  await ho.locator('select').nth(0).selectOption({ label: 'sales' });
  await pickDemand(ho, dmd);
  // By lot number: other specs may leave lots of their own in the pool.
  const lotSelect = ho.locator('select').nth(2);
  await lotSelect.selectOption((await lotSelect.locator('option', { hasText: lotNo }).first().getAttribute('value'))!);
  await ho.getByRole('spinbutton').fill('50');
  await ho.getByRole('button', { name: 'Allocate สิทธิ' }).click();
  await ho.waitForURL(/\/fish\/allocations$/);
  await ho.goto('/fish/pool');
  await expect(ho.getByText('48.000').first()).toBeVisible();
  // The lot dashboard popup: ledger and the allocation just made.
  await ho.getByRole('row', { name: new RegExp(lotNo) }).click();
  await expect(dialog(ho).getByText(`แดชบอร์ดล็อต ${lotNo}`)).toBeVisible();
  await expect(dialog(ho).getByText('การจัดสรรของล็อตนี้')).toBeVisible();
  await expect(dialog(ho).getByText('ยังไม่มีการเบิกออกจากล็อตนี้')).toBeVisible();
  await dialog(ho).getByText('ปิด', { exact: true }).click();
  await expect(dialog(ho)).toBeHidden();

  // 4. sales confirms
  await sales.goto('/fish/allocations');
  await sales.getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await dialog(sales).getByRole('button', { name: 'ยืนยันรับสิทธิ' }).click();
  await expect(dialog(sales)).toBeHidden();

  // 5. sales creates and confirms the SO → production order
  await sales.goto('/fish/orders/new');
  // v48: the count is per customer, so the order names one first.
  await expect(sales.getByText('เลือกลูกค้าก่อน', { exact: false })).toBeVisible();
  await sales.locator('select').first().selectOption({ label: 'E2E · ลูกค้าทดสอบ' });
  // FR-4.1: the page counts the confirmed allocations step 2 will offer.
  await expect(sales.getByText(/มีสิทธิที่ยืนยันแล้วและยังว่างอยู่ 1 รายการ/)).toBeVisible();
  await sales.getByRole('button', { name: 'สร้างใบสั่งขาย' }).click();
  await sales.waitForURL(/\/fish\/orders\/[0-9a-f-]{36}/);
  const soNo = await firstText(sales, /SO-\d{6}-\d{4}/);
  await sales.getByRole('button', { name: 'เพิ่มรายการ' }).click();
  // v45: tick the allocation; its quantity is preset to all that is free.
  await dialog(sales).getByRole('checkbox').first().check();
  await expect(dialog(sales).getByRole('spinbutton').first()).toHaveValue('50');
  await dialog(sales).getByRole('button', { name: 'เพิ่ม 1 รายการ' }).click();
  await expect(dialog(sales)).toBeHidden();
  // v53: the order confirms only with every kg split; whole fish is a method too.
  await expect(sales.getByRole('button', { name: 'ยืนยันใบสั่งขาย' })).toBeDisabled();
  await sales.getByLabel('รูปแบบการแปรรูป 1', { exact: true }).selectOption({ label: 'ทั้งตัว (ไม่แปรรูป)' });
  await sales.getByLabel('กก. รูปแบบที่ 1', { exact: true }).fill('50');
  await sales.getByRole('button', { name: 'บันทึกรูปแบบการแปรรูป' }).click();
  await expect(sales.getByText('บันทึกแล้ว')).toBeVisible();
  await sales.getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await dialog(sales).getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await expect(dialog(sales)).toBeHidden();
  await expect(sales.getByText('4,000.00').first()).toBeVisible();

  // 6. production issues, records and closes
  const prod = await login(browser, 'production');
  await prod.goto('/fish/production');
  await prod.getByText(soNo).click();
  await prod.getByRole('button', { name: /^เบิกปลา/ }).click();
  await dialog(prod).getByRole('button', { name: 'เบิกปลา' }).click();
  await expect(dialog(prod)).toBeHidden();
  await prod.getByRole('button', { name: 'บันทึกผลผลิต' }).click();
  await dialog(prod).getByRole('spinbutton').fill('45');
  await dialog(prod).getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(dialog(prod)).toBeHidden();
  await expect(prod.getByText('Yield 90.0%')).toBeVisible();
  await prod.getByRole('button', { name: 'ปิดใบสั่งผลิต' }).click();
  await dialog(prod).getByRole('button', { name: 'ปิดใบสั่งผลิต' }).click();
  await expect(prod.getByText('ผลิตเสร็จ').first()).toBeVisible();
  // Production opens the same popup but sees the balance only, no lot link.
  await prod.goto('/fish/pool');
  await prod.getByRole('row', { name: new RegExp(lotNo) }).click();
  await expect(dialog(prod).getByText('บทบาทของคุณเห็นเฉพาะยอดคงเหลือของล็อต')).toBeVisible();
  await expect(dialog(prod).getByRole('link', { name: 'เปิดรายละเอียดล็อต' })).toHaveCount(0);
  await dialog(prod).getByText('ปิด', { exact: true }).click();
  // After the issue the ho_sales popup shows what went out.
  await ho.goto('/fish/pool');
  await ho.getByRole('row', { name: new RegExp(lotNo) }).click();
  await expect(dialog(ho).getByText(/^ใช้ไปแล้ว \d/)).toBeVisible();
  await ho.screenshot({ path: 'test-results/pool-lot-dashboard.png', fullPage: false });
  await dialog(ho).getByText('ปิด', { exact: true }).click();

  // 7. logistics plans, prints, dispatches, confirms with a photo
  const log = await login(browser, 'logistics');
  await log.goto('/fish/deliveries');
  await log.getByRole('button', { name: 'วางแผนจัดส่ง' }).click();
  // The route map below must not paint over the open modal (Leaflet panes are z-index 400+).
  const onTop = await log.evaluate(() => {
    // Tiles are blocked in e2e, so probe the zoom control (z-index 1000), the part that showed through.
    const zoom = document.querySelector('[aria-label="แผนที่เส้นทางจัดส่ง"] .leaflet-control-zoom-in') as HTMLElement;
    zoom.scrollIntoView({ block: 'center' });
    const r = zoom.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit?.closest('[role=dialog]');
  });
  expect(onTop).toBe(true);
  await dialog(log).getByLabel('สาย/เส้นทาง').fill('สายเหนือ');
  await dialog(log).getByRole('button', { name: 'บันทึก' }).click();
  await log.waitForURL(/\/fish\/deliveries\/[0-9a-f-]{36}/);
  const deliveryUrl = log.url();
  // The print sheet opens in the same tab: a new tab would start the app over
  // and lose a session the user did not ask to be remembered, landing on /login.
  await log.getByRole('link', { name: 'พิมพ์ใบจัดส่ง' }).click();
  await log.waitForURL(`${deliveryUrl}/print`);
  await expect(log.locator('.dn-sheet')).toHaveCount(1);
  expect(await log.locator('.dn-sheet').boundingBox()).toMatchObject({ width: 794, height: 1123 });
  await expect(log.locator('.dn-sheet')).toContainText('45.000');
  await expect(log.locator('.dn-sheet')).not.toContainText('80.00');
  await log.getByRole('link', { name: 'กลับไปใบจัดส่ง' }).click();
  await log.waitForURL(deliveryUrl);
  for (const step of ['ออกจากคลัง', 'กำลังเดินทาง']) {
    await log.getByRole('button', { name: step }).click();
    await dialog(log).getByRole('button', { name: 'ยืนยัน' }).click();
    await expect(dialog(log)).toBeHidden();
  }
  await log.getByRole('button', { name: 'ยืนยันส่งมอบ' }).click();
  await dialog(log).getByLabel('ชื่อผู้รับ').fill('คุณผู้รับ');
  await dialog(log).locator('input[type=file]').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgo=', 'base64') });
  await dialog(log).getByRole('button', { name: 'ยืนยันส่งมอบ' }).click();
  await expect(dialog(log)).toBeHidden();
  await expect(log.getByRole('button', { name: 'ดูรูปหลักฐาน' })).toBeVisible();

  // 8. executive sees stock, sales, gross profit and delivery status
  const exec = await login(browser, 'executive');
  await exec.goto('/fish/dashboard');
  for (const n of ['4,000.00', '2,653.06', '1,346.94', '33.7%', '2,546.94', '48.000']) {
    await expect(exec.getByText(n, { exact: true }).first()).toBeVisible();
  }
  await exec.screenshot({ path: 'test-results/dashboard.png', fullPage: true });
  // FR-7.2 a figure opens its documents
  await exec.locator('section', { hasText: 'Pipeline' }).getByRole('button', { name: /^ส่งมอบแล้ว 1/ }).first().click();
  await expect(dialog(exec).getByText(soNo)).toBeVisible();
  // sales got the delivery notification
  await sales.goto('/fish/notifications');
  await expect(sales.getByText('ส่งมอบสำเร็จ')).toBeVisible();
});

test('a role cannot reach what it must not see', async ({ browser, request }) => {
  const sales = await login(browser, 'sales');
  for (const p of ['/fish/lots', '/fish/pricing', '/fish/production', '/fish/dashboard', '/fish/audit']) {
    await sales.goto(p);
    await expect(sales).toHaveURL(/\/fish$/);
  }
  const { access_token } = await (await request.post(`${API}/auth/v1/token?grant_type=password`, { data: { email: 'sales@e2e.test', password: 'e2e-fixture' } })).json();
  const headers = { authorization: `Bearer ${access_token}` };
  for (const t of ['auction_lots', 'price_requests', 'pool_ledger', 'v_pool_balance', 'fish_audit_log']) {
    expect(await (await request.get(`${API}/rest/v1/${t}`, { headers })).json()).toEqual([]);
  }
  const patch = await request.patch(`${API}/rest/v1/sales_orders?so_no=not.is.null`, { headers, data: { status: 'CANCELLED' } });
  expect(patch.status()).toBe(403);
  const rpt = await request.post(`${API}/rest/v1/rpc/rpt_margin`, { headers, data: {} });
  expect((await rpt.json()).message).toBe('E_FORBIDDEN');
  const anon = await request.post(`${API}/rest/v1/rpc/fn_create_so`, { data: {} });
  expect([401, 403, 404]).toContain(anon.status());
});

test('production works on a tablet, deliveries on a phone, without sideways scroll', async ({ browser }) => {
  for (const [role, path, width, height] of [['production', '/fish/production', 768, 1024], ['logistics', '/fish/deliveries', 390, 844]] as const) {
    const page = await login(browser, role);
    await page.setViewportSize({ width, height });
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.screenshot({ path: `test-results/${role}-${width}.png` });
    expect(await page.locator('main').evaluate(m => [m.clientWidth, m.scrollWidth])).toEqual([width, width]);
    // The menu opens as a drawer and closes on navigation.
    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    await page.getByRole('link', { name: 'การแจ้งเตือน' }).first().click();
    await expect(page).toHaveURL(/notifications/);
    await expect(page.getByRole('link', { name: 'ภาพรวม' })).toBeHidden();
  }
});

test('every role opens the manual from the side menu', async ({ browser }) => {
  for (const role of ['purchase', 'ho_sales', 'sales', 'production', 'logistics', 'executive', 'admin']) {
    const page = await login(browser, role);
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.getByRole('link', { name: 'คู่มือการใช้งาน' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'คู่มือการใช้งาน' })).toBeVisible();
    if (role === 'admin') {
      // Every "open this page" link leads where it says (no bounce to /fish).
      const links = page.getByRole('link', { name: 'เปิดหน้านี้' });
      expect(await links.count()).toBe(8);
    }
    const hrefs = await page.getByRole('link', { name: 'เปิดหน้านี้' }).evaluateAll(a => a.map(x => x.getAttribute('href')!));
    for (const h of hrefs) {
      await page.goto(h);
      await expect(page).toHaveURL(new RegExp(`${h}$`));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
    await page.goto('/fish/manual');
    for (const [w, h] of [[1280, 900], [390, 844]] as const) {
      await page.setViewportSize({ width: w, height: h });
      for (const t of ['ภาพรวม', 'ตัวอย่างใช้งานจริง', 'กรณีที่พบบ่อย', 'งานตามบทบาท', 'สถานะและข้อความแจ้ง']) {
        await page.getByRole('button', { name: t, exact: true }).click();
        expect(await page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth)).toBe(true);
        if (role === 'sales') await page.screenshot({ path: `test-results/manual-${w}-${t}.png` });
      }
    }
    expect(errors).toEqual([]);
    await page.context().close();
  }
});

test('Smart Inventory fits a phone and a tablet, with the menu as a drawer', async ({ browser }) => {
  for (const [width, height] of [[390, 844], [820, 1180]] as const) {
    const ctx = await browser.newContext();
    await ctx.route(/supabase\.(co|in)/, r => r.abort());
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.getByPlaceholder('you@company.com').fill('invexecutive@e2e.test');
    await page.locator('input[type=password]').fill('e2e-fixture');
    await page.locator('button[type=submit]').first().click();
    await page.waitForURL(u => u.pathname !== '/login');
    await page.setViewportSize({ width, height });

    await page.goto('/manual');
    await expect(page.getByRole('heading', { level: 1, name: 'คู่มือการใช้งาน' })).toBeVisible();
    await page.screenshot({ path: `test-results/inv-shell-${width}.png` });
    // The content owns the whole width: no docked sidebar, no sideways scroll.
    expect(await page.locator('main').evaluate(m => [m.clientWidth, m.scrollWidth])).toEqual([width, width]);

    // The menu is a drawer: closed it is out of reach, the hamburger opens it,
    // and following a link closes it again.
    const menuLink = page.getByRole('link', { name: 'คู่มือการใช้งาน', exact: true });
    await expect(menuLink).toBeHidden();
    const burger = page.getByRole('button', { name: 'เปิดเมนู' });
    await expect(burger).toBeVisible();
    await burger.click();
    await expect(menuLink).toBeVisible();
    // The drawer slides in over 300ms; look at it once it has arrived.
    await expect(menuLink).toBeInViewport();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `test-results/inv-drawer-${width}.png` });
    await page.getByRole('link', { name: 'Cost & Valuation', exact: true }).click();
    await expect(page).toHaveURL(/\/valuation$/);
    await expect(menuLink).toBeHidden();
    await ctx.close();
  }
});

test('the Super Admin console is a drawer on a phone too', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.route(/supabase\.(co|in)/, r => r.abort());
  const page = await ctx.newPage();
  await page.goto('/login');
  await page.getByPlaceholder('you@company.com').fill('invsuper@e2e.test');
  await page.locator('input[type=password]').fill('e2e-fixture');
  await page.locator('button[type=submit]').first().click();
  await page.waitForURL(u => u.pathname !== '/login');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/superadmin/companies');
  await expect(page.getByRole('heading', { level: 1, name: 'Companies' })).toBeVisible();

  // Closed, the drawer must be out of reach — not merely pushed off-screen.
  const companiesLink = page.getByRole('link', { name: 'Companies', exact: true });
  await expect(companiesLink).toBeHidden();
  const burger = page.getByRole('button', { name: 'เปิดเมนู' });
  await expect(burger).toBeVisible();
  await burger.click();
  await expect(companiesLink).toBeVisible();
  await page.getByRole('link', { name: 'All Users', exact: true }).click();
  await expect(page).toHaveURL(/\/superadmin\/users$/);
  await expect(companiesLink).toBeHidden();
  await ctx.close();
});

test('Smart Inventory: the manual opens from the side menu, with links by permission', async ({ browser }) => {
  // Links offered = the default permissions of the role; import is supervisor only.
  for (const [role, links, denied] of [['invexecutive', 7, 1], ['invsupervisor', 8, 0]] as const) {
    const ctx = await browser.newContext();
    await ctx.route(/supabase\.(co|in)/, r => r.abort());
    const page = await ctx.newPage();
    await page.goto('/login');
    await page.getByPlaceholder('you@company.com').fill(`${role}@e2e.test`);
    await page.locator('input[type=password]').fill('e2e-fixture');
    await page.locator('button[type=submit]').first().click();
    await page.waitForURL(u => u.pathname !== '/login');
    await page.goto('/manual');
    await expect(page.getByRole('heading', { level: 1, name: 'คู่มือการใช้งาน' })).toBeVisible();
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    await expect(page.getByRole('link', { name: 'คู่มือการใช้งาน', exact: true })).toHaveAttribute('href', '/manual');
    await expect(page.locator('a[download]', { hasText: 'คู่มือฉบับเต็ม (Word)' })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'เปิดหน้านี้' })).toHaveCount(links);
    await expect(page.getByText('บทบาทของคุณไม่มีสิทธิ์เปิดหน้านี้')).toHaveCount(denied);
    for (const [w, h] of [[1280, 900], [768, 1024]] as const) {
      await page.setViewportSize({ width: w, height: h });
      for (const t of ['ภาพรวม', 'ตัวอย่างใช้งานจริง', 'กรณีที่พบบ่อย', 'งานตามบทบาท', 'สูตรและสถานะ']) {
        await page.getByRole('button', { name: t, exact: true }).click();
        expect(await page.locator('main').evaluate(m => m.scrollWidth <= m.clientWidth)).toBe(true);
        if (role === 'invexecutive') await page.screenshot({ path: `test-results/inv-manual-${w}-${t}.png` });
      }
    }
    // From another page, through the menu. Below lg the sidebar is a drawer,
    // and the viewport is still the 768px one the loop above left behind.
    await page.goto('/valuation');
    // `isVisible()` does not wait, so give the shell a moment to mount first.
    const burger = page.getByRole('button', { name: 'เปิดเมนู' });
    await expect(burger).toBeVisible();
    await burger.click();
    await page.getByRole('link', { name: 'คู่มือการใช้งาน', exact: true }).click();
    await expect(page).toHaveURL(/\/manual$/);
    expect(errors.filter(e => !/valuation/i.test(e))).toEqual([]);
    await ctx.close();
  }
});
