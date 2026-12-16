import * as XLSX from 'xlsx';
import { supabase } from '@/lib/supabase';
import { formatNumber } from '@/utils/format';
import { useAuthStore } from '@/stores/authStore';
import { PERMISSIONS } from '@/types/auth';
import { ERROR_MESSAGES } from '@/lib/errors';
import { currentCompanyId } from '@/lib/companyScope';

// ── Company scope (migration_v20) ────────────────────────────────────────────
// Item, warehouse and group codes are unique per company, and every upsert
// below targets a company-scoped key ('company_id,item_code' etc.). Postgres
// resolves ON CONFLICT against the row's company_id, so it is sent explicitly
// rather than left to the column default — the conflict target and the row
// then can never disagree about which company they mean.
function withCompany<T extends object>(rows: T[]): (T & { company_id: string })[] {
  const company_id = currentCompanyId();
  return rows.map(r => ({ ...r, company_id }));
}

export type SheetConfigKey =
  | 'warehouses'
  | 'item_groups'
  | 'items'
  | 'stock_thresholds'
  | 'inventory_transactions'
  | 'inventory_lots';

export interface ParsedData {
  warehouses: any[];
  item_groups: any[];
  items: any[];
  stock_thresholds: any[];
  inventory_transactions: any[];
  inventory_lots: any[];
  /** Rows that lack a key field. They are in none of the lists above; importing
   *  their sheet is refused, so no row of a file is left out silently. */
  rejected?: BadRow[];
}

export interface BadRow {
  sheet: SheetConfigKey;
  row: number | null;   // Excel row
  field: string;
  value: string | null;
  reason: string;
}

/** Why two rows ended up with the same key:
 *  - transfer_pair: both are Inventory Transfers (67) in different warehouses —
 *    the out leg and the in leg of one transfer, numbered by document number;
 *  - doc_type: different transaction types share a document number;
 *  - other: same type, the content differs. */
export type TxDuplicateCause = 'transfer_pair' | 'doc_type' | 'other';

/** The columns of one repeated row, as read from the file. */
export interface TxDuplicateRow {
  row: number;
  doc_date: string;
  trans_type: number | string | null;
  warehouse: string;
  in_qty: number | string;
  out_qty: number | string;
  amount: number | string;
}

/** Transactions that share Transaction No + Item Code + Line Num. The table holds
 *  one row per key, so the last one in the file is kept. */
export interface TxDuplicates {
  /** Repeats equal in every column: nothing is lost. */
  identical: number;
  /** Repeats that differ from the row kept: their content is not imported. */
  conflicting: {
    trans_num: unknown; item_code: string; doc_line_num: unknown; kept: number; dropped: number; otherWarehouse: boolean;
    cause: TxDuplicateCause; keptRow: TxDuplicateRow; droppedRow: TxDuplicateRow;
  }[];
}

const TRANSFER_TYPE = 67;

type ParsedTx = Record<string, unknown>;

const dupRow = (t: ParsedTx): TxDuplicateRow => ({
  row: t._row as number, doc_date: t.doc_date as string, trans_type: t.trans_type as TxDuplicateRow['trans_type'],
  warehouse: t.warehouse as string, in_qty: t.in_qty as number, out_qty: t.out_qty as number, amount: t.amount as number,
});

const dupCause = (dropped: ParsedTx, kept: ParsedTx): TxDuplicateCause => {
  if (dropped.trans_type !== kept.trans_type) return 'doc_type';
  if (Number(kept.trans_type) === TRANSFER_TYPE && dropped.warehouse !== kept.warehouse) return 'transfer_pair';
  return 'other';
};

export interface ImportState {
  txDuplicates: TxDuplicates;
  parsedData: ParsedData | null;
  sheetFound: Record<SheetConfigKey, boolean>;
  txDateMin: string;
  txDateMax: string;
  lotSnapshotDate: string;   // ToDate (latest) across all lot rows
}

const getVal = (row: Record<string, unknown>, keys: string[]): unknown => {
  for (const key of keys) {
    if (key in row) return row[key];
    for (const k of Object.keys(row)) {
      if (k.trim() === key) return row[k];
    }
  }
  return undefined;
};

/**
 * Parse a worksheet that uses the SmartInventory styled-template layout
 * (banner on rows 1-2, blank row 3, header on row 4, description on row 5,
 * data from row 6 onwards) OR a raw layout where the header is on row 1.
 *
 * - Auto-detects which layout by scanning the first ~8 rows for any of
 *   `headerSignals` (e.g. ['Item Code', 'Code']).
 * - Strips the trailing '*' from header cells (required-field marker).
 * - For styled sheets, skips the description row that sits directly under
 *   the header.
 *
 * Returns an array of records keyed by the cleaned header text. Only rows with
 * no content at all are skipped; the caller reports rows that lack a key field.
 */
