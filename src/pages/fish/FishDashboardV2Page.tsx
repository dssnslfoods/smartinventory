import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import {
  useFulfilment, useMarginV2, usePoolSummaryV2, usePriceRounds, type MarginGroupV2, type PoolGroupRow,
} from '@/hooks/useFishDashboardV2';
import { marginPct, presetRange, type RangePreset } from '@/lib/fishReport';
import { MAIN_STAGES, STAGES, bySpeciesV2, fulfilmentSummary } from '@/lib/fishReportV2';
import { fmtBaht, fmtDate, fmtDateTime, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Pager, SortHeader } from '@/components/fish/FishUi';
import { Empty, RangePicker, Section, TD, TH, Tile } from '@/components/fish/DashboardBlocks';
import { fieldStyle, ink, muted } from '@/components/fish/dashboardStyles';
import { compareBy, inputCls, type SortDir, ACCENT_INK } from '@/components/fish/fishUiShared';

// Flow v2, FR2-7.1–7.4 — read-only executive dashboard in pieces and real kg.
// Every figure comes from an rpt2_* RPC that checks the role itself. Stock is
// "now"; the date range drives sales (issue day), price rounds (decision day)
// and fulfilment (delivery date).

const B = th.fish.dashboard;
const V = th.fish.dashboardV2;
const GROUPS: MarginGroupV2[] = ['species', 'customer', 'spec', 'day', 'week', 'month'];
const link = { color: ACCENT_INK } as const;

export function FishDashboardV2Page() {
  const [preset, setPreset] = useState<RangePreset>('month');
  const [range, setRange] = useState(() => presetRange('month', todayBangkok()));
  const pick = (p: RangePreset) => {
    setPreset(p);
    if (p !== 'custom') setRange(presetRange(p, todayBangkok()));
  };
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold leading-snug" style={ink}>{B.title}</h1>
          <p className="text-sm mt-1 leading-relaxed" style={muted}>{V.subtitle}</p>
        </div>
        <RangePicker preset={preset} range={range} onPreset={pick} onRange={setRange} />
      </div>
      <Margin from={range.from} to={range.to} />
      <Fulfilment from={range.from} to={range.to} />
      <Rounds from={range.from} to={range.to} />
      <Stock />
    </div>
  );
}

// ── FR2-7.3 sales against cost ───────────────────────────────────────────────

