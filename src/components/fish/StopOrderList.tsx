import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import type { DeliveryStop } from '@/hooks/useFishDeliveries';
import { cn } from '@/utils/format';
import { moveStop } from '@/lib/stopOrder';
import { th } from '@/i18n/th';
import { DeliveryStatusBadge } from '@/components/fish/FishUi';
import { ACCENT, focusRing } from '@/components/fish/fishUiShared';

// v69 — the day's stops while they are being ordered by hand: drag a row by
// its handle (mouse or touch), or press up / down. Nothing is saved here.

const D = th.fish.deliveries;
const moveBtn = cn(
  'flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-lg border transition duration-150 ease-out hover:bg-[var(--bg-alt)] disabled:opacity-40',
  focusRing,
);

export function StopOrderList({ departed, planned, distance, onChange, disabled }: {
  departed: DeliveryStop[];
  planned: DeliveryStop[];
  distance: (s: DeliveryStop) => string;
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const focusAfter = useRef<{ id: string; dir: 'up' | 'down' } | null>(null);
  const ids = planned.map(s => s.delivery_id);
  const latest = useRef({ ids, onChange });
  useEffect(() => { latest.current = { ids, onChange }; });

  // The pointer is followed on the window: reordering moves the handle's own
  // node, which would end a pointer capture.
  useEffect(() => {
    if (!dragId) return;
    const move = (e: PointerEvent) => {
      const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-stop-id]');
      const over = row?.dataset.stopId;
      if (!row || !over || over === dragId || !list.current?.contains(row)) return;
      const cur = latest.current.ids;
      // Past the row's middle only, or rows of unequal height swap back and forth.
      const box = row.getBoundingClientRect();
      const down = cur.indexOf(over) > cur.indexOf(dragId);
      const mid = box.top + box.height / 2;
      if (down ? e.clientY < mid : e.clientY > mid) return;
      latest.current.onChange(moveStop(cur, dragId, over));
    };
    const end = () => setDragId(null);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [dragId]);

  // Keep the keyboard on the row just moved; at an end of the list its button
  // is disabled, so the other one takes the focus.
  useEffect(() => {
    const f = focusAfter.current;
    if (!f) return;
    focusAfter.current = null;
    const row = [...(list.current?.querySelectorAll<HTMLElement>('[data-stop-id]') ?? [])].find(r => r.dataset.stopId === f.id);
    const btn = (dir: string) => row?.querySelector<HTMLButtonElement>(`button[data-dir="${dir}"]:not(:disabled)`);
    (btn(f.dir) ?? btn(f.dir === 'up' ? 'down' : 'up'))?.focus();
  });

  const step = (i: number, dir: 'up' | 'down') => {
    const j = dir === 'up' ? i - 1 : i + 1;
    if (!planned[j]) return;
    focusAfter.current = { id: ids[i], dir };
    setSaid(D.manualMoved(planned[i].customer_name, planned[j].stop_seq!));
    onChange(moveStop(ids, ids[i], ids[j]));
  };

  const body = (s: DeliveryStop) => (
    <>
      <span className="mt-0.5 shrink-0 w-6 h-6 rounded-full text-xs font-semibold text-white flex items-center justify-center" style={{ backgroundColor: ACCENT }}>
        {s.stop_seq ?? '–'}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium truncate" style={{ color: 'var(--text)' }}>{s.customer_name}</span>
        <span className="block text-xs truncate" style={{ color: 'var(--text-muted)' }}>
          {s.delivery_no}{s.route_name ? ` · ${s.route_name}` : ''}
        </span>
        <span className="block text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>{distance(s)}</span>
      </span>
    </>
  );

  return (
    <>
      <ol ref={list} aria-label={D.manualList} className="divide-y" style={{ borderColor: 'var(--border)' }}>
        {departed.map(s => (
          <li key={s.delivery_id} className="flex items-start gap-3 px-3 py-2.5 opacity-70">
            {body(s)}
            <DeliveryStatusBadge status={s.status} />
          </li>
        ))}
        {planned.map((s, i) => (
          <li
            key={s.delivery_id}
            data-stop-id={s.delivery_id}
            className={cn('flex items-center gap-2 px-2 py-2.5', dragId === s.delivery_id && 'bg-fish-soft')}
          >
            <span
              aria-hidden="true"
              title={D.manualDrag}
              onPointerDown={e => {
                if (disabled || e.button !== 0) return;
                e.preventDefault();
                setDragId(s.delivery_id);
              }}
              className={cn('flex h-11 w-7 shrink-0 touch-none select-none items-center justify-center', dragId ? 'cursor-grabbing' : 'cursor-grab')}
              style={{ color: 'var(--text-muted)' }}
            >
              <GripVertical size={18} />
            </span>
            {body(s)}
            <span className="flex shrink-0 gap-1">
              <button type="button" data-dir="up" className={moveBtn} style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                disabled={disabled || i === 0} aria-label={D.manualUp(s.delivery_no)} onClick={() => step(i, 'up')}>
                <ArrowUp size={16} aria-hidden />
              </button>
              <button type="button" data-dir="down" className={moveBtn} style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                disabled={disabled || i === planned.length - 1} aria-label={D.manualDown(s.delivery_no)} onClick={() => step(i, 'down')}>
                <ArrowDown size={16} aria-hidden />
              </button>
            </span>
          </li>
        ))}
      </ol>
      <p className="sr-only" aria-live="polite">{said}</p>
    </>
  );
}
