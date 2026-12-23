import { useMemo, useState } from 'react';
import { Search, Fish } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { usePoolGroupBalance, type PoolGroupBalance } from '@/hooks/useFishLotsV2';
import { fmtKg, fmtDate, daysSince } from '@/lib/fishFormat';
import { avgKg } from '@/lib/fishLotGroups';
import { th } from '@/i18n/th';
import { SortHeader, Pager, DepletedBadge, TableSkeleton, EmptyState } from '@/components/fish/FishUi';
import { inputCls, compareBy, type SortDir, ACCENT_INK, focusRing } from '@/components/fish/fishUiShared';
import { cn } from '@/utils/format';
import { LotDetailV2 } from './FishLotDetailV2Page';

// Flow v2, FR2-1.5 — the pool per lot and weight class, counted in pieces and
// kg, from v2_pool_balance (no cost columns, so production may read it).
// Held pieces stay 0 until bookings arrive in R4.

type Col = 'lot_no' | 'species' | 'weight_class' | 'received_at' | 'age'
         | 'on_hand_pcs' | 'held_pcs' | 'available_pcs' | 'on_hand_kg' | 'avg_kg';

const PAGE_SIZE = 25;
const P  = th.fish.pool;
const P2 = th.fish.poolV2;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

type ClassSum = {
  key: string; speciesId: string; species: string; weightClassId: string; weightClass: string;
  minKg: number; groups: number; on: number; held: number; avail: number; kg: number;
};

