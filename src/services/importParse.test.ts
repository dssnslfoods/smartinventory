import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

vi.mock('@/lib/supabase', () => ({ supabase: {}, isSupabaseConfigured: () => true }));
import { dateCell, parseComprehensiveExcel } from '@/services/importService';

beforeAll(() => {
  // Node has no FileReader; the parser reads the file as a binary string.
  vi.stubGlobal('FileReader', class {
    onload?: (e: unknown) => void;
    readAsBinaryString(f: { bytes: string }) { this.onload?.({ target: { result: f.bytes } }); }
  });
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const TX = ['Transaction No *', 'Date', 'Tx Type', 'Warehouse', 'Line Num', 'Item Code', 'In Qty', 'Out Qty', 'Total Amount', 'Direction'];
const LOT = ['Item Code', 'Warehouse', 'BatchNum', 'Quantity', 'Total Amount', 'ExpDate', 'ToDate'];
async function parse(sheets: Record<string, unknown[][]>, origin = 'A1') {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { origin } as never), n);
  const bytes = XLSX.write(wb, { type: 'binary', bookType: 'xlsx' });
  return (await parseComprehensiveExcel({ bytes } as never, () => {})).parsedData!;
}
const tx = async (...rows: unknown[][]) => (await parse({ Transactions: [TX, ...rows] })).inventory_transactions;
const lot = async (...rows: unknown[][]) => (await parse({ Lots: [LOT, ...rows] })).inventory_lots;

describe('dateCell', () => {
  for (const [v, want] of [
    ['2026-03-31', '2026-03-31'], ['2026/3/1', '2026-03-01'], ['2026.03.31.10', '2026-03-31'], ['2026-03-31T00:00:00', '2026-03-31'],
    ['2026-03-31 10:00', '2026-03-31'], ['46112', '2026-03-31'], [46112, '2026-03-31'], ['', null], [null, null], ['  ', null],
    // Not year-first: handed on as it stands, for the database to refuse.
    ['03/04/2026', '03/04/2026'], ['31/12/2026', '31/12/2026'], ['2026-03-311', '2026-03-311'],
  ] as const) {
    it(`${JSON.stringify(v)} → ${want}`, () => expect(dateCell(v)).toBe(want));
  }
  it('an Excel date a few seconds before midnight is the intended day', () => {
    expect(dateCell(new Date(2026, 2, 30, 23, 59, 56))).toBe('2026-03-31');
  });
});

describe('transactions', () => {
  it('a blank Tx Type is not 0', async () => {
    const rows = await tx([1, '2026-01-01', null, 'W1', 0, 'I1', 1], [2, '2026-01-01', ' ', 'W1', 0, 'I1', 1], [3, '2026-01-01', 0, 'W1', 0, 'I1', 1]);
    expect(rows.map(r => r.trans_type)).toEqual([null, null, 0]);
  });
  it('a blank quantity is 0; text stays text', async () => {
    const [r] = await tx([1, '2026-01-01', 20, 'W1', null, 'I1', null, 'abc', '1,234']);
    expect(r).toMatchObject({ doc_line_num: -1, in_qty: 0, out_qty: 'abc', amount: '1,234' });
  });
  it('a blank date stays blank', async () => {
    expect((await tx([1, null, 20, 'W1', 0, 'I1', 1]))[0].doc_date).toBe('');
  });
  it('carries the Excel row, over blank rows and an offset', async () => {
    expect((await tx([1, '2026-01-01', 20, 'W1', 0, 'I1', 1], [], [2, '2026-01-01', 20, 'W1', 0, 'I1', 1])).map(r => r._row)).toEqual([2, 4]);
    const d = await parse({ Transactions: [['Banner'], [], TX, [1, '2026-01-01', 20, 'W1', 0, 'I1', 1]] }, 'A3');
    expect(d.inventory_transactions.map(r => r._row)).toEqual([6]);
  });
});

describe('lots', () => {
  it('no ToDate at all means today', async () => {
    const rows = await lot(['I1', 'W1', 'B1', 1, 1], ['I1', 'W1', 'B2', 1, 1]);
    expect(new Set(rows.map(r => r.snapshot_date))).toEqual(new Set([new Date().toISOString().split('T')[0]]));
  });
  it('ToDate missing on some rows stays empty', async () => {
    const rows = await lot(['I1', 'W1', 'B1', 1, 1, null, '2026-01-31'], ['I1', 'W1', 'B2', 'x', null]);
    expect(rows.map(r => r.snapshot_date)).toEqual(['2026-01-31', null]);
    expect(rows[1]).toMatchObject({ qty: 'x', amount: 0, expire_date: null, _row: 3 });
  });
});
