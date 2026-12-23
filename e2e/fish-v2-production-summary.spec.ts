import { expect, test } from '@playwright/test';
import { confirmedOrder, dialog, login, weighOrder } from './fishV2';

// v70 (SmartFishFlow v2, R14): production see the orders summed up by delivery
// date with Tier 1, Tier 2, customer, shop, pieces and the selling price, and
// issue two weighed orders in one go. An order somebody else issued meanwhile
// refuses the whole selection and names the order.

test('summary by delivery date, and issuing several orders at once', async ({ browser }) => {
  test.setTimeout(180_000);
  // One after the other: each empties the pool before it buys its lot.
  const orders = [await confirmedOrder(browser), await confirmedOrder(browser), await confirmedOrder(browser)];
  const p = await login(browser, 'production2');
  await weighOrder(p, orders[0].soNo);
  await weighOrder(p, orders[1].soNo);

  await p.goto('/fish/production');
  await p.getByRole('button', { name: 'สรุปตามวันที่ส่ง' }).click();
  await expect(p).toHaveURL(/view=summary/);
  const table = p.getByRole('table', { name: 'สรุปตามวันที่ส่ง' });
  const row = (i: number) => table.getByRole('row').filter({ hasText: orders[i].soNo });
  await expect(row(0).getByRole('cell').nth(2)).toHaveText('ขอดเกล็ด');
  await expect(row(0).getByRole('cell').nth(4)).toHaveText('ร้านจองตัว');
  await expect(row(0).getByRole('cell').nth(5)).toHaveText('หน้าร้าน');
  await expect(row(0).getByRole('cell').nth(6)).toHaveText('2');
  await expect(row(0).getByRole('cell').nth(7)).toHaveText('50.00');
  await expect(row(0)).toContainText('ชั่ง 2/2 · เบิก 0/2');
  // Nothing weighed yet: it cannot be ticked.
  await expect(row(2).getByRole('checkbox')).toBeDisabled();

  const issue = p.getByRole('button', { name: 'เบิกที่เลือก' });
  await expect(issue).toBeDisabled();
  await row(0).getByRole('checkbox').check();
  await row(1).getByRole('checkbox').check();
  await expect(p.getByText('เลือก 2 ใบ · 4 ตัว · 10.000 กก.')).toBeVisible();

  // Someone else issues the second order first: all or nothing.
  const other = await login(browser, 'production2');
  await other.goto('/fish/production');
  await other.getByRole('link').filter({ hasText: orders[1].soNo }).click();
  await other.getByRole('button', { name: 'เบิก 2 ตัวที่ชั่งแล้ว' }).click();
  await dialog(other).getByRole('button', { name: 'เบิก 2 ตัวที่ชั่งแล้ว' }).click();
  await expect(dialog(other)).toBeHidden();
  await issue.click();
  await expect(dialog(p).getByRole('table', { name: 'รายการปลาที่ต้องหยิบ' })).toContainText(orders[0].lotNo);
  await dialog(p).getByRole('button', { name: 'ยืนยันเบิก 4 ตัว' }).click();
  await expect(dialog(p).getByRole('alert')).toContainText(/ยังไม่ได้เบิกใบใดเลย ติดที่ PO-.*ไม่มีตัวที่ชั่งแล้วรอเบิก/);
  await dialog(p).getByRole('button', { name: 'ยืนยันเบิก 2 ตัว' }).click();
  await expect(dialog(p)).toBeHidden();
  await expect(p.getByRole('status')).toHaveText('เบิกแล้ว 1 ใบ รวม 2 ตัว 5.000 กก.');
  await expect(row(0)).toContainText('ชั่ง 2/2 · เบิก 2/2');
  await expect(row(0).getByRole('checkbox')).toBeDisabled();

  // Two more pieces weighed, then every order of the day with one tick.
  await weighOrder(p, orders[2].soNo);
  await p.goto('/fish/production?view=summary');
  const day = (await row(2).getByRole('cell').nth(1).innerText()).trim();
  await p.getByRole('textbox', { name: /ใบสั่งผลิต/ }).fill(orders[2].soNo);
  await p.getByRole('checkbox', { name: `เลือกทุกใบที่เบิกได้ของวันที่ ${day}` }).check();
  await issue.click();
  await dialog(p).getByRole('button', { name: 'ยืนยันเบิก 2 ตัว' }).click();
  await expect(row(2)).toContainText('ชั่ง 2/2 · เบิก 2/2');

  // The detailed filter: values with counts, price limits, and it survives a visit to an order.
  await p.getByRole('textbox', { name: /ใบสั่งผลิต/ }).fill('');
  await p.getByRole('button', { name: 'ตัวกรองละเอียด' }).click();
  await p.getByRole('button', { name: /^ล็อต: / }).click();
  await p.getByRole('group', { name: 'ล็อต' }).getByRole('checkbox', { name: orders[0].lotNo }).check();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('group', { name: 'ล็อต' })).toHaveCount(0);
  await expect(row(0)).toBeVisible();
  await expect(row(1)).toHaveCount(0);
  await p.getByRole('button', { name: /^ความคืบหน้า: / }).click();
  await p.getByRole('group', { name: 'ความคืบหน้า' }).getByRole('checkbox', { name: 'ยังไม่ชั่ง' }).waitFor({ state: 'detached' });
  await p.getByRole('group', { name: 'ความคืบหน้า' }).getByRole('checkbox', { name: 'เบิกครบแล้ว' }).check();
  await p.keyboard.press('Escape');
  await expect(row(0)).toBeVisible();
  await p.getByLabel('ราคาขาย/กก. (บาท) ต่ำสุด').fill('50.01');
  await expect(p.getByText('ไม่พบรายการที่ตรงกับเงื่อนไข')).toBeVisible();
  await p.getByLabel('ราคาขาย/กก. (บาท) ต่ำสุด').fill('50');
  await expect(row(0)).toBeVisible();
  await expect(p.getByRole('button', { name: 'ตัวกรองละเอียด (3)' })).toBeVisible();
  await row(0).getByRole('link').click();
  await p.getByRole('link', { name: 'กลับไปรายการใบสั่งผลิต' }).click();
  await expect(p).toHaveURL(/view=summary/);
  await expect(row(0)).toBeVisible();
  await expect(row(1)).toHaveCount(0);
  await p.getByRole('button', { name: `เอาตัวกรองออก ล็อต: ${orders[0].lotNo}` }).click();
  await expect(row(1)).toBeVisible();
  await p.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
  await expect(p.getByRole('button', { name: 'ตัวกรองละเอียด', exact: true })).toBeVisible();

  // The executive reads the summary with prices, but issues nothing.
  const x = await login(browser, 'exec2');
  await x.goto('/fish/production?view=summary');
  await expect(x.getByRole('row').filter({ hasText: orders[0].soNo })).toContainText('50.00');
  await expect(x.getByRole('checkbox')).toHaveCount(0);
  await expect(x.getByRole('button', { name: 'เบิกที่เลือก' })).toHaveCount(0);

  // Prices that cannot be read: a price limit shows nothing, never every order.
  await x.route('**/rpc/fn2_po_price_rows', r => r.fulfill({ status: 500, body: '{}' }));
  await x.reload();
  await expect(x.getByRole('row').filter({ hasText: orders[0].soNo })).toBeVisible();
  await x.getByRole('button', { name: 'ตัวกรองละเอียด' }).click();
  await x.getByLabel('ราคาขาย/กก. (บาท) ต่ำสุด').fill('1');
  await expect(x.getByRole('alert')).toContainText('จึงกรองด้วยราคาไม่ได้', { timeout: 20_000 });
  await expect(x.getByRole('row').filter({ hasText: orders[0].soNo })).toHaveCount(0);
});
