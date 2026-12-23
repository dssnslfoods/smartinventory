import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Search, Boxes, Download } from 'lucide-react';
import { useFishRole, useFishSpecies } from '@/hooks/useFishQuery';
import { useFishFlowVersion } from '@/hooks/useFishMasterV2';
import { useAuctionLots, usePoolBalance, type AuctionLot, type LotStatus } from '@/hooks/useFishLots';
import { usePoolGroupBalance } from '@/hooks/useFishLotsV2';
import { fmtKg, fmtBaht, fmtDate, toCsv, downloadCsv } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { LotStatusBadge, SortHeader, Pager, DepletedBadge, TableSkeleton, EmptyState } from '@/components/fish/FishUi';
import { isDepletedKg } from '@/lib/lotInsights';
import { LotDetailV2 } from './FishLotDetailV2Page';
import { inputCls, compareBy, type SortDir, openDatePicker, focusRing } from '@/components/fish/fishUiShared';

// FR-1.5 — lot list: search, filter (date, species, status), sort, page, CSV.
// Readable by purchase, ho_sales, executive, admin (auction_lots RLS).

type Col = 'lot_no' | 'auction_date' | 'species' | 'total_pcs' | 'auctioned_qty_kg' | 'received_qty_kg'
         | 'total_cost' | 'cost_per_kg' | 'balance' | 'status';

const PAGE_SIZE = 25;
const STATUSES: LotStatus[] = ['AUCTIONED', 'IN_POOL', 'CANCELLED'];

