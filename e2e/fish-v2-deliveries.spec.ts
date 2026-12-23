import { expect, test } from '@playwright/test';
import { closedOrder, dialog, login } from './fishV2';

// v62 (SmartFishFlow v2, R7): the closed production order shows up for
// logistics2 as a schedule ready to ship; logistics issues a delivery note
// for it with 2 boxes, prints 2 box labels with the depot's origin code,
// then dispatches, marks in transit and confirms delivery. Sales see the
// order delivered.

// Flow v2 ends with the printed weigh sheet for now (v76): its delivery pages
// have no route. Turn this on again with them.
test.skip('plan a delivery per schedule, print box labels and confirm delivery', async ({ browser }) => {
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
  await expect(sheet).not.toContainText('50.00');
  await expect(sheet).not.toContainText('250');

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

  // v68 (R12): an invoice on the weighed kg (5.000 × 50 = 250.00) + VAT 7 %.
  const inv = l.getByRole('region', { name: 'ใบแจ้งหนี้' });
  await expect(inv).toContainText('ยังไม่ได้ออกใบแจ้งหนี้');
  await inv.getByRole('button', { name: 'ออกใบแจ้งหนี้' }).click();
  await expect(dialog(l)).toContainText('2 ตัว รวม 5.000 กก.');
  await dialog(l).getByRole('button', { name: 'ออกใบแจ้งหนี้' }).click();
  await l.waitForURL(/\/fish\/invoices\/[0-9a-f-]{36}\/print$/);
  const paper = l.getByRole('region', { name: 'ใบแจ้งหนี้' });
  await expect(paper).toContainText(/INV-\d{8}-\d{3}/);
  await expect(paper).toContainText(dlNo);
  await expect(paper).toContainText(soNo);
  await expect(paper).toContainText('5.000');
  await expect(paper).toContainText('50.00');
  await expect(paper).toContainText('250.00');
  await expect(paper).toContainText('ภาษีมูลค่าเพิ่ม 7%');
  await expect(paper).toContainText('17.50');
  await expect(paper).toContainText('267.50');
  await expect(l.getByTestId('invoice-words')).toHaveText('(สองร้อยหกสิบเจ็ดบาทห้าสิบสตางค์)');

  // One live invoice per delivery; logistics cannot void it.
  await l.goto(detailUrl);
  await expect(inv.getByRole('button', { name: 'ออกใบแจ้งหนี้' })).toHaveCount(0);
  await expect(inv.getByRole('button', { name: 'ยกเลิกใบแจ้งหนี้' })).toHaveCount(0);
  await expect(inv).toContainText('267.50');

  // Admin voids it with a reason; it can then be issued again.
  const a = await login(browser, 'admin2');
  await a.goto(detailUrl);
  const invA = a.getByRole('region', { name: 'ใบแจ้งหนี้' });
  await invA.getByRole('button', { name: 'ยกเลิกใบแจ้งหนี้' }).click();
  await dialog(a).getByRole('button', { name: 'ยกเลิกใบแจ้งหนี้' }).click();
  await expect(dialog(a).getByRole('alert')).toHaveText('กรุณาระบุเหตุผล');
  await dialog(a).getByLabel('เหตุผลที่ยกเลิก').fill('ออกผิดใบ');
  await dialog(a).getByRole('button', { name: 'ยกเลิกใบแจ้งหนี้' }).click();
  await expect(dialog(a)).toBeHidden();
  await expect(invA).toContainText('ยกเลิกแล้ว: ออกผิดใบ');
  await expect(invA.getByRole('button', { name: 'ออกใบแจ้งหนี้' })).toBeVisible();
});

// Flow v2 ends with the printed weigh sheet for now (v76): its delivery pages
// have no route. Turn this on again with them.
test.skip('labels without an origin code say how to fix it', async ({ browser }) => {
  // fn2_label_rows refuses with DETAIL 'origin code' (v62); stubbed so the
  // shared depot keeps its code for the other specs.
  const stub = { code: 'P0001', message: 'E_NOT_FOUND', details: 'origin code', hint: null };
  const url = '/fish/deliveries/00000000-0000-0000-0000-0000000000aa/labels';
  for (const [who, admin] of [['logistics2', false], ['admin2', true]] as const) {
    const p = await login(browser, who);
    await p.route('**/rpc/fn2_label_rows', r => r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify(stub) }));
    await p.goto(url);
    const box = p.getByRole('alert');
    await expect(box).toContainText('พิมพ์ label ไม่ได้: ต้นทางหลักยังไม่มี "รหัสต้นทาง"');
    await expect(box).toContainText('กรอกช่อง "รหัสต้นทาง" (ช่องที่สอง ไม่ใช่ช่อง "รหัส")');
    await expect(box).not.toContainText('ไม่พบข้อมูลที่ต้องการ');
    if (admin) {
      await box.getByRole('link', { name: 'ไปตั้งรหัสต้นทาง' }).click();
      await p.waitForURL(/\/fish\/master\/depots$/);
    } else {
      await expect(box).toContainText('แจ้ง admin ให้ตั้งรหัสต้นทาง');
      await expect(box.getByRole('link', { name: 'ไปตั้งรหัสต้นทาง' })).toHaveCount(0);
      await expect(box.getByRole('button', { name: 'ลองอีกครั้ง' })).toBeVisible();
    }
    await p.context().close();
  }
});
