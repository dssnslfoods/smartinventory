import { expect, test } from '@playwright/test';
import { dialog, login, pricedLot } from './fishV2';

// v61 (SmartFishFlow v2, R6): salesv2 books 2 pieces and confirms a sales
// order for them; production2 weighs each piece (2.4 + 2.6 kg), issues them
// from the pool, records 4 kg output and 0.8 kg by-product (yield 80%) and
// closes the order; sales then see the real amount, 5 kg × 50 = 250 baht,
// and the order ready to ship.

test('weigh each piece, issue, record output and close a production order', async ({ browser }) => {
  const lotNo = await pricedLot(browser);
  const s = await login(browser, 'salesv2');

  await s.goto('/fish/bookings/new');
  await s.getByLabel('ลูกค้า', { exact: true }).fill('ร้านจอง');
  await s.getByRole('button', { name: /590001.*ร้านจองตัว/ }).click();
  await s.getByRole('combobox', { name: 'รายการ 1', exact: true })
    .selectOption({ label: 'ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 10 ตัว · 48.00 บ./กก.' });
  await s.getByLabel('จำนวน (ตัว) 1', { exact: true }).fill('2');
  await s.getByLabel('ราคาขาย/กก. (บาท) 1', { exact: true }).fill('50');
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
  await expect(dialog(s).getByText('วางแผนแล้ว 2/2 ตัว')).toBeVisible();
  await dialog(s).getByRole('combobox', { name: 'Tier 1 — รูปแบบการแล่' }).selectOption({ label: 'ขอดเกล็ด' });
  await dialog(s).getByRole('group', { name: 'การบรรจุ' }).getByLabel('ลังโฟม', { exact: true }).check();
  await dialog(s).getByRole('group', { name: 'เอกสารพิเศษ' }).getByLabel('ใบรับรองผลวิเคราะห์ (COA)', { exact: true }).check();
  await dialog(s).getByLabel('ราคาขาย/กก. (บาท)').fill('50');
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s)).toBeHidden();
  await s.getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await dialog(s).getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(s.getByText('ยืนยันแล้ว', { exact: true })).toBeVisible();

  // Production: the order's card, no price on it.
  const p = await login(browser, 'production2');
  await p.goto('/fish/production');
  const card = p.getByRole('link').filter({ hasText: soNo });
  await expect(card).toContainText('ร้านจองตัว · หน้าร้าน');
  await expect(card).toContainText('ขอดเกล็ด · ลังโฟม');
  await expect(card).toContainText('ชั่ง 0/2 · เบิก 0/2 ตัว');
  await card.click();
  await p.waitForURL(/\/fish\/production\/[0-9a-f-]{36}/);
  // v64: the whole spec, documents included, reaches production.
  const specBox = p.getByRole('region', { name: 'สเปก' });
  await expect(specBox).toContainText('ลังโฟม');
  await expect(specBox).toContainText('เอกสารพิเศษ');
  await expect(specBox).toContainText('ใบรับรองผลวิเคราะห์ (COA)');

  // Weigh piece by piece, Enter for the next.
  const kg = p.getByLabel('น้ำหนักตัวที่ชั่ง (กก.)');
  await kg.fill('0');
  await kg.press('Enter');
  await expect(p.getByRole('alert')).toHaveText('น้ำหนักต้องมากกว่า 0 ทศนิยมไม่เกิน 3 ตำแหน่ง');
  await kg.fill('2.4');
  await kg.press('Enter');
  await expect(p.getByRole('row').filter({ hasText: '2.400' })).toBeVisible();
  await kg.fill('2.6');
  await kg.press('Enter');
  await expect(p.getByText('ชั่งครบทุกตัวแล้ว')).toBeVisible();
  await expect(p.getByLabel('น้ำหนักตัวที่ชั่ง (กก.)')).toHaveCount(0);
  await expect(p.getByText(/ชั่งแล้ว 2 ตัว รวม 5\.000 กก\./)).toBeVisible();

  // Sales already see the real amount, and no estimate once every piece is weighed.
  await s.goto(orderUrl);
  await expect(s.getByLabel('ยอดจริง (จากน้ำหนักที่ชั่ง)')).toHaveText('250.00');
  await expect(s.getByText('รวมประมาณการ', { exact: true })).toHaveCount(0);
  await expect(s.getByText('ยอดประมาณการ (บาท)', { exact: true })).toHaveCount(0);

  // Issue the weighed pieces.
  await p.getByRole('button', { name: 'เบิก 2 ตัวที่ชั่งแล้ว' }).click();
  await expect(dialog(p)).toContainText('เบิก 2 ตัว รวม 5.000 กก.');
  await dialog(p).getByRole('button', { name: 'เบิก 2 ตัวที่ชั่งแล้ว' }).click();
  await expect(dialog(p)).toBeHidden();
  await expect(p.getByText('กำลังผลิต', { exact: true })).toBeVisible();
  await expect(p.getByText('เบิกแล้ว', { exact: true })).toHaveCount(2);
  await expect(p.getByText('ปิดได้เมื่อเบิกครบทุกตัวและบันทึกผลผลิตแล้ว')).toBeVisible();

  // Output, by-product and yield.
  const out = p.getByRole('region', { name: 'ผลผลิต' });
  await out.getByLabel('น้ำหนักผลผลิต (กก.)').fill('4');
  await out.getByLabel('น้ำหนักเศษ/ผลพลอยได้ (กก.)').fill('0.8');
  await out.getByRole('button', { name: 'บันทึกผลผลิต' }).click();
  await expect(out.getByRole('status')).toHaveText('บันทึกผลผลิตแล้ว');
  await expect(out).toContainText('Yield 80.00%');

  // Close.
  await p.getByRole('button', { name: 'ปิดใบสั่งผลิต' }).click();
  await dialog(p).getByRole('button', { name: 'ปิดใบสั่งผลิต' }).click();
  await expect(dialog(p)).toBeHidden();
  await expect(p.getByText('ผลิตเสร็จ', { exact: true })).toBeVisible();
  await expect(p.getByRole('button', { name: 'ปิดใบสั่งผลิต' })).toHaveCount(0);

  // Sales: ready to ship, real amount kept.
  await s.reload();
  await expect(s.getByText('รอจัดส่ง', { exact: true })).toBeVisible();
  await expect(s.getByLabel('ยอดจริง (จากน้ำหนักที่ชั่ง)')).toHaveText('250.00');
  await s.goto('/fish/orders');
  await expect(s.getByRole('row', { name: new RegExp(soNo) })).toContainText('250.00');
});
