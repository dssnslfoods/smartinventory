import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Loader2, Truck, CalendarPlus } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import type { DeliveryStatus } from '@/hooks/useFishDeliveries';
import { useDeliveriesV2, useDeliveryFeedV2, useShipSchedules, type DeliveryV2, type ShipSchedule } from '@/hooks/useFishDeliveriesV2';
import { fmtDate, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { groupByDate } from '@/lib/fishDeliveryV2';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { DeliveryStatusBadge, SortHeader, Pager } from '@/components/fish/FishUi';
import { PlanDeliveryV2Dialog } from '@/components/fish/PlanDeliveryV2Dialog';
import { DeliveryRoutePanel } from '@/components/fish/DeliveryRoutePanel';
import { ACCENT, inputCls, compareBy, type SortDir, openDatePicker } from '@/components/fish/fishUiShared';

// Flow v2, FR2-6.1 / FR2-6.5 — closed schedules waiting for a delivery,
// grouped by date, then every delivery with its live status. Sales see only
// their own (RLS) and cannot plan.

const D = th.fish.deliveries;
const V = th.fish.deliveriesV2;
const PAGE_SIZE = 25;
const STATUSES: DeliveryStatus[] = ['PLANNED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'FAILED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;
type Col = 'delivery_no' | 'so' | 'customer' | 'planned_date' | 'route' | 'stop' | 'boxes' | 'status';

export function FishDeliveriesV2Page() {
  const navigate = useNavigate();
  const role = useFishRole();
  const canWrite = role === 'logistics' || role === 'admin';
  useDeliveryFeedV2();
  const { data: deliveries = [], isLoading } = useDeliveriesV2();
  const { data: schedules = [] } = useShipSchedules();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<DeliveryStatus | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'planned_date', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [planning, setPlanning] = useState<ShipSchedule | null>(null);
  const today = todayBangkok();

  const ready = useMemo(
    () => groupByDate(schedules.filter(s => s.ship_state === 'READY'), s => s.delivery_date),
    [schedules],
  );
  const readyCount = ready.reduce((n, [, g]) => n + g.length, 0);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const get: Record<Col, (r: DeliveryV2) => string | number | null> = {
      delivery_no: r => r.delivery_no, so: r => r.so_no, customer: r => r.customer_name,
      planned_date: r => r.planned_date, route: r => r.route_name, stop: r => r.stop_seq,
      boxes: r => r.box_count, status: r => r.status,
    };
    return deliveries
      .filter(r =>
        (!status || r.status === status)
        && (!from || r.planned_date >= from) && (!to || r.planned_date <= to)
        && (!needle || [r.delivery_no, r.so_no, r.customer_name, r.site_name, r.route_name, r.driver_name, r.vehicle_plate]
          .some(v => (v ?? '').toLowerCase().includes(needle))))
      .sort(compareBy(get[sort.col], sort.dir));
  }, [deliveries, q, status, from, to, sort]);

  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const onSort = (col: Col) => setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{D.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{role === 'sales' ? V.subtitleSales : V.subtitle}</p>
      </div>

      {role !== 'sales' && (
        <section className="space-y-3" aria-label={V.ready}>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{V.ready} ({readyCount})</h2>
          {readyCount === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{V.readyEmpty}</p>
          ) : ready.map(([date, group]) => {
            const late = date < today;
            return (
              <div key={date} className="space-y-2">
                <p className={cn('text-xs font-medium', late && 'text-red-600 dark:text-red-400')} style={late ? undefined : { color: 'var(--text-muted)' }}>
                  {V.readyOn(fmtDate(date), group.length)}
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {group.map(s => (
                    <div key={s.po_id} className="rounded-xl border p-4 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={s.po_no}>
                      <div>
                        <p className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{s.so_no} · {s.po_no}</p>
                        <p className="font-semibold" style={{ color: 'var(--text)' }}>{s.customer_name} · {s.site_name}</p>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{s.site_address ?? '–'}</p>
                        <p className="text-sm mt-1" style={{ color: 'var(--text)' }}>
                          {s.species} {s.weight_class} · {s.pcs} ตัว · {fmtKg(s.output_kg)} {th.fish.pool.unitKg}
                          {s.packing ? ` · ${s.packing}` : ''}
                        </p>
                      </div>
                      {canWrite && (
                        <button onClick={() => setPlanning(s)} className="w-full flex items-center justify-center gap-1.5 py-3 rounded-lg text-sm font-semibold text-white" style={{ backgroundColor: ACCENT }}>
                          <CalendarPlus size={17} />{V.plan}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {canWrite && <DeliveryRoutePanel flow="v2" />}

      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{D.list}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={`${D.deliveryNo} / ${D.soNo} / ${D.customer} / ${D.route}`} className={`${inputCls} pl-9`} style={filterStyle} />
          </div>
          <select value={status} onChange={e => { setStatus(e.target.value as DeliveryStatus | ''); setPage(1); }} className={inputCls} style={filterStyle} aria-label={D.status}>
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
                      <SortHeader label={V.boxes}       col="boxes"        sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={D.status}      col="status"       sort={sort} onSort={onSort} />
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                      <tr key={r.id} onClick={() => navigate(`/fish/deliveries/${r.id}`)} className="cursor-pointer hover:bg-[var(--bg-alt)] transition-colors">
                        <td className="px-3 py-3 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.delivery_no}</td>
                        <td className="px-3 py-3 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.so_no}</td>
                        <td className="px-3 py-3" style={{ color: 'var(--text)' }}>{r.customer_name} · {r.site_name}</td>
                        <td className="px-3 py-3 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.planned_date)}</td>
                        <td className="px-3 py-3" style={{ color: 'var(--text)' }}>{r.route_name ?? '–'}</td>
                        <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.stop_seq ?? '–'}</td>
                        <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--text)' }}>{r.box_count}</td>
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

      {planning && (
        <PlanDeliveryV2Dialog
          schedule={planning}
          onClose={() => setPlanning(null)}
          onSaved={id => navigate(`/fish/deliveries/${id}`)}
        />
      )}
    </div>
  );
}

export default FishDeliveriesV2Page;
