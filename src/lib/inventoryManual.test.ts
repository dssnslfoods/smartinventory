import { describe, expect, it } from 'vitest';
import { caseAnnualOut, caseDailyOut, caseSteps, caseThreshold, flowSteps, roleGuides, type Lot } from '@/i18n/inventoryManual';
import { DEFAULT_ROLE_PERMISSIONS, ROLE_LABELS } from '@/types/auth';

const qty = (l: Lot[]) => l.reduce((s, x) => s + x.qty, 0);
const value = (l: Lot[]) => l.reduce((s, x) => s + x.qty * x.cost, 0);
const n = (v: number, d = 0) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
// v_stock_alerts
const status = (q: number) => q < caseThreshold.min ? 'Critical' : q < caseThreshold.reorder ? 'Warning' : q > caseThreshold.max ? 'Overstock' : 'Normal';

describe('Smart Inventory manual', () => {
  const withLots = caseSteps.filter(s => s.lots);
  const all = caseSteps.map(s => s.result).join(' ');

  it('every lot table agrees with the text beside it', () => {
    expect(withLots.length).toBe(3);
    for (const s of withLots) {
      expect(s.result).toContain(`${n(qty(s.lots!))} กก.`);
      expect(s.result).toContain(`${n(value(s.lots!))} บาท`);
      expect(all).toContain(n(value(s.lots!) / qty(s.lots!), 2));
    }
  });
  it('statuses, order quantity, days left and turnover follow the views', () => {
    const [a, b, c] = withLots.map(s => qty(s.lots!));
    expect([status(a), status(b), status(c)]).toEqual(['Warning', 'Critical', 'Normal']);
    expect(withLots[1].result).toContain('Critical');
    expect(withLots[2].result).toContain('Normal');
    expect(all).toContain(`= ${caseThreshold.max - a} กก.`);
    expect(all).toContain(`= ${a / caseDailyOut} วัน`);
    const turnover = caseAnnualOut / value(withLots[2].lots!);
    expect(all).toContain(`${n(turnover, 2)} รอบ/ปี`);
    expect(all).toContain(`= ${Math.round(365 / turnover)} วัน`);
  });
  it('covers every company role, and staff limits match the defaults', () => {
    expect(Object.keys(roleGuides).sort()).toEqual(Object.keys(ROLE_LABELS).filter(r => r !== 'super_admin').sort());
    const staff = flowSteps.filter(s => DEFAULT_ROLE_PERMISSIONS.staff.includes(s.permission)).map(s => s.path);
    expect(staff).toEqual(['/', '/stock', '/alerts']);
  });
});
