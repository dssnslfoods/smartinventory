import { useMemo, useState } from 'react';
import { Search, Loader2, Store, Radio } from 'lucide-react';
import { useSellableLots, type SellableLot } from '@/hooks/useFishPricing';
import { fmtKg, fmtBaht, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { SortHeader, Pager } from '@/components/fish/FishUi';
import { inputCls, compareBy, type SortDir } from '@/components/fish/fishUiShared';

// FR-2.4 — what sales may offer: lots with an approved price and stock left.
// v_sellable_lots has no cost column. Live through the price broadcast
// (migration_v28), with a 60 s poll as the fallback.

type Col = 'lot_no' | 'species' | 'available_kg' | 'approved_price_per_kg' | 'price_approved_at' | 'received_at';

const S = th.fish.sellable;
const PAGE_SIZE = 25;
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishSellablePage() {
  const { data: rows = [], isLoading, dataUpdatedAt } = useSellableLots();
  const [q, setQ] = useState('');
  const [speciesId, setSpeciesId] = useState('');
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'received_at', dir: 'asc' });
  const [page, setPage] = useState(1);

  const species = useMemo(() => {
    const m = new Map<string, string>();
    rows.forEach(r => m.set(r.species_id, r.species));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'th'));
  }, [rows]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const getters: Record<Col, (r: SellableLot) => string | number | null> = {
      lot_no: r => r.lot_no, species: r => r.species, available_kg: r => r.available_kg,
      approved_price_per_kg: r => r.approved_price_per_kg, price_approved_at: r => r.price_approved_at,
      received_at: r => r.received_at,
    };
    return rows
      .filter(r => (!needle || r.lot_no.toLowerCase().includes(needle)) && (!speciesId || r.species_id === speciesId))
      .sort(compareBy(getters[sort.col], sort.dir));
  }, [rows, q, speciesId, sort]);

  const pages = Math.ceil(list.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const onSort = (col: Col) =>
    setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{S.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{S.subtitle}</p>
        </div>
        {dataUpdatedAt > 0 && (
          <span className="shrink-0 inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
            <Radio size={13} className="text-emerald-500" />
            {S.updatedAt(fmtDateTime(new Date(dataUpdatedAt).toISOString()))}
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-64">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={th.fish.lots.lotNo} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
        <select value={speciesId} onChange={e => { setSpeciesId(e.target.value); setPage(1); }} className={`${inputCls} sm:w-48`} style={filterStyle}>
          <option value="">{th.fish.lots.allSpecies}</option>
          {species.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Store size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{rows.length === 0 ? S.empty : th.common.noData}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <SortHeader label={th.fish.lots.lotNo}      col="lot_no"                sort={sort} onSort={onSort} />
                    <SortHeader label={th.fish.species}         col="species"               sort={sort} onSort={onSort} />
                    <SortHeader label={th.fish.pricing.available} col="available_kg"        sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={S.price}                 col="approved_price_per_kg" sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={S.approvedAt}            col="price_approved_at"     sort={sort} onSort={onSort} />
                    <SortHeader label={th.fish.lots.receivedAt} col="received_at"           sort={sort} onSort={onSort} />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                    <tr key={r.lot_id}>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.lot_no}</td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{r.species}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(r.available_kg)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold" style={{ color: '#0891b2' }}>{fmtBaht(r.approved_price_per_kg)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDateTime(r.price_approved_at)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.received_at)}</td>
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

export default FishSellablePage;
