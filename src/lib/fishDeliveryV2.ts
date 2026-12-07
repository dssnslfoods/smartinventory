// Flow v2, R7 (migration_v62) — small rules the delivery pages share.

/** Boxes on one delivery: a whole number 1–999 (the database checks it too). */
export function parseBoxes(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 999 ? n : null;
}

/** A stop number: blank for none, else a whole number above zero; undefined when invalid. */
export function parseStop(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n > 0 ? n : undefined;
}

/** Rows grouped by a date key, dates ascending, each group in its given order. */
export function groupByDate<T>(rows: readonly T[], date: (r: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = date(r);
    const g = m.get(k);
    if (g) g.push(r); else m.set(k, [r]);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}
