import { describe, expect, it } from 'vitest';
import { bySpeciesV2, fulfilmentSummary } from './fishReportV2';
import type { FulfilmentRow, PoolGroupRow } from '@/hooks/useFishDashboardV2';

const g = (o: Partial<PoolGroupRow>): PoolGroupRow => ({
  lot_group_id: 'g', lot_id: 'l', lot_no: 'LOT', species_id: 's1', species: 'ทูน่า', weight_class: 'A', class_sort: 1,
  on_hand_pcs: 0, held_pcs: 0, available_pcs: 0, min_kg: 1, max_kg: 2, cost_per_kg: 10, cost_per_pcs: null, stock_value: 0, received_at: null, age_days: 0, ...o,
});
const f = (o: Partial<FulfilmentRow>): FulfilmentRow => ({
  schedule_id: 'x', doc_id: 'd', doc_no: 'SO-1', customer_name: 'c', site_name: 's', delivery_date: '2026-12-07', pcs: 1,
  stage: 'BOOKED', po_no: null, delivery_no: null, delivery_status: null, delivered_on: null, is_late: false, days_late: 0, ...o,
});

describe('bySpeciesV2', () => {
  it('totals pieces, kg and value per species, largest value first', () => {
    const out = bySpeciesV2([
      g({ species_id: 's1', on_hand_pcs: 10, held_pcs: 4, available_pcs: 6, stock_value: 1000, age_days: 3 }),
      g({ species_id: 's1', on_hand_pcs: 2, held_pcs: 0, available_pcs: 2, stock_value: 200, age_days: 9 }),
      g({ species_id: 's2', species: 'กะพง', on_hand_pcs: 1, available_pcs: 1, stock_value: 5000, age_days: 1 }),
    ]);
    expect(out.map(s => s.species_id)).toEqual(['s2', 's1']);
    expect(out[1]).toMatchObject({ groups: 2, on_hand_pcs: 12, held_pcs: 4, available_pcs: 8, value: 1200, oldest: 9 });
  });
  it('treats a missing cost as no value', () => {
    expect(bySpeciesV2([g({ stock_value: null, on_hand_pcs: 1 })])[0].value).toBe(0);
  });
});

describe('fulfilmentSummary', () => {
  it('counts schedules and pieces per stage and lists open late ones, latest first', () => {
    const s = fulfilmentSummary([
      f({ stage: 'BOOKED', pcs: 3, is_late: true, days_late: 1, doc_no: 'BKG-1' }),
      f({ stage: 'READY', pcs: 2, is_late: true, days_late: 4, doc_no: 'SO-2' }),
      f({ stage: 'PRODUCTION', pcs: 4, is_late: true, days_late: 3, doc_no: 'SO-3' }),
      f({ stage: 'DELIVERED', pcs: 5, is_late: true, days_late: 2 }),
      f({ stage: 'SHIPPING', pcs: 1 }),
    ]);
    expect(s.byStage.BOOKED).toEqual({ schedules: 1, pcs: 3 });
    expect(s.byStage.DELIVERED).toEqual({ schedules: 1, pcs: 5 });
    expect(s.byStage.PRODUCTION).toEqual({ schedules: 1, pcs: 4 });
    // READY = the weigh sheet is printed: the work is done, late or not.
    expect(s.outstanding).toBe(3);
    expect(s.outstandingPcs).toBe(8);
    expect(s.late.map(r => r.doc_no)).toEqual(['SO-3', 'BKG-1']);
  });
});