function parseSheet(
  wb: XLSX.WorkBook,
  sheetNames: string[],
  headerSignals: string[],
): Record<string, unknown>[] {
  const name = wb.SheetNames.find(n =>
    sheetNames.some(sn => n.toLowerCase().includes(sn.toLowerCase()))
  );
  if (!name) {
    console.warn('[parseSheet] no sheet matched', { signals: sheetNames, available: wb.SheetNames });
    return [];
  }
  const sheet = wb.Sheets[name];

  // Read everything as arrays so we can locate the header ourselves. Blank rows
  // are dropped here rather than by sheet_to_json, to know each row's Excel row.
  const rows: unknown[][] = [];
  const excelRow: number[] = [];
  const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1');
  XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, blankrows: true })
    .forEach((row, i) => {
      if (isBlank(row)) return;
      rows.push(row);
      excelRow.push(range.s.r + i + 1);
    });
  if (!rows.length) {
    console.warn('[parseSheet] empty sheet', name);
    return [];
  }

  // Locate the header row: first row in which one of the signals appears
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 12); i++) {
    const cells = (rows[i] ?? []).map(c => (c == null ? '' : String(c).replace(/\s*\*\s*$/, '').trim()));
    if (cells.some(c => headerSignals.some(sig => c === sig || c.toLowerCase() === sig.toLowerCase()))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    console.warn('[parseSheet] header not found', name, 'looking for', headerSignals,
      'first row sample:', (rows[0] ?? []).slice(0, 6));
    return [];
  }

  const rawHeaders = rows[headerIdx] ?? [];
  const headers: string[] = rawHeaders.map((h, idx) =>
    h == null ? `__col_${idx + 1}` : String(h).replace(/\s*\*\s*$/, '').trim()
  );

  // Detect "styled" layout: row right after header is the description row
  // (entirely text describing each column, no IDs / numbers / dates).
  const next = rows[headerIdx + 1] ?? [];
  // Heuristic: if at least 2 cells of next row contain Thai text and
  // 0 of them look like an ID / number, treat as description row.
  const looksLikeDescription = (() => {
    if (!next || !next.length) return false;
    let textyCount = 0;
    let idLikeCount = 0;
    for (const c of next) {
      if (c == null || c === '') continue;
      const s = String(c).trim();
      // ID-looking: alphanumeric short code or pure number
      if (/^[A-Z]{1,4}-?\w{0,12}$/.test(s) || /^\d+(\.\d+)?$/.test(s)) idLikeCount++;
      else if (s.length > 2) textyCount++;
    }
    return textyCount >= 2 && idLikeCount === 0;
  })();

  const dataStart = headerIdx + (looksLikeDescription ? 2 : 1);
  const out: Record<string, unknown>[] = [];
  for (let r = dataStart; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c];
    }
    // Also expose positional accessors so consumers can fall back to col index
    // when a header is missing (e.g. the user's file leaves col 8/9 unlabeled).
    obj.__row = row;
    obj.__excelRow = excelRow[r];
    out.push(obj);
  }
  console.info(`[parseSheet] ${name}: headerRow=${headerIdx + 1} dataStart=${dataStart + 1} rows=${out.length}`);
  return out;
}

/** Helper: read a value at column index N (1-based) from the __row positional cache. */
function getPositional(row: Record<string, unknown>, idx1Based: number): unknown {
  const arr = row.__row as unknown[] | undefined;
  if (!arr) return undefined;
  return arr[idx1Based - 1];
}

const isBlank = (v: unknown): boolean =>
  Array.isArray(v) ? !v.some(c => !isBlank(c)) : v == null || String(v).trim() === '';

/** A number cell. Blank is 0; text that is not a number is kept as text, so the
 *  database reports it with its row instead of storing NULL. */
const numCell = (v: unknown): number | string => {
  if (v == null) return 0;
  const n = Number(v);
  return Number.isNaN(n) ? String(v).trim() : n;
};

/**
 * A date cell of the Transactions and Lot sheets as YYYY-MM-DD. Text is read
 * only year-first (2026-03-31, 2026/3/31, 2026.03.31…): in 03/04/2026 nobody
 * can tell the day from the month. Anything else is returned as it stands and
 * refused by the database. Blank is null.
 */
