// v52 — a sales order's processing split: any number of methods, each with a
// kg, together no more than the order sells (every line, every lot). Kept out
// of the component file so fast refresh still works there. Quantities are
// held as typed text and compared in grams, the same as allocationPicks.

export type SplitRow = { key: string; method_id: string; qty: string };
export type SplitItem = { method_id: string; qty_kg: number };
export type SplitRowError = 'method' | 'qty' | 'dup';

export type SplitCheck = {
  /** What fn_set_so_processing receives: the filled-in rows, in order. */
  items:       SplitItem[];
  totalKg:     number;
  /** Ordered kg not split — "not specified"; 0 when over. */
  remainingKg: number;
  /** How far the split goes past the order, 0 when it fits. */
  overKg:      number;
  rowErrors:   Record<string, SplitRowError>;
  ok:          boolean;
};

let seq = 0;
/** A fresh, empty row. The key only has to be unique within the editor. */
export function newSplitRow(method_id = '', qty = ''): SplitRow {
  seq += 1;
  return { key: `r${seq}`, method_id, qty };
}

/** Rows for a split that is already saved, in the order given. */
export function rowsFromSaved(saved: { method_id: string; qty_kg: number }[]): SplitRow[] {
  return saved.map(s => newSplitRow(s.method_id, String(s.qty_kg)));
}

const grams = (kg: number) => Math.round(kg * 1000);

/**
 * Check the rows against the order's kg. A row left wholly blank is ignored,
 * so the editor can keep an empty row open without blocking the form.
 */
export function checkSplit(rows: SplitRow[], capKg: number): SplitCheck {
  const items: SplitItem[] = [];
  const rowErrors: Record<string, SplitRowError> = {};
  const seen = new Set<string>();
  let totalG = 0;

  for (const r of rows) {
    const text = r.qty.trim();
    if (!r.method_id && !text) continue;
    if (!r.method_id) { rowErrors[r.key] = 'method'; continue; }
    if (seen.has(r.method_id)) { rowErrors[r.key] = 'dup'; continue; }
    seen.add(r.method_id);
    if (!/^\d+(\.\d{1,3})?$/.test(text) || grams(Number(text)) <= 0) { rowErrors[r.key] = 'qty'; continue; }
    const g = grams(Number(text));
    totalG += g;
    items.push({ method_id: r.method_id, qty_kg: g / 1000 });
  }

  const capG = grams(capKg);
  const overG = Math.max(0, totalG - capG);
  return {
    items,
    totalKg:     totalG / 1000,
    remainingKg: Math.max(0, capG - totalG) / 1000,
    overKg:      overG / 1000,
    rowErrors,
    ok:          Object.keys(rowErrors).length === 0 && overG === 0,
  };
}
