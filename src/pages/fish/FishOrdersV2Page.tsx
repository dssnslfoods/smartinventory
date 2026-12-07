import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Loader2, ShoppingCart } from 'lucide-react';
import { useOrdersV2, useSoLines, type SalesOrderV2 } from '@/hooks/useFishOrdersV2';
import type { SoStatus } from '@/hooks/useFishOrders';
import { useFishRole } from '@/hooks/useFishQuery';
import { fmtBaht, fmtDate } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { SortHeader, Pager, SoStatusBadge } from '@/components/fish/FishUi';
import { ACCENT, inputCls, compareBy, type SortDir } from '@/components/fish/fishUiShared';

// Flow v2, FR2-4.1 — the v2 sales orders the caller may read: sales its own,
// ho_sales, executive and admin all of them (RLS). Totals from v2_so_lines.

type Col = 'so_no' | 'customer' | 'lines' | 'pcs' | 'est_amount' | 'amount' | 'delivery_date' | 'status';

const O = th.fish.ordersV2;
const PAGE_SIZE = 25;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;
const STATUSES: SoStatus[] = ['DRAFT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'IN_DELIVERY', 'DELIVERED', 'CANCELLED'];

interface Row extends SalesOrderV2 {
  lines:      number;
  pcs:        number;
  est_amount: number | null;
  /** v61 — Σ weighed kg × price/kg; null until a piece is weighed */
  amount:     number | null;
}

export function FishOrdersV2Page() {
  const role = useFishRole();
  const canCreate = role === 'sales' || role === 'admin';
  const { data: orders = [], isLoading } = useOrdersV2();
  const { data: lines = [] } = useSoLines();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<SoStatus | ''>('');
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'so_no', dir: 'desc' });
  const [page, setPage] = useState(1);

  const rows: Row[] = useMemo(() => {
    const agg = new Map<string, { lines: number; pcs: number; est: number | null; weighed: number; amount: number }>();
    for (const l of lines) {
      const a = agg.get(l.so_id) ?? { lines: 0, pcs: 0, est: 0, weighed: 0, amount: 0 };
      a.lines += 1;
      a.pcs += l.pcs;
      a.est = a.est === null || l.est_amount === null ? null : a.est + l.est_amount;
      a.weighed += l.weighed_pcs;
      a.amount += l.amount;
      agg.set(l.so_id, a);
    }
    return orders.map(o => {
      const a = agg.get(o.id);
      return { ...o, lines: a?.lines ?? 0, pcs: a?.pcs ?? 0, est_amount: a ? a.est : null,
               amount: a && a.weighed > 0 ? Math.round(a.amount * 100) / 100 : null };
    });
  }, [orders, lines]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const getters: Record<Col, (r: Row) => string | number | null> = {
      so_no: r => r.so_no, customer: r => r.customer?.name ?? '', lines: r => r.lines, pcs: r => r.pcs,
      est_amount: r => r.est_amount, amount: r => r.amount, delivery_date: r => r.delivery_date, status: r => r.status,
    };
    return rows
      .filter(r => (!status || r.status === status)
        && (!needle || r.so_no.toLowerCase().includes(needle)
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
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{O.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{role === 'sales' ? O.subtitleSales : O.subtitleAll}</p>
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

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={O.search} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value as SoStatus | ''); setPage(1); }} className={`${inputCls} sm:w-44`} style={filterStyle} aria-label={O.status}>
          <option value="">{O.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.soStatus[s]}</option>)}
        </select>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <ShoppingCart size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{rows.length === 0 ? O.empty : th.common.noData}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <SortHeader label={O.soNo}         col="so_no"         sort={sort} onSort={onSort} />
                    <SortHeader label={O.customer}     col="customer"      sort={sort} onSort={onSort} />
                    <SortHeader label={O.lines}        col="lines"         sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={O.pcs}          col="pcs"           sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={O.estAmount}    col="est_amount"    sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={O.amount}       col="amount"        sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={O.deliveryDate} col="delivery_date" sort={sort} onSort={onSort} />
                    <SortHeader label={O.status}       col="status"        sort={sort} onSort={onSort} />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                    <tr key={r.id}>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">
                        <Link to={`/fish/orders/${r.id}`} className="hover:underline" style={{ color: ACCENT }}>{r.so_no}</Link>
                      </td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>
                        {r.customer?.name ?? '–'}
                        {r.customer?.sap_code && <span className="ml-1.5 text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{r.customer.sap_code}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.lines}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(r.pcs)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.est_amount === null ? '–' : fmtBaht(r.est_amount)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.amount === null ? '–' : fmtBaht(r.amount)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.delivery_date)}</td>
                      <td className="px-3 py-2.5"><SoStatusBadge status={r.status} /></td>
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

export default FishOrdersV2Page;