export const dateCell = (v: unknown): string | null => {
  if (v == null) return null;
  if (v instanceof Date) {
    // xlsx has a known rounding quirk: an Excel cell "2026-03-31 00:00:00" comes
    // out as 2026-03-30T16:59:56Z, i.e. 4 seconds BEFORE midnight in Bangkok.
    // Shift forward by 12h so any "almost midnight" value rounds up cleanly,
    // then take local components.
    const d = new Date(v.getTime() + 12 * 3600 * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const s = String(v).trim();
  if (!s || s === 'null' || s === 'undefined') return null;
  // Excel serial
  if (/^\d{5}$/.test(s)) {
    const d = XLSX.SSF.parse_date_code(Number(s));
    if (d) return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
  }
  const m = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : s;
};

// ── 1. Parse Excel into Structured Data ──────────────────────────────────────
export const parseComprehensiveExcel = async (
  file: File,
  onProgress: (step: string, detail: string, percent: number) => void
): Promise<ImportState> => {
  onProgress('กำลังอ่านไฟล์ Excel...', 'Parsing Master Data Templates', 5);

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target?.result, { type: 'binary', cellDates: true });

        const parseExcelDate = (val: unknown): string | null => {
          if (!val) return null;
          if (val instanceof Date) return val.toISOString().split('T')[0];
          const s = String(val).trim();
          if (!s || s === 'null' || s === 'undefined') return null;
          if (/^\d{5}$/.test(s)) {
            const d = XLSX.SSF.parse_date_code(Number(s));
            if (d) return `${d.y}-${String(d.m).padStart(2,'0')}-${String(d.d).padStart(2,'0')}`;
          }
          return s.split('T')[0].split(' ')[0] || null;
        };

        // True when every key field is there; otherwise the row is reported.
        const rejected: BadRow[] = [];
        const hasKeys = (sheet: SheetConfigKey, row: Record<string, unknown>, keys: Record<string, unknown>): boolean => {
          const missing = Object.keys(keys).filter(k => isBlank(keys[k]));
          for (const field of missing) {
            rejected.push({ sheet, row: (row.__excelRow as number) ?? null, field, value: null, reason: 'blank' });
          }
          return missing.length === 0;
        };

        const warehouses = parseSheet(wb,
          ['Warehouses', 'คลังสินค้า'],
          ['Warehouse Code', 'Code'],
        ).map(row => {
          const code = getVal(row, ['Warehouse Code', 'Code']);
          if (!hasKeys('warehouses', row, { 'Warehouse Code': code })) return null;
          return {
            code: String(code).trim(),
            whs_name: String(getVal(row, ['Warehouse Name', 'Name']) ?? code).trim(),
            whs_type: String(getVal(row, ['Type', 'Group']) ?? 'General').trim(),
            is_active: String(getVal(row, ['Active', 'Status']) ?? '') !== 'In',
            sort_order: Number(getVal(row, ['Sort Order', 'Order']) ?? 99),
          };
        }).filter(Boolean) as any[];

        const item_groups = parseSheet(wb,
          ['Item Groups', 'กลุ่มสินค้า'],
          ['Group Code', 'Code'],
        ).map(row => {
          const code = getVal(row, ['Group Code', 'Code']);
          if (!hasKeys('item_groups', row, { 'Group Code': code })) return null;
          return {
            group_code: Number(code),
            group_name: String(getVal(row, ['Group Name', 'Name']) ?? code).trim(),
            description: getVal(row, ['Description', 'Desc']) ? String(getVal(row, ['Description', 'Desc'])) : null,
            shelf_life_days: getVal(row, ['Shelf Life Days', 'ShelfLifeDays', 'Shelf Life'])
              ? Number(getVal(row, ['Shelf Life Days', 'ShelfLifeDays', 'Shelf Life']))
              : null,
          };
        }).filter(Boolean) as any[];

        const items = parseSheet(wb,
          ['Items', 'สินค้า', 'dbo_OITM'],
          ['Item Code', 'ItemCode'],
        ).map(row => {
          const code = getVal(row, ['Item Code', 'ItemCode']);
          if (!hasKeys('items', row, { 'Item Code': code })) return null;
          // FS Category lives at named column "Category" / "FS Category" if present,
          // otherwise in the original NSL file at the 9th column (col 8 is intentionally blank).
          const fsCatNamed = getVal(row, ['FS Category', 'Category', 'fs_category']);
          const fsCatPositional = fsCatNamed == null ? getPositional(row, 9) : null;
          const fsCategory = (fsCatNamed ?? fsCatPositional);
          return {
            item_code:   String(code).trim(),
            itemname:    String(getVal(row, ['Item Name', 'ItemName']) ?? '').trim(),
            uom:         String(getVal(row, ['UOM', 'InvntryUom']) ?? 'KG'),
            std_cost:    Number(getVal(row, ['Std Cost', 'STD COST']) ?? 0),
            moving_avg:  Number(getVal(row, ['Moving Avg', 'Moving Average']) ?? 0),
            group_code:  Number(getVal(row, ['Group Code', 'ItmsGrpCod']) ?? 0),
            is_active:   String(getVal(row, ['Status', 'frozenFor']) ?? '') !== 'Y'
                        && String(getVal(row, ['Status']) ?? '') !== 'In',
            expire_date: parseExcelDate(getVal(row, ['Expire Date', 'ExpireDate', 'Expiry Date', 'ExpiryDate', 'Expiration Date'])),
            fs_category: fsCategory ? String(fsCategory).trim() : null,
          };
        }).filter(Boolean) as any[];

        const stock_thresholds = parseSheet(wb,
          ['Thresholds', 'จุดสั่งซื้อ', 'Min Max'],
          ['Item Code'],
        ).map(row => {
          const item_code = getVal(row, ['Item Code']);
          const warehouse = getVal(row, ['Warehouse Code', 'Warehouse']);
          // Skip rows with no thresholds set — handles null AND empty string AND zero.
          // (The master file has 37k threshold rows with empty values; importing them all
          // wastes ~70 round trips and pollutes the table with zeros.)
          const min = getVal(row, ['Min Level', 'Min']);
          const rop = getVal(row, ['Reorder Point', 'ROP']);
          const max = getVal(row, ['Max Level', 'Max']);
          const minN = min == null || min === '' ? 0 : Number(min);
          const ropN = rop == null || rop === '' ? 0 : Number(rop);
          const maxN = max == null || max === '' ? null : Number(max);
          if (!minN && !ropN && maxN == null) return null;
          if (!hasKeys('stock_thresholds', row, { 'Item Code': item_code, 'Warehouse Code': warehouse })) return null;
          return {
            item_code:     String(item_code).trim(),
            warehouse:     String(warehouse).trim(),
            min_level:     minN,
            reorder_point: ropN,
            max_level:     maxN,
          };
        }).filter(Boolean) as any[];

        const inventory_transactions_raw = parseSheet(wb,
          ['Transactions', 'Movement', 'dbo_OIMN'],
          ['Transaction No', 'TransNum', 'Date'],
        ).map(row => {
          const transNum = getVal(row, ['Transaction No', 'TransNum']);
          const itemCode = getVal(row, ['Item Code', 'ItemCode']);
          if (!hasKeys('inventory_transactions', row, { 'Transaction No': transNum, 'Item Code': itemCode })) return null;
          return {
            _row: row.__excelRow,
            trans_num: numCell(transNum),
            doc_date: dateCell(getVal(row, ['Date', 'DocDate'])) ?? '',
            // Blank is not 0: 0 is Opening.
            trans_type:   (() => {
              const t = getVal(row, ['Tx Type', 'TransType']);
              return t == null || String(t).trim() === '' ? null : numCell(t);
            })(),
            warehouse:    String(getVal(row, ['Warehouse', 'Warehouse Code']) ?? '').trim(),
            doc_line_num: numCell(getVal(row, ['Line Num', 'DocLineNum']) ?? -1),
            item_code:    String(itemCode).trim(),
            in_qty:       numCell(getVal(row, ['In Qty', 'InQuantity'])),
            out_qty:      numCell(getVal(row, ['Out Qty', 'OutQuantity'])),
            amount:       numCell(getVal(row, ['Total Amount', 'Amount'])),
            direction:    String(getVal(row, ['Direction', 'Transection']) ?? '').trim()
                          || (Number(getVal(row, ['In Qty', 'InQuantity'])) > 0 ? 'In' : 'Out'),
          };
        }).filter(Boolean) as any[];

        // One row per unique key (trans_num, item_code, doc_line_num) — keep last.
        // SAP exports repeat keys, so a repeat is not refused, but the page shows
        // the ones whose content differs and asks before importing.
        const txnDedupMap = new Map<string, any>();
        const txDuplicates: TxDuplicates = { identical: 0, conflicting: [] };
        const earlier: [string, any][] = [];
        for (const t of inventory_transactions_raw) {
          const k = `${t.trans_num}|${t.item_code}|${t.doc_line_num}`;
          if (txnDedupMap.has(k)) earlier.push([k, txnDedupMap.get(k)]);
          txnDedupMap.set(k, t);
        }
        for (const [k, t] of earlier) {
          const kept = txnDedupMap.get(k);
          if (Object.keys(t).every(f => f === '_row' || t[f] === kept[f])) txDuplicates.identical++;
          else {
            txDuplicates.conflicting.push({
              trans_num: t.trans_num, item_code: t.item_code, doc_line_num: t.doc_line_num,
              kept: kept._row, dropped: t._row, otherWarehouse: t.warehouse !== kept.warehouse,
              cause: dupCause(t, kept), keptRow: dupRow(kept), droppedRow: dupRow(t),
            });
          }
        }
        // In file order, so the list reads top to bottom like the sheet.
        txDuplicates.conflicting.sort((a, b) => a.dropped - b.dropped);
        const inventory_transactions = Array.from(txnDedupMap.values());

        // ── Inventory Lots ──
        // Match sheets named "Lot", "Lots", or "lot_คงเหลือ" (case-insensitive substring).
        // The NSL lot sheet has the header on row 1 directly, no banner/description rows.
        const inventory_lots = parseSheet(wb,
          ['Lot Inventory', 'Lots', 'lot_คงเหลือ', 'lot คงเหลือ', 'Lot'],
          ['BatchNum Lot', 'BatchNum', 'Batch', 'Lot'],
        ).map(row => {
          const itemCode = getVal(row, ['Item Code', 'ItemCode']);
          const warehouse = getVal(row, ['Warehouse', 'Warehouse Code', 'WhsCode']);
          if (!hasKeys('inventory_lots', row, { 'Item Code': itemCode, 'Warehouse': warehouse })) return null;

          const qty = numCell(getVal(row, ['Quantity', 'Qty', 'OnHand']));
          const amount = numCell(getVal(row, ['Total Amount', 'Amount', 'Value']));
          const batchRaw = getVal(row, ['BatchNum Lot', 'BatchNum', 'Batch', 'Lot']);
          // Keep original batch identifier (preserves the timestamp-style id from SAP)
          const batch_num = batchRaw ? String(batchRaw).trim() : `${itemCode}-${warehouse}-NOBATCH`;
          return {
            _row: row.__excelRow,
            item_code:       String(itemCode).trim(),
            warehouse:       String(warehouse).trim(),
            batch_num,
            qty,
            amount,
            in_date:         dateCell(getVal(row, ['InDate', 'In Date'])),
            production_date: dateCell(getVal(row, ['PrdDate', 'Production Date', 'ProductionDate'])),
            expire_date:     dateCell(getVal(row, ['ExpDate', 'Expire Date', 'ExpiryDate', 'Expiration Date'])),
            snapshot_date:   dateCell(getVal(row, ['ToDate', 'Snapshot Date', 'AsOf'])),
          };
        }).filter(Boolean) as any[];

        // No ToDate in the whole sheet: the snapshot is today's. A date missing on
        // some rows only stays empty and is refused, because the snapshot date
        // decides which lots the import replaces.
        if (inventory_lots.every((l: any) => l.snapshot_date == null)) {
          const today = new Date().toISOString().split('T')[0];
          for (const l of inventory_lots) l.snapshot_date = today;
        }

        let txDateMin = '';
        let txDateMax = '';
        if (inventory_transactions.length > 0) {
          const dates = inventory_transactions.map((t: any) => t.doc_date).filter(Boolean).sort();
          txDateMin = dates[0] ?? '';
          txDateMax = dates[dates.length - 1] ?? '';
        }

        let lotSnapshotDate = '';
        if (inventory_lots.length > 0) {
          // Use the most common (mode) snapshot date — typically all rows share one ToDate
          const counts = new Map<string, number>();
          for (const l of inventory_lots as any[]) {
            if (l.snapshot_date == null) continue;
            counts.set(l.snapshot_date, (counts.get(l.snapshot_date) ?? 0) + 1);
          }
          lotSnapshotDate = [...counts.entries()].sort((a,b) => b[1] - a[1])[0]?.[0] ?? '';
        }

        const parsedData = { warehouses, item_groups, items, stock_thresholds, inventory_transactions, inventory_lots, rejected };
        const hasRejected = (k: SheetConfigKey) => rejected.some(r => r.sheet === k);
        const sheetFound = {
          warehouses: warehouses.length > 0 || hasRejected('warehouses'),
          item_groups: item_groups.length > 0 || hasRejected('item_groups'),
          items: items.length > 0 || hasRejected('items'),
          stock_thresholds: stock_thresholds.length > 0 || hasRejected('stock_thresholds'),
          inventory_transactions: inventory_transactions.length > 0 || hasRejected('inventory_transactions'),
          inventory_lots: inventory_lots.length > 0 || hasRejected('inventory_lots'),
        };

        resolve({ parsedData, sheetFound, txDuplicates, txDateMin, txDateMax, lotSnapshotDate });
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsBinaryString(file);
  });
};

