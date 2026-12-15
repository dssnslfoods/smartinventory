import { errorMessage } from '@/lib/errors';
import { fmtDate } from '@/lib/fishFormat';
import type { DateRange, RangePreset } from '@/lib/fishReport';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { focusRing, inputCls, openDatePicker } from './fishUiShared';
import { EmptyState, TableSkeleton } from './FishUi';
import { fieldStyle, ink, muted } from './dashboardStyles';

// Building blocks shared by the v1 and v2 executive dashboards.

const PRESETS: RangePreset[] = ['day', 'week', 'month', 'custom'];

export function RangePicker({ preset, range, onPreset, onRange }: {
  preset: RangePreset; range: DateRange; onPreset: (p: RangePreset) => void; onRange: (r: DateRange) => void;
}) {
  const B = th.fish.dashboard;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-lg border p-0.5" style={fieldStyle}>
        {PRESETS.map(p => (
          <button key={p} onClick={() => onPreset(p)} aria-pressed={preset === p}
            className={cn('px-3 py-1.5 rounded-md text-sm transition-colors duration-150 ease-out', preset === p ? 'bg-fish-accent text-white font-medium' : 'hover:bg-[var(--bg-alt)]', focusRing)}
            style={preset === p ? undefined : ink}>{B.presets[p]}</button>
        ))}
      </div>
      {preset === 'custom' ? (
        <span className="flex items-center gap-1.5">
          <input type="date" onClick={openDatePicker} aria-label={B.from} value={range.from} onChange={e => onRange({ ...range, from: e.target.value })} className={inputCls} style={fieldStyle} />
          <span style={muted}>–</span>
          <input type="date" onClick={openDatePicker} aria-label={B.to} value={range.to} onChange={e => onRange({ ...range, to: e.target.value })} className={inputCls} style={fieldStyle} />
        </span>
      ) : <span className="text-sm tabular-nums" style={muted}>{fmtDate(range.from)} – {fmtDate(range.to)}</span>}
    </div>
  );
}

export function Section({ title, hint, right, loading, error, children }: {
  title: string; hint?: string; right?: React.ReactNode; loading: boolean; error: unknown; children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border p-4 space-y-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={title}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="font-semibold" style={ink}>{title}</h2>{hint && <p className="text-xs" style={muted}>{hint}</p>}</div>
        {right}
      </div>
      {error ? <p className="text-sm text-red-500">{errorMessage(error)}</p>
        : loading ? <TableSkeleton rows={3} />
        : children}
    </section>
  );
}

/** `className` places the tile in a bento grid; `big` is the lead figure. */
export function Tile({ label, value, sub, big, className }: {
  label: string; value: string; sub?: string; big?: boolean; className?: string;
}) {
  return (
    <div
      className={cn('rounded-lg px-4 py-3 bg-fish-sunken', big && 'flex flex-col justify-center px-5 py-5', className)}
    >
      <span className={cn('block', big ? 'text-sm' : 'text-xs')} style={muted}>{label}</span>
      <span className={cn('block font-bold tabular-nums whitespace-nowrap', big ? 'text-3xl mt-1' : 'text-xl')} style={ink}>{value}</span>
      {sub && <span className="block text-xs" style={muted}>{sub}</span>}
    </div>
  );
}

export const TH = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <th className={cn('px-3 py-2 text-xs font-semibold whitespace-nowrap', right ? 'text-right' : 'text-left')} style={muted}>{children}</th>
);
export const TD = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <td className={cn('px-3 py-2', right && 'text-right tabular-nums whitespace-nowrap')} style={ink}>{children}</td>
);
export const Empty = ({ text }: { text: string }) => <EmptyState compact title={text} />;
