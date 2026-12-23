import { expect, test, type Page } from '@playwright/test';
import { closedOrder, dialog, login } from './fishV2';

// v69 (SmartFishFlow v2, R13): logistics put a day's stops in their own order
// — from scratch with the arrows, after the automatic routing by dragging —
// and the order is still there after a reload. Neither site has a map point,
// The day's report then prints the stops in that order. No map point also
// means this covers ordering stops the automatic routing can only put last.

const DAY = new Date(Date.now() + 60 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

async function planDelivery(l: Page, soNo: string): Promise<string> {
  await l.goto('/fish/deliveries');
  const card = l.getByRole('region', { name: 'แผนส่งที่ผลิตเสร็จ รอออกใบจัดส่ง' }).locator('[aria-label]').filter({ hasText: soNo });
  await card.getByRole('button', { name: 'ออกใบจัดส่ง' }).click();
  await dialog(l).getByLabel('วันที่ส่ง').fill(DAY);
  await dialog(l).getByLabel('จำนวนกล่อง').fill('3');
  await dialog(l).getByRole('button', { name: 'บันทึก' }).click();
  await l.waitForURL(/\/fish\/deliveries\/[0-9a-f-]{36}$/);
  const h1 = l.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^DL-\d{8}-\d{3}$/);
  return (await h1.innerText()).trim();
}