// ── 2. Execute Relational Import ─────────────────────────────────────────────
// Tuned for NSL's master file size (≈300k transactions, ≈2k items).
// 2000 rows/batch keeps each request under Supabase's 1MB body limit, and
// 4 concurrent workers ≈ saturates a single TCP connection without
// hammering PostgREST.
const BATCH_SIZE  = 2000;
const CONCURRENCY = 4;

/**
 * Run `worker` against each chunk in parallel, up to CONCURRENCY at a time.
 * Slices share a single index counter so the work is naturally load-balanced.
 */
async function runConcurrently<T>(
  chunks: T[],
  worker: (chunk: T, idx: number) => Promise<number>,
  onProgress: (done: number, total: number) => void,
  total: number,
) {
  let next = 0;
  let done = 0;
  const runOne = async () => {
    while (next < chunks.length) {
      const idx = next++;
      const batchSize = await worker(chunks[idx], idx);
      done += batchSize;
      onProgress(Math.min(done, total), total);
    }
  };
  const workers = Array.from({ length: Math.min(CONCURRENCY, chunks.length) }, runOne);
  await Promise.all(workers);
}

const sliceIntoChunks = <T>(data: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < data.length; i += size) out.push(data.slice(i, i + size));
  return out;
};

const batchUpsert = async (table: string, data: any[], conflictKey: string, onProgress: (done: number, total: number) => void) => {
  const chunks = sliceIntoChunks(data, BATCH_SIZE);
  await runConcurrently(chunks, async (batch) => {
    const { error } = await supabase.from(table).upsert(withCompany(batch), { onConflict: conflictKey });
    if (error) throw new Error(`[${table}] ${error.code === '42501' ? ERROR_MESSAGES.E_FORBIDDEN : error.message}`);
    return batch.length;
  }, onProgress, data.length);
};

