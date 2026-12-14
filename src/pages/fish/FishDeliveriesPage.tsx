import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Loader2, Truck, CalendarPlus } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import {
  useDeliveries, useDeliveryFeed, useSosForDelivery,
  type Delivery, type DeliveryStatus, type SoForDelivery,
} from '@/hooks/useFishDeliveries';
import { fmtDate, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { DeliveryStatusBadge, SortHeader, Pager } from '@/components/fish/FishUi';
import { PlanDeliveryDialog } from '@/components/fish/PlanDeliveryDialog';
import { DeliveryRoutePanel } from '@/components/fish/DeliveryRoutePanel';
import { ACCENT, inputCls, compareBy, type SortDir, openDatePicker } from '@/components/fish/fishUiShared';

// FR-6.1 / FR-6.3 — what still needs a delivery, and every delivery with its
// live status. Sales sees only its own (RLS) and cannot plan.

const D = th.fish.deliveries;
const PAGE_SIZE = 25;
const STATUSES: DeliveryStatus[] = ['PLANNED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'FAILED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;
type Col = 'delivery_no' | 'so' | 'customer' | 'planned_date' | 'route' | 'stop' | 'status';
type Row = Delivery & { so?: SoForDelivery };

export function FishDeliveriesPage() {
  const navigate = useNavigate();
  const role = useFishRole();
  const canWrite = role === 'logistics' || role === 'admin';
  useDeliveryFeed();
  const { data: deliveries = [], isLoading } = useDeliveries();
  const { sos } = useSosForDelivery();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<DeliveryStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'planned_date', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [planning, setPlanning] = useState<SoForDelivery | null>(null);

  const queue = useMemo(() => {
    const live = new Set(deliveries.filter(d => d.status !== 'FAILED').map(d => d.so_id));
    return [...sos.values()]
      .filter(s => s.so_status === 'READY_TO_SHIP' && !live.has(s.so_id))
      .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date));
  }, [sos, deliveries]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const get: Record<Col, (r: Row) => string | number | null> = {
      delivery_no: r => r.delivery_no, so: r => r.so?.so_no ?? null, customer: r => r.so?.customer_name ?? null,
      planned_date: r => r.planned_date, route: r => r.route_name, stop: r => r.stop_seq, status: r => r.status,
    };
    return deliveries
      .map((d): Row => ({ ...d, so: sos.get(d.so_id) }))
      .filter(r =>
        (!status || r.status === status)
        && (!from || r.planned_date >= from) && (!to || r.planned_date <= to)
        && (!needle || [r.delivery_no, r.so?.so_no, r.so?.customer_name, r.route_name, r.driver_name, r.vehicle_plate]
          .some(v => (v ?? '').toLowerCase().includes(needle))))
      .sort(compareBy(get[sort.col], sort.dir));
  }, [deliveries, sos, q, status, from, to, sort]);

  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const onSort = (col: Col) => setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));
  const today = todayBangkok();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{D.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{role === 'sales' ? D.subtitleSales : D.subtitle}</p>
      </div>

      {role !== 'sales' && (
        <section className="space-y-2.5">
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{D.queue} ({queue.length})</h2>
          {queue.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.queueEmpty}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {queue.map(s => {
                const kg = s.lines.reduce((t, l) => t + (l.output_qty_kg ?? l.ordered_qty_kg), 0);
                const late = s.delivery_date < today;
                return (
                  <div key={s.so_id} className="rounded-xl border p-4 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
                    <div>
                      <p className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{s.so_no}</p>
                      <p className="font-semibold" style={{ color: 'var(--text)' }}>{s.customer_name}</p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{s.delivery_address ?? '–'}</p>
                      <p className={cn('text-sm mt-1', late && 'text-red-600 dark:text-red-400 font-medium')} style={late ? undefined : { color: 'var(--text)' }}>
                        {D.dueDate} {fmtDate(s.delivery_date)} · {fmtKg(kg)} {th.fish.pool.unitKg}
                      </p>
                    </div>
                    {canWrite && (
                      <button onClick={() => setPlanning(s)} className="w-full flex items-center justify-center gap-1.5 py-3 rounded-lg text-sm font-semibold text-white" style={{ backgroundColor: ACCENT }}>
                        <CalendarPlus size={17} />{D.actPlan}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* v54 — logistics and admin route a day's deliveries on a map. */}
      {canWrite && <DeliveryRoutePanel />}

      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{D.list}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={`${D.deliveryNo} / ${D.soNo} / ${D.customer} / ${D.route}`} className={`${inputCls} pl-9`} style={filterStyle} />
          </div>
          <select value={status} onChange={e => { setStatus(e.target.value as DeliveryStatus | ''); setPage(1); }} className={inputCls} style={filterStyle}>
            <option value="">{D.allStatus}</option>
            {STATUSES.map(s => <option key={s} value={s}>{th.fish.deliveryStatus[s]}</option>)}
          </select>
          <div className="flex gap-1.5 items-center">
            <input type="date" onClick={openDatePicker} value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} className={inputCls} style={filterStyle} aria-label={D.dateFrom} title={D.dateFrom} />
            <span style={{ color: 'var(--text-muted)' }}>–</span>
            <input type="date" onClick={openDatePicker} value={to} onChange={e => { setTo(e.target.value); setPage(1); }} className={inputCls} style={filterStyle} aria-label={D.dateTo} title={D.dateTo} />
          </div>
        </div>

        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {isLoading ? (
            <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2">
              <Truck size={30} style={{ color: 'var(--text-muted)' }} />
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{deliveries.length === 0 ? D.empty : th.common.noData}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                      <SortHeader label={D.deliveryNo}  col="delivery_no"  sort={sort} onSort={onSort} />
                      <SortHeader label={D.soNo}        col="so"           sort={sort} onSort={onSort} />
                      <SortHeader label={D.customer}    col="customer"     sort={sort} onSort={onSort} />
                      <SortHeader label={D.plannedDate} col="planned_date" sort={sort} onSort={onSort} />
                      <SortHeader label={D.route}       col="route"        sort={sort} onSort={onSort} />
                      <SortHeader label={D.stopSeq}     col="stop"         sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={D.status}      col="status"       sort={sort} onSort={onSort} />
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                      <tr key={r.id} onClick={() => navigate(`/fish/deliveries/${r.id}`)} className="cursor-pointer hover:bg-[var(--bg-alt)] transition-colors">
                        <td className="px-3 py-3 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.delivery_no}</td>
                        <td className="px-3 py-3 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.so?.so_no ?? '–'}</td>
                        <td className="px-3 py-3" style={{ color: 'var(--text)' }}>{r.so?.customer_name ?? '–'}</td>
                        <td className="px-3 py-3 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.planned_date)}</td>
                        <td className="px-3 py-3" style={{ color: 'var(--text)' }}>{r.route_name ?? '–'}</td>
                        <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.stop_seq ?? '–'}</td>
                        <td className="px-3 py-3"><DeliveryStatusBadge status={r.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={current} pages={pages} total={rows.length} onPage={setPage} />
            </>
          )}
        </div>
      </section>

      {planning && <PlanDeliveryDialog so={planning} onClose={() => setPlanning(null)} onSaved={d => navigate(`/fish/deliveries/${d.id}`)} />}
    </div>
  );
}

export default FishDeliveriesPage;
