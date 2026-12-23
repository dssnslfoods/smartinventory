import { expect, test } from '@playwright/test';
import { dialog, login, pricedLot } from './fishV2';

// v59 (SmartFishFlow v2, R4): the OTHER company runs flow v2 (e2e/seed.sql).
// salesv2 books pieces of a priced group for a customer with an SAP code,
// plans the delivery by date and site, sees the price locked and the pieces
// held; then gives some back, and finally cancels, which returns them all.
// NSL stays on v1, where the menu still has demands and allocations.

test('sales book pieces with a delivery plan, give some back, then cancel', async ({ browser }) => {
  const lotNo = await pricedLot(browser);
  const s = await login(browser, 'salesv2');

  // Flow v2 menu: bookings, no demands or allocations.
  await s.goto('/fish/bookings');
  await expect(s.getByRole('heading', { level: 1 })).toHaveText('การจองปลา');
  await expect(s.getByRole('link', { name: 'ความต้องการปลา' })).toHaveCount(0);

  // Live board: hosales2 watches while salesv2 books.
  const w = await login(browser, 'hosales2');
  await w.goto('/fish/bookings');
  const tileOf = (p: typeof s) => p.getByRole('article', { name: /ปลาทูน่า ทูน่า 3–6/ });
  await expect(tileOf(w).getByTestId('left')).toHaveText('10');
  await expect(tileOf(w)).toContainText('จองแล้ว 0 จาก 10 ตัว');
  await expect(tileOf(w).getByRole('link', { name: 'จองเลย' })).toHaveCount(0);

  // "จองเลย" opens the form with the size picked.
  await tileOf(s).getByRole('link', { name: 'จองเลย' }).click();
  await s.waitForURL(/\/fish\/bookings\/new\?size=[0-9a-f-]{36}$/);
  await expect(s.getByRole('combobox', { name: 'รายการ 1', exact: true })).toHaveValue(/^[0-9a-f-]{36}$/);
  await s.goto('/fish/bookings');
  await s.getByRole('link', { name: 'จองปลา', exact: true }).click();
  await s.waitForURL(/\/fish\/bookings\/new$/);
  await s.getByLabel('ลูกค้า', { exact: true }).fill('ร้านจอง');
  await s.getByRole('button', { name: /590001.*ร้านจองตัว/ }).click();
  await expect(s.getByText('รหัส SAP 590001')).toBeVisible();

  const line = s.getByRole('combobox', { name: 'รายการ 1', exact: true });
  await line.selectOption({ label: 'ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 10 ตัว · 48.00 บ./กก.' });
  await s.getByRole('button', { name: 'เพิ่มจำนวน 1' }).click();
  await s.getByRole('button', { name: 'เพิ่มจำนวน 1' }).click();
  await expect(s.getByLabel('จำนวน (ตัว) 1', { exact: true })).toHaveValue('2');
  await s.getByRole('button', { name: 'จองทั้งหมดที่ว่าง' }).click();
  await expect(s.getByLabel('จำนวน (ตัว) 1', { exact: true })).toHaveValue('10');
  await s.getByLabel('จำนวน (ตัว) 1', { exact: true }).fill('11');
  await expect(s.getByText('มีคนจองตัดหน้า ตอนนี้เหลือ 10 ตัว')).toBeVisible();
  await s.getByLabel('จำนวน (ตัว) 1', { exact: true }).fill('4');
  await expect(s.getByText('ว่าง 10 ตัว', { exact: true })).toBeVisible();

  // Plan: 3 to the shop, 1 to the warehouse.
  await s.getByRole('button', { name: 'เพิ่มวันส่ง' }).click();
  await s.getByLabel('แผนส่ง จำนวน (ตัว) 1').fill('3');
  // A click anywhere on the date field opens the calendar, not only its icon.
  await s.evaluate(() => {
    const w = window as unknown as { pickerOpened: number };
    w.pickerOpened = 0;
    HTMLInputElement.prototype.showPicker = function () { w.pickerOpened += 1; };
  });
  await s.getByLabel('วันที่ส่ง 1', { exact: true }).click({ position: { x: 12, y: 10 } });
  await expect.poll(() => s.evaluate(() => (window as unknown as { pickerOpened: number }).pickerOpened)).toBe(1);
  await s.getByRole('button', { name: 'เพิ่มวันส่ง' }).click();
  await s.getByLabel('สาขา 2').selectOption({ label: 'โกดังลาดพร้าว' });
  await expect(s.getByLabel('แผนส่ง จำนวน (ตัว) 2')).toHaveValue('1');
  await expect(s.getByText('วางแผนแล้ว 4/4 ตัว')).toBeVisible();
  // The customer's price is required, and not below the purchase side's 48.
  await s.getByRole('button', { name: 'ยืนยันการจอง' }).click();
  await expect(s.getByRole('alert')).toContainText('กำหนดราคาขาย/กก. ของ ปลาทูน่า');
  await s.getByLabel('ราคาขาย/กก. (บาท) 1', { exact: true }).fill('47.99');
  await expect(s.getByRole('status').filter({ hasText: 'ต้องไม่ต่ำกว่าราคาที่ฝ่ายจัดซื้อกำหนด (48.00 บาท/กก.)' })).toBeVisible();
  await s.getByLabel('ราคาขาย/กก. (บาท) 1', { exact: true }).fill('50');
  // 4 pieces × 4.5 kg (class midpoint, v66) × 50 baht
  await expect(s.getByText('900.00').last()).toBeVisible();

  await s.getByRole('button', { name: 'ยืนยันการจอง' }).click();
  await s.waitForURL(/\/fish\/bookings\/[0-9a-f-]{36}/);
  await expect(s.getByRole('heading', { level: 1 })).toHaveText(/^BKG-\d{8}-\d{3}$/);
  const bkgNo = (await s.getByRole('heading', { level: 1 }).innerText()).trim();

  // The test backend has no realtime: the watcher's board picks the booking up
  // on its 10 s fallback poll and shows the move.
  await expect(tileOf(w).getByTestId('left')).toHaveText('6', { timeout: 20_000 });
  await expect(tileOf(w)).toContainText('จองแล้ว 4 จาก 10 ตัว');
  await expect(w.getByRole('complementary', { name: 'ความเคลื่อนไหวล่าสุด' })).toContainText('ถูกจอง 4 ตัว');
  await w.context().close();
  await expect(s.getByText('จองอยู่', { exact: true }).first()).toBeVisible();
  const section = s.getByRole('region', { name: /ปลาทูน่า ทูน่า 3–6/ });
  await expect(section).not.toContainText(lotNo);
  await expect(section).toContainText('ราคาฝ่ายจัดซื้อ/กก. 48.00');
  await expect(section).toContainText('ราคาขาย/กก. 50.00');
  await expect(section.getByRole('row', { name: /หน้าร้าน/ })).toContainText('3');
  await expect(section.getByRole('row', { name: /โกดังลาดพร้าว/ })).toContainText('1');
  const detail = s.url();

  // The pieces are held at once.
  await s.goto('/fish/sellable');
  await expect(s.getByRole('row', { name: /ทูน่า 3–6/ })).toContainText('6');

  // Give one back: plan 3 instead of 4, with a reason.
  await s.goto(detail);
  await section.getByRole('button', { name: 'แก้แผนส่ง' }).click();
  // Both rows share a date, so their order is not fixed: drop the warehouse one.
  // The site names load after the dialog opens; until then none is selected.
  const firstSite = dialog(s).getByLabel('สาขา 1', { exact: true }).locator('option:checked');
  await expect(firstSite).toHaveText(/^(หน้าร้าน|โกดังลาดพร้าว)$/);
  const warehouseFirst = (await firstSite.textContent()) === 'โกดังลาดพร้าว';
  await dialog(s).getByRole('button', { name: 'ลบ' }).nth(warehouseFirst ? 0 : 1).click();
  await expect(dialog(s).getByText('จะคืน 1 ตัวเข้า Pool')).toBeVisible();
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s).getByRole('alert')).toHaveText('ระบุเหตุผล');
  await dialog(s).getByLabel('เหตุผลที่คืน').fill('ลูกค้าลดจำนวน');
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(section).toContainText('ลูกค้าลดจำนวน');
  await expect(section.getByRole('row', { name: /โกดังลาดพร้าว/ })).toHaveCount(0);

  // Pricing: the card tracks who booked at round 1 (4 booked, 1 given back, 3 held).
  const h = await login(browser, 'hosales2');
  await h.goto('/fish/pricing');
  const card = h.getByRole('article', { name: /ปลาทูน่า ทูน่า 3–6/ });
  await card.getByRole('button', { name: 'จอง 3 ตัว' }).click();
  const track = dialog(h);
  await expect(track).toContainText('ติดตามการจอง');
  await expect(track.getByRole('tab', { name: /รอบ \d+ · 48.00/ })).toHaveAttribute('aria-selected', 'true');
  const bookedLine = track.getByRole('row', { name: new RegExp(bkgNo) });
  await expect(bookedLine).toContainText('ร้านจองตัว');
  await expect(bookedLine).toContainText('salesv2');
  await expect(bookedLine).toContainText('จองอยู่');
  await expect(bookedLine.getByRole('cell').nth(5)).toHaveText('4');
  await expect(bookedLine.getByRole('cell').nth(6)).toHaveText('1');
  await expect(bookedLine.getByRole('cell').nth(8)).toHaveText('3');
  await track.getByRole('link', { name: bkgNo }).click();
  await h.waitForURL(/\/fish\/bookings\/[0-9a-f-]{36}/);
  await h.context().close();

  // Cancel: every piece goes back.
  await s.getByRole('button', { name: 'ยกเลิกการจอง' }).click();
  await dialog(s).getByLabel('เหตุผลที่ยกเลิก').fill('ลูกค้ายกเลิก');
  await dialog(s).getByRole('button', { name: 'ยกเลิกการจอง' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(s.getByText('เหตุผลที่ยกเลิก: ลูกค้ายกเลิก')).toBeVisible();
  await expect(s.getByRole('button', { name: 'ยกเลิกการจอง' })).toHaveCount(0);

  await s.goto('/fish/sellable');
  await expect(s.getByRole('row', { name: /ทูน่า 3–6/ })).toContainText('10');
});

test('a v1 company keeps demands and allocations and has no bookings page', async ({ browser }) => {
  const s = await login(browser, 'sales');
  await s.goto('/fish/demands');
  await expect(s.getByRole('link', { name: 'ความต้องการปลา' }).first()).toBeVisible();
  await expect(s.getByRole('link', { name: 'การจองปลา' })).toHaveCount(0);
  await s.goto('/fish/bookings');
  await s.waitForURL(/\/fish$/);
});