export function FishPoolV2Page() {
  const role = useFishRole();
  // The lot's detail shows its cost, which production must not see.
  const canOpenLot = role !== null && role !== 'production';
  const { data: rows = [], isLoading } = usePoolGroupBalance();

  const [q, setQ] = useState('');
  const [speciesId, setSpeciesId] = useState('');
  const [classId, setClassId] = useState('');
  const [sort, setSort] = useState<{ col: Col; dir: SortDir }>({ col: 'received_at', dir: 'asc' });
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);

  // Summary per species × weight class, over every row (not just the page).
  const byClass = useMemo(() => {
    const m = new Map<string, ClassSum>();
    for (const r of rows) {
      const key = r.weight_class_id;
      const s = m.get(key) ?? {
        key, speciesId: r.species_id, species: r.species, weightClassId: r.weight_class_id,
        weightClass: r.weight_class, minKg: r.min_kg, groups: 0, on: 0, held: 0, avail: 0, kg: 0,
      };
      s.groups += 1; s.on += r.on_hand_pcs; s.held += r.held_pcs; s.avail += r.available_pcs; s.kg += r.on_hand_kg;
      m.set(key, s);
    }
    return [...m.values()].sort((a, b) => a.species.localeCompare(b.species, 'th') || a.minKg - b.minKg);
  }, [rows]);

  const species = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of byClass) m.set(s.speciesId, s.species);
    return [...m.entries()];
  }, [byClass]);

  const totals = byClass.reduce(
    (t, s) => ({ on: t.on + s.on, held: t.held + s.held, avail: t.avail + s.avail, kg: t.kg + s.kg }),
    { on: 0, held: 0, avail: 0, kg: 0 },
  );

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const getters: Record<Col, (r: PoolGroupBalance) => string | number | null> = {
      lot_no:        r => r.lot_no,
      species:       r => r.species,
      weight_class:  r => r.min_kg,
      received_at:   r => r.received_at,
      age:           r => daysSince(r.received_at),
      on_hand_pcs:   r => r.on_hand_pcs,
      held_pcs:      r => r.held_pcs,
      available_pcs: r => r.available_pcs,
      on_hand_kg:    r => r.on_hand_kg,
      avg_kg:        r => r.avg_kg,
    };
    return rows
      .filter(r => (!needle || r.lot_no.toLowerCase().includes(needle))
        && (!speciesId || r.species_id === speciesId)
        && (!classId || r.weight_class_id === classId))
      .sort(compareBy(getters[sort.col], sort.dir));
  }, [rows, q, speciesId, classId, sort]);

  const pages = Math.ceil(list.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const pageRows = list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const onSort = (col: Col) =>
    setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));
  const classOptions = byClass.filter(c => !speciesId || c.speciesId === speciesId);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{P2.subtitle}</p>
      </div>

      {/* ── Totals ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: `${P2.onHandPcs}`, value: fmtPcs(totals.on) },
          { label: `${P2.heldPcs}`,   value: fmtPcs(totals.held) },
          { label: `${P2.availPcs}`,  value: fmtPcs(totals.avail), strong: true },
          { label: `${P2.onHandKg}`,  value: fmtKg(totals.kg) },
        ].map(c => (
          <div key={c.label} className="rounded-xl border p-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{c.label}</span>
            <span className={cn('block text-2xl tabular-nums', c.strong ? 'font-bold' : 'font-semibold')} style={{ color: c.strong ? ACCENT_INK : 'var(--text)' }}>
              {c.value}
            </span>
          </div>
        ))}
      </div>

      {/* ── By species × weight class ── */}
      {byClass.length > 0 && (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <h2 className="px-4 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{P2.byClass}</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]" aria-label={P2.byClass}>
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[th.fish.species, th.fish.lotsV2.weightClass, P2.groups, P2.onHandPcs, P2.heldPcs, P2.availPcs, P2.onHandKg, P2.avgKg].map((h, i) => (
                    <th key={h} className={cn('px-4 py-2 text-xs font-semibold', i < 2 ? 'text-left' : 'text-right')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {byClass.map(s => (
                  <tr
                    key={s.key}
                    onClick={() => { setSpeciesId(s.speciesId); setClassId(prev => (prev === s.weightClassId ? '' : s.weightClassId)); setPage(1); }}
                    className={cn('cursor-pointer transition-colors hover:bg-[var(--bg-alt)]', classId === s.weightClassId && 'bg-cyan-50 dark:bg-cyan-950/30')}
                  >
                    <td className="px-4 py-2" style={{ color: 'var(--text)' }}>{s.species}</td>
                    <td className="px-4 py-2" style={{ color: 'var(--text)' }}>{s.weightClass}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{s.groups}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(s.on)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(s.held)}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtPcs(s.avail)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(s.kg)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>{fmtKg(avgKg(s.kg, s.on))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── By lot × group ── */}
      <div>
        <div className="flex flex-wrap items-center gap-2.5 mb-3">
          <h2 className="mr-auto text-sm font-semibold" style={{ color: 'var(--text)' }}>{P2.byGroup}</h2>
          <div className="relative w-full sm:w-56">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={th.fish.lots.lotNo} className={`${inputCls} pl-9`} style={filterStyle} />
          </div>
          <select value={speciesId} onChange={e => { setSpeciesId(e.target.value); setClassId(''); setPage(1); }} className={`${inputCls} sm:w-44`} style={filterStyle} aria-label={th.fish.species}>
            <option value="">{th.fish.lots.allSpecies}</option>
            {species.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <select value={classId} onChange={e => { setClassId(e.target.value); setPage(1); }} className={`${inputCls} sm:w-44`} style={filterStyle} aria-label={th.fish.lotsV2.weightClass}>
            <option value="">{P2.allClasses}</option>
            {classOptions.map(c => <option key={c.key} value={c.weightClassId}>{speciesId ? c.weightClass : `${c.species} · ${c.weightClass}`}</option>)}
          </select>
        </div>

        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {isLoading ? (
            <TableSkeleton />
          ) : list.length === 0 ? (
            <EmptyState icon={Fish} variant={rows.length === 0 ? 'empty' : 'noMatch'} title={rows.length === 0 ? P.empty : undefined} />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[860px]" aria-label={P2.byGroup}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                      <SortHeader label={th.fish.lots.lotNo}          col="lot_no"        sort={sort} onSort={onSort} />
                      <SortHeader label={th.fish.species}             col="species"       sort={sort} onSort={onSort} />
                      <SortHeader label={th.fish.lotsV2.weightClass}  col="weight_class"  sort={sort} onSort={onSort} />
                      <SortHeader label={th.fish.lots.receivedAt}     col="received_at"   sort={sort} onSort={onSort} />
                      <SortHeader label={P.ageDays}                   col="age"           sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={P2.onHandPcs}                col="on_hand_pcs"   sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={P2.heldPcs}                  col="held_pcs"      sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={P2.availPcs}                 col="available_pcs" sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={P2.onHandKg}                 col="on_hand_kg"    sort={sort} onSort={onSort} align="right" />
                      <SortHeader label={P2.avgKg}                    col="avg_kg"        sort={sort} onSort={onSort} align="right" />
                    </tr>
                  </thead>
                  <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                    {pageRows.map(r => {
                      const empty = r.on_hand_pcs <= 0;
                      return (
                        <tr
                          key={r.lot_group_id}
                          onClick={canOpenLot ? () => setOpenId(r.lot_id) : undefined}
                          className={cn('transition-colors', canOpenLot && 'cursor-pointer hover:bg-[var(--bg-alt)]')}
                        >
                          <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>
                            {/* Reaches the row's click by keyboard too. */}
                            {canOpenLot ? <button type="button" className={`rounded hover:underline ${focusRing}`}>{r.lot_no}</button> : r.lot_no}
                          </td>
                          <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{r.species}</td>
                          <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{r.weight_class}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.received_at)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{daysSince(r.received_at) ?? '–'}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums whitespace-nowrap" style={{ color: empty ? 'var(--text-muted)' : 'var(--text)' }}>
                            {empty && <DepletedBadge className="mr-2" />}
                            {fmtPcs(r.on_hand_pcs)}
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(r.held_pcs)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtPcs(r.available_pcs)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(r.on_hand_kg)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>{fmtKg(r.avg_kg)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <Pager page={current} pages={pages} total={list.length} onPage={setPage} />
            </>
          )}
        </div>
      </div>

      {openId && <LotDetailV2 id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

export default FishPoolV2Page;
