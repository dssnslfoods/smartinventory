// ── Fish MRP display formats (SRS section 2 and 7) ───────────────────────────
//
// Weight: 3 decimals (kg). Money and price per kg: 2 decimals (baht).
// Dates: dd/MM/yyyy in Asia/Bangkok, whatever the browser's own zone is.

const TZ = 'Asia/Bangkok';

function fixed(value: number | null | undefined, decimals: number): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '–';
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number(value));
}

export const fmtKg   = (v: number | null | undefined) => fixed(v, 3);
export const fmtBaht = (v: number | null | undefined) => fixed(v, 2);

/** Signed weight, e.g. "+98.000" / "-10.000". */
export function fmtKgSigned(v: number): string {
  return (v > 0 ? '+' : '') + fmtKg(v);
}

function bangkokParts(d: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return { y: get('year'), m: get('month'), d: get('day'), hh: get('hour'), mm: get('minute') };
}

/**
 * dd/MM/yyyy. A bare 'YYYY-MM-DD' (a Postgres DATE) is shown as written: it
 * has no time zone, so it must not be shifted.
 */
export function fmtDate(value: string | null | undefined): string {
  if (!value) return '–';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const p = bangkokParts(new Date(value));
  return `${p.d}/${p.m}/${p.y}`;
}

/** dd/MM/yyyy HH:mm in Asia/Bangkok. */
export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '–';
  const p = bangkokParts(new Date(value));
  return `${p.d}/${p.m}/${p.y} ${p.hh}:${p.mm}`;
}

/** Today in Asia/Bangkok as 'YYYY-MM-DD', for date inputs. */
export function todayBangkok(now: Date = new Date()): string {
  const p = bangkokParts(now);
  return `${p.y}-${p.m}-${p.d}`;
}

/**
 * Calendar days in Asia/Bangkok from a timestamp's date to today's (never
 * negative): received yesterday is 1, whatever the hour. Same count as
 * rpt_pool_summary.age_days (v33), so the pool and the dashboard agree.
 */
export function daysSince(value: string | null | undefined, now: Date = new Date()): number | null {
  if (!value) return null;
  const day = (d: Date) => { const p = bangkokParts(d); return Date.UTC(+p.y, +p.m - 1, +p.d); };
  return Math.max(0, Math.round((day(now) - day(new Date(value))) / 86_400_000));
}

// ── CSV (FR-1.5) ─────────────────────────────────────────────────────────────

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
}

/** Download as UTF-8 with a BOM, so Excel opens Thai text correctly. */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filename}_${todayBangkok()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
