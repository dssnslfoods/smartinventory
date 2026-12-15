// Non-component helpers shared by the Fish MRP pages. Kept out of FishUi.tsx
// so that file exports components only (react-refresh).

// Brand colours come from the --fish-* tokens in index.css (light and dark).
/** Fill colour for buttons and selected chips; carries white text. */
export const ACCENT = 'var(--fish-accent)';
/** Accent for text, icons and borders on the page background. */
export const ACCENT_INK = 'var(--fish-accent-ink)';
/** Keyboard focus ring for every interactive Fish control. */
export const focusRing =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)] focus-visible:ring-offset-1';

export const inputCls =
  'w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-[var(--fish-ring)]';
export const inputStyle = {
  backgroundColor: 'var(--bg)',
  borderColor: 'var(--border)',
  color: 'var(--text)',
} as const;

/**
 * Open the browser's calendar when a date field is clicked anywhere, not only
 * on its small icon. Typing the date still works; a browser that refuses
 * showPicker (or lacks it) just keeps the focused field.
 */
export function openDatePicker(e: { currentTarget: HTMLInputElement }) {
  try { e.currentTarget.showPicker?.(); } catch { /* not allowed here: typing still works */ }
}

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
