import { expect, test } from '@playwright/test';
import { confirmedOrder, countPrints, dialog, login } from './fishV2';

// v76 (SmartFishFlow v2, R22): one production order from its card to the
// printed weigh sheet. The sheet has a numbered box per piece and no price.
// Printing records who and when, takes the 2 pieces out of the pool and closes
// the order; printing again records nothing. Sales see it on their order, and
// the delivery pages of flow v2 are gone.

test('print the weigh sheet of an order: it closes, and a reprint changes nothing', async ({ browser }) => {
  const { soNo, lotNo, sales: s, orderUrl } = await confirmedOrder(browser);
  await expect(s.getByRole('region', { name: 'ใบสั่งผลิต' })).toContainText('ยังไม่พิมพ์');

  const p = await login(browser, 'production2');
  const prints = await countPrints(p);
  let calls = 0;
  p.on('request', r => { if (r.url().includes('/rpc/fn2_print_weigh_sheets')) calls += 1; });
  await p.goto('/fish/production?view=cards');
  const card = p.getByRole('link').filter({ hasText: soNo });
  await expect(card).toContainText('ร้านจองตัว · หน้าร้าน');
  await expect(card).toContainText('ขอดเกล็ด · ลังโฟม');
  await expect(card).toContainText('ยังไม่พิมพ์');
  await card.click();
  await p.waitForURL(/\/fish\/production\/[0-9a-f-]{36}/);
  await expect(p.getByRole('heading', { level: 1 })).toHaveText(/^PO-/);
  const poNo = (await p.getByRole('heading', { level: 1 }).innerText()).trim();
  await expect(p.getByRole('region', { name: 'สเปก' })).toContainText('ลังโฟม');

  // The sheet: opening and closing it records nothing.
  await p.getByRole('button', { name: 'พิมพ์ใบชั่ง' }).click();
  const page1 = dialog(p).getByRole('article', { name: 'หน้า 1/1' });
  await expect(page1).toContainText('ใบชั่งน้ำหนักปลา');
  const entry = page1.getByRole('region', { name: poNo });
  await expect(entry).toContainText('ร้านจองตัว · หน้าร้าน');
  await expect(entry).toContainText(lotNo);
  await expect(entry).toContainText('ขอดเกล็ด');
  await expect(entry).toContainText('ลังโฟม');
  await expect(entry.locator('.ws-box')).toHaveText(['1', '2']);
  await expect(page1).not.toContainText('50.00');
  await expect(dialog(p)).toContainText('ตัดปลา 2 ตัวออกจาก Pool และปิดใบสั่งผลิต 1 ใบ');
  // The browser's own print command gives no sheet before it is recorded.
  await p.emulateMedia({ media: 'print' });
  await expect(entry).toBeHidden();
  await expect(dialog(p).getByText('ยังไม่ได้บันทึกการพิมพ์')).toBeVisible();
  await p.emulateMedia({ media: 'screen' });
  await p.keyboard.press('Escape');
  await expect(dialog(p)).toHaveCount(0);
  await expect(p.getByText('ยังไม่พิมพ์')).toBeVisible();
  expect(calls).toBe(0);

  // Print: recorded once, then the paper.
  await p.getByRole('button', { name: 'พิมพ์ใบชั่ง' }).click();
  await dialog(p).getByRole('button', { name: 'พิมพ์และปิดใบสั่งผลิต 1 ใบ' }).click();
  await expect(dialog(p).getByRole('status')).toContainText('บันทึกการพิมพ์ 1 ใบแล้ว');
  expect(await prints()).toBe(1);
  await p.emulateMedia({ media: 'print' });
  await expect(entry).toBeVisible();
  await p.emulateMedia({ media: 'screen' });
  await dialog(p).getByRole('button', { name: 'พิมพ์อีกครั้ง' }).click();
  await expect.poll(prints).toBe(2);
  await dialog(p).getByRole('button', { name: 'ปิด', exact: true }).click();
  await expect(p.getByText('ผลิตเสร็จ', { exact: true })).toBeVisible();
  await expect(p.getByText(/^พิมพ์แล้ว \d/)).toBeVisible();
  await p.getByRole('button', { name: 'พิมพ์ใบชั่งซ้ำ' }).click();
  await expect(dialog(p)).toContainText('พิมพ์ซ้ำได้โดยไม่ตัดสต๊อกอีก');
  await dialog(p).getByRole('button', { name: 'พิมพ์', exact: true }).click();
  await expect.poll(prints).toBe(3);
  expect(calls).toBe(1);

  // The pool: 10 received, 2 gone, none held.
  await p.goto('/fish/pool');
  await expect(p.getByRole('row').filter({ hasText: lotNo })).toContainText(/8\s*0\s*8/);

  // Sales: printed, at the estimate; the order cannot be cancelled any more.
  await s.goto(orderUrl);
  await expect(s.getByRole('region', { name: 'ใบสั่งผลิต' })).toContainText('พิมพ์แล้ว');
  await expect(s.getByText('รวมประมาณการ', { exact: true })).toBeVisible();
  await expect(s.getByRole('button', { name: 'ยกเลิกใบสั่งขาย' })).toHaveCount(0);

  // The later steps are gone under flow v2.
  await expect(s.getByRole('link', { name: 'จัดส่ง' })).toHaveCount(0);
  await s.goto('/fish/deliveries');
  await expect(s).toHaveURL(/\/fish$/);
});
