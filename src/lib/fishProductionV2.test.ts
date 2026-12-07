import { describe, expect, it } from 'vitest';
import { canComplete, canIssue, canRecordOutput, canWeigh, parseByproduct, yieldPct, type PoProgress } from './fishProductionV2';

const po = (p: Partial<PoProgress>): PoProgress => ({
  status: 'PLANNED', pcs: 2, weighed_pcs: 0, issued_pcs: 0, output_kg: null, ...p,
});

describe('production order actions', () => {
  it('weighs until every piece is weighed, on an open order only', () => {
    expect(canWeigh(po({}))).toBe(true);
    expect(canWeigh(po({ weighed_pcs: 2 }))).toBe(false);
    expect(canWeigh(po({ status: 'COMPLETED' }))).toBe(false);
    expect(canWeigh(po({ status: 'CANCELLED' }))).toBe(false);
  });
  it('issues what is weighed and not yet issued', () => {
    expect(canIssue(po({}))).toBe(false);
    expect(canIssue(po({ weighed_pcs: 1 }))).toBe(true);
    expect(canIssue(po({ status: 'IN_PROGRESS', weighed_pcs: 2, issued_pcs: 2 }))).toBe(false);
  });
  it('records output once in progress', () => {
    expect(canRecordOutput(po({}))).toBe(false);
    expect(canRecordOutput(po({ status: 'IN_PROGRESS' }))).toBe(true);
  });
  it('closes with every piece issued and the output recorded', () => {
    expect(canComplete(po({ status: 'IN_PROGRESS', weighed_pcs: 2, issued_pcs: 1, output_kg: 1 }))).toBe(false);
    expect(canComplete(po({ status: 'IN_PROGRESS', weighed_pcs: 2, issued_pcs: 2 }))).toBe(false);
    expect(canComplete(po({ status: 'IN_PROGRESS', weighed_pcs: 2, issued_pcs: 2, output_kg: 1 }))).toBe(true);
  });
});

describe('parseByproduct', () => {
  it('reads empty as not recorded and allows zero', () => {
    expect(parseByproduct('')).toBeNull();
    expect(parseByproduct(' 0 ')).toBe(0);
    expect(parseByproduct('0.000')).toBe(0);
    expect(parseByproduct('0.6')).toBe(0.6);
  });
  it('refuses what is not a weight', () => {
    expect(parseByproduct('-1')).toBeUndefined();
    expect(parseByproduct('1.2345')).toBeUndefined();
    expect(parseByproduct('abc')).toBeUndefined();
  });
});

describe('yieldPct', () => {
  it('is output ÷ issued kg', () => {
    expect(yieldPct(2.5, 3.3)).toBe(75.76);
    expect(yieldPct(null, 3.3)).toBeNull();
    expect(yieldPct(1, 0)).toBeNull();
  });
});
