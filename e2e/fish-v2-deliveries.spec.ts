import { expect, test } from '@playwright/test';
import { closedOrder, dialog, login } from './fishV2';

// v62 (SmartFishFlow v2, R7): the closed production order shows up for
// logistics2 as a schedule ready to ship; logistics issues a delivery note
// for it with 2 boxes, prints 2 box labels with the depot's origin code,
// then dispatches, marks in transit and confirms delivery. Sales see the
// order delivered.

test('plan a delivery per schedule, print box labels and confirm delivery', async ({ browser }) => {
  const { soNo, sales: s, orderUrl } = await closedOrder(browser);

  // Sales: production done, no delivery yet.
  await s.goto(orderUrl);
  await expect(s.getByText('ยังไม่ออกใบจัดส่ง')).toBeVisible();

  const l = await login(browser, 'logistics2');
  await l.goto('/fish/deliveries');
  const ready = l.getByRole('region', { name: 'แผนส่งที่ผลิตเสร็จ รอออกใบจัดส่ง' });
  const card = ready.locator('[aria-label]').filter({ hasText: soNo });
  await expect(card).toContainText('ร้านจองตัว · หน้าร้าน');
  await expect(card).toContainText('2 ตัว · 4.000');
  await expect(card).toContainText('ลังโฟม');

  await card.getByRole('button', { name: 'ออกใบจัดส่ง' }).click();
  await dialog(l).getByLabel('จำนวนกล่อง').fill('0');
  await dialog(l).getByRole('button', { name: 'บันทึก' }).click();
  await expect(dialog(l).getByRole('alert')).toHaveText('จำนวนกล่องต้องเป็นจำนวนเต็ม 1–999');
  await dialog(l).getByLabel('จำนวนกล่อง').fill('2');
  await dialog(l).getByRole('button', { name: 'บันทึก' }).click();
  await l.waitForURL(/\/fish\/deliveries\/[0-9a-f-]{36}$/);
  const h1 = l.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^DL-\d{8}-\d{3}$/);
  const dlNo = (await h1.innerText()).trim();
  const detailUrl = l.url();
  await expect(l.getByText('วางแผนแล้ว', { exact: true }).first()).toBeVisible();

  // One label per box, with the origin code, customer · site and box n/N.
  await l.getByRole('link', { name: 'พิมพ์ label หน้ากล่อง' }).click();
  await l.waitForURL(/\/labels$/);
  await expect(l.getByText('label 2 ใบ · 100 × 75 มม.')).toBeVisible();
  for (const n of [1, 2]) {
    const label = l.getByRole('region', { name: `กล่อง ${n}/2` });
    await expect(label).toContainText('TH-MHC');
    await expect(label).toContainText('ร้านจองตัว');
    await expect(label).toContainText('หน้าร้าน');
    await expect(label).toContainText(dlNo);
  }

  // The note prints without price.
  await l.goto(`${detailUrl}/print`);
  const sheet = l.locator('.dn-sheet');
  await expect(sheet).toContainText(dlNo);
  await expect(sheet).toContainText('4.000');
  await expect(sheet).not.toContainText('48.00');
  await expect(sheet).not.toContainText('240');

  // Tracking to delivered.
  await l.goto(detailUrl);
  await l.getByRole('button', { name: 'ออกจากคลัง' }).click();
  await dialog(l).getByRole('button', { name: 'ยืนยัน', exact: true }).click();
  await expect(dialog(l)).toBeHidden();
  await l.getByRole('button', { name: 'กำลังเดินทาง' }).click();
  await dialog(l).getByRole('button', { name: 'ยืนยัน', exact: true }).click();
  await expect(dialog(l)).toBeHidden();

  await s.reload();
  await expect(s.getByText('กำลังขนส่ง', { exact: true }).first()).toBeVisible();

  await l.getByRole('button', { name: 'ยืนยันส่งมอบ' }).click();
  await dialog(l).getByRole('button', { name: 'ยืนยันส่งมอบ' }).click();
  await expect(dialog(l).getByRole('alert')).toHaveText('กรุณาระบุชื่อผู้รับ');
  await dialog(l).getByLabel('ชื่อผู้รับ').fill('คุณรับ');
  await dialog(l).getByRole('button', { name: 'ยืนยันส่งมอบ' }).click();
  await expect(dialog(l)).toBeHidden();
  await expect(l.getByText('คุณรับ').first()).toBeVisible();
  await expect(l.getByRole('button', { name: 'ยืนยันส่งมอบ' })).toHaveCount(0);

  // Sales: the order is delivered.
  await s.reload();
  await expect(s.getByText('ส่งมอบแล้ว', { exact: true }).first()).toBeVisible();
  await expect(s.getByText(dlNo)).toBeVisible();
});
