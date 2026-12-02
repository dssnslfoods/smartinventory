import { Plus, Scissors, Trash2 } from 'lucide-react';
import type { ProcessingMethod } from '@/hooks/useFishQuery';
import { fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { checkSplit, newSplitRow, type SplitRow } from './processingSplit';

// v52 — edit a sales order's processing split: rows of method + kg, a running
// total against what the order sells, and what is left unspecified. The
// server (fn_set_so_processing) checks the same rules again.

const O = th.fish.orders;
const KG = th.fish.pool.unitKg;
const ACCENT = '#0891b2';

export function ProcessingSplitEditor({ methods, names, rows, onChange, capKg, disabled }: {
  /** Active methods to offer. */
  methods:  ProcessingMethod[];
  /** Every method's name by id, so a method switched off since still shows. */
  names:    Map<string, string>;
  rows:     SplitRow[];
  onChange: (rows: SplitRow[]) => void;
  /** What the order sells, every line and lot together. */
  capKg:    number;
  disabled?: boolean;
}) {
  const check = checkSplit(rows, capKg);
  const set = (key: string, patch: Partial<SplitRow>) =>
    onChange(rows.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const used = new Set(rows.map(r => r.method_id).filter(Boolean));

  return (
    <div className="space-y-2" role="group" aria-label={O.splitTitle}>
      {rows.map((r, i) => {
        const err = check.rowErrors[r.key];
        const offered = methods.filter(m => m.id === r.method_id || !used.has(m.id));
        const inactive = r.method_id && !methods.some(m => m.id === r.method_id);
        return (
          <div key={r.key}>
            <div className="flex items-center gap-2">
              <select
                value={r.method_id}
                disabled={disabled}
                onChange={e => set(r.key, { method_id: e.target.value })}
                aria-label={`${O.splitTitle} ${i + 1}`}
                className="min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-sm outline-none focus:ring-2 focus:ring-cyan-500/30"
                style={{ backgroundColor: 'var(--bg)', borderColor: err === 'method' || err === 'dup' ? '#ef4444' : 'var(--border)', color: 'var(--text)' }}
              >
                <option value="">{O.splitPick}</option>
                {inactive && <option value={r.method_id}>{names.get(r.method_id) ?? '–'}</option>}
                {offered.map(m => <option key={m.id} value={m.id}>{m.name_th}</option>)}
              </select>
              <div className="relative w-32 shrink-0">
                <input
                  type="text"
                  inputMode="decimal"
                  value={r.qty}
                  disabled={disabled}
                  onChange={e => set(r.key, { qty: e.target.value })}
                  aria-label={`${O.splitKg} ${i + 1}`}
                  className="w-full rounded-lg border py-2 pl-2.5 pr-9 text-right text-sm tabular-nums outline-none focus:ring-2 focus:ring-cyan-500/30"
                  style={{ backgroundColor: 'var(--bg)', borderColor: err === 'qty' ? '#ef4444' : 'var(--border)', color: 'var(--text)' }}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs" style={{ color: 'var(--text-muted)' }}>{KG}</span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(rows.filter(x => x.key !== r.key))}
                className="shrink-0 rounded-md p-2 text-red-500 hover:bg-[var(--bg-alt)] disabled:opacity-40"
                title={O.splitRemove}
                aria-label={`${O.splitRemove} ${i + 1}`}
              >
                <Trash2 size={14} />
              </button>
            </div>
            {err && (
              <p className="mt-1 text-[11px] text-red-500">
                {err === 'method' ? O.splitNeedMethod : err === 'dup' ? O.splitDup : O.splitQtyBad}
              </p>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <button
          type="button"
          disabled={disabled || used.size >= methods.length}
          onClick={() => onChange([...rows, newSplitRow()])}
          className="inline-flex items-center gap-1 text-xs font-medium hover:underline disabled:opacity-40 disabled:no-underline"
          style={{ color: ACCENT }}
        >
          <Plus size={13} />{O.splitAdd}
        </button>
        <SplitTotals totalKg={check.totalKg} capKg={capKg} remainingKg={check.remainingKg} overKg={check.overKg} />
      </div>
    </div>
  );
}

export function SplitTotals({ totalKg, capKg, remainingKg, overKg }: {
  totalKg: number; capKg: number; remainingKg: number; overKg: number;
}) {
  return (
    <p className="text-xs tabular-nums" role="status">
      <span style={{ color: 'var(--text)' }}>{O.splitTotal(fmtKg(totalKg), fmtKg(capKg))}</span>
      {overKg > 0 ? (
        <span className="ml-2 font-medium text-red-500">{O.splitOver(fmtKg(overKg))}</span>
      ) : remainingKg > 0 ? (
        <span className="ml-2 font-medium text-amber-700 [.dark_&]:text-amber-400">{O.splitRest(fmtKg(remainingKg))}</span>
      ) : null}
    </p>
  );
}

/** A saved split, read only: one pill per method, plus what is unspecified. */
export function SplitList({ items, capKg }: {
  items: { method_id: string; name: string; qty_kg: number }[];
  capKg: number;
}) {
  if (items.length === 0) {
    return <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.splitEmpty}</p>;
  }
  const total = items.reduce((n, x) => n + Math.round(x.qty_kg * 1000), 0) / 1000;
  const capG = Math.round(capKg * 1000);
  const totalG = Math.round(total * 1000);
  return (
    <div className="space-y-2">
      <ul className="flex flex-wrap gap-2" aria-label={O.splitTitle}>
        {items.map(x => (
          <li
            key={x.method_id}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm bg-cyan-50 text-cyan-900 [.dark_&]:bg-cyan-900/40 [.dark_&]:text-cyan-100"
          >
            <Scissors size={12} aria-hidden />
            {x.name}
            <span className="font-semibold tabular-nums">{fmtKg(x.qty_kg)} {KG}</span>
          </li>
        ))}
      </ul>
      <SplitTotals
        totalKg={total}
        capKg={capKg}
        remainingKg={Math.max(0, capG - totalG) / 1000}
        overKg={Math.max(0, totalG - capG) / 1000}
      />
    </div>
  );
}
