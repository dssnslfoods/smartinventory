import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Loader2, Factory, ChevronRight } from 'lucide-react';
import { useProductionOrders, type ProdStatus } from '@/hooks/useFishProduction';
import { fmtKg, fmtDate, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { ProdStatusBadge } from '@/components/fish/FishUi';
import { inputCls } from '@/components/fish/fishUiShared';

// FR-5.1 — production orders from v_so_for_production (no price), as large
// cards for tablets (SRS section 7). Open work first, by delivery date.

const P = th.fish.production;
const STATUSES: ProdStatus[] = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishProductionPage() {
  const { orders, isLoading } = useProductionOrders();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ProdStatus | 'OPEN' | ''>('OPEN');

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return orders
      .filter(o =>
        (status === ''
          || (status === 'OPEN' ? o.po_status === 'PLANNED' || o.po_status === 'IN_PROGRESS' : o.po_status === status))
        && (!needle
            || o.po_no.toLowerCase().includes(needle)
            || o.so_no.toLowerCase().includes(needle)
            || o.customer_name.toLowerCase().includes(needle)))
      .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.po_no.localeCompare(b.po_no));
  }, [orders, q, status]);

  const today = todayBangkok();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{P.subtitle}</p>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={`${P.poNo} / ${P.soNo} / ${P.customer}`} className={`${inputCls} pl-9 py-2.5`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => setStatus(e.target.value as ProdStatus | 'OPEN' | '')} className={`${inputCls} sm:w-48 py-2.5`} style={filterStyle}>
          <option value="OPEN">{P.openOnly}</option>
          <option value="">{P.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.prodStatus[s]}</option>)}
        </select>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
      ) : list.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 gap-2 rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <Factory size={30} style={{ color: 'var(--text-muted)' }} />
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.empty}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {list.map(o => {
            const late = o.delivery_date < today && (o.po_status === 'PLANNED' || o.po_status === 'IN_PROGRESS');
            const pct = o.planned > 0 ? Math.min(100, (o.issued / o.planned) * 100) : 0;
            return (
              <Link
                key={o.po_id}
                to={`/fish/production/${o.po_id}`}
                className="rounded-xl border p-4 space-y-3 transition-shadow hover:shadow-md"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold" style={{ color: 'var(--text)' }}>{o.po_no}</p>
                    <p className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{o.so_no}</p>
                  </div>
                  <ProdStatusBadge status={o.po_status} />
                </div>
                <div>
                  <p className="font-medium" style={{ color: 'var(--text)' }}>{o.customer_name}</p>
                  <p className={cn('text-sm', late && 'text-red-600 dark:text-red-400 font-medium')} style={late ? undefined : { color: 'var(--text-muted)' }}>
                    {P.deliveryDate} {fmtDate(o.delivery_date)} · {P.lines(o.lines.length)}
                  </p>
                </div>
                <div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: '#0891b2' }} />
                  </div>
                  <div className="flex justify-between mt-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span>{P.progress(fmtKg(o.issued), fmtKg(o.planned))}</span>
                    <span className="inline-flex items-center gap-0.5" style={{ color: '#0891b2' }}>{P.open}<ChevronRight size={13} /></span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default FishProductionPage;
