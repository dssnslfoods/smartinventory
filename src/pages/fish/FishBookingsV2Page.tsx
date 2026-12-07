import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Loader2, CalendarCheck } from 'lucide-react';
import { useBookings, useBookingLines, type Booking, type BookingStatus } from '@/hooks/useFishBookingsV2';
import { useFishRole } from '@/hooks/useFishQuery';
import { fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { SortHeader, Pager, BookingStatusBadge } from '@/components/fish/FishUi';
import { ACCENT, inputCls, compareBy, type SortDir } from '@/components/fish/fishUiShared';

// Flow v2, FR2-3.1 — the bookings the caller may read: sales its own, the
// central roles all of them (RLS). Totals come from v2_booking_lines.

type Col = 'booking_no' | 'customer' | 'lines' | 'open_pcs' | 'est_amount' | 'status' | 'created_at';

const B = th.fish.bookings;
const PAGE_SIZE = 25;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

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
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'created_at', dir: 'desc' });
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

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const getters: Record<Col, (r: Row) => string | number | null> = {
      booking_no: r => r.booking_no, customer: r => r.customer?.name ?? '', lines: r => r.lines,
      open_pcs: r => r.open_pcs, est_amount: r => r.est_amount, status: r => r.status, created_at: r => r.created_at,
    };
    return rows
      .filter(r => (!status || r.status === status)
        && (!needle || r.booking_no.toLowerCase().includes(needle)
          || (r.customer?.name ?? '').toLowerCase().includes(needle)
          || (r.customer?.sap_code ?? '').toLowerCase().includes(needle)))
      .sort(compareBy(getters[sort.col], sort.dir));
  }, [rows, q, status, sort]);

  const pages = Math.ceil(list.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const onSort = (col: Col) =>
    setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{B.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{isSales ? B.subtitleSales : B.subtitleAll}</p>
        </div>
        {canCreate && (
          <Link
            to="/fish/bookings/new"
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: ACCENT }}
          >
            <Plus size={16} />{B.newBooking}
          </Link>
        )}
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={B.search} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value as BookingStatus | ''); setPage(1); }} className={`${inputCls} sm:w-44`} style={filterStyle} aria-label={B.status}>
          <option value="">{B.allStatus}</option>
          {(['OPEN', 'CLOSED', 'CANCELLED'] as const).map(s => <option key={s} value={s}>{th.fish.bookingStatus[s]}</option>)}
        </select>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <CalendarCheck size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{rows.length === 0 ? B.empty : th.common.noData}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <SortHeader label={B.bookingNo}  col="booking_no" sort={sort} onSort={onSort} />
                    <SortHeader label={B.customer}   col="customer"   sort={sort} onSort={onSort} />
                    <SortHeader label={B.lines}      col="lines"      sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={B.openPcs}    col="open_pcs"   sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={B.estAmount}  col="est_amount" sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={B.status}     col="status"     sort={sort} onSort={onSort} />
                    <SortHeader label={B.createdAt}  col="created_at" sort={sort} onSort={onSort} />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">
                        <Link to={`/fish/bookings/${r.id}`} className="hover:underline" style={{ color: ACCENT }}>{r.booking_no}</Link>
                      </td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>
                        {r.customer?.name ?? '–'}
                        {r.customer?.sap_code && <span className="ml-1.5 text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{r.customer.sap_code}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.lines}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(r.open_pcs)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.est_amount === null ? '–' : fmtBaht(r.est_amount)}</td>
                      <td className="px-3 py-2.5"><BookingStatusBadge status={r.status} /></td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDateTime(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={current} pages={pages} total={list.length} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
}

export default FishBookingsV2Page;
