import { useMemo, useState } from 'react';
import { Search, Loader2, Fish } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { usePoolBalance, type PoolBalance } from '@/hooks/useFishLots';
import { fmtKg, fmtDate, daysSince } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { SortHeader, Pager, DepletedBadge } from '@/components/fish/FishUi';
import { PoolLotDashboard } from '@/components/fish/PoolLotDashboard';
import { isDepletedKg } from '@/lib/lotInsights';
import { inputCls, compareBy, type SortDir } from '@/components/fish/fishUiShared';
import { cn } from '@/utils/format';

// D2 pool balance (BR-02), read from v_pool_balance — no cost columns, so
// production may see it. A row opens the lot dashboard popup; its ledger,
// allocations and the lot page link only for roles that can open a lot.

type Col = 'lot_no' | 'species' | 'received_at' | 'age' | 'on_hand_kg' | 'held_kg' | 'available_kg';

const PAGE_SIZE = 25;
const P = th.fish.pool;
const T = th.fish.terms;
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishPoolPage() {
  const role = useFishRole();
  const canOpenLot = role !== null && role !== 'production';
  const { data: rows = [], isLoading } = usePoolBalance();

  const [q, setQ] = useState('');
  const [speciesId, setSpeciesId] = useState('');
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'received_at', dir: 'asc' });
  const [page, setPage] = useState(1);
  const [openLotId, setOpenLotId] = useState<string | null>(null);
  const openLot = rows.find(r => r.lot_id === openLotId) ?? null;

  // Summary per species, over every lot (not just the filtered page).
  const bySpecies = useMemo(() => {
    const m = new Map<string, { id: string; name: string; lots: number; on: number; held: number; avail: number }>();
    for (const r of rows) {
      const s = m.get(r.species_id) ?? { id: r.species_id, name: r.species, lots: 0, on: 0, held: 0, avail: 0 };
      s.lots += 1; s.on += r.on_hand_kg; s.held += r.held_kg; s.avail += r.available_kg;
      m.set(r.species_id, s);
    }
    return [...m.values()].sort((a, b) => b.avail - a.avail);
  }, [rows]);

  const totals = bySpecies.reduce(
    (t, s) => ({ on: t.on + s.on, held: t.held + s.held, avail: t.avail + s.avail }),
    { on: 0, held: 0, avail: 0 },
  );

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const getters: Record<Col, (r: PoolBalance) => string | number | null> = {
      lot_no:       r => r.lot_no,
      species:      r => r.species,
      received_at:  r => r.received_at,
      age:          r => daysSince(r.received_at),
      on_hand_kg:   r => r.on_hand_kg,
      held_kg:      r => r.held_kg,
      available_kg: r => r.available_kg,
    };
    return rows
      .filter(r => (!needle || r.lot_no.toLowerCase().includes(needle)) && (!speciesId || r.species_id === speciesId))
      .sort(compareBy(getters[sort.col], sort.dir));
  }, [rows, q, speciesId, sort]);

  const pages = Math.ceil(list.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const pageRows = list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const onSort = (col: Col) =>
    setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{P.subtitle}</p>
      </div>

      {/* ── Totals ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: T.onHand, value: totals.on },
          { label: T.held, value: totals.held },
          { label: T.available, value: totals.avail, strong: true },
        ].map(c => (
          <div key={c.label} className="rounded-xl border p-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{c.label} ({P.unitKg})</span>
            <span className={cn('block text-2xl tabular-nums', c.strong ? 'font-bold' : 'font-semibold')} style={{ color: c.strong ? '#0891b2' : 'var(--text)' }}>
              {fmtKg(c.value)}
            </span>
          </div>
        ))}
      </div>

      {/* ── By species ── */}
      {bySpecies.length > 0 && (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <h2 className="px-4 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{P.bySpecies}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[th.fish.species, P.lots, T.onHand, T.held, T.available].map((h, i) => (
                    <th key={h} className={cn('px-4 py-2 text-xs font-semibold', i === 0 ? 'text-left' : 'text-right')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {bySpecies.map(s => (
                  <tr
                    key={s.id}
                    onClick={() => { setSpeciesId(prev => (prev === s.id ? '' : s.id)); setPage(1); }}
                    className={cn('cursor-pointer transition-colors hover:bg-[var(--bg-alt)]', speciesId === s.id && 'bg-cyan-50 dark:bg-cyan-950/30')}
                  >
                    <td className="px-4 py-2" style={{ color: 'var(--text)' }}>{s.name}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{s.lots}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(s.on)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(s.held)}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtKg(s.avail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── By lot ── */}
      <div>
        <div className="flex flex-wrap items-center gap-2.5 mb-3">
          <div className="mr-auto">
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{P.byLot}</h2>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{P.openHint}</p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={th.fish.lots.lotNo} className={`${inputCls} pl-9`} style={filterStyle} />
          </div>
          <select value={speciesId} onChange={e => { setSpeciesId(e.target.value); setPage(1); }} className={`${inputCls} sm:w-48`} style={filterStyle}>
            <option value="">{th.fish.lots.allSpecies}</option>
            {bySpecies.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>

        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {isLoading ? (
            <div className="flex items-center justify-center py-16">
              <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
            </div>
          ) : list.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2">
              <Fish size={30} style={{ color: 'var(--text-muted)' }} />
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{rows.length === 0 ? P.empty : th.common.noData}</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                      <SortHeader label={th.fish.lots.lotNo}      col="lot_no"       sort={sort} onSort={onSort} />
                      <SortHeader label={th.fish.species}         col="species"      sort={sort} onSort={onSort} />
                      <SortHeader label={th.fish.lots.receivedAt} col="received_at"  sort={sort} onSort={onSort} />
                      <SortHeader label={P.ageDays}               col="age"          sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={T.onHand}                col="on_hand_kg"   sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={T.held}                  col="held_kg"      sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={T.available}             col="available_kg" sort={sort} onSort={onSort} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {pageRows.map(r => (
                      <tr
                        key={r.lot_id}
                        onClick={() => setOpenLotId(r.lot_id)}
                        className="cursor-pointer transition-colors hover:bg-[var(--bg-alt)]"
                      >
                        <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.lot_no}</td>
                        <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{r.species}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.received_at)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{daysSince(r.received_at) ?? '–'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap" style={{ color: isDepletedKg(r.on_hand_kg) ? 'var(--text-muted)' : 'var(--text)' }}>
                          {isDepletedKg(r.on_hand_kg) && <DepletedBadge className="mr-2" />}
                          {fmtKg(r.on_hand_kg)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(r.held_kg)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtKg(r.available_kg)}</td>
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

      {openLot && (
        <PoolLotDashboard lot={openLot} all={rows} canSeeDetail={canOpenLot} onClose={() => setOpenLotId(null)} />
      )}
    </div>
  );
}

export default FishPoolPage;
