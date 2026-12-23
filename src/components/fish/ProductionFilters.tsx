import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { addDays, NO_FILTER, type FilterOption, type PickField, type ProductionFilter } from '@/lib/productionFilter';
import { fmtDate } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { DateField } from '@/components/fish/FishUi';
import { focusRing, inputCls, inputStyle } from '@/components/fish/fishUiShared';

// The detailed filter of /fish/production, shared by the cards and the
// summary: dates always in view, the pickers in a panel, and a chip for every
// filter in use so none works unseen.

const L = th.fish.productionFilter;
const muted = { color: 'var(--text-muted)' } as const;
const SEARCH_FROM = 8;   // a longer list gets its own search box
const PANEL: PickField[] = ['tier1', 'tier2', 'tier3', 'customer', 'site', 'fish', 'lot', 'stage'];

type Change = (patch: Partial<ProductionFilter>) => void;

const optionLabel = (field: PickField, value: string) =>
  field === 'stage' ? L.stages[value as keyof typeof L.stages] ?? value : value || L.unset;

function MultiPick({ label, field, options, picked, onChange }: {
  label: string; field: PickField; options: FilterOption[]; picked: string[]; onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const needle = q.trim().toLowerCase();
  const shown = options.filter(o => optionLabel(field, o.value).toLowerCase().includes(needle));
  const summary = picked.length === 0 ? L.any : picked.length === 1 ? optionLabel(field, picked[0]) : L.nPicked(picked.length);
  return (
    <div
      ref={root} className="relative min-w-0"
      onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); button.current?.focus(); } }}
      onBlur={e => { if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false); }}
    >
      <span className="mb-1 block text-xs font-medium" style={muted}>{label}</span>
      <button
        ref={button} type="button" aria-expanded={open} aria-controls={id} aria-label={`${label}: ${summary}`}
        onClick={() => { setQ(''); setOpen(o => !o); }}
        className={cn(inputCls, focusRing, 'flex items-center justify-between gap-2 text-left', picked.length > 0 && 'font-medium')}
        style={picked.length > 0 ? { ...inputStyle, borderColor: 'var(--fish-accent)' } : inputStyle}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown size={15} className="shrink-0" style={muted} aria-hidden />
      </button>
      {open && (
        <div
          id={id} role="group" aria-label={label}
          className="absolute inset-x-0 top-full z-30 mt-1 rounded-lg border shadow-lg"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          {options.length > SEARCH_FROM && (
            <div className="p-2 pb-0">
              <input value={q} onChange={e => setQ(e.target.value)} placeholder={L.findIn(label)} aria-label={L.findIn(label)}
                className={inputCls} style={inputStyle} autoFocus />
            </div>
          )}
          <div className="max-h-64 overflow-y-auto p-1">
            {shown.length === 0 && <p className="px-2 py-3 text-sm" style={muted}>{L.noOption}</p>}
            {shown.map(o => (
              <label key={o.value} className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-2 text-sm hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text)' }}>
                <input
                  type="checkbox" checked={picked.includes(o.value)}
                  onChange={e => onChange(e.target.checked ? [...picked, o.value] : picked.filter(v => v !== o.value))}
                  aria-label={optionLabel(field, o.value)}
                  className={cn('mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-[var(--fish-accent)]', focusRing)}
                />
                <span className="min-w-0 flex-1 leading-snug">{optionLabel(field, o.value)}</span>
                <span className="tabular-nums text-xs leading-5" style={muted}>{o.count}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Delivery dates with shortcuts; always in view. */
export function ProductionDateFilter({ filter: f, today, onChange }: { filter: ProductionFilter; today: string; onChange: Change }) {
  const tomorrow = addDays(today, 1);
  const quick = [
    { label: L.today, from: today, to: today },
    { label: L.tomorrow, from: tomorrow, to: tomorrow },
    { label: L.week, from: today, to: addDays(today, 6) },
  ];
  const pill = (on: boolean) => cn(
    'rounded-lg border px-3 py-2 text-sm whitespace-nowrap transition-colors duration-150 ease-out', focusRing,
    on ? 'border-[var(--fish-accent)] bg-fish-soft font-medium text-fish-ink' : 'hover:bg-[var(--bg-alt)]');
  const pillStyle = (on: boolean) => (on ? undefined : { borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)', color: 'var(--text)' });
  return (
    <div className="flex flex-wrap items-end gap-2.5">
      <div className="grid w-full grid-cols-2 gap-2.5 sm:w-80">
        <DateField label={th.fish.productionSummary.from} value={f.from} onChange={from => onChange({ from })} />
        <DateField label={th.fish.productionSummary.to} value={f.to} onChange={to => onChange({ to })} />
      </div>
      <div role="group" aria-label={L.quick} className="flex flex-wrap gap-1.5">
        {quick.map(d => {
          const on = f.from === d.from && f.to === d.to;
          return (
            <button key={d.label} type="button" aria-pressed={on} className={pill(on)} style={pillStyle(on)}
              onClick={() => onChange(on ? { from: '', to: '' } : { from: d.from, to: d.to })}>{d.label}</button>
          );
        })}
        <button type="button" aria-pressed={f.late} className={pill(f.late)} style={pillStyle(f.late)}
          onClick={() => onChange({ late: !f.late })}>{L.late}</button>
      </div>
      {f.from && f.to && f.from > f.to && <p className="w-full text-xs font-semibold text-fish-danger-ink" role="status">{L.badDates}</p>}
    </div>
  );
}

/** The pickers. The price limits show only where prices do (the summary). */
export function ProductionFilterPanel({ filter: f, options, withPrice, onChange }: {
  filter: ProductionFilter; options: Record<PickField, FilterOption[]>; withPrice: boolean; onChange: Change;
}) {
  return (
    <section aria-label={L.panel} className="grid grid-cols-1 gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
      {PANEL.map(k => (
        <MultiPick key={k} label={L.fields[k]} field={k} options={options[k]} picked={f[k]} onChange={next => onChange({ [k]: next })} />
      ))}
      {withPrice && (
        <fieldset className="min-w-0">
          <legend className="mb-1 text-xs font-medium" style={muted}>{L.price}</legend>
          <div className="flex items-center gap-2">
            <input inputMode="decimal" value={f.priceMin} onChange={e => onChange({ priceMin: e.target.value })} placeholder={L.min} aria-label={`${L.price} ${L.min}`} className={`${inputCls} text-right`} style={inputStyle} />
            <span style={muted} aria-hidden>–</span>
            <input inputMode="decimal" value={f.priceMax} onChange={e => onChange({ priceMax: e.target.value })} placeholder={L.max} aria-label={`${L.price} ${L.max}`} className={`${inputCls} text-right`} style={inputStyle} />
          </div>
        </fieldset>
      )}
    </section>
  );
}

/** What is filtered now, each with its own way out, and how much is left. */
export function ProductionFilterChips({ filter: f, withPrice, shown, total, onChange }: {
  filter: ProductionFilter; withPrice: boolean; shown: number; total: number; onChange: Change;
}) {
  const chips: { key: string; text: string; clear: Partial<ProductionFilter> }[] = [];
  if (f.from || f.to) {
    chips.push({ key: 'date', text: `${L.date}: ${f.from === f.to ? fmtDate(f.from) : `${f.from ? fmtDate(f.from) : '…'} – ${f.to ? fmtDate(f.to) : '…'}`}`, clear: { from: '', to: '' } });
  }
  if (f.late) chips.push({ key: 'late', text: L.late, clear: { late: false } });
  for (const k of PANEL) {
    if (f[k].length > 0) chips.push({ key: k, text: `${L.fields[k]}: ${f[k].map(v => optionLabel(k, v)).join(', ')}`, clear: { [k]: [] } });
  }
  if (withPrice && (f.priceMin.trim() || f.priceMax.trim())) {
    chips.push({ key: 'price', text: `${L.price}: ${f.priceMin.trim() || '…'} – ${f.priceMax.trim() || '…'}`, clear: { priceMin: '', priceMax: '' } });
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <p className="tabular-nums" style={muted} aria-live="polite">{L.found(shown, total)}</p>
      {chips.map(c => (
        <span key={c.key} className="inline-flex max-w-full items-center gap-1 rounded-full bg-fish-soft py-1 pl-3 pr-1 text-xs font-medium text-fish-ink">
          <span className="truncate sm:max-w-80" title={c.text}>{c.text}</span>
          <button type="button" onClick={() => onChange(c.clear)} aria-label={L.remove(c.text)} className={cn('rounded-full p-1 hover:bg-[var(--bg-card)]', focusRing)}><X size={13} aria-hidden /></button>
        </span>
      ))}
      {(chips.length > 0 || f.q.trim() !== '') && (
        <button type="button" onClick={() => onChange({ ...NO_FILTER, status: f.status })} className={cn('rounded px-1.5 py-1 text-xs font-semibold text-fish-ink underline-offset-2 hover:underline', focusRing)}>
          {th.fish.ui.clearFilters}
        </button>
      )}
    </div>
  );
}
