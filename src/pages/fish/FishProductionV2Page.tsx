import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Loader2, Factory, ChevronRight } from 'lucide-react';
import { useProductionOrdersV2 } from '@/hooks/useFishProductionV2';
import type { ProdStatus } from '@/hooks/useFishProduction';
import { fmtDate, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { ProdStatusBadge } from '@/components/fish/FishUi';
import { ACCENT, inputCls } from '@/components/fish/fishUiShared';

// Flow v2, FR2-5.1 — one card per production order (one delivery schedule):
// customer, site, date, group, pieces and spec, no price. Open work first, by
// delivery date; large cards for tablets.

const P = th.fish.productionV2;
const STATUSES: ProdStatus[] = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishProductionV2Page() {
  const { data: orders = [], isLoading } = useProductionOrdersV2();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ProdStatus | 'OPEN' | ''>('OPEN');
  const today = todayBangkok();

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return orders
      .filter(o =>
        (status === ''
          || (status === 'OPEN' ? o.status === 'PLANNED' || o.status === 'IN_PROGRESS' : o.status === status))
        && (!needle
            || o.po_no.toLowerCase().includes(needle)
            || o.so_no.toLowerCase().includes(needle)
            || o.customer_name.toLowerCase().includes(needle)))
      .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.po_no.localeCompare(b.po_no));
  }, [orders, q, status]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{P.subtitle}</p>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={P.search} className={`${inputCls} pl-9 py-2.5`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => setStatus(e.target.value as ProdStatus | 'OPEN' | '')} className={`${inputCls} sm:w-48 py-2.5`} style={filterStyle} aria-label={th.fish.production.status}>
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
            const live = o.status === 'PLANNED' || o.status === 'IN_PROGRESS';
            const late = live && o.delivery_date < today;
            const pct = o.pcs > 0 ? Math.min(100, (o.issued_pcs / o.pcs) * 100) : 0;
            return (
              <Link
                key={o.po_id}
                to={`/fish/production/${o.po_id}`}
                className="rounded-xl border p-4 space-y-3 transition-shadow hover:shadow-md"
                style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
                aria-label={o.po_no}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold" style={{ color: 'var(--text)' }}>{o.po_no}</p>
                    <p className="text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{o.so_no}</p>
                  </div>
                  <ProdStatusBadge status={o.status} />
                </div>
                <div>
                  <p className="font-medium" style={{ color: 'var(--text)' }}>{o.customer_name} · {o.site_name}</p>
                  <p className={cn('text-sm', late && 'text-red-600 font-medium')} style={late ? undefined : { color: 'var(--text-muted)' }}>
                    {P.deliveryDate} {fmtDate(o.delivery_date)}
                  </p>
                  <p className="text-sm" style={{ color: 'var(--text)' }}>
                    <span className="font-mono">{o.lot_no}</span> · {o.species} {o.weight_class} · {o.pcs} ตัว
                  </p>
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {[o.tier1, o.tier2, o.tier3, o.packing].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: ACCENT }} />
                  </div>
                  <div className="flex justify-between mt-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span>{P.progress(o.weighed_pcs, o.issued_pcs, o.pcs)}</span>
                    <span className="inline-flex items-center gap-0.5" style={{ color: ACCENT }}>{P.open}<ChevronRight size={13} /></span>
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

export default FishProductionV2Page;
