// Non-component helpers shared by the Fish MRP pages. Kept out of FishUi.tsx
// so that file exports components only (react-refresh).

export const ACCENT = '#0891b2';

export const inputCls =
  'w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-cyan-500/30';
export const inputStyle = {
  backgroundColor: 'var(--bg)',
  borderColor: 'var(--border)',
  color: 'var(--text)',
} as const;

export type SortDir = 'asc' | 'desc';

/** Generic comparator for the sortable tables. Nulls sort last either way. */
export function compareBy<T>(get: (r: T) => string | number | null | undefined, dir: SortDir) {
  return (a: T, b: T) => {
    const va = get(a);
    const vb = get(b);
    if (va === null || va === undefined) return vb === null || vb === undefined ? 0 : 1;
    if (vb === null || vb === undefined) return -1;
    const c = typeof va === 'number' && typeof vb === 'number'
      ? va - vb
      : String(va).localeCompare(String(vb), 'th');
    return dir === 'asc' ? c : -c;
  };
}
