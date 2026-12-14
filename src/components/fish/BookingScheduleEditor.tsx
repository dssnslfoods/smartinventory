import { Plus, Trash2 } from 'lucide-react';
import { th } from '@/i18n/th';
import type { CustomerSite } from '@/hooks/useFishMasterV2';
import { plannedPcs, type ScheduleDraft } from '@/lib/fishBookingDraft';
import { inputCls, inputStyle, openDatePicker } from './fishUiShared';

// The delivery plan of one booking line (BR2-06): rows of date × site ×
// pieces. Used by the new-booking form and by the re-plan dialog.

const B = th.fish.bookings;

export function BookingScheduleEditor({
  rows,
  onChange,
  sites,
  today,
  want,
}: {
  rows: ScheduleDraft[];
  onChange: (rows: ScheduleDraft[]) => void;
  sites: CustomerSite[];
  today: string;
  /** the pieces the plan should add up to; shown as "planned x/y" */
  want: number | null;
}) {
  const set = (i: number, patch: Partial<ScheduleDraft>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const got = plannedPcs(rows);
  const primary = sites.find(s => s.is_primary)?.id ?? sites[0]?.id ?? '';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{B.schedule}</span>
        {want !== null && (
          <span className={`text-xs tabular-nums ${got === want ? 'text-emerald-600' : 'text-amber-600'}`}>{B.planned(got, want)}</span>
        )}
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid grid-cols-[1fr_1.4fr_5.5rem_auto] gap-2 items-center">
          <input
            type="date" value={r.date} min={today} onChange={e => set(i, { date: e.target.value })}
            onClick={openDatePicker}
            className={`${inputCls} cursor-pointer`} style={inputStyle} aria-label={`${B.deliveryDate} ${i + 1}`}
          />
          <select value={r.siteId} onChange={e => set(i, { siteId: e.target.value })} className={inputCls} style={inputStyle} aria-label={`${B.site} ${i + 1}`}>
            <option value="">{B.pickSite}</option>
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <input
            inputMode="numeric" value={r.pcs} onChange={e => set(i, { pcs: e.target.value })}
            className={`${inputCls} text-right`} style={inputStyle} aria-label={`${B.schedule} ${B.pcs} ${i + 1}`} placeholder={B.pcs}
          />
          <button
            type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))}
            className="p-2 rounded-md hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }}
            aria-label={B.remove} title={B.remove}
          >
            <Trash2 size={15} />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...rows, {
          date: rows[rows.length - 1]?.date ?? today,
          siteId: rows[rows.length - 1]?.siteId ?? primary,
          pcs: want !== null && want > got ? String(want - got) : '',
        }])}
        className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
        style={{ color: '#0891b2' }}
      >
        <Plus size={13} /> {B.addSchedule}
      </button>
      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{B.scheduleHint}</p>
    </div>
  );
}
