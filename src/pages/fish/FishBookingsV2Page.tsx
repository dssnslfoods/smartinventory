import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Loader2, CalendarCheck, ChevronRight } from 'lucide-react';
import { useBookings, useBookingLines, type Booking, type BookingStatus } from '@/hooks/useFishBookingsV2';
import { useFishRole } from '@/hooks/useFishQuery';
import { fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Pager, BookingStatusBadge } from '@/components/fish/FishUi';
import { LiveBookingBoard } from '@/components/fish/LiveBookingBoard';
import { ACCENT, inputCls } from '@/components/fish/fishUiShared';

// Flow v2, FR2-3.1 — a live board of what is left to book (every role, from
// the cost-free v2_sellable_groups), then the bookings the caller may read:
// sales its own, the central roles all of them (RLS). Totals per booking come
// from v2_booking_lines.

const B = th.fish.bookings;
const BB = B.board;
const PAGE_SIZE = 20;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;
const STATUSES: (BookingStatus | '')[] = ['OPEN', 'CLOSED', 'CANCELLED', ''];

interface Row extends Booking {
  lines:      number;
  open_pcs:   number;
  est_amount: number | null;
}

export function FishBookingsV2Page() {
  const role = useFishRole();
  const isSales = role === 'sales';
  const canCreate = role === 'sales' || role === 'admin';
  const { data: bookings = [], isLoading } = useBookings();
  const { data: lines = [] } = useBookingLines();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<BookingStatus | ''>('OPEN');
  const [page, setPage] = useState(1);

  const rows: Row[] = useMemo(() => {
    const agg = new Map<string, { lines: number; open: number; est: number | null }>();
    for (const l of lines) {
      const a = agg.get(l.booking_id) ?? { lines: 0, open: 0, est: 0 };
      a.lines += 1;
      a.open += l.open_pcs;
      a.est = a.est === null || l.est_amount === null ? null : a.est + l.est_amount;
      agg.set(l.booking_id, a);
    }
    return bookings.map(b => {
      const a = agg.get(b.id);
      return { ...b, lines: a?.lines ?? 0, open_pcs: a?.open ?? 0, est_amount: a ? a.est : null };
    });
  }, [bookings, lines]);

  const needle = q.trim().toLowerCase();
  const matching = rows.filter(r => !needle || r.booking_no.toLowerCase().includes(needle)
    || (r.customer?.name ?? '').toLowerCase().includes(needle)
    || (r.customer?.sap_code ?? '').toLowerCase().includes(needle));
  const count = (s: BookingStatus | '') => (s ? matching.filter(r => r.status === s).length : matching.length);
  const list = matching
    .filter(r => !status || r.status === status)
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id));
  const pages = Math.ceil(list.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{B.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{isSales ? B.subtitleSales : B.subtitleAll}</p>
        </div>
        {canCreate && (
          <Link
            to="/fish/bookings/new"
            className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold text-white shadow-md transition-transform hover:scale-[1.03] active:scale-95"
            style={{ background: 'linear-gradient(90deg,#0891b2,#0d9488)' }}
          >
            <Plus size={16} />{B.newBooking}
          </Link>
        )}
      </div>

      <LiveBookingBoard canBook={canCreate} />

      <section aria-label={BB.list} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-base font-bold mr-2" style={{ color: 'var(--text)' }}>{BB.list}</h2>
          <div className="flex flex-wrap rounded-xl border p-1 gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }} role="tablist" aria-label={B.status}>
            {STATUSES.map(s => (
              <button key={s || 'all'} type="button" role="tab" aria-selected={status === s}
                onClick={() => { setStatus(s); setPage(1); }}
                className={cn('px-3 py-1.5 rounded-lg text-sm transition-colors', status === s ? 'text-white font-semibold' : 'hover:bg-[var(--bg-alt)]')}
                style={status === s ? { backgroundColor: ACCENT } : { color: 'var(--text)' }}>
                {s ? th.fish.bookingStatus[s] : BB.tabAll}
                <span className={cn('ml-1.5 text-[11px] px-1.5 rounded-full tabular-nums', status === s ? 'bg-white/25' : 'bg-[var(--bg-alt)]')}>{count(s)}</span>
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-72 sm:ml-auto">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={B.search} className={`${inputCls} pl-9`} style={filterStyle} />
          </div>
        </div>

        <div className="rounded-2xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {isLoading ? (
            <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 gap-2">
              <CalendarCheck size={30} style={{ color: 'var(--text-muted)' }} />
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{rows.length === 0 ? B.empty : th.common.noData}</p>
            </div>
          ) : (
            <>
              <ul className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                  <li key={r.id}>
                    <Link to={`/fish/bookings/${r.id}`} aria-label={r.booking_no}
                      className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-alt)]">
                      <span className="w-10 h-10 rounded-xl flex items-center justify-center text-sm font-bold text-white shrink-0"
                        style={{ background: 'linear-gradient(135deg,#0891b2,#0d9488)' }}>
                        {(r.customer?.name ?? '?').trim().charAt(0)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold truncate" style={{ color: 'var(--text)' }}>
                          {r.customer?.name ?? '–'}
                          {r.customer?.sap_code && <span className="ml-1.5 text-xs font-mono font-normal" style={{ color: 'var(--text-muted)' }}>{r.customer.sap_code}</span>}
                        </p>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          <span className="font-mono" style={{ color: ACCENT }}>{r.booking_no}</span> · {fmtDateTime(r.created_at)} · {r.lines} {B.lines}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-bold tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(r.open_pcs)} <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>{BB.pcsUnit}</span></p>
                        <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>{r.est_amount === null ? '–' : `฿${fmtBaht(r.est_amount)}`}</p>
                      </div>
                      <div className="w-24 shrink-0 hidden sm:flex justify-end"><BookingStatusBadge status={r.status} /></div>
                      <ChevronRight size={16} className="shrink-0 opacity-40 group-hover:opacity-100 transition-opacity" style={{ color: 'var(--text-muted)' }} />
                    </Link>
                  </li>
                ))}
              </ul>
              <Pager page={current} pages={pages} total={list.length} onPage={setPage} />
            </>
          )}
        </div>
      </section>
    </div>
  );
}

export default FishBookingsV2Page;
