import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Flame, Zap, Search, Loader2, ShoppingCart, ArrowDownRight, ArrowUpRight, Sparkles, Lock, Tag, Activity } from 'lucide-react';
import { useBookingBoard } from '@/hooks/useBookingBoard';
import type { BoardEvent, BoardRow, BoardSource } from '@/lib/fishBookingBoard';
import { fmtBaht } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { inputCls } from '@/components/fish/fishUiShared';

// Flow v2 live booking board: every priced group with pieces free, what is
// booked and what is left, updated as others book (realtime broadcast).
// Read-only; "จองเลย" opens the booking form with the group picked.

const BB = th.fish.bookings.board;
const fmtN = (n: number) => n.toLocaleString('th-TH');
const FLASH_MS = 8_000;

const KEYFRAMES = `
@keyframes fishBoardFlash { 0% { box-shadow: 0 0 0 0 rgba(244,63,94,.55); } 70% { box-shadow: 0 0 0 10px rgba(244,63,94,0); } 100% { box-shadow: 0 0 0 0 rgba(244,63,94,0); } }
@keyframes fishBoardFloat { 0% { opacity: 0; transform: translateY(6px); } 15% { opacity: 1; transform: translateY(0); } 80% { opacity: 1; } 100% { opacity: 0; transform: translateY(-10px); } }
@keyframes fishBoardIn { from { opacity: 0; transform: translateX(-8px); } to { opacity: 1; transform: none; } }
`;

function ago(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 5) return BB.justNow;
  if (s < 60) return BB.secAgo(s);
  return BB.minAgo(Math.floor(s / 60));
}

function Gauge({ pct }: { pct: number }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative w-24 h-24 shrink-0" aria-label={`${BB.bookedPct} ${pct}%`}>
      <svg viewBox="0 0 80 80" className="w-full h-full -rotate-90">
        <circle cx="40" cy="40" r={r} fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="9" />
        <circle cx="40" cy="40" r={r} fill="none" stroke="#fde047" strokeWidth="9" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} style={{ transition: 'stroke-dashoffset .8s ease' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-white">
        <span className="text-xl font-extrabold tabular-nums leading-none">{pct}%</span>
        <span className="text-[10px] opacity-80">{BB.bookedPct}</span>
      </div>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl px-3 py-2.5 bg-white/10 backdrop-blur-sm border border-white/15 min-w-0">
      <span className="block text-[11px] text-white/75 truncate">{label}</span>
      <span className="block text-2xl font-extrabold tabular-nums text-white leading-tight" style={tone ? { color: tone } : undefined}>{value}</span>
    </div>
  );
}

function HeatBadge({ heat }: { heat: BoardRow['heat'] }) {
  if (heat === 'normal') return null;
  return heat === 'low' ? (
    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300 animate-pulse">
      <Zap size={11} />{BB.low}
    </span>
  ) : (
    <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-700 [.dark_&]:bg-orange-900/40 [.dark_&]:text-orange-300">
      <Flame size={11} />{BB.hot}
    </span>
  );
}