// ── All-or-nothing part (migration_v42) ──────────────────────────────────────
// Transactions and lots are uploaded to a staging table, checked as a whole and
// written by one database call, so either all of it lands or nothing changes.

type StagedSheet = 'inventory_transactions' | 'inventory_lots';
const STAGED: StagedSheet[] = ['inventory_transactions', 'inventory_lots'];

interface ImportProblems {
  total: number;
  transactions: number;
  lots: number;
  unknown_types: number[];
  rows: BadRow[];
}
interface RpcError { code?: string; message?: string; details?: string | null }

const SHEET_NAMES: Record<SheetConfigKey, string> = {
  warehouses: 'Warehouses', item_groups: 'Item Groups', items: 'Items', stock_thresholds: 'Thresholds',
  inventory_transactions: 'Transactions', inventory_lots: 'Lot',
};
const FIELD_NAMES: Record<string, string> = {
  trans_num: 'Transaction No', doc_date: 'Date', trans_type: 'Tx Type', warehouse: 'Warehouse', doc_line_num: 'Line Num',
  item_code: 'Item Code', in_qty: 'In Qty', out_qty: 'Out Qty', amount: 'Total Amount', direction: 'Direction',
  batch_num: 'Batch', qty: 'Quantity', in_date: 'InDate', production_date: 'PrdDate', expire_date: 'ExpDate', snapshot_date: 'ToDate',
};
const REASONS: Record<string, string> = {
  blank: 'ว่าง', invalid: 'รูปแบบไม่ถูกต้อง', unknown: 'ไม่รู้จักรหัสนี้', duplicate: 'ซ้ำกับแถวอื่นในไฟล์',
};

const NOTHING_SAVED = 'ยังไม่มี Transactions หรือ Lot ถูกลบหรือบันทึก';
const SHOWN_ROWS = 100;

