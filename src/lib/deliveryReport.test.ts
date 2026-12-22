import { describe, expect, it } from 'vitest';
import { dailyReport, type ReportDelivery } from './deliveryReport';

const d = (delivery_no: string, over: Partial<ReportDelivery> = {}): ReportDelivery => ({
  delivery_no, planned_date: '2026-12-28', route_name: 'A', stop_seq: 1, status: 'PLANNED',
  vehicle_plate: null, driver_name: null, box_count: 1, pcs: 2, output_kg: 0.1, ...over,
});

describe('dailyReport', () => {
  it('takes only the day\'s routed deliveries and counts what it leaves out', () => {
    const r = dailyReport([
      d('1'), d('2', { stop_seq: null }), d('3', { status: 'FAILED', stop_seq: 2 }),
      d('4', { planned_date: '2026-12-29' }), d('5', { status: 'DELIVERED', stop_seq: 3 }),
    ], '2026-12-28');
    expect(r.routes.flatMap(g => g.rows.map(x => x.delivery_no))).toEqual(['1', '5']);
    expect([r.unrouted, r.failed]).toEqual([1, 1]);
  });
  it('groups by route, no route last, each in stop order', () => {
    const r = dailyReport([
      d('1', { route_name: null, stop_seq: 1 }), d('2', { route_name: 'B', stop_seq: 3 }),
      d('3', { route_name: 'B', stop_seq: 2 }), d('4', { route_name: 'A', stop_seq: 4 }),
    ], '2026-12-28');
    expect(r.routes.map(g => [g.route, g.rows.map(x => x.delivery_no).join('')])).toEqual([['A', '4'], ['B', '32'], [null, '1']]);
  });
  it('can take one route only', () => {
    const r = dailyReport([d('1'), d('2', { route_name: 'B', stop_seq: null })], '2026-12-28', 'A');
    expect([r.totals.stops, r.unrouted]).toEqual([1, 0]);
  });
  it('adds up boxes, pieces and kg, and names each vehicle and driver once', () => {
    const r = dailyReport([
      d('1', { vehicle_plate: 'กข 1', driver_name: 'สมชาย', output_kg: 0.1 }),
      d('2', { vehicle_plate: 'กข 1', stop_seq: 2, output_kg: 0.2, box_count: 3 }),
      d('3', { vehicle_plate: 'กข 2', stop_seq: 3, output_kg: null }),
    ], '2026-12-28');
    expect(r.totals).toEqual({ stops: 3, boxes: 5, pcs: 6, kg: 0.3 });
    expect(r.routes[0].vehicles).toEqual(['กข 1', 'กข 2']);
    expect(r.routes[0].drivers).toEqual(['สมชาย']);
  });
});