// Flow v2 ends with the printed weigh sheet for now (v76): its delivery pages
// have no route. Turn this on again with them.
test.skip('order the stops of a day by hand, before and after automatic routing', async ({ browser }) => {
  test.setTimeout(180_000);
  // One after the other: each empties the pool before it buys its lot.
  const orders = [await closedOrder(browser), await closedOrder(browser)];
  const l = await login(browser, 'logistics2');
  const a = await planDelivery(l, orders[0].soNo);
  const b = await planDelivery(l, orders[1].soNo);

  const openDay = async () => {
    await l.goto('/fish/deliveries');
    const panel = l.locator('section').filter({ has: l.getByRole('heading', { name: 'เส้นทางจัดส่ง' }) });
    await panel.getByLabel('วันที่ส่ง').fill(DAY);
    return panel;
  };
  let panel = await openDay();
  const saved = () => panel.getByRole('list', { name: 'เส้นทางจัดส่ง' }).getByRole('listitem');
  const draft = () => panel.getByRole('list', { name: 'จัดลำดับจุดส่งเอง' }).getByRole('listitem');
  await expect(saved()).toHaveCount(2);
  await expect(saved().nth(0)).toContainText(a);
  await expect(saved().nth(0)).toContainText('–');
  await expect(panel.getByRole('button', { name: 'รายงานรายวัน' })).toBeDisabled();

  // From scratch, with the arrows. Cancel keeps nothing.
  await panel.getByRole('button', { name: 'จัดลำดับเอง' }).click();
  await panel.getByRole('button', { name: `เลื่อน ${b} ขึ้น` }).click();
  await expect(draft().nth(0)).toContainText(b);
  await expect(panel.getByRole('button', { name: `เลื่อน ${b} ลง` })).toBeFocused();
  await panel.getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(saved().nth(0)).toContainText(a);

  await panel.getByRole('button', { name: 'จัดลำดับเอง' }).click();
  await panel.getByRole('button', { name: `เลื่อน ${a} ลง` }).click();
  await panel.getByRole('button', { name: 'บันทึกลำดับ' }).click();
  await expect(panel.getByRole('status')).toHaveText('บันทึกลำดับที่จัดเองแล้ว 2 จุด');
  panel = await openDay();
  await expect(saved().nth(0)).toContainText(new RegExp(`^1.*${b}`));
  await expect(saved().nth(1)).toContainText(new RegExp(`^2.*${a}`));

  // Automatic routing asks before it replaces an order.
  await panel.getByRole('button', { name: 'จัดเส้นทางอัตโนมัติ' }).click();
  await expect(dialog(l)).toContainText('รวมถึงลำดับที่จัดเอง');
  await dialog(l).getByRole('button', { name: 'ยกเลิก' }).click();
  await expect(dialog(l)).toBeHidden();
  await panel.getByRole('button', { name: 'จัดเส้นทางอัตโนมัติ' }).click();
  await dialog(l).getByRole('button', { name: 'จัดใหม่อัตโนมัติ' }).click();
  await expect(panel.getByRole('status')).toHaveText('จัดลำดับแล้ว 2 จุด');

  // Then by dragging the second stop above the first.
  const second = (await saved().nth(1).innerText()).includes(a) ? a : b;
  await panel.getByRole('button', { name: 'จัดลำดับเอง' }).click();
  const grip = draft().nth(1).getByTitle('ลากเพื่อย้ายลำดับ');
  await grip.scrollIntoViewIfNeeded();
  const from = (await grip.boundingBox())!;
  const to = (await draft().nth(0).boundingBox())!;
  await l.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await l.mouse.down();
  await l.mouse.move(from.x + from.width / 2, to.y + 6, { steps: 8 });
  await l.mouse.up();
  await expect(draft().nth(0)).toContainText(second);
  await panel.getByRole('button', { name: 'บันทึกลำดับ' }).click();
  await expect(panel.getByRole('status')).toHaveText('บันทึกลำดับที่จัดเองแล้ว 2 จุด');

  // Someone else dispatches a stop while the order is being made: the save is
  // refused, the list reloads with that stop fixed on top, and saving works.
  await panel.getByRole('button', { name: 'จัดลำดับเอง' }).click();
  const other = await login(browser, 'logistics2');
  await other.goto('/fish/deliveries');
  await other.getByText(a).first().click();
  await other.waitForURL(/\/fish\/deliveries\/[0-9a-f-]{36}$/);
  await expect(other.getByText('3', { exact: true }).first()).toBeVisible();
  await other.getByRole('button', { name: 'ออกจากคลัง' }).click();
  await dialog(other).getByRole('button', { name: 'ยืนยัน', exact: true }).click();
  await expect(dialog(other)).toBeHidden();
  await panel.getByRole('button', { name: 'บันทึกลำดับ' }).click();
  await expect(panel.getByRole('alert')).toContainText('เปลี่ยนไปแล้ว');
  await expect(draft().nth(0)).toContainText(a);
  await expect(panel.getByRole('button', { name: `เลื่อน ${a} ลง` })).toHaveCount(0);
  await panel.getByRole('button', { name: 'บันทึกลำดับ' }).click();
  await expect(panel.getByRole('status')).toHaveText('บันทึกลำดับที่จัดเองแล้ว 1 จุด');

  // The daily report: both stops in order, the one that has left included,
  // totals, no price; only the sheet is printed.
  await panel.getByRole('button', { name: 'รายงานรายวัน' }).click();
  const report = l.getByRole('dialog', { name: 'รายงานการขนส่งรายวัน' });
  const rows = report.getByRole('row');
  await expect(rows.nth(1)).toContainText(a);
  await expect(rows.nth(1)).toContainText('ออกจากคลัง');
  await expect(rows.nth(2)).toContainText(b);
  await expect(rows.nth(2)).toContainText('วางแผนแล้ว');
  await expect(rows.nth(3)).toHaveText(/รวม 2 จุด\s*4\s*8\.000\s*6/);
  await expect(report).toContainText(DAY.split('-').reverse().join('/'));
  await expect(report).not.toContainText(/บาท|ราคา/);
  await expect(report.getByRole('cell', { name: /^(48|50|250)\.00$/ })).toHaveCount(0);
  await l.emulateMedia({ media: 'print' });
  await expect(l.locator('#root')).toBeHidden();
  await expect(report.getByRole('button')).toHaveCount(0);
  await expect(rows.nth(1)).toBeVisible();
  await l.emulateMedia({ media: null });
  await l.keyboard.press('Escape');
  await expect(report).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'รายงานรายวัน' })).toBeFocused();
});
