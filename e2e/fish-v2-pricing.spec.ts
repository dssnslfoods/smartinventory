import { expect, test, type Page } from '@playwright/test';
import { dialog, drainPool, login, setPrice } from './fishV2';

// v73 (SmartFishFlow v2, R17): the OTHER company runs flow v2 (e2e/seed.sql).
// purchase2 sets one price for a species and size; two lots bought at
// different costs sell as one item at that price, at once, and a later round
// replaces it. No approval. NSL stays on v1.

const SIZE = /ปลาทูน่า ทูน่า 1–3/;

/** A received lot of TUNA 1–3 kg at the given baht/kg, counted at 2 kg a piece. */
async function receivedLot(p: Page, pcs: string, pricePerKg: string): Promise<string> {
  await p.goto('/fish/lots/new');
  await p.locator('select').first().selectOption({ label: 'TUNA · ปลาทูน่า' });
  await p.getByLabel('กลุ่มน้ำหนัก 1', { exact: true }).selectOption({ label: 'ทูน่า 1–3 กก. (1.000–3.000 กก.)' });
  await p.getByLabel('จำนวนตัว 1', { exact: true }).fill(pcs);
  await p.getByLabel('ราคา/กก. (บาท) 1', { exact: true }).fill(pricePerKg);
  await p.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await p.waitForURL(/\/fish\/lots\/[0-9a-f-]{36}/);
  const h1 = p.getByRole('heading', { level: 1 });
  await expect(h1).toHaveText(/^LOT-\d{8}-\d{3}$/);
  const lotNo = (await h1.innerText()).trim();
  await p.getByRole('button', { name: 'รับเข้า Pool' }).click();
  await dialog(p).getByLabel('จำนวนตัวรับจริง ทูน่า 1–3 กก.').fill(pcs);
  await dialog(p).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(p)).toBeHidden();
  return lotNo;
}

test('one price per species and size: set by purchasing, seen by sales at once, over every lot', async ({ browser }) => {
  await drainPool();
  const p = await login(browser, 'purchase2');
  const first = await receivedLot(p, '4', '30');
  const second = await receivedLot(p, '6', '45');

  await p.goto('/fish/pricing');
  const card = p.getByRole('article', { name: SIZE });
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('data-status', 'noprice');
  await expect(card).toContainText('ยังไม่มีราคาขาย');
  await card.getByText('ต้นทุนแต่ละล็อต (2)').click();
  await expect(card.getByRole('link', { name: first })).toBeVisible();
  await expect(card.getByRole('link', { name: second })).toBeVisible();
  // 8 kg at 30 and 12 kg at 45: 39.00 baht/kg over the two lots.
  await expect(card).toContainText('ต้นทุน/กก.');
  await expect(card).toContainText('39.00');

  // Nothing to sell before there is a price.
  const s = await login(browser, 'salesv2');
  await s.goto('/fish/sellable');
  await expect(s.getByRole('heading', { level: 1 })).toHaveText('ปลาที่ขายได้');
  await expect(s.getByRole('row', { name: SIZE })).toHaveCount(0);

  // No price rules in v2, not even by the old address.
  await expect(p.getByRole('link', { name: 'หลักเกณฑ์ราคา' })).toHaveCount(0);

  await setPrice(p, SIZE, '50');
  await expect(card).toHaveAttribute('data-status', 'priced');
  await expect(card.getByTestId('current-price')).toHaveText('50.00');

  await s.reload();
  const sold = s.getByRole('row', { name: SIZE });
  await expect(sold).toHaveCount(1);
  await expect(sold).toContainText('50.00');
  await expect(sold.getByRole('cell').nth(2)).toHaveText('10');
  await expect(s.getByText(first)).toHaveCount(0);
  await expect(s.getByText(second)).toHaveCount(0);

  // The next price is set against the earlier rounds.
  await card.getByRole('button', { name: 'กำหนดราคา' }).click();
  const ref = dialog(p).getByRole('table', { name: 'ประวัติการตั้งราคาเดิม' });
  await expect(ref.getByRole('row', { name: /รอบ 1/ })).toContainText('50.00');
  await expect(ref.getByRole('row', { name: /รอบ 1/ })).toContainText('purchase2');
  await dialog(p).getByLabel('ราคา/กก. (บาท)').fill('45');
  await expect(dialog(p)).toContainText('เทียบรอบ 1: -5.00 (-10.0%)');
  await dialog(p).getByRole('button', { name: 'ยืนยัน' }).click();
  await expect(dialog(p)).toBeHidden();
  await s.reload();
  await expect(sold).toContainText('45.00');

  const mini = card.getByRole('list', { name: 'ประวัติการตั้งราคา' });
  await expect(mini.getByRole('listitem').first()).toContainText('รอบ 2');
  await expect(mini.getByRole('listitem').nth(1)).toContainText('รอบ 1');
  await card.getByRole('button', { name: 'ประวัติ', exact: true }).click();
  await expect(dialog(p).getByRole('row', { name: /รอบ 1/ })).toContainText('ถูกแทนที่');
  await expect(dialog(p).getByRole('row', { name: /รอบ 2/ })).toContainText('ใช้อยู่');
  await expect(dialog(p).getByRole('row', { name: /รอบ 2/ })).toContainText('purchase2');
  await p.goto('/fish/pricing/rules');
  await p.waitForURL(/\/fish\/pricing$/);

  // The executive reads prices but cannot set them.
  const x = await login(browser, 'exec2');
  await x.goto('/fish/pricing');
  await expect(x.getByRole('article', { name: SIZE }).getByTestId('current-price')).toHaveText('45.00');
  await expect(x.getByRole('button', { name: 'กำหนดราคา' })).toHaveCount(0);
});

test('a v1 company still gets the v1 pricing page', async ({ browser }) => {
  const p = await login(browser, 'purchase');
  await p.goto('/fish/pricing');
  await expect(p.getByRole('link', { name: 'หลักเกณฑ์ราคา' })).toBeVisible();
  await expect(p.getByRole('tab', { name: /พร้อมขาย/ })).toHaveCount(0);
});
