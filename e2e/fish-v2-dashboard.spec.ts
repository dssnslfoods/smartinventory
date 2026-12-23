import { expect, test } from '@playwright/test';
import { closedOrder, login } from './fishV2';

// v63 (SmartFishFlow v2, R8): the golden path ends on the executive
// dashboard. A closed order for ร้านแดชบอร์ด (2 pieces weighing 5 kg issued at
// 50 baht/kg from a lot bought at 20 baht/kg, v71) shows as 250.00 sales
// against 100.00 cost on the margin by customer, its lot's price round is listed, and
// its schedule is ready to ship. The Fish admin cannot switch the company back
// to v1 while v2 work is open, and sees what is open.

test('executive dashboard v2 and the guarded flow switch', async ({ browser }) => {
  const { lotNo, sales } = await closedOrder(browser, { search: 'ร้านแดช', pick: /590002.*ร้านแดชบอร์ด/ });
  await sales.context().close();

  const e = await login(browser, 'exec2');
  await e.goto('/fish/dashboard');
  await expect(e.getByRole('heading', { level: 1 })).toHaveText('Dashboard ผู้บริหาร');

  const margin = e.getByRole('region', { name: 'ยอดขายเทียบต้นทุน' });
  await margin.getByLabel('แยกตาม').selectOption({ label: 'ลูกค้า' });
  const row = margin.getByRole('row', { name: /ร้านแดชบอร์ด/ });
  await expect(row).toContainText('5.000');
  await expect(row).toContainText('250.00');
  // Sales = 5 kg weighed × 50; cost = 2 pieces × 4.5 kg (class average) × 20 (v75).
  await expect(row).toContainText('180.00');
  await expect(row).toContainText('70.00');

  const rounds = e.getByRole('region', { name: 'ผลการขายตามรอบราคา' });
  // The lot takes the size's price on receipt and the spec sets it again: the
  // bookings sit on the round in force.
  const round = rounds.getByRole('row', { name: new RegExp(`${lotNo}.*ปัจจุบัน`) });
  await expect(round).toContainText('48.00');
  await expect(round).toContainText('2 / 10');

  const fulfil = e.getByRole('region', { name: 'สถานะผลิตและขนส่ง' });
  await expect(fulfil).toContainText('ผลิตเสร็จ รอออกใบจัดส่ง');

  // 10 received weighing 45 kg, 2 issued: 8 on hand (36 kg), none held, at 20.00/kg worth 720.00.
  const stock = e.getByRole('region', { name: 'สต๊อกปลา' });
  await expect(stock.getByRole('row', { name: new RegExp(`${lotNo}.* 8 0 8 20\\.00 720\\.00`) })).toBeVisible();

  // The executive reads; only the Fish admin switches the flow.
  const a = await login(browser, 'admin2');
  await a.goto('/fish/settings');
  await expect(a.getByTestId('flow-version')).toContainText('v2 — flow ใหม่');
  await expect(a.getByText('ยังสลับไม่ได้ — v2 มีงานค้าง')).toBeVisible();
  await expect(a.getByText(/ใบสั่งขายที่ยังไม่ส่งมอบหรือยกเลิก: \d+/)).toBeVisible();
  await expect(a.getByRole('button', { name: 'สลับเป็น v1' })).toBeDisabled();

  // A v2 company reads the v2 manual, cutover included.
  await a.goto('/fish/manual');
  await expect(a.getByText(/^Flow v2: นับปลารายตัว/)).toBeVisible();
  await a.getByRole('button', { name: 'การสลับ flow' }).click();
  await expect(a.getByText('scripts/fish-v1-closeout.sql')).toBeVisible();
});
