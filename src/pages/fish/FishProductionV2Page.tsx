import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Factory, ChevronRight, LayoutGrid, SlidersHorizontal, Table2 } from 'lucide-react';
import { usePoPrices, useProductionOrdersV2 } from '@/hooks/useFishProductionV2';
import type { ProdStatus } from '@/hooks/useFishProduction';
import { fmtDate, todayBangkok } from '@/lib/fishFormat';
import { filterProduction, hasPriceLimit, inStatus, NO_FILTER, PICKS, readFilter, type ProductionFilter } from '@/lib/productionFilter';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { ProdStatusBadge, TableSkeleton, EmptyState } from '@/components/fish/FishUi';
import { ProductionDateFilter, ProductionFilterChips, ProductionFilterPanel } from '@/components/fish/ProductionFilters';
import { ProductionSummary } from '@/components/fish/ProductionSummary';
import { ACCENT, inputCls, ACCENT_INK, focusRing } from '@/components/fish/fishUiShared';

// Flow v2, FR2-5.1 — one card per production order (one delivery schedule):
// customer, site, date, group, pieces and spec, no price. Open work first, by
// delivery date; large cards for tablets. v70 adds the summary by delivery
// date (?view=summary, so coming back from an order keeps it).

const P = th.fish.productionV2;
const S = th.fish.productionSummary;
const F = th.fish.productionFilter;
const NO_PRICES: ReadonlyMap<string, number> = new Map();
const STATUSES: ProdStatus[] = ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishProductionV2Page() {
  const { data: orders = [], isLoading } = useProductionOrdersV2();
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const summary = params.get('view') === 'summary';
  const [filter, setFilter] = useState<ProductionFilter>(() => readFilter(location.state));
  const [panel, setPanel] = useState(false);
  const change = (patch: Partial<ProductionFilter>) => setFilter(f => ({ ...f, ...patch }));
  const today = todayBangkok();

  // The filter rides on this history entry, so going back from an order keeps
  // it. Not in the address: that would put customer names there. Delayed, as
  // browsers limit how often an entry may be rewritten while typing.
  const { search, state } = location;
  useEffect(() => {
    if (JSON.stringify(readFilter(state)) === JSON.stringify(filter)) return;
    const t = window.setTimeout(() => navigate({ search }, { replace: true, state: filter }), 300);
    return () => window.clearTimeout(t);
  }, [filter, search, state, navigate]);
  const linkState = { list: { search, filter } };

  // Prices of the whole status, so changing another filter fetches nothing.
  const inScope = useMemo(() => orders.filter(o => inStatus(o, filter.status)), [orders, filter.status]);
  const { data: prices, error: priceError } = usePoPrices(summary ? inScope.map(o => o.po_id) : []);
  const { rows: list, options } = useMemo(
    () => filterProduction(inScope, filter, { today, prices: summary ? prices ?? NO_PRICES : undefined }),
    [inScope, filter, today, summary, prices]);
  // A price limit cannot be judged before the prices are here.
  const waiting = summary && hasPriceLimit(filter) && !prices && !priceError;
  const inPanel = PICKS.filter(k => filter[k].length > 0).length
    + (summary && (filter.priceMin.trim() || filter.priceMax.trim()) ? 1 : 0);
  const clear = inScope.length > 0 ? () => setFilter({ ...NO_FILTER, status: filter.status }) : undefined;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{P.subtitle}</p>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={filter.q} onChange={e => change({ q: e.target.value })} placeholder={P.search} className={`${inputCls} pl-9 py-2.5`} style={filterStyle} />
        </div>
        <select value={filter.status} onChange={e => change({ status: e.target.value })} className={`${inputCls} sm:w-48 py-2.5`} style={filterStyle} aria-label={th.fish.production.status}>
          <option value="OPEN">{P.openOnly}</option>
          <option value="">{P.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.prodStatus[s]}</option>)}
        </select>
        <button
          type="button" aria-expanded={panel} onClick={() => setPanel(o => !o)}
          className={cn('flex w-full items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 ease-out sm:w-auto', focusRing, panel || inPanel > 0 ? 'border-[var(--fish-accent)] bg-fish-soft text-fish-ink' : 'hover:bg-[var(--bg-alt)]')}
          style={panel || inPanel > 0 ? undefined : filterStyle}
        >
          <SlidersHorizontal size={15} aria-hidden />{F.open}{inPanel > 0 && ` (${inPanel})`}
        </button>
        <div role="group" aria-label={S.view} className="flex w-full gap-1 rounded-lg border p-1 sm:ml-auto sm:w-auto" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}>
          {([[false, S.cards, LayoutGrid], [true, S.title, Table2]] as const).map(([on, label, Icon]) => (
            <button
              key={label} type="button" aria-pressed={summary === on}
              onClick={() => navigate({ search: on ? '?view=summary' : '' }, { replace: true, state: filter })}
              className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 ease-out', focusRing, summary === on && 'bg-fish-soft text-fish-ink')}
              style={summary === on ? undefined : { color: 'var(--text-muted)' }}
            >
              <Icon size={15} aria-hidden />{label}
            </button>
          ))}
        </div>
      </div>

      <ProductionDateFilter filter={filter} today={today} onChange={change} />
      {panel && <ProductionFilterPanel filter={filter} options={options} withPrice={summary} onChange={change} />}
      {!isLoading && !waiting && <ProductionFilterChips filter={filter} withPrice={summary} shown={list.length} total={inScope.length} onChange={change} />}

      {isLoading || waiting ? (
        <TableSkeleton />
      ) : summary ? (
        <ProductionSummary orders={list} prices={prices} priceFailed={priceError ? (hasPriceLimit(filter) ? F.priceFailed : S.priceFailed) : null} linkState={linkState} onClearFilters={clear} />
      ) : list.length === 0 ? (
        <div className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {clear ? <EmptyState variant="noMatch" onClearFilters={clear} /> : <EmptyState icon={Factory} title={P.empty} />}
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
                state={linkState}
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
                    <span className="inline-flex items-center gap-0.5" style={{ color: ACCENT_INK }}>{P.open}<ChevronRight size={13} /></span>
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
