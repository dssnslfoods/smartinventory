import { fmtBaht, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { inputCls, inputStyle } from './fishUiShared';
import { qtyOk, type PickOption, type PickState, type PickTotals } from './allocationPicks';

// FR-4.2 / BR-07 — one list of CONFIRMED allocations with a tick box and the
// quantity to sell, shared by the create-SO page and the add-line dialog so
// both read the same way.

const O = th.fish.orders;

/**
 * The list itself. `heading` labels the group (the customer whose bookings
 * these are); `busy` locks every control while a write is in flight.
 */
export function AllocationPicker({ options, state, onChange, heading, busy }: {
  options:  PickOption[];
  state:    PickState;
  onChange: (next: PickState) => void;
  heading?: string;
  busy?:    boolean;
}) {
  const setPicked = (id: string, on: boolean) =>
    onChange({ ...state, picked: { ...state.picked, [id]: on } });
  const setQty = (id: string, text: string) =>
    onChange({ ...state, qty: { ...state.qty, [id]: text } });

  return (
    <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--border)' }}>
      {heading && (
        <p
          className="px-3 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide"
          style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-alt)' }}
        >
          {heading}
        </p>
      )}
      {options.map(o => {
        const { a } = o;
        const noPrice = a.approved_price_per_kg === null;
        const ok = qtyOk(o, state);
        // What this line leaves behind goes back to the pool (v48).
        const back = state.picked[a.id] && ok
          ? Math.round((o.free - Number((state.qty[a.id] ?? '').trim())) * 1000) / 1000
          : 0;
        return (
          <div key={a.id}>
            <label className={`flex items-center gap-3 px-3 py-2.5 text-sm ${noPrice ? 'opacity-50' : 'cursor-pointer hover:bg-[var(--bg-alt)]'}`}>
              <input
                type="checkbox"
                checked={!!state.picked[a.id]}
                disabled={noPrice || busy}
                onChange={e => setPicked(a.id, e.target.checked)}
                aria-label={a.allocation_no}
              />
              <span className="flex-1 min-w-0">
                <span className="block font-medium truncate" style={{ color: 'var(--text)' }}>{a.species} · {a.lot_no}</span>
                <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                  <span className="font-mono">{a.allocation_no}</span>
                  {' · '}{O.freeOf(fmtKg(o.free))}
                  {' · '}
                  <span style={{ color: noPrice ? '#dc2626' : undefined }}>
                    {noPrice ? O.noPrice : `${fmtBaht(a.approved_price_per_kg)} / ${th.fish.pool.unitKg}`}
                  </span>
                </span>
              </span>
              <input
                type="number"
                min={0}
                max={o.free}
                step="0.001"
                value={state.qty[a.id] ?? ''}
                disabled={noPrice || !state.picked[a.id] || busy}
                onChange={e => setQty(a.id, e.target.value)}
                aria-label={`${O.qty} ${a.allocation_no}`}
                className={`${inputCls} w-28 text-right tabular-nums`}
                style={{ ...inputStyle, borderColor: state.picked[a.id] && !ok ? '#dc2626' : undefined }}
              />
            </label>
            {back > 0 && (
              <p className="px-3 pb-2 -mt-1 text-[11px] text-amber-600 dark:text-amber-400">{O.autoRelease(fmtKg(back))}</p>
            )}
          </div>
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
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg border px-3 py-2.5 text-sm"
      style={{ backgroundColor: 'var(--bg-alt)', borderColor: 'var(--border)' }}
    >
      <span style={{ color: 'var(--text-muted)' }}>
        {O.pickCount(totals.lines.length)}
        {' · '}
        <span className="tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(totals.kg)} {th.fish.pool.unitKg}</span>
      </span>
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span style={{ color: 'var(--text-muted)' }}>
          {many ? O.avgPrice : O.price}{' '}
          <span className="tabular-nums font-medium" style={{ color: 'var(--text)' }}>
            {fmtBaht(totals.avg)}
          </span>
        </span>
        <span style={{ color: 'var(--text-muted)' }}>
          {O.sumAmount}{' '}
          <span className="tabular-nums font-semibold" style={{ color: 'var(--text)' }}>
            {fmtBaht(totals.amount)}
          </span>
        </span>
      </span>
    </div>
  );
}
