import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search, Loader2, ClipboardList } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { useSalesOrders, type SoStatus } from '@/hooks/useFishOrders';
import { useUserDirectory } from '@/hooks/useFishAllocations';
import { fmtBaht, fmtDate, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { SoStatusBadge, Pager } from '@/components/fish/FishUi';
import { ACCENT, inputCls, openDatePicker } from '@/components/fish/fishUiShared';

// FR-4.5 — SO list: search, filter by status / customer / delivery date.
// Sales sees its own; ho_sales / executive / admin see the company's (RLS).

const O = th.fish.orders;
const PAGE_SIZE = 25;
const STATUSES: SoStatus[] = ['DRAFT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'IN_DELIVERY', 'DELIVERED', 'CANCELLED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishOrdersPage() {
  const navigate = useNavigate();
  const role = useFishRole();
  const isSales = role === 'sales';
  const canCreate = role === 'sales' || role === 'admin';
  const { data: orders = [], isLoading } = useSalesOrders();
  const { data: directory = [] } = useUserDirectory(!isSales);

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<SoStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);

  const nameOf = (id: string) => directory.find(u => u.id === id)?.full_name ?? '–';

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return orders.filter(o =>
      (!status || o.status === status)
      && (!from || o.delivery_date >= from)
      && (!to || o.delivery_date <= to)
      && (!needle
          || o.so_no.toLowerCase().includes(needle)
          || (o.customer?.name ?? '').toLowerCase().includes(needle)
          || (o.customer?.code ?? '').toLowerCase().includes(needle)));
  }, [orders, q, status, from, to]);
  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const today = todayBangkok();

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{O.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{isSales ? O.subtitleSales : O.subtitleAll}</p>
        </div>
        {canCreate && (
          <Link
            to="/fish/orders/new"
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: ACCENT }}
          >
            <Plus size={16} />{O.newOrder}
          </Link>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={`${O.soNo} / ${O.customer}`} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value as SoStatus | ''); setPage(1); }} className={inputCls} style={filterStyle}>
          <option value="">{O.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.soStatus[s]}</option>)}
        </select>
        <div className="flex gap-1.5 items-center">
          <input type="date" onClick={openDatePicker} value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} className={inputCls} style={filterStyle} aria-label={O.dateFrom} title={O.dateFrom} />
          <span style={{ color: 'var(--text-muted)' }}>–</span>
          <input type="date" onClick={openDatePicker} value={to} onChange={e => { setTo(e.target.value); setPage(1); }} className={inputCls} style={filterStyle} aria-label={O.dateTo} title={O.dateTo} />
        </div>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <ClipboardList size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{orders.length === 0 ? O.empty : th.common.noData}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    {[O.soNo, O.customer, ...(isSales ? [] : [O.sales]), O.orderDate, O.deliveryDate, O.total, O.status].map((h, i) => (
                      <th key={i} className={cn('px-3 py-2.5 text-xs font-semibold whitespace-nowrap', h === O.total ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(o => {
                    const late = o.delivery_date < today && !['DELIVERED', 'CANCELLED'].includes(o.status);
                    return (
                      <tr key={o.id} onClick={() => navigate(`/fish/orders/${o.id}`)} className="cursor-pointer hover:bg-[var(--bg-alt)] transition-colors">
                        <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{o.so_no}</td>
                        <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{o.customer?.name ?? '–'}</td>
                        {!isSales && <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{nameOf(o.sales_user_id)}</td>}
                        <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(o.order_date)}</td>
                        <td className={cn('px-3 py-2.5 whitespace-nowrap', late && 'text-red-600 dark:text-red-400')} style={late ? undefined : { color: 'var(--text)' }}>{fmtDate(o.delivery_date)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtBaht(o.total_amount)}</td>
                        <td className="px-3 py-2.5"><SoStatusBadge status={o.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager page={current} pages={pages} total={rows.length} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
}

export default FishOrdersPage;