function problemsMessage(p: ImportProblems): string {
  const lines = p.rows.map(r => `• ${SHEET_NAMES[r.sheet]} แถว ${r.row ?? '?'}: ${FIELD_NAMES[r.field] ?? r.field} `
    + `${REASONS[r.reason] ?? r.reason}${r.value && r.reason !== 'blank' ? ` (${r.value})` : ''}`);
  if (p.total > p.rows.length) lines.push(`และอีก ${formatNumber(p.total - p.rows.length)} จุด`);
  return [
    `พบข้อมูลผิด ${formatNumber(p.total)} จุด — ${NOTHING_SAVED} กรุณาแก้ไฟล์แล้วนำเข้าใหม่`,
    ...(p.unknown_types.length > 0
      ? [`ไม่รู้จักประเภทรายการ (Tx Type): ${p.unknown_types.join(', ')} — แก้ไฟล์ หรือแจ้ง Super Admin ให้เพิ่มประเภทรายการ`]
      : []),
    ...lines,
  ].join('\n');
}

function importErrorMessage(e: RpcError): string {
  const m = e.message ?? '';
  if (m.includes('E_IMPORT_BUSY')) {
    return `${e.details ? `${e.details} ` : 'มีผู้ใช้อื่น'}กำลังนำเข้าข้อมูลของบริษัทนี้อยู่ กรุณารอให้เสร็จแล้วลองใหม่`;
  }
  if (m.includes('E_IMPORT_CLOSED')) return 'การนำเข้านี้ถูกปิดไปแล้ว (อาจมีการเริ่มนำเข้าใหม่จากที่อื่น) กรุณาเริ่มใหม่';
  if (m.includes('E_IMPORT_INCOMPLETE')) return 'ข้อมูลส่งถึงระบบไม่ครบ กรุณาลองใหม่';
  if (m.includes('E_FORBIDDEN') || e.code === '42501') return ERROR_MESSAGES.E_FORBIDDEN;
  if (e.code === 'PGRST202') return 'ฐานข้อมูลยังไม่รองรับการนำเข้าแบบใหม่ กรุณาแจ้งผู้ดูแลระบบ';
  if (e.code === '57014') return 'ใช้เวลานานเกินกำหนด';
  return e.code ? `เกิดข้อผิดพลาดในระบบ (${e.code})` : 'การเชื่อมต่อขัดข้อง';
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** The commit may or may not have happened and the database cannot be asked. */
class UnknownOutcome extends Error {}

async function openImport(mode: string, sheets: Record<StagedSheet, any[]>): Promise<string> {
  const { data, error } = await supabase.rpc('fn_import_begin', {
    p_mode: mode, p_tx_rows: sheets.inventory_transactions.length, p_lot_rows: sheets.inventory_lots.length,
  });
  if (error) throw new Error(importErrorMessage(error));
  return data as string;
}

/** Upload the rows. A batch that did not get through is sent again: the database keeps one copy of it. */
async function stageRows(id: string, sheets: Record<StagedSheet, any[]>, onProgress: (done: number, total: number) => void) {
  const chunks = STAGED.flatMap(sheet => sliceIntoChunks(sheets[sheet], BATCH_SIZE).map((rows, seq) => ({ sheet, seq, rows })));
  const total = STAGED.reduce((n, s) => n + sheets[s].length, 0);
  await runConcurrently(chunks, async ({ sheet, seq, rows }) => {
    for (let attempt = 1; ; attempt++) {
      const { error } = await supabase.rpc('fn_import_stage', { p_id: id, p_sheet: sheet, p_seq: seq, p_rows: rows });
      if (!error) return rows.length;
      // A raised refusal will not change; anything else may be the connection.
      if (error.code === 'P0001' || attempt === 4) throw new Error(`${importErrorMessage(error)} — ${NOTHING_SAVED}`);
      await wait(1000 * attempt);
    }
  }, onProgress, total);
}

/**
 * Commit, and find out what happened when no clear answer comes back: a full
 * load can outlast the gateway's 60 s while the database carries on. The cancel
 * call answers running, committed, or cancels for good — after which a commit
 * still on its way is refused too.
 */
async function commitImport(id: string, onWaiting: () => void): Promise<void> {
  const { data, error } = await supabase.rpc('fn_import_commit', { p_id: id });
  if (!error) {
    if (data?.ok) return;
    throw new Error(problemsMessage(data.problems));
  }
  if (error.code === 'P0001') throw new Error(`${importErrorMessage(error)} — ${NOTHING_SAVED}`);

  onWaiting();
  for (let attempt = 0; attempt < 100; attempt++) {
    const { data: state, error: lost } = await supabase.rpc('fn_import_cancel', { p_id: id });
    if (!lost && state.status === 'committed') return;
    if (!lost && state.status === 'cancelled') throw new Error(`${importErrorMessage(error)} — ${NOTHING_SAVED} กรุณาลองใหม่`);
    await wait(4000);
  }
  throw new UnknownOutcome('ติดต่อระบบไม่ได้ จึงไม่ทราบว่าบันทึกสำเร็จหรือไม่ — ถ้าไม่สำเร็จ Transactions และ Lot เดิมยังอยู่ครบ กรุณาตรวจสอบข้อมูลก่อนนำเข้าซ้ำ');
}

/**
 * Backfill warehouses master with any unknown codes referenced from
 * transactions or lots. NSL's history mentions branch warehouses
 * (BT-*, P8-*) that aren't always in the Warehouses sheet. Register
 * placeholders so the import doesn't crash; admin can rename in Settings.
 */
async function ensureWarehouses(
  codes: string[],
  onProgress: (step: string, detail: string, percent: number) => void,
  pct: number,
) {
  const unique = Array.from(new Set(codes.map(c => String(c).trim()).filter(Boolean)));
  if (unique.length === 0) return;

  const { data: existing, error: selErr } = await supabase
    .from('warehouses')
    .select('code')
    .eq('company_id', currentCompanyId())
    .in('code', unique);
  if (selErr) throw new Error(`[warehouses lookup] ${selErr.message}`);

  const known = new Set((existing ?? []).map((r: any) => String(r.code)));
  const missing = unique.filter(c => !known.has(c));
  if (missing.length === 0) return;

  console.warn(`[warehouses] backfilling ${missing.length} unknown codes:`, missing);
  onProgress('กำลังเพิ่ม warehouse ที่ขาด...', missing.join(', '), pct);

  // Guess a sensible whs_type from the suffix in the code (e.g. -RM01 → Raw Materials).
  const guessType = (code: string): string => {
    const suffix = code.toUpperCase();
    if (suffix.includes('-RM')) return 'Raw Materials';
    if (suffix.includes('-FG')) return 'Finished Goods';
    if (suffix.includes('-PD')) return 'Production';
    if (suffix.includes('-PK')) return 'Packaging';
    if (suffix.includes('-QC')) return 'Quality Control';
    if (suffix.includes('-CL')) return 'Claim Hold';
    if (suffix.includes('-CO')) return 'Claim Hold';
    if (suffix.includes('-WS')) return 'Waste';
    return 'General';
  };

  const rows = missing.map((code, idx) => ({
    code,
    whs_name:   `Unknown warehouse ${code}`,
    whs_type:   guessType(code),
    is_active:  true,
    sort_order: 1000 + idx,
  }));
  const { error: insErr } = await supabase
    .from('warehouses')
    .upsert(withCompany(rows), { onConflict: 'company_id,code' });
  if (insErr) throw new Error(`[warehouses backfill] ${insErr.message}`);
}

/**
 * Backfill items master with any unknown item_codes referenced from
 * transactions or lots. Items get minimal placeholder names (group_code
 * is required — defaults to 0 'Unknown' which the admin can fix later).
 */
async function ensureItems(
  codes: string[],
  onProgress: (step: string, detail: string, percent: number) => void,
  pct: number,
) {
  const unique = Array.from(new Set(codes.map(c => String(c).trim()).filter(Boolean)));
  if (unique.length === 0) return;

  // Items table can be large — query in chunks to avoid URL length limits.
  const known = new Set<string>();
  const QUERY_CHUNK = 500;
  for (let i = 0; i < unique.length; i += QUERY_CHUNK) {
    const slice = unique.slice(i, i + QUERY_CHUNK);
    const { data, error } = await supabase.from('items').select('item_code')
      .eq('company_id', currentCompanyId()).in('item_code', slice);
    if (error) throw new Error(`[items lookup] ${error.message}`);
    (data ?? []).forEach((r: any) => known.add(String(r.item_code)));
  }

  const missing = unique.filter(c => !known.has(c));
  if (missing.length === 0) return;

  console.warn(`[items] backfilling ${missing.length} unknown item_codes`);
  onProgress('กำลังเพิ่ม items ที่ขาด...', `${missing.length} codes`, pct);

  // Ensure an "Unknown" item_group exists so placeholders have a valid FK target.
  await supabase.from('item_groups')
    .upsert(
      withCompany([{ group_code: 0, group_name: 'FUNK-Unknown', description: 'Placeholder for items added at import time' }]),
      { onConflict: 'company_id,group_code' },
    );

  const rows = missing.map(code => ({
    item_code:   code,
    itemname:    `Unknown ${code}`,
    uom:         'KG',
    std_cost:    0,
    moving_avg:  0,
    group_code:  0,
    is_active:   true,
  }));
  // Insert in batches to stay under request limits
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from('items').upsert(withCompany(batch), { onConflict: 'company_id,item_code' });
    if (error) throw new Error(`[items backfill] ${error.message}`);
  }
}

