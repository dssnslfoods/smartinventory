import { expect, test } from '@playwright/test';
import { dialog, login, pricedLot } from './fishV2';

// v60 (SmartFishFlow v2, R5): salesv2 books 4 pieces, opens a sales order
// from the booking, takes 3 of them into a line with a cut spec and a plan,
// confirms (one production order per plan row), sees the booking keep 1 free
// piece, then cancels the order and the 3 pieces go back to the booking.

test('sales order a booking with a cut spec, confirm, then cancel', async ({ browser }) => {
  const lotNo = await pricedLot(browser);
  const s = await login(browser, 'salesv2');

  // Book 4 pieces for the shop.
  await s.goto('/fish/bookings/new');
  await s.getByLabel('ลูกค้า', { exact: true }).fill('ร้านจอง');
  await s.getByRole('button', { name: /590001.*ร้านจองตัว/ }).click();
  await s.getByRole('combobox', { name: 'รายการ 1', exact: true })
    .selectOption({ label: 'ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 10 ตัว · 48.00 บ./กก.' });
  await s.getByLabel('จำนวน (ตัว) 1', { exact: true }).fill('4');
  await s.getByLabel('ราคาขาย/กก. (บาท) 1', { exact: true }).fill('50');
  await s.getByRole('button', { name: 'เพิ่มวันส่ง' }).click();
  await expect(s.getByText('วางแผนแล้ว 4/4 ตัว')).toBeVisible();
  await s.getByRole('button', { name: 'ยืนยันการจอง' }).click();
  await s.waitForURL(/\/fish\/bookings\/[0-9a-f-]{36}/);
  const h1 = s.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^BKG-\d{8}-\d{3}$/);
  const bookingNo = (await h1.innerText()).trim();
  const bookingUrl = s.url();

  // Open a sales order from it.
  await s.getByRole('button', { name: 'เปิดใบสั่งขาย' }).click();
  await s.waitForURL(/\/fish\/orders\/[0-9a-f-]{36}/);
  await expect(s.getByRole('heading', { level: 1 })).toHaveText(/^SO-?\d/);
  await expect(s.getByText('ร่าง', { exact: true })).toBeVisible();
  await expect(s.getByText('ร้านจองตัว')).toBeVisible();
  const orderUrl = s.url();

  // Add a line: 3 of the 4 pieces; Tier 1 "other" with its detail, two
  // packings and a document (v64).
  await s.getByRole('button', { name: 'เพิ่มรายการ' }).click();
  await dialog(s).getByRole('combobox', { name: 'รายการจากการจอง' })
    .selectOption({ label: `${bookingNo} · ${lotNo} · ปลาทูน่า ทูน่า 3–6 กก. · ว่าง 4 ตัว` });
  await expect(dialog(s).getByLabel('จำนวน (ตัว)', { exact: true })).toHaveValue('4');
  await dialog(s).getByLabel('จำนวน (ตัว)', { exact: true }).fill('3');
  await expect(dialog(s).getByText('วางแผนแล้ว 3/3 ตัว')).toBeVisible();
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s).getByRole('alert')).toHaveText('เลือก Tier 1 และการบรรจุ');
  await dialog(s).getByRole('combobox', { name: 'Tier 1 — รูปแบบการแล่' }).selectOption({ label: 'แล่แบบอื่นๆ (ระบุ)' });
  const packing = dialog(s).getByRole('group', { name: 'การบรรจุ' });
  await packing.getByLabel('ลังโฟม', { exact: true }).check();
  await packing.getByLabel('ถุงรายตัวมัดปากใส่ลังโฟม', { exact: true }).check();
  await dialog(s).getByRole('group', { name: 'เอกสารพิเศษ' }).getByLabel('ใบรับรองผลวิเคราะห์ (COA)', { exact: true }).check();
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s).getByRole('alert')).toHaveText('ระบุรายละเอียดของ "แล่แบบอื่นๆ (ระบุ)"');
  await dialog(s).getByLabel('Tier 1 — รูปแบบการแล่ — ระบุรายละเอียด').fill('ตัดตามแบบที่ลูกค้าส่ง');
  // Sales see the purchase side's 48 and the booking's 50.
  await expect(dialog(s).getByText(/ฝ่ายจัดซื้อกำหนด 48\.00 บาท\/กก\./)).toBeVisible();
  await expect(dialog(s).getByText(/ราคาตอนจอง 50\.00 บาท\/กก\./)).toBeVisible();
  // The booking's price comes in, and is the floor.
  await expect(dialog(s).getByLabel('ราคาขาย/กก. (บาท)')).toHaveValue('50');
  await expect(dialog(s).getByRole('status').filter({ hasText: 'ต้องไม่ต่ำกว่าราคาตอนจอง' })).toHaveCount(0);
  await dialog(s).getByLabel('ราคาขาย/กก. (บาท)').fill('49');
  // The warning comes while typing; saving refuses it too.
  await expect(dialog(s).getByRole('status').filter({ hasText: 'ราคาขายต้องไม่ต่ำกว่าราคาตอนจอง (50.00 บาท/กก.)' })).toBeVisible();
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s).getByRole('alert')).toHaveText('ราคาขายต้องไม่ต่ำกว่าราคาตอนจอง (50.00 บาท/กก.)');
  await dialog(s).getByLabel('ราคาขาย/กก. (บาท)').fill('50');
  await expect(dialog(s).getByText('ราคาตอนจอง (50.00')).toHaveCount(0);
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s)).toBeHidden();

  const line = s.getByRole('region', { name: new RegExp(lotNo) });
  await expect(line).toContainText(bookingNo);
  await expect(line).toContainText('แล่แบบอื่นๆ (ระบุ) — ตัดตามแบบที่ลูกค้าส่ง');
  await expect(line).toContainText('การบรรจุ: ลังโฟม');
  await expect(line).toContainText('การบรรจุ: ถุงรายตัวมัดปากใส่ลังโฟม');
  await expect(line).toContainText('เอกสารพิเศษ: ใบรับรองผลวิเคราะห์ (COA)');
  // Editing starts from what was saved.
  await line.getByRole('button', { name: 'แก้รายการ' }).click();
  await expect(dialog(s).getByLabel('Tier 1 — รูปแบบการแล่ — ระบุรายละเอียด')).toHaveValue('ตัดตามแบบที่ลูกค้าส่ง');
  await expect(dialog(s).getByRole('group', { name: 'การบรรจุ' }).getByRole('checkbox', { checked: true })).toHaveCount(2);
  await dialog(s).getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(dialog(s)).toBeHidden();
  // 3 pieces × 4.5 kg (class midpoint, v66) × 50 baht
  await expect(line).toContainText('675.00');
  await expect(line.getByRole('row', { name: /หน้าร้าน/ })).toContainText('3');

  // The booking now holds 3 in the order and 1 free.
  await s.goto(bookingUrl);
  const bline = s.getByRole('region', { name: /ปลาทูน่า ทูน่า 3–6/ });
  await expect(bline).toContainText('อยู่ในใบสั่งขาย (ตัว)3');
  await expect(bline).toContainText('ว่าง (ตัว)1');
  await expect(bline.getByRole('row', { name: /หน้าร้าน/ })).toContainText('1');

  // Confirm: prices fixed, one production order for the one plan row.
  await s.goto(orderUrl);
  await s.getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await dialog(s).getByRole('button', { name: 'ยืนยันใบสั่งขาย' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(s.getByText('ยืนยันแล้ว', { exact: true })).toBeVisible();
  await expect(s.getByRole('button', { name: 'เพิ่มรายการ' })).toHaveCount(0);
  // The price can still change after confirmation, until the invoice.
  await line.getByRole('button', { name: 'กำหนดราคาขาย' }).click();
  await dialog(s).getByLabel('ราคาขาย/กก. (บาท)').fill('49.99');
  await expect(dialog(s).getByRole('status').filter({ hasText: 'ราคาขายต้องไม่ต่ำกว่าราคาตอนจอง (50.00 บาท/กก.)' })).toBeVisible();
  await dialog(s).getByLabel('ราคาขาย/กก. (บาท)').fill('60');
  await dialog(s).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(line).toContainText('ราคาฝ่ายจัดซื้อ/กก.48.00');
  await expect(line).toContainText('ราคาตอนจอง/กก.50.00');
  await expect(line).toContainText('ราคาขาย/กก.60.00');
  await expect(line).toContainText('810.00');
  const prod = s.getByRole('region', { name: 'ใบสั่งผลิต' });
  await expect(prod.getByRole('row')).toHaveCount(2);
  await expect(prod).toContainText('หน้าร้าน');
  await expect(prod).toContainText('รอผลิต');

  // Cancel: the pieces and their plan go back to the booking.
  await s.getByRole('button', { name: 'ยกเลิกใบสั่งขาย' }).click();
  await dialog(s).getByRole('button', { name: 'ยกเลิกใบสั่งขาย' }).click();
  await expect(dialog(s).getByRole('alert')).toHaveText('ระบุเหตุผล');
  await dialog(s).getByLabel('เหตุผลที่ยกเลิก').fill('ลูกค้าเลื่อน');
  await dialog(s).getByRole('button', { name: 'ยกเลิกใบสั่งขาย' }).click();
  await expect(dialog(s)).toBeHidden();
  await expect(s.getByText('เหตุผลที่ยกเลิก: ลูกค้าเลื่อน')).toBeVisible();
  await expect(prod).toContainText('ยกเลิก');

  await s.goto(bookingUrl);
  await expect(bline).toContainText('อยู่ในใบสั่งขาย (ตัว)0');
  await expect(bline).toContainText('ว่าง (ตัว)4');

  // The order list shows it.
  await s.goto('/fish/orders');
  await expect(s.getByRole('row', { name: /ร้านจองตัว/ }).first()).toContainText('ยกเลิก');
});
