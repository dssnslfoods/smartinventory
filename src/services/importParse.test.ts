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
async function parseAll(sheets: Record<string, unknown[][]>, origin = 'A1') {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { origin } as never), n);
  const bytes = XLSX.write(wb, { type: 'binary', bookType: 'xlsx' });
  return parseComprehensiveExcel({ bytes } as never, () => {});
}
const parse = async (sheets: Record<string, unknown[][]>, origin = 'A1') => (await parseAll(sheets, origin)).parsedData!;
const rejected = async (sheet: string, rows: unknown[][]) => (await parse({ [sheet]: rows })).rejected!.map(r => `${r.sheet}/${r.row}/${r.field}`);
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

describe('rows that lack a key field are listed, never dropped', () => {
  it('transactions', async () => {
    const rows = [TX, [1, '2026-01-01', 20, 'W1', 0, 'I1', 1], [null, '2026-01-01', 20, 'W1', 0, 'I1', 1],
      [], ['  ', null, ' '], [3, '2026-01-01', 20, 'W1', 0, null, 1], [null, 'รวม', null, null, null, null, 99]];
    expect(await rejected('Transactions', rows)).toEqual([
      'inventory_transactions/3/Transaction No', 'inventory_transactions/6/Item Code',
      'inventory_transactions/7/Transaction No', 'inventory_transactions/7/Item Code']);
  });
  it('a blank first column no longer hides a complete row', async () => {
    const d = await parse({ Transactions: [['Date', 'Transaction No', 'Item Code', 'Warehouse', 'Tx Type'], [null, 5, 'I1', 'W1', 20]] });
    expect(d.rejected).toEqual([]);
    expect(d.inventory_transactions).toMatchObject([{ trans_num: 5, doc_date: '', _row: 2 }]);
  });
  it('Transaction No 0 is a number, not a blank', async () => {
    expect((await tx([0, '2026-01-01', 20, 'W1', 0, 'I1', 1]))[0].trans_num).toBe(0);
  });
  it('lots', async () => {
    expect(await rejected('Lots', [LOT, ['I1', null, 'B1', 1], [null, 'W1', 'B1', 1], ['I1', 'W1', 'B1', 1]])).toEqual([
      'inventory_lots/2/Warehouse', 'inventory_lots/3/Item Code']);
  });
  it('master sheets', async () => {
    expect(await rejected('Warehouses', [['Warehouse Code', 'Warehouse Name'], ['W1', 'a'], [null, 'b']])).toEqual(['warehouses/3/Warehouse Code']);
    expect(await rejected('Item Groups', [['Group Code', 'Group Name'], [null, 'b']])).toEqual(['item_groups/2/Group Code']);
    expect(await rejected('Items', [['Item Code', 'Item Name'], [null, 'b']])).toEqual(['items/2/Item Code']);
    // A threshold row without any threshold sets nothing and is still left out.
    expect(await rejected('Thresholds', [['Item Code', 'Warehouse Code', 'Min Level'], ['I1', null, 5], [null, 'W1', 5], [null, null, null], ['I1', 'W1', null], ['I2', null, 0]]))
      .toEqual(['stock_thresholds/2/Warehouse Code', 'stock_thresholds/3/Item Code']);
  });
  it('a sheet with nothing but bad rows still counts as found', async () => {
    const s = await parseAll({ Transactions: [TX, [null, '2026-01-01', 20, 'W1', 0, 'I1', 1]] });
    expect(s.sheetFound.inventory_transactions).toBe(true);
  });
  it('the template, as downloaded, has no bad row', async () => {
    let blob: Blob | null = null;
    vi.stubGlobal('document', { createElement: () => ({ click: () => {} }) });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(b => { blob = b as Blob; return 'blob:x'; });
    const { buildBeautifulTemplate } = await import('./templateBuilder');
    await buildBeautifulTemplate();
    const bytes = Array.from(new Uint8Array(await blob!.arrayBuffer()), c => String.fromCharCode(c)).join('');
    const s = await parseComprehensiveExcel({ bytes } as never, () => {});
    expect(s.parsedData!.rejected).toEqual([]);
    expect(s.parsedData!.inventory_transactions).toHaveLength(4);
    expect(s.parsedData!.inventory_lots).toHaveLength(5);
    expect(s.parsedData!.inventory_transactions[0]._row).toBe(6);
    expect(s.txDuplicates).toEqual({ identical: 0, conflicting: [] });
  }, 20000);
});

describe('repeated transactions', () => {
  it('equal repeats are counted, differing ones are named with their rows', async () => {
    const row = (wh: string, qty: number) => [7, '2026-01-01', 67, wh, 0, 'I1', qty];
    const s = await parseAll({ Transactions: [TX, row('W1', 1), row('W2', 1), row('W2', 2), row('W2', 2), [8, '2026-01-01', 67, 'W1', 0, 'I1', 1]] });
    expect(s.parsedData!.inventory_transactions.map(t => t._row)).toEqual([5, 6]);
    expect(s.txDuplicates).toEqual({ identical: 1, conflicting: [
      { trans_num: 7, item_code: 'I1', doc_line_num: 0, kept: 5, dropped: 2, otherWarehouse: true },
      { trans_num: 7, item_code: 'I1', doc_line_num: 0, kept: 5, dropped: 3, otherWarehouse: false }] });
  });
});
