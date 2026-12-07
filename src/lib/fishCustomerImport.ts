// SmartFishFlow v2 (FR2-0.3) — turn the rows of a customer .xlsx into the
// payload of fn2_import_customers, with the problems of each row in Thai for
// the preview. The server checks everything again and saves all or nothing;
// this only lets the admin see and fix the file before sending it.

import { th } from '@/i18n/th';

export interface ImportCustomerRow {
  sap_code:     string;
  name:         string;
  address:      string;
  contact_name: string;
  phone:        string;
  lat:          string;
  lng:          string;
}

export type ImportField = keyof ImportCustomerRow;

export interface ParsedImportRow {
  /** Row number in the sheet, 1-based, header included. */
  line:   number;
  data:   ImportCustomerRow;
  action: 'insert' | 'update' | null;
  errors: string[];
}

export interface ParsedImport {
  /** Required columns the header row lacks; when non-empty, rows is empty. */
  missing: ImportField[];
  rows:    ParsedImportRow[];
}

/** An existing customer, as far as the preview needs it. */
export interface ExistingCustomer {
  code:     string;
  sap_code: string | null;
}

const T = th.fish.customerImport;

export const IMPORT_MAX_ROWS = 5000;

/** The header the template writes for each field, in column order. */
export const TEMPLATE_HEADERS: Record<ImportField, string> = {
  sap_code:     'รหัส SAP',
  name:         'ชื่อลูกค้า',
  address:      'ที่อยู่',
  contact_name: 'ผู้ติดต่อ',
  phone:        'เบอร์โทร',
  lat:          'ละติจูด',
  lng:          'ลองจิจูด',
};

// Headers are matched after lower-casing and dropping spaces, dots and
// underscores, so "SAP Code", "sap_code" and "รหัส SAP" all work.
const ALIASES: Record<ImportField, string[]> = {
  sap_code:     ['sapcode', 'sap', 'รหัสsap', 'รหัสลูกค้าsap', 'customercode'],
  name:         ['name', 'customername', 'ชื่อ', 'ชื่อลูกค้า'],
  address:      ['address', 'ที่อยู่', 'ที่อยู่จัดส่ง'],
  contact_name: ['contact', 'contactname', 'ผู้ติดต่อ', 'ชื่อผู้ติดต่อ'],
  phone:        ['phone', 'tel', 'telephone', 'โทร', 'เบอร์โทร', 'โทรศัพท์', 'เบอร์โทรศัพท์'],
  lat:          ['lat', 'latitude', 'ละติจูด'],
  lng:          ['lng', 'lon', 'long', 'longitude', 'ลองจิจูด'],
};

const REQUIRED: ImportField[] = ['sap_code', 'name'];
const FIELDS = Object.keys(ALIASES) as ImportField[];
const NUMBER_RE = /^-?\d+(\.\d+)?$/;

function normHeader(v: unknown): string {
  return String(v ?? '').toLowerCase().replace(/[\s._]/g, '');
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

/**
 * Parse the sheet as an array of rows (the first row is the header), e.g.
 * XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).
 */
export function parseCustomerSheet(sheet: unknown[][], existing: ExistingCustomer[] = []): ParsedImport {
  const header = (sheet[0] ?? []).map(normHeader);
  const col = {} as Record<ImportField, number>;
  for (const f of FIELDS) col[f] = header.findIndex(h => ALIASES[f].includes(h));
  const missing = REQUIRED.filter(f => col[f] < 0);
  if (missing.length > 0) return { missing, rows: [] };

  const bySap  = new Map(existing.filter(c => c.sap_code).map(c => [c.sap_code as string, c]));
  const byCode = new Map(existing.map(c => [c.code, c]));
  const seen   = new Set<string>();
  const rows: ParsedImportRow[] = [];

  sheet.slice(1).forEach((cells, i) => {
    const data = {} as ImportCustomerRow;
    for (const f of FIELDS) data[f] = col[f] >= 0 ? cellText(cells?.[col[f]]) : '';
    if (FIELDS.every(f => data[f] === '')) return;   // blank line

    const errors: string[] = [];
    if (!data.sap_code) errors.push(T.errSap);
    else if (data.sap_code.length > 50) errors.push(T.errSapLong);
    else if (seen.has(data.sap_code)) errors.push(T.errSapRepeated);
    if (data.sap_code) seen.add(data.sap_code);
    if (!data.name) errors.push(T.errName);

    if ((data.lat === '') !== (data.lng === '')) {
      errors.push(T.errPointHalf);
    } else if (data.lat !== '') {
      const lat = Number(data.lat);
      const lng = Number(data.lng);
      if (!NUMBER_RE.test(data.lat) || !NUMBER_RE.test(data.lng)) errors.push(T.errPointNumber);
      else if (lat < -90 || lat > 90 || lng < -180 || lng > 180) errors.push(T.errPointRange);
    }

    // Mirrors the server's match: SAP code, then a v1 customer coded the same
    // with no SAP code yet; a code held under another SAP code is refused.
    let action: ParsedImportRow['action'] = null;
    if (data.sap_code) {
      const sameCode = byCode.get(data.sap_code);
      if (bySap.has(data.sap_code)) action = 'update';
      else if (sameCode && !sameCode.sap_code) action = 'update';
      else if (sameCode) errors.push(T.errCodeTaken);
      else action = 'insert';
    }

    rows.push({ line: i + 2, data, action: errors.length ? null : action, errors });
  });

  return { missing, rows };
}

/** The payload for fn2_import_customers; numbers stay text, blanks stay blank. */
export function importPayload(rows: ParsedImportRow[]): ImportCustomerRow[] {
  return rows.map(r => r.data);
}

/** First row of the downloadable template. */
export function templateSheet(): string[][] {
  return [FIELDS.map(f => TEMPLATE_HEADERS[f])];
}
