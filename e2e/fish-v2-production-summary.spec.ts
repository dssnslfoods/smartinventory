import { expect, test } from '@playwright/test';
import { confirmedOrder, countPrints, dialog, login } from './fishV2';

// v70 / v76 (SmartFishFlow v2, R14 and R22): production see the orders summed up
// by delivery date with Tier 1, Tier 2, customer, shop, pieces and the selling
// price, tick two and print them on one weigh sheet. An order printed by
// someone else meanwhile is not taken out of the pool again, and a refused
// print records nothing.

test('summary by delivery date, and one weigh sheet for the orders ticked', async ({ browser }) => {
  test.setTimeout(180_000);
  // One after the other: each empties the pool before it buys its lot.
  const orders = [await confirmedOrder(browser), await confirmedOrder(browser), await confirmedOrder(browser)];
  const p = await login(browser, 'production2');
  const prints = await countPrints(p);

  await p.goto('/fish/production');
  // The table is the first view; the cards are one click away.
  const view = (name: string) => p.getByRole('button', { name, exact: true });
  await expect(view('สรุปตามวันที่ส่ง')).toHaveAttribute('aria-pressed', 'true');
  await view('การ์ด').click();
  await expect(p).toHaveURL(/view=cards/);
  await expect(p.getByRole('table')).toHaveCount(0);
  await view('สรุปตามวันที่ส่ง').click();
  await expect(p).not.toHaveURL(/view=/);
  const table = p.getByRole('table', { name: 'สรุปตามวันที่ส่ง' });
  const row = (i: number) => table.getByRole('row').filter({ hasText: orders[i].soNo });
  await expect(row(0).getByRole('cell').nth(3)).toHaveText('ขอดเกล็ด');
  await expect(row(0).getByRole('cell').nth(5)).toHaveText('ร้านจองตัว');
  await expect(row(0).getByRole('cell').nth(6)).toHaveText('หน้าร้าน');
  await expect(row(0).getByRole('cell').nth(7)).toHaveText('2');
  await expect(row(0).getByRole('cell').nth(8)).toHaveText('50.00');
  await expect(row(0)).toContainText('ยังไม่พิมพ์');

  // Column 1 numbers the orders 1..n in the order shown.
  await expect(table.getByRole('columnheader').first()).toHaveText('ลำดับ');
  const orderRows = table.getByRole('row').filter({ hasText: 'SO-' });
  const numbers = await orderRows.evaluateAll(rs => rs.map(r => r.querySelector('td')?.textContent));
  expect(numbers.length).toBeGreaterThanOrEqual(3);
  expect(numbers).toEqual(numbers.map((_, i) => String(i + 1)));

  const print = p.getByRole('button', { name: 'พิมพ์ใบชั่ง' });
  await expect(print).toBeDisabled();
  await row(0).getByRole('checkbox').check();
  await row(1).getByRole('checkbox').check();
  await expect(p.getByText('เลือก 2 ใบ · 4 ตัว')).toBeVisible();
  await print.click();
  await expect(dialog(p).locator('.ws-block')).toHaveCount(2);

  // A refusal names the order and nothing goes to the printer.
  await p.route('**/rpc/fn2_print_weigh_sheets', r => r.fulfill({
    status: 400, contentType: 'application/json',
    body: JSON.stringify({ code: 'P0001', message: 'E_INSUFFICIENT_STOCK', details: 'PO-TEST', hint: null }),
  }));
  await dialog(p).getByRole('button', { name: 'พิมพ์และปิดใบสั่งผลิต 2 ใบ' }).click();
  await expect(dialog(p).getByRole('alert')).toContainText('ยังไม่ได้บันทึกหรือตัดสต๊อกใบใดเลย ติดที่ PO-TEST');
  expect(await prints()).toBe(0);
  await p.unroute('**/rpc/fn2_print_weigh_sheets');

  // Someone else prints the second order first; the list still goes through.
  const other = await login(browser, 'production2');
  await countPrints(other);
  await other.goto('/fish/production?view=cards');
  await other.getByRole('link').filter({ hasText: orders[1].soNo }).click();
  await other.getByRole('button', { name: 'พิมพ์ใบชั่ง' }).click();
  await dialog(other).getByRole('button', { name: 'พิมพ์และปิดใบสั่งผลิต 1 ใบ' }).click();
  await expect(dialog(other).getByRole('status')).toBeVisible();
  await dialog(p).getByRole('button', { name: 'พิมพ์และปิดใบสั่งผลิต 2 ใบ' }).click();
  await expect(dialog(p).getByRole('status')).toContainText('บันทึกการพิมพ์ 2 ใบแล้ว');
  await expect(dialog(p).getByRole('alert')).toContainText('มี 1 ใบที่คนอื่นพิมพ์ไปก่อนแล้ว');
  expect(await prints()).toBe(1);
  await expect(dialog(p).locator('.ws-block')).toHaveCount(2);
  await dialog(p).getByRole('button', { name: 'ปิด', exact: true }).click();
  // Closed orders leave the open list, and the ticks are cleared.
  await expect(row(0)).toHaveCount(0);
  await expect(row(1)).toHaveCount(0);
  await expect(print).toBeDisabled();

  // Every order of the day with one tick.
  const day = (await row(2).getByRole('cell').nth(2).innerText()).trim();
  await p.getByRole('textbox', { name: /ใบสั่งผลิต/ }).fill(orders[2].soNo);
  await p.getByRole('checkbox', { name: `เลือกทุกใบที่ยังไม่พิมพ์ของวันที่ ${day}` }).check();
  await print.click();
  await dialog(p).getByRole('button', { name: 'พิมพ์และปิดใบสั่งผลิต 1 ใบ' }).click();
  await expect(dialog(p).getByRole('status')).toBeVisible();
  await dialog(p).getByRole('button', { name: 'ปิด', exact: true }).click();
  await p.getByRole('combobox', { name: 'สถานะ' }).selectOption({ label: 'ทุกสถานะ' });
  await expect(row(2)).toContainText('พิมพ์แล้ว');
  await expect(row(2).getByRole('checkbox')).toBeEnabled();

  // Box labels: orders for one shop on one day share an A4 label, printed or
  // not, without a price; printing one records nothing.
  await p.getByRole('textbox', { name: /ใบสั่งผลิต/ }).fill('');
  for (const i of [0, 1, 2]) await row(i).getByRole('checkbox').check();
  let writes = 0;
  p.on('request', r => { if (r.url().includes('/rpc/fn2_print_weigh_sheets')) writes += 1; });
  const before = await prints();
  await p.getByRole('button', { name: 'พิมพ์ label แปะกล่อง' }).click();
  const label = dialog(p).getByRole('article', { name: 'ร้านจองตัว · หน้าร้าน' });
  await expect(label).toHaveCount(1);
  await expect(label).toContainText('59 ถนนจอง');
  await expect(label).toContainText('TH-MHC');
  await expect(label).toContainText(`วันที่ส่ง ${day}`);
  await expect(label).toContainText('รวม 6 ตัว');
  await expect(label).toContainText(/น้ำหนักรวม\s*กก\./);   // written in by hand
  await expect(label).toContainText('ขอดเกล็ด · ลังโฟม');
  for (const o of orders) await expect(label).toContainText(o.lotNo);
  await expect(label).not.toContainText('50.00');
  await dialog(p).getByRole('button', { name: 'พิมพ์ label', exact: true }).click();
  expect(await prints()).toBe(before + 1);
  await p.keyboard.press('Escape');
  await expect(dialog(p)).toHaveCount(0);
  expect(writes).toBe(0);

  // The detailed filter: values with counts, price limits, and it survives a visit to an order.
  await p.getByRole('textbox', { name: /ใบสั่งผลิต/ }).fill('');
  await p.getByRole('button', { name: 'ตัวกรองละเอียด' }).click();
  await p.getByRole('button', { name: /^ล็อต: / }).click();
  await p.getByRole('group', { name: 'ล็อต' }).getByRole('checkbox', { name: orders[0].lotNo }).check();
  await p.keyboard.press('Escape');
  await expect(p.getByRole('group', { name: 'ล็อต' })).toHaveCount(0);
  await expect(row(0)).toBeVisible();
  await expect(row(1)).toHaveCount(0);
  await p.getByRole('button', { name: /^ใบชั่ง: / }).click();
  await p.getByRole('group', { name: 'ใบชั่ง', exact: true }).getByRole('checkbox', { name: 'ยังไม่พิมพ์' }).waitFor({ state: 'detached' });
  await p.getByRole('group', { name: 'ใบชั่ง', exact: true }).getByRole('checkbox', { name: 'พิมพ์แล้ว' }).check();
  await p.keyboard.press('Escape');
  await expect(row(0)).toBeVisible();
  await p.getByLabel('ราคาขาย/กก. (บาท) ต่ำสุด').fill('50.01');
  await expect(p.getByText('ไม่พบรายการที่ตรงกับเงื่อนไข')).toBeVisible();
  await p.getByLabel('ราคาขาย/กก. (บาท) ต่ำสุด').fill('50');
  await expect(row(0)).toBeVisible();
  await expect(p.getByRole('button', { name: 'ตัวกรองละเอียด (3)' })).toBeVisible();
  await row(0).getByRole('link').click();
  await p.getByRole('link', { name: 'กลับไปรายการใบสั่งผลิต' }).click();
  await expect(p).toHaveURL(/\/fish\/production$/);
  await expect(row(0)).toBeVisible();
  await expect(row(1)).toHaveCount(0);
  await p.getByRole('button', { name: `เอาตัวกรองออก ล็อต: ${orders[0].lotNo}` }).click();
  await expect(row(1)).toBeVisible();
  await p.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
  await expect(p.getByRole('button', { name: 'ตัวกรองละเอียด', exact: true })).toBeVisible();

  // The executive reads the summary with prices, but prints nothing.
  const x = await login(browser, 'exec2');
  await x.goto('/fish/production');
  await x.getByRole('combobox', { name: 'สถานะ' }).selectOption({ label: 'ทุกสถานะ' });
  await expect(x.getByRole('row').filter({ hasText: orders[0].soNo })).toContainText('50.00');
  await expect(x.getByRole('checkbox')).toHaveCount(0);
  await expect(x.getByRole('button', { name: 'พิมพ์ใบชั่ง' })).toHaveCount(0);

  // Prices that cannot be read: a price limit shows nothing, never every order.
  await x.route('**/rpc/fn2_po_price_rows', r => r.fulfill({ status: 500, body: '{}' }));
  await x.reload();
  await x.getByRole('combobox', { name: 'สถานะ' }).selectOption({ label: 'ทุกสถานะ' });
  await expect(x.getByRole('row').filter({ hasText: orders[0].soNo })).toBeVisible();
  await x.getByRole('button', { name: 'ตัวกรองละเอียด' }).click();
  await x.getByLabel('ราคาขาย/กก. (บาท) ต่ำสุด').fill('1');
  await expect(x.getByRole('alert')).toContainText('จึงกรองด้วยราคาไม่ได้', { timeout: 20_000 });
  await expect(x.getByRole('row').filter({ hasText: orders[0].soNo })).toHaveCount(0);
});