const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishLotsPage() {
  const navigate = useNavigate();
  const role = useFishRole();
  const canCreate = role === 'purchase' || role === 'admin';
  // Flow v2 (R2): lots count whole fish. Since v66 they are bought by the
  // piece and never weighed as a lot, so v2 shows pieces and no kg columns.
  const { data: flow = 'v1' } = useFishFlowVersion();
  const showPcs = flow === 'v2';
  const { data: groupPool = [] } = usePoolGroupBalance();

  const { data: lots = [], isLoading } = useAuctionLots();
  const { data: balances = [] } = usePoolBalance();
  const { data: species = [] } = useFishSpecies();

  const [q, setQ]             = useState('');
  const [speciesId, setSp]    = useState('');
  const [status, setStatus]   = useState<LotStatus | ''>('');
  const [from, setFrom]       = useState('');
  const [to, setTo]           = useState('');
  const [sort, setSort]       = useState<{ col: Col; dir: SortDir }>({ col: 'auction_date', dir: 'desc' });
  const [page, setPage]       = useState(1);
  const [openId, setOpenId]   = useState<string | null>(null);

  const balanceByLot = useMemo(
    () => new Map(balances.map(b => [b.lot_id, b.on_hand_kg])),
    [balances],
  );
  const pcsByLot = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of groupPool) m.set(g.lot_id, (m.get(g.lot_id) ?? 0) + g.on_hand_pcs);
    return m;
  }, [groupPool]);
  const isV2Lot = (l: AuctionLot) => l.total_pcs !== null && l.total_pcs !== undefined;
  // kg for a v1 lot, pieces for a v2 lot.
  const balanceOf = (l: AuctionLot) => (l.status !== 'IN_POOL' ? null
    : isV2Lot(l) ? pcsByLot.get(l.id) ?? 0 : balanceByLot.get(l.id) ?? 0);
  // A lot in the pool with nothing left on hand has been used up (all booked, sold or produced).
  const isDepleted = (l: AuctionLot) => isDepletedKg(balanceOf(l));

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const filtered = lots.filter(l =>
      (!needle || l.lot_no.toLowerCase().includes(needle) || (l.source_name ?? '').toLowerCase().includes(needle))
      && (!speciesId || l.species_id === speciesId)
      && (!status || l.status === status)
      && (!from || l.auction_date >= from)
      && (!to || l.auction_date <= to)
    );
    const getters: Record<Col, (l: AuctionLot) => string | number | null> = {
      lot_no:           l => l.lot_no,
      auction_date:     l => l.auction_date,
      species:          l => l.species?.name_th ?? '',
      total_pcs:        l => l.total_pcs ?? null,
      auctioned_qty_kg: l => l.auctioned_qty_kg,
      received_qty_kg:  l => l.received_qty_kg,
      total_cost:       l => l.total_cost,
      cost_per_kg:      l => l.cost_per_kg,
      balance:          l => balanceOf(l),
      status:           l => l.status,
    };
    return [...filtered].sort(compareBy(getters[sort.col], sort.dir));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- balanceOf reads the two maps below
  }, [lots, q, speciesId, status, from, to, sort, balanceByLot, pcsByLot]);

  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const pageRows = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const onSort = (col: Col) =>
    setSort(s => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: 'asc' }));
  const resetPage = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };

  const L = th.fish.lots;

  const exportCsv = () => {
    if (showPcs) {
      const h2 = [L.lotNo, L.auctionDate, L.species, L.source, th.fish.lotsV2.totalPcs, L.totalCost,
        th.fish.lotsV2.onHandPcs, L.status, L.note];
      const d2 = rows.map(l => [
        l.lot_no, fmtDate(l.auction_date), l.species?.name_th ?? '', l.source_name ?? '',
        String(l.total_pcs ?? ''), l.total_cost.toFixed(2), String(balanceOf(l) ?? ''), th.fish.lotStatus[l.status], l.note ?? '',
      ]);
      downloadCsv('fish_lots', toCsv(h2, d2));
      return;
    }
    const headers = [L.lotNo, L.auctionDate, L.species, L.source, L.auctionedQty, L.unitPrice,
      L.otherCost, L.totalCost, L.receivedQty, L.costPerKg, L.balance, L.status, L.note];
    const data = rows.map(l => [
      l.lot_no, fmtDate(l.auction_date), l.species?.name_th ?? '', l.source_name ?? '',
      l.auctioned_qty_kg.toFixed(3), l.unit_price.toFixed(2), l.other_cost.toFixed(2),
      l.total_cost.toFixed(2), l.received_qty_kg?.toFixed(3) ?? '', l.cost_per_kg?.toFixed(4) ?? '',
      balanceOf(l)?.toFixed(3) ?? '', th.fish.lotStatus[l.status], l.note ?? '',
    ]);
    downloadCsv('fish_lots', toCsv(headers, data));
  };

  return (
    <div>
      {/* ── Heading ── */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 mb-5">
        <div className="min-w-0">
          <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>{L.title}</h1>
          <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{L.subtitle}</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button
            onClick={exportCsv}
            disabled={rows.length === 0}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border transition-colors hover:bg-[var(--bg-alt)] disabled:opacity-40"
            style={{ borderColor: 'var(--border)', color: 'var(--text)', backgroundColor: 'var(--bg-card)' }}
          >
            <Download size={15} />
            {L.exportCsv}
          </button>
          {canCreate && (
            <Link
              to="/fish/lots/new"
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white bg-fish-accent transition duration-150 ease-out hover:brightness-110 motion-safe:active:scale-[0.98] ${focusRing}`}
            >
              <Plus size={16} />
              {L.newLot}
            </Link>
          )}
        </div>
      </div>

      {/* ── Filters ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 mb-4">
        <div className="relative lg:col-span-2">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            value={q}
            onChange={e => resetPage(setQ)(e.target.value)}
            placeholder={L.searchHint}
            className={`${inputCls} pl-9`}
            style={filterStyle}
          />
        </div>
        <select value={speciesId} onChange={e => resetPage(setSp)(e.target.value)} className={inputCls} style={filterStyle}>
          <option value="">{L.allSpecies}</option>
          {species.map(s => <option key={s.id} value={s.id}>{s.name_th}</option>)}
        </select>
        <select value={status} onChange={e => resetPage(setStatus)(e.target.value as LotStatus | '')} className={inputCls} style={filterStyle}>
          <option value="">{L.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.lotStatus[s]}</option>)}
        </select>
        <div className="flex gap-1.5 items-center min-w-0 lg:col-span-2 [&>input]:min-w-0">
          <input type="date" onClick={openDatePicker} value={from} onChange={e => resetPage(setFrom)(e.target.value)} className={inputCls} style={filterStyle} title={L.dateFrom} aria-label={L.dateFrom} />
          <span style={{ color: 'var(--text-muted)' }}>–</span>
          <input type="date" onClick={openDatePicker} value={to} onChange={e => resetPage(setTo)(e.target.value)} className={inputCls} style={filterStyle} title={L.dateTo} aria-label={L.dateTo} />
        </div>
      </div>

      {/* ── Table ── */}
      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <TableSkeleton />
        ) : rows.length === 0 ? (
          <EmptyState icon={Boxes} variant={lots.length === 0 ? 'empty' : 'noMatch'} title={lots.length === 0 ? L.empty : undefined} />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <SortHeader label={L.lotNo}        col="lot_no"           sort={sort} onSort={onSort} />
                    <SortHeader label={L.auctionDate}  col="auction_date"     sort={sort} onSort={onSort} />
                    <SortHeader label={L.species}      col="species"          sort={sort} onSort={onSort} />
                    {showPcs && <SortHeader label={th.fish.lotsV2.totalPcs} col="total_pcs" sort={sort} onSort={onSort} align="right" />}
                    {!showPcs && <SortHeader label={L.auctionedQty} col="auctioned_qty_kg" sort={sort} onSort={onSort} align="right" />}
                    {!showPcs && <SortHeader label={L.receivedQty}  col="received_qty_kg"  sort={sort} onSort={onSort} align="right" />}
                    <SortHeader label={L.totalCost}    col="total_cost"       sort={sort} onSort={onSort} align="right" />
                    {!showPcs && <SortHeader label={L.costPerKg}    col="cost_per_kg"      sort={sort} onSort={onSort} align="right" />}
                    <SortHeader label={showPcs ? th.fish.lotsV2.onHandPcs : L.balance} col="balance" sort={sort} onSort={onSort} align="right" />
                    <SortHeader label={L.status}       col="status"           sort={sort} onSort={onSort} />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {pageRows.map(l => (
                    <tr
                      key={l.id}
                      // A v2 lot opens over the list, which keeps its filters and place;
                      // a v1 lot still has only its page.
                      onClick={() => (showPcs && isV2Lot(l) ? setOpenId(l.id) : navigate(`/fish/lots/${l.id}`))}
                      className="cursor-pointer hover:bg-[var(--bg-alt)] transition-colors"
                    >
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>
                        {/* Reaches the row's click by keyboard too. */}
                        <button type="button" className={`rounded hover:underline ${focusRing}`}>{l.lot_no}</button>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(l.auction_date)}</td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>
                        {l.species?.name_th ?? '–'}
                        {l.source_name && (
                          <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{l.source_name}</span>
                        )}
                      </td>
                      {showPcs && (
                        <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{l.total_pcs?.toLocaleString('th-TH') ?? '–'}</td>
                      )}
                      {!showPcs && <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(l.auctioned_qty_kg)}</td>}
                      {!showPcs && <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(l.received_qty_kg)}</td>}
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(l.total_cost)}</td>
                      {!showPcs && <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(l.cost_per_kg)}</td>}
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium whitespace-nowrap" style={{ color: isDepleted(l) ? 'var(--text-muted)' : 'var(--text)' }}>
                        {isDepleted(l) && <DepletedBadge className="mr-2" />}
                        {isV2Lot(l) ? (balanceOf(l)?.toLocaleString('th-TH') ?? '–') : fmtKg(balanceOf(l))}
                      </td>
                      <td className="px-3 py-2.5"><LotStatusBadge status={l.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={current} pages={pages} total={rows.length} onPage={setPage} />
          </>
        )}
      </div>

      {openId && <LotDetailV2 id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

export default FishLotsPage;
