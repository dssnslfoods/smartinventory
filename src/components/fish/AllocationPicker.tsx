import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { fmtBaht, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { ACCENT } from './fishUiShared';
import type { ProcessingMethod } from '@/hooks/useFishQuery';
import { qtyOk, type PickOption, type PickState, type PickTotals } from './allocationPicks';

// FR-4.2 / BR-07 — one list of CONFIRMED allocations with a tick box and the
// quantity to sell, shared by the create-SO page and the add-line dialog so
// both read the same way.

const O = th.fish.orders;
const KG = th.fish.pool.unitKg;

/**
 * The list itself. `heading` labels the group (the customer whose bookings
 * these are); `busy` locks every control while a write is in flight.
 */
export function AllocationPicker({ options, state, onChange, heading, busy, methods }: {
  options:  PickOption[];
  state:    PickState;
  onChange: (next: PickState) => void;
  heading?: string;
  busy?:    boolean;
  /** v51 — active processing methods; when given, a ticked line picks one. */
  methods?: ProcessingMethod[];
}) {
  const setPicked = (id: string, on: boolean) =>
    onChange({ ...state, picked: { ...state.picked, [id]: on } });
  const setQty = (id: string, text: string) =>
    onChange({ ...state, qty: { ...state.qty, [id]: text } });
  const setProc = (id: string, methodId: string) =>
    onChange({ ...state, proc: { ...state.proc, [id]: methodId } });

  return (
    <div className="space-y-2">
      {heading && (
        <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {heading}
        </p>
      )}
      {options.map(o => {
        const { a } = o;
        const noPrice = a.approved_price_per_kg === null;
        const on = !!state.picked[a.id];
        const ok = qtyOk(o, state);
        const bad = on && !ok;
        // What this line leaves behind goes back to the pool (v48).
        const back = on && ok
          ? Math.round((o.free - Number((state.qty[a.id] ?? '').trim())) * 1000) / 1000
          : 0;
        return (
          <label
            key={a.id}
            className={`block rounded-xl border px-3.5 py-3 transition-colors ${
              noPrice ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
            } ${!on && !noPrice ? 'hover:bg-[var(--bg-alt)]' : ''}`}
            style={{
              borderColor: bad ? '#dc2626' : on ? ACCENT : 'var(--border)',
              backgroundColor: on ? 'rgba(8,145,178,0.06)' : undefined,
              boxShadow: on ? `0 0 0 1px ${bad ? '#dc2626' : ACCENT}` : undefined,
            }}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
              {/* Custom box over the real checkbox, so the label still toggles it. */}
              <span className="relative inline-flex shrink-0">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={noPrice || busy}
                  onChange={e => setPicked(a.id, e.target.checked)}
                  aria-label={a.allocation_no}
                  className="peer absolute inset-0 h-5 w-5 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                />
                <span
                  aria-hidden
                  className="flex h-5 w-5 items-center justify-center rounded-md border-2 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-cyan-500/40"
                  style={{
                    borderColor: on ? ACCENT : 'var(--border)',
                    backgroundColor: on ? ACCENT : 'var(--bg)',
                  }}
                >
                  {on && <Check size={13} strokeWidth={3} className="text-white" />}
                </span>
              </span>

              <span className="flex-1 min-w-[10rem]">
                <span className="block text-sm font-semibold truncate" style={{ color: 'var(--text)' }}>
                  {a.species} · {a.lot_no}
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[11px]"
                    style={{ backgroundColor: 'var(--bg-alt)' }}
                  >
                    {a.allocation_no}
                  </span>
                  <span className="tabular-nums">{O.freeOf(fmtKg(o.free))}</span>
                  <span aria-hidden>·</span>
                  <span className="tabular-nums" style={{ color: noPrice ? '#dc2626' : undefined }}>
                    {noPrice ? O.noPrice : `${fmtBaht(a.approved_price_per_kg)} / ${KG}`}
                  </span>
                </span>
              </span>

              <span className="relative w-36 shrink-0 ml-auto">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={o.free}
                  step="0.001"
                  value={state.qty[a.id] ?? ''}
                  disabled={noPrice || !on || busy}
                  onChange={e => setQty(a.id, e.target.value)}
                  aria-label={`${O.qty} ${a.allocation_no}`}
                  aria-invalid={bad || undefined}
                  className="w-full rounded-lg border py-2 pl-3 pr-10 text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none text-sm font-medium tabular-nums outline-none focus:ring-2 focus:ring-cyan-500/30 disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--bg)',
                    borderColor: bad ? '#dc2626' : 'var(--border)',
                    color: 'var(--text)',
                  }}
                />
                <span
                  className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {KG}
                </span>
              </span>
            </div>
            {on && methods && methods.length > 0 && (
              // Clicks here must not reach the card's <label>, or picking a
              // method would untick the line.
              <span className="mt-2.5 flex flex-wrap items-center gap-2 pl-8" onClick={e => e.stopPropagation()}>
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.processing}</span>
                <select
                  value={state.proc?.[a.id] ?? ''}
                  disabled={busy}
                  onChange={e => setProc(a.id, e.target.value)}
                  aria-label={`${O.processing} ${a.allocation_no}`}
                  className="min-w-[12rem] flex-1 sm:flex-none rounded-lg border px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-cyan-500/30"
                  style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
                >
                  <option value="">{O.processingNone}</option>
                  {methods.map(m => <option key={m.id} value={m.id}>{m.name_th}</option>)}
                </select>
              </span>
            )}
            {back > 0 && (
              <p className="mt-2 pl-8 text-[11px] text-amber-600 dark:text-amber-400">{O.autoRelease(fmtKg(back))}</p>
            )}
          </label>
        );
      })}
    </div>
  );
}

/**
 * Totals under the list. The average is what the whole pick sells for per kg
 * across the lots — the number the user asks for when the order draws on more
 * than one lot at different approved prices.
 */
export function PickSummary({ totals }: { totals: PickTotals }) {
  if (totals.lines.length === 0) return null;
  const many = totals.lines.length > 1;
  return (
    <div className="rounded-xl border px-4 py-3" style={{ backgroundColor: 'var(--bg-alt)', borderColor: 'var(--border)' }}>
      <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.pickCount(totals.lines.length)}</p>
      <dl className="mt-2 grid grid-cols-3 gap-3">
        <Stat label={O.sumKg}>
          {fmtKg(totals.kg)} <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>{KG}</span>
        </Stat>
        <Stat label={many ? O.avgPrice : O.price}>{fmtBaht(totals.avg)}</Stat>
        <Stat label={O.sumAmount} strong>{fmtBaht(totals.amount)}</Stat>
      </dl>
    </div>
  );
}

function Stat({ label, strong, children }: { label: string; strong?: boolean; children: ReactNode }) {
  return (
    <div className={strong ? 'text-right' : undefined}>
      <dt className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{label}</dt>
      <dd
        className={`tabular-nums ${strong ? 'text-lg font-bold' : 'text-base font-semibold'}`}
        style={{ color: strong ? ACCENT : 'var(--text)' }}
      >
        {children}
      </dd>
    </div>
  );
}