export const executeComprehensiveImport = async (
  data: ParsedData,
  includeSheets: Record<SheetConfigKey, boolean>,
  txnMode: 'replace' | 'append',
  onProgress: (step: string, detail: string, percent: number) => void,
  /** Per-sheet status callback so the UI can render a live checklist.
   *  'importing' before a sheet starts, 'done' after it commits, 'error' if it
   *  was refused, 'unknown' if the answer was lost and could not be recovered. */
  onSheetStatus?: (key: SheetConfigKey, status: 'importing' | 'done' | 'error' | 'unknown') => void,
): Promise<{ success: boolean; error?: string; failedSheet?: SheetConfigKey }> => {
  // The database refuses these writes too (migration_v35 and v42). Stop before
  // the first one: a refusal halfway would leave the master sheets imported.
  if (!useAuthStore.getState().hasPermission(PERMISSIONS.ACTION_IMPORT_EXECUTE)) {
    return { success: false, error: ERROR_MESSAGES.E_FORBIDDEN };
  }

  // Sheets in flight, marked when something throws.
  let current: SheetConfigKey[] = [];
  let importId: string | null = null;
  try {
    currentCompanyId(); // throws when the user has no company
    const staged: Record<StagedSheet, any[]> = {
      inventory_transactions: includeSheets.inventory_transactions ? data.inventory_transactions : [],
      inventory_lots: includeSheets.inventory_lots ? data.inventory_lots : [],
    };
    let checked: ImportProblems = { total: 0, transactions: 0, lots: 0, unknown_types: [], rows: [] };
    const stagedKeys = STAGED.filter(k => staged[k].length > 0);

    // ── 1. Upload and check before the first write of any kind ──
    if (stagedKeys.length > 0) {
      current = stagedKeys;
      importId = await openImport(txnMode, staged);
      const id = importId;
      onProgress('กำลังส่งข้อมูลเข้าระบบ...', '', 5);
      await stageRows(id, staged, (d, t) => {
        onProgress('กำลังส่งข้อมูลเข้าระบบ...', `${formatNumber(d)} / ${formatNumber(t)} rows`, 5 + (d / t) * 40);
      });
      onProgress('กำลังตรวจสอบข้อมูลทั้งไฟล์...', 'ยังไม่มีข้อมูลใดถูกเปลี่ยน', 47);
      const { data: problems, error } = await supabase.rpc('fn_import_check', { p_id: id });
      if (error) throw new Error(`${importErrorMessage(error)} — ${NOTHING_SAVED}`);
      checked = problems;
      current = [];
    }
    // Rows the parser could not use are refused with the rest, in one list.
    const rejected = (data.rejected ?? []).filter(r => includeSheets[r.sheet]);
    if (checked.total + rejected.length > 0) {
      const bad = new Set<SheetConfigKey>(rejected.map(r => r.sheet));
      if (checked.transactions > 0) bad.add('inventory_transactions');
      if (checked.lots > 0) bad.add('inventory_lots');
      current = (Object.keys(SHEET_NAMES) as SheetConfigKey[]).filter(k => bad.has(k));
      throw new Error(problemsMessage({
        ...checked, total: checked.total + rejected.length,
        rows: [...rejected, ...checked.rows].slice(0, SHOWN_ROWS),
      }));
    }

    // ── 2. Master sheets, in STRICT FOREIGN KEY ORDER ──
    let pct = 50;
    const masters = (['warehouses', 'item_groups', 'items', 'stock_thresholds'] as const)
      .filter(k => includeSheets[k] && data[k].length > 0);
    const conflict = {
      warehouses: 'company_id,code', item_groups: 'company_id,group_code',
      items: 'company_id,item_code', stock_thresholds: 'company_id,item_code,warehouse',
    };
    const labels = {
      warehouses: 'Warehouses (คลังสินค้า)', item_groups: 'Item Groups (กลุ่มสินค้า)',
      items: 'Items (สินค้า)', stock_thresholds: 'Stock Thresholds (จุดสั่งซื้อ)',
    };
    for (const key of masters) {
      current = [key];
      onSheetStatus?.(key, 'importing');
      await batchUpsert(key, data[key], conflict[key], (d, t) => {
        onProgress(`กำลังอัปเดต ${labels[key]}...`, `${formatNumber(d)} / ${formatNumber(t)} rows`, pct + (d / t) * (30 / masters.length));
      });
      pct += 30 / masters.length;
      onSheetStatus?.(key, 'done');
      current = [];
    }

    // ── 3. Transactions and lots, all or nothing ──
    if (importId) {
      current = stagedKeys;
      stagedKeys.forEach(k => onSheetStatus?.(k, 'importing'));
      // Self-heal: SAP exports can carry warehouse / item_code values that
      // aren't in the master tables. Add placeholders so the commit finds them;
      // the admin can clean up names later in Settings.
      const rows = STAGED.flatMap(k => staged[k]);
      await ensureWarehouses(rows.map(r => r.warehouse), onProgress, 82);
      await ensureItems(rows.map(r => r.item_code), onProgress, 85);
      onProgress('กำลังบันทึก Transactions และ Lot...', 'สำเร็จทั้งหมดหรือไม่เปลี่ยนอะไรเลย', 90);
      await commitImport(importId, () =>
        onProgress('กำลังรอผลการบันทึก...', 'การเชื่อมต่อขาดช่วง ระบบอาจยังบันทึกอยู่ กรุณาอย่าปิดหน้านี้', 92));
      importId = null;
      stagedKeys.forEach(k => onSheetStatus?.(k, 'done'));
      current = [];
    }

    await supabase.from('system_config').upsert({ company_id: currentCompanyId(), key: 'last_sync_at', value: new Date().toISOString() }, { onConflict: 'company_id,key' });

    return { success: true };
  } catch (err: any) {
    const unknown = err instanceof UnknownOutcome;
    // Drop the staged rows; if this does not get through they expire.
    if (importId && !unknown) await supabase.rpc('fn_import_cancel', { p_id: importId });
    current.forEach(k => onSheetStatus?.(k, unknown ? 'unknown' : 'error'));
    return { success: false, error: err.message || String(err), failedSheet: current[0] };
  }
};

// ── 3. Template Generator ────────────────────────────────────────────────────
// Modern styled template (ExcelJS) — dynamically imported to keep main bundle slim
export const generateComprehensiveTemplate = async () => {
  const { buildBeautifulTemplate } = await import('./templateBuilder');
  await buildBeautifulTemplate();
};