function Tile({ r, change, now, canBook }: { r: BoardRow; change: BoardEvent | undefined; now: number; canBook: boolean }) {
  const fresh = change && now - change.at < FLASH_MS ? change : undefined;
  const bar = r.heat === 'low' ? '#f43f5e' : r.heat === 'hot' ? '#f97316' : '#0891b2';
  return (
    <article
      aria-label={`${r.species} ${r.weight_class} ${r.lot_no}`}
      data-heat={r.heat}
      className="relative rounded-2xl border p-4 flex flex-col gap-3 transition-shadow hover:shadow-md"
      style={{
        backgroundColor: 'var(--bg-card)', borderColor: fresh?.kind === 'booked' ? '#fb7185' : 'var(--border)',
        animation: fresh?.kind === 'booked' ? 'fishBoardFlash 1.2s ease-out 3' : undefined,
      }}
    >
      {fresh && (fresh.kind === 'booked' || fresh.kind === 'released') && (
        <span key={fresh.id} className={cn('absolute -top-2.5 right-3 px-2 py-0.5 rounded-full text-xs font-bold text-white shadow',
          fresh.kind === 'booked' ? 'bg-rose-500' : 'bg-emerald-500')} style={{ animation: `fishBoardFloat ${FLASH_MS}ms ease forwards` }}>
          {fresh.kind === 'booked' ? `−${fmtN(fresh.value)}` : `+${fmtN(fresh.value)}`}
        </span>
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-bold leading-tight truncate" style={{ color: 'var(--text)' }}>
            {r.species} <span style={{ color: '#0891b2' }}>{r.weight_class}</span>
          </h3>
          <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{r.lot_no}</span>
        </div>
        <HeatBadge heat={r.heat} />
      </div>

      <div className="flex items-end justify-between gap-2">
        <div>
          <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{BB.left}</span>
          <span className="text-3xl font-black tabular-nums leading-none" style={{ color: r.heat === 'low' ? '#e11d48' : 'var(--text)' }} data-testid="left">
            {fmtN(r.available_pcs)}
          </span>
          <span className="ml-1 text-sm" style={{ color: 'var(--text-muted)' }}>{BB.pcsUnit}</span>
        </div>
        <div className="text-right">
          <span className="block text-lg font-bold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(r.price_per_kg)}</span>
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{BB.perKg} · {th.fish.pricingV2.roundNo(r.round_no)}</span>
        </div>
      </div>

      <div>
        <div className="h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-alt)' }}
          role="progressbar" aria-valuenow={r.booked_pct} aria-valuemin={0} aria-valuemax={100} aria-label={BB.bookedPct}>
          <div className="h-full rounded-full" style={{ width: `${r.booked_pct}%`, backgroundColor: bar, transition: 'width .8s ease' }} />
        </div>
        <span className="block mt-1 text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
          {BB.bookedOf(fmtN(r.booked_pcs), fmtN(r.on_hand_pcs))} · {r.booked_pct}%
        </span>
      </div>

      {canBook && (
        <Link to={`/fish/bookings/new?group=${r.lot_group_id}`}
          className="mt-auto inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-sm font-bold text-white transition-transform hover:scale-[1.02] active:scale-95"
          style={{ background: r.heat === 'low' ? 'linear-gradient(90deg,#e11d48,#f97316)' : 'linear-gradient(90deg,#0891b2,#0d9488)' }}>
          <ShoppingCart size={15} />{BB.bookNow}
        </Link>
      )}
    </article>
  );
}

function ClosedTile({ g }: { g: BoardSource }) {
  return (
    <article aria-label={`${g.species} ${g.weight_class} ${g.lot_no}`} data-heat="closed"
      className="relative rounded-2xl border border-dashed p-4 flex flex-col gap-2 opacity-60" style={{ borderColor: 'var(--border)' }}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-bold leading-tight line-through" style={{ color: 'var(--text-muted)' }}>{g.species} {g.weight_class}</h3>
        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-200 text-gray-700 [.dark_&]:bg-gray-700 [.dark_&]:text-gray-200"><Lock size={11} />{BB.soldOut}</span>
      </div>
      <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{g.lot_no}</span>
    </article>
  );
}

const EV_LOOK: Record<BoardEvent['kind'], { Icon: typeof Tag; cls: string; text: (e: BoardEvent) => string }> = {
  booked:   { Icon: ArrowDownRight, cls: 'bg-rose-100 text-rose-600 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300',             text: e => BB.evBooked(fmtN(e.value)) },
  released: { Icon: ArrowUpRight,   cls: 'bg-emerald-100 text-emerald-600 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300', text: e => BB.evReleased(fmtN(e.value)) },
  opened:   { Icon: Sparkles,       cls: 'bg-sky-100 text-sky-600 [.dark_&]:bg-sky-900/40 [.dark_&]:text-sky-300',                 text: e => BB.evOpened(fmtN(e.value)) },
  closed:   { Icon: Lock,           cls: 'bg-gray-200 text-gray-600 [.dark_&]:bg-gray-700 [.dark_&]:text-gray-300',               text: () => BB.evClosed },
  price:    { Icon: Tag,            cls: 'bg-amber-100 text-amber-700 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300',         text: e => BB.evPrice(fmtBaht(e.value)) },
};

export function LiveBookingBoard({ canBook }: { canBook: boolean }) {
  const { rows, totals, events, lastChange, closed, now, isLoading, updatedAt } = useBookingBoard();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const order = { low: 0, hot: 1, normal: 2 } as const;
  const shown = rows
    .filter(r => !needle || [r.species, r.weight_class, r.lot_no].some(v => v.toLowerCase().includes(needle)))
    .sort((a, b) => order[a.heat] - order[b.heat] || b.booked_pct - a.booked_pct || a.lot_no.localeCompare(b.lot_no) || a.min_kg - b.min_kg);
  const shownClosed = closed.filter(g => !needle || [g.species, g.weight_class, g.lot_no].some(v => v.toLowerCase().includes(needle)));

  return (
    <section aria-label={BB.title} className="space-y-4">
      <style>{KEYFRAMES}</style>
      {/* Header: live totals */}
      <div className="rounded-2xl p-5 text-white shadow-lg overflow-hidden relative"
        style={{ background: 'linear-gradient(120deg,#0e7490 0%,#0891b2 45%,#0d9488 100%)' }}>
        <div className="absolute -right-10 -top-10 w-48 h-48 rounded-full bg-white/10" />
        <div className="absolute right-24 -bottom-16 w-40 h-40 rounded-full bg-white/5" />
        <div className="relative flex flex-col lg:flex-row lg:items-center gap-4">
          <div className="flex items-center gap-4 lg:w-80 shrink-0">
            <Gauge pct={totals.pct} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="relative flex w-2.5 h-2.5">
                  <span className="absolute inline-flex w-full h-full rounded-full bg-red-400 opacity-75 animate-ping" />
                  <span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-red-500" />
                </span>
                <span className="text-[11px] font-black tracking-widest">{BB.live}</span>
                {updatedAt > 0 && <span className="text-[11px] text-white/75">{BB.updated(new Date(updatedAt).toLocaleTimeString('th-TH'))}</span>}
              </div>
              <h2 className="text-lg font-extrabold leading-tight">{BB.title}</h2>
              <p className="text-xs text-white/80">{BB.subtitle}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1" aria-label={BB.title}>
            <Kpi label={BB.onHand} value={fmtN(totals.onHand)} />
            <Kpi label={BB.booked} value={fmtN(totals.booked)} tone="#fde047" />
            <Kpi label={BB.available} value={fmtN(totals.available)} tone="#a7f3d0" />
            <Kpi label={BB.groups} value={fmtN(totals.groups)} />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_18rem] gap-4 items-start">
        <div className="space-y-3">
          <div className="relative sm:w-80">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={BB.filter} aria-label={BB.filter}
              className={`${inputCls} pl-9`} style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' }} />
          </div>
          {isLoading ? (
            <div className="flex items-center justify-center py-12"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
          ) : rows.length === 0 && closed.length === 0 ? (
            <div className="rounded-2xl border border-dashed py-10 text-center text-sm" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>{BB.empty}</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-3">
              {shown.map(r => <Tile key={r.lot_group_id} r={r} change={lastChange.get(r.lot_group_id)} now={now} canBook={canBook} />)}
              {shownClosed.map(g => <ClosedTile key={g.lot_group_id} g={g} />)}
            </div>
          )}
        </div>

        {/* Movement feed */}
        <aside className="rounded-2xl border p-4 lg:sticky lg:top-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={BB.feed}>
          <h3 className="text-sm font-bold flex items-center gap-1.5 mb-3" style={{ color: 'var(--text)' }}><Activity size={15} style={{ color: '#0891b2' }} />{BB.feed}</h3>
          {events.length === 0 ? (
            <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>{BB.feedEmpty}</p>
          ) : (
            <ol className="space-y-2.5 max-h-[28rem] overflow-y-auto pr-1">
              {events.map(e => {
                const look = EV_LOOK[e.kind];
                return (
                  <li key={e.id} className="flex items-start gap-2.5" style={{ animation: 'fishBoardIn .4s ease' }}>
                    <span className={cn('mt-0.5 w-7 h-7 rounded-full flex items-center justify-center shrink-0', look.cls)}><look.Icon size={14} /></span>
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold truncate" style={{ color: 'var(--text)' }}>{e.label}</p>
                      <p style={{ color: 'var(--text-muted)' }}>{look.text(e)} · {ago(e.at, now)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </aside>
      </div>
    </section>
  );
}