function Margin({ from, to }: { from: string; to: string }) {
  const [group, setGroup] = useState<MarginGroupV2>('species');
  const { data = [], isLoading, error } = useMarginV2(from, to, group);
  const time = group === 'day' || group === 'week' || group === 'month';
  const rows = [...data].sort((a, b) => time ? a.group_key.localeCompare(b.group_key) : b.sales_amount - a.sales_amount);
  const t = rows.reduce((s, r) => ({ sales: s.sales + r.sales_amount, cost: s.cost + r.cost_amount, profit: s.profit + r.gross_profit, kg: s.kg + r.issued_kg, pcs: s.pcs + r.pcs }), { sales: 0, cost: 0, profit: 0, kg: 0, pcs: 0 });
  const pct = marginPct(t.sales, t.profit);
  const label = (r: { group_label: string }) => (time ? fmtDate(r.group_label) : r.group_label);
  return (
    <Section title={B.margin} hint={V.marginHint} loading={isLoading} error={error}
      right={
        <div className="w-44">
          <select aria-label={B.groupBy} value={group} onChange={e => setGroup(e.target.value as MarginGroupV2)} className={inputCls} style={fieldStyle}>
            {GROUPS.map(g => <option key={g} value={g}>{V.groups[g]}</option>)}
          </select>
        </div>
      }>
      {/* Bento: profit is the lead figure (UI-LAYOUTS #7) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile big label={B.profit} value={fmtBaht(t.profit)} className="col-span-2 lg:row-span-2" />
        <Tile label={B.sales} value={fmtBaht(t.sales)} />
        <Tile label={B.cost} value={fmtBaht(t.cost)} sub={`${t.pcs} ตัว · ${fmtKg(t.kg)} ${th.fish.pool.unitKg}`} />
        <Tile label={B.marginPct} value={pct === null ? '–' : `${pct.toFixed(1)}%`} className="col-span-2" />
      </div>
      {rows.length === 0 ? <Empty text={V.noSales} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <TH>{V.groups[group]}</TH><TH right>{B.orders}</TH><TH right>{V.pcs}</TH><TH right>{B.issued}</TH>
              <TH right>{B.sales}</TH><TH right>{B.cost}</TH><TH right>{B.profit}</TH><TH right>{B.marginPct}</TH>
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {rows.map(r => (
                <tr key={r.group_key}>
                  <TD>{label(r)}</TD><TD right>{r.so_count}</TD><TD right>{r.pcs}</TD><TD right>{fmtKg(r.issued_kg)}</TD>
                  <TD right>{fmtBaht(r.sales_amount)}</TD><TD right>{fmtBaht(r.cost_amount)}</TD><TD right>{fmtBaht(r.gross_profit)}</TD>
                  <TD right>{marginPct(r.sales_amount, r.gross_profit)?.toFixed(1) ?? '–'}</TD>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ── FR2-7.4 production and delivery ─────────────────────────────────────────

function Fulfilment({ from, to }: { from: string; to: string }) {
  const { data = [], isLoading, error } = useFulfilment(from, to);
  const s = useMemo(() => fulfilmentSummary(data), [data]);
  const docLink = (r: { doc_id: string; doc_no: string }) =>
    r.doc_no.startsWith('BKG') ? `/fish/bookings/${r.doc_id}` : `/fish/orders/${r.doc_id}`;
  return (
    <Section title={V.fulfilment} hint={V.fulfilmentHint} loading={isLoading} error={error}>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {STAGES.filter(st => MAIN_STAGES.includes(st) || s.byStage[st].schedules > 0).map(st => <Tile key={st} label={V.stages[st]} value={String(s.byStage[st].schedules)} sub={`${s.byStage[st].pcs} ตัว`} />)}
        <Tile label={V.outstanding} value={String(s.outstanding)} sub={`${s.outstandingPcs} ตัว`} />
        <Tile label={V.late} value={String(s.late.length)} />
      </div>
      {s.late.length === 0 ? <Empty text={V.noLate} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <TH>{V.doc}</TH><TH>{th.fish.deliveries.customer}</TH><TH>{th.fish.deliveries.dueDate}</TH>
              <TH right>{V.pcs}</TH><TH>{V.stage}</TH><TH>{th.fish.productionV2.poNo}</TH><TH right>{B.daysLate}</TH>
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {s.late.map(r => (
                <tr key={r.schedule_id}>
                  <TD><Link to={docLink(r)} className="font-mono text-xs hover:underline" style={link}>{r.doc_no}</Link></TD>
                  <TD>{r.customer_name} · {r.site_name}</TD><TD>{fmtDate(r.delivery_date)}</TD><TD right>{r.pcs}</TD>
                  <TD>{V.stages[r.stage]}</TD><TD>{r.po_no ?? '–'}</TD>
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-fish-danger-ink"><span className="inline-flex items-center gap-1"><AlertTriangle size={13} />{r.days_late}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ── FR2-7.2 price rounds ─────────────────────────────────────────────────────

function Rounds({ from, to }: { from: string; to: string }) {
  const { data = [], isLoading, error } = usePriceRounds(from, to);
  return (
    <Section title={V.rounds} hint={V.roundsHint} loading={isLoading} error={error}>
      {data.length === 0 ? <Empty text={V.noRounds} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <TH>{th.fish.lots.lotNo}</TH><TH>{V.group}</TH><TH right>{V.round}</TH><TH right>{V.price}</TH><TH>{V.decidedAt}</TH>
              <TH right>{V.bookedPcs}</TH><TH right>{V.groupBooked}</TH><TH right>{V.soldOut}</TH>
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {data.map(r => (
                <tr key={r.round_id}>
                  <TD><span className="font-mono text-xs">{r.lot_no}</span></TD>
                  <TD>{r.species} {r.weight_class}</TD>
                  <TD right>{r.round_no}{r.ended_at ? '' : ` (${V.current})`}</TD>
                  <TD right>{fmtBaht(r.price_per_kg)}</TD>
                  <TD>{fmtDateTime(r.decided_at)}</TD>
                  <TD right>{r.booked_pcs}</TD>
                  <TD right>{r.group_booked_pcs} / {r.received_pcs ?? '–'}</TD>
                  <TD right>{r.days_to_sell_out === null ? V.notSoldOut : r.days_to_sell_out.toFixed(1)}</TD>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ── FR2-7.1 stock ────────────────────────────────────────────────────────────

type GroupCol = 'lot_no' | 'species' | 'on_hand_pcs' | 'held_pcs' | 'available_pcs' | 'cost_per_kg' | 'stock_value' | 'age_days';
const PAGE = 25;

function Stock() {
  const { data, isLoading, error } = usePoolSummaryV2();
  const [sort, setSort] = useState<{ col: GroupCol; dir: SortDir }>({ col: 'age_days', dir: 'desc' });
  const [page, setPage] = useState(1);
  const species = useMemo(() => bySpeciesV2(data ?? []), [data]);
  const groups = useMemo(() => [...(data ?? [])].sort(compareBy((r: PoolGroupRow) => r[sort.col], sort.dir)), [data, sort]);
  const t = species.reduce((s, r) => ({ on: s.on + r.on_hand_pcs, held: s.held + r.held_pcs, av: s.av + r.available_pcs, v: s.v + r.value }), { on: 0, held: 0, av: 0, v: 0 });
  const pages = Math.ceil(groups.length / PAGE);
  const cur = Math.min(page, Math.max(pages, 1));
  const onSort = (col: GroupCol) => setSort(s => ({ col, dir: s.col === col && s.dir === 'desc' ? 'asc' : 'desc' }));

  return (
    <Section title={B.stock} hint={V.stockHint} loading={isLoading} error={error}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label={V.onHandPcs} value={String(t.on)} />
        <Tile label={V.heldPcs} value={String(t.held)} />
        <Tile label={V.availablePcs} value={String(t.av)} />
        <Tile label={B.stockValue} value={fmtBaht(t.v)} />
      </div>
      {groups.length === 0 ? <Empty text={th.fish.pool.empty} /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <TH>{th.fish.species}</TH><TH right>{V.group}</TH><TH right>{V.onHandPcs}</TH><TH right>{V.heldPcs}</TH>
                <TH right>{V.availablePcs}</TH><TH right>{B.stockValue}</TH><TH right>{B.oldest}</TH>
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {species.map(s => (
                  <tr key={s.species_id}>
                    <TD>{s.species}</TD><TD right>{s.groups}</TD><TD right>{s.on_hand_pcs}</TD><TD right>{s.held_pcs}</TD>
                    <TD right>{s.available_pcs}</TD><TD right>{fmtBaht(s.value)}</TD><TD right>{s.oldest}</TD>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border)' }}>
            <table className="w-full text-sm">
              <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <SortHeader label={th.fish.lots.lotNo} col="lot_no" sort={sort} onSort={onSort} />
                <SortHeader label={V.group} col="species" sort={sort} onSort={onSort} />
                <SortHeader label={V.onHandPcs} col="on_hand_pcs" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={V.heldPcs} col="held_pcs" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={V.availablePcs} col="available_pcs" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={th.fish.lotsV2.costPerKg} col="cost_per_kg" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={B.stockValue} col="stock_value" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={th.fish.pool.ageDays} col="age_days" sort={sort} onSort={onSort} align="right" />
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {groups.slice((cur - 1) * PAGE, cur * PAGE).map(r => (
                  <tr key={r.lot_group_id}>
                    <TD><Link to={`/fish/lots/${r.lot_id}`} className="font-mono text-xs hover:underline" style={link}>{r.lot_no}</Link></TD>
                    <TD>{r.species} {r.weight_class}</TD><TD right>{r.on_hand_pcs}</TD><TD right>{r.held_pcs}</TD>
                    <TD right>{r.available_pcs}</TD><TD right>{r.cost_per_pcs === null ? fmtBaht(r.cost_per_kg) : `${fmtBaht(r.cost_per_pcs)}/${th.fish.lotsV2.pcs}`}</TD><TD right>{fmtBaht(r.stock_value)}</TD><TD right>{r.age_days}</TD>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={cur} pages={pages} total={groups.length} onPage={setPage} />
          </div>
        </>
      )}
    </Section>
  );
}

export default FishDashboardV2Page;
