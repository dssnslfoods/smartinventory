import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, AlertTriangle } from 'lucide-react';
import {
  usePoolSummary, usePipeline, usePipelineDocs, useMargin, useDeliveryReport,
  type MarginGroup, type PipelineKind, type PipelineRow,
} from '@/hooks/useFishDashboard';
import { bySpecies, marginPct, presetRange, type RangePreset } from '@/lib/fishReport';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtDate, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Pager, SortHeader } from '@/components/fish/FishUi';
import { compareBy, inputCls, type SortDir } from '@/components/fish/fishUiShared';

// FR-7.1–7.5 — read-only executive dashboard. Every figure comes from an rpt_*
// RPC that checks the role itself. Stock is "now"; the date range drives the
// pipeline (creation date), sales (delivery date) and deliveries (due date).

const B = th.fish.dashboard;
const KINDS: { kind: PipelineKind; label: string; statuses: Record<string, string> }[] = [
  { kind: 'demand',           label: th.fish.demands.title,     statuses: th.fish.demandStatus },
  { kind: 'allocation',       label: th.fish.allocations.title, statuses: th.fish.allocStatus },
  { kind: 'sales_order',      label: th.fish.orders.title,      statuses: th.fish.soStatus },
  { kind: 'production_order', label: th.fish.production.title,  statuses: th.fish.prodStatus },
  { kind: 'delivery',         label: th.fish.deliveries.list,   statuses: th.fish.deliveryStatus },
];
const GROUPS: MarginGroup[] = ['species', 'customer', 'day', 'week', 'month'];
const PRESETS: RangePreset[] = ['day', 'week', 'month', 'custom'];
const fieldStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;
const muted = { color: 'var(--text-muted)' } as const;
const ink = { color: 'var(--text)' } as const;

export function FishDashboardPage() {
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
          <h1 className="text-xl font-bold" style={ink}>{B.title}</h1>
          <p className="text-sm mt-0.5" style={muted}>{B.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border p-0.5" style={fieldStyle}>
            {PRESETS.map(p => (
              <button key={p} onClick={() => pick(p)} aria-pressed={preset === p}
                className={cn('px-3 py-1.5 rounded-md text-sm', preset === p ? 'text-white font-medium' : 'hover:bg-[var(--bg-alt)]')}
                style={preset === p ? { backgroundColor: '#0891b2' } : ink}>{B.presets[p]}</button>
            ))}
          </div>
          {preset === 'custom' ? (
            <span className="flex items-center gap-1.5">
              <input type="date" aria-label={B.from} value={range.from} onChange={e => setRange(r => ({ ...r, from: e.target.value }))} className={inputCls} style={fieldStyle} />
              <span style={muted}>–</span>
              <input type="date" aria-label={B.to} value={range.to} onChange={e => setRange(r => ({ ...r, to: e.target.value }))} className={inputCls} style={fieldStyle} />
            </span>
          ) : <span className="text-sm tabular-nums" style={muted}>{fmtDate(range.from)} – {fmtDate(range.to)}</span>}
        </div>
      </div>
      <Margin from={range.from} to={range.to} />
      <Pipeline from={range.from} to={range.to} />
      <DeliveryStatus from={range.from} to={range.to} />
      <Stock />
    </div>
  );
}

// ── Building blocks ───────────────────────────────────────────────────────────

function Section({ title, hint, right, loading, error, children }: {
  title: string; hint?: string; right?: React.ReactNode; loading: boolean; error: unknown; children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border p-4 space-y-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="font-semibold" style={ink}>{title}</h2>{hint && <p className="text-xs" style={muted}>{hint}</p>}</div>
        {right}
      </div>
      {error ? <p className="text-sm text-red-500">{errorMessage(error)}</p>
        : loading ? <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin" style={muted} /></div>
        : children}
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg px-4 py-3" style={{ backgroundColor: 'var(--bg-alt)' }}>
      <span className="block text-xs" style={muted}>{label}</span>
      <span className="block text-xl font-bold" style={ink}>{value}</span>
      {sub && <span className="block text-xs" style={muted}>{sub}</span>}
    </div>
  );
}

const TH = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <th className={cn('px-3 py-2 text-xs font-semibold whitespace-nowrap', right ? 'text-right' : 'text-left')} style={muted}>{children}</th>
);
const TD = ({ children, right }: { children: React.ReactNode; right?: boolean }) => (
  <td className={cn('px-3 py-2', right && 'text-right tabular-nums whitespace-nowrap')} style={ink}>{children}</td>
);
const Empty = ({ text }: { text: string }) => <p className="text-sm py-4" style={muted}>{text}</p>;

// ── FR-7.3 sales against cost ────────────────────────────────────────────────

function Margin({ from, to }: { from: string; to: string }) {
  const [group, setGroup] = useState<MarginGroup>('species');
  const { data = [], isLoading, error } = useMargin(from, to, group);
  const time = group === 'day' || group === 'week' || group === 'month';
  const rows = [...data].sort((a, b) => time ? a.group_key.localeCompare(b.group_key) : b.sales_amount - a.sales_amount);
  const t = rows.reduce((s, r) => ({ sales: s.sales + r.sales_amount, cost: s.cost + r.cost_amount, profit: s.profit + r.gross_profit, kg: s.kg + r.issued_kg }), { sales: 0, cost: 0, profit: 0, kg: 0 });
  const max = Math.max(1, ...rows.map(r => Math.max(r.sales_amount, r.cost_amount)));
  const pct = marginPct(t.sales, t.profit);
  const label = (r: { group_label: string }) => (time ? fmtDate(r.group_label) : r.group_label);

  return (
    <Section title={B.margin} hint={B.marginHint} loading={isLoading} error={error}
      right={
        <div className="w-44">
          <select aria-label={B.groupBy} value={group} onChange={e => setGroup(e.target.value as MarginGroup)} className={inputCls} style={fieldStyle}>
            {GROUPS.map(g => <option key={g} value={g}>{B.groups[g]}</option>)}
          </select>
        </div>
      }>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label={B.sales} value={fmtBaht(t.sales)} />
        <Tile label={B.cost} value={fmtBaht(t.cost)} sub={`${B.issued} ${fmtKg(t.kg)} ${th.fish.pool.unitKg}`} />
        <Tile label={B.profit} value={fmtBaht(t.profit)} />
        <Tile label={B.marginPct} value={pct === null ? '–' : `${pct.toFixed(1)}%`} />
      </div>
      {rows.length === 0 ? <Empty text={B.noSales} /> : (
        <>
          <div className="flex gap-4 text-xs" style={muted}>
            {([['sales', 'dash-sales'], ['cost', 'dash-cost']] as const).map(([k, c]) => (
              <span key={k} className="inline-flex items-center gap-1.5"><span className={`${c} inline-block w-2.5 h-2.5 rounded-sm`} />{B[k]}</span>
            ))}
          </div>
          <div className="space-y-3">
            {rows.slice(0, 12).map(r => (
              <div key={r.group_key} className="grid grid-cols-[7rem_1fr] sm:grid-cols-[11rem_1fr] gap-3 items-center group"
                title={`${label(r)}\n${B.sales} ${fmtBaht(r.sales_amount)}\n${B.cost} ${fmtBaht(r.cost_amount)}\n${B.profit} ${fmtBaht(r.gross_profit)}`}>
                <span className="text-sm truncate" style={ink}>{label(r)}</span>
                <span className="block border-l py-1 space-y-0.5 group-hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)' }}>
                  <span className="dash-sales block h-3.5 rounded-r" style={{ width: `${(r.sales_amount / max) * 100}%` }} />
                  <span className="dash-cost block h-3.5 rounded-r" style={{ width: `${(r.cost_amount / max) * 100}%` }} />
                </span>
              </div>
            ))}
            {rows.length > 12 && <p className="text-xs" style={muted}>{B.chartTop(12, rows.length)}</p>}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <TH>{B.groups[group]}</TH><TH right>{B.orders}</TH><TH right>{B.issued}</TH><TH right>{B.sales}</TH><TH right>{B.cost}</TH><TH right>{B.profit}</TH><TH right>{B.marginPct}</TH>
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {rows.map(r => (
                  <tr key={r.group_key}>
                    <TD>{label(r)}</TD><TD right>{r.so_count}</TD><TD right>{fmtKg(r.issued_kg)}</TD><TD right>{fmtBaht(r.sales_amount)}</TD>
                    <TD right>{fmtBaht(r.cost_amount)}</TD><TD right>{fmtBaht(r.gross_profit)}</TD><TD right>{marginPct(r.sales_amount, r.gross_profit)?.toFixed(1) ?? '–'}</TD>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}

// ── FR-7.2 pipeline ──────────────────────────────────────────────────────────

function Pipeline({ from, to }: { from: string; to: string }) {
  const { data = [], isLoading, error } = usePipeline(from, to);
  const [open, setOpen] = useState<PipelineRow | null>(null);
  return (
    <Section title={B.pipeline} hint={B.pipelineHint} loading={isLoading} error={error}>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
        {KINDS.map(({ kind, label, statuses }) => (
          <div key={kind} className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
            <h3 className="text-sm font-semibold mb-1.5" style={ink}>{label}</h3>
            {Object.keys(statuses).map(s => {
              const row = data.find(r => r.kind === kind && r.status === s);
              return (
                <button key={s} disabled={!row} onClick={() => setOpen(row!)}
                  className="w-full flex items-baseline justify-between gap-2 px-1.5 py-1 rounded text-sm text-left enabled:hover:bg-[var(--bg-alt)] disabled:opacity-50">
                  <span style={ink}>{statuses[s]}</span>
                  <span className="text-right">
                    <span className="font-semibold tabular-nums" style={ink}>{row?.doc_count ?? 0}</span>
                    {row && <span className="block text-[11px] tabular-nums" style={muted}>{fmtKg(row.qty_kg)} {th.fish.pool.unitKg}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {open && <Documents row={open} from={from} to={to} onClose={() => setOpen(null)} />}
    </Section>
  );
}

const LINK: Record<PipelineKind, (id: string) => string> = {
  demand: () => '/fish/demands', allocation: () => '/fish/allocations',
  sales_order: id => `/fish/orders/${id}`, production_order: id => `/fish/production/${id}`, delivery: id => `/fish/deliveries/${id}`,
};

function Documents({ row, from, to, onClose }: { row: PipelineRow; from: string; to: string; onClose: () => void }) {
  const { data = [], isLoading, error } = usePipelineDocs(from, to, row.kind, row.status);
  const k = KINDS.find(x => x.kind === row.kind)!;
  return (
    <Modal title={`${k.label} · ${k.statuses[row.status]} (${row.doc_count})`} onClose={onClose} width="max-w-2xl">
      {error ? <p className="text-sm text-red-500">{errorMessage(error)}</p> : isLoading ? <Loader2 size={18} className="animate-spin" style={muted} /> : (
        <div className="table-wrap">
          <table className="w-full text-sm min-w-[560px]">
            <thead><tr><TH>{B.docNo}</TH><TH>{B.party}</TH><TH right>{th.fish.pool.unitKg}</TH><TH right>{B.amount}</TH><TH right>{B.createdOn}</TH></tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {data.map(d => (
                <tr key={d.doc_id}>
                  <TD><Link to={LINK[row.kind](d.doc_id)} className="font-mono text-xs hover:underline" style={{ color: '#0891b2' }}>{d.doc_no}</Link></TD>
                  <TD>{d.party}</TD><TD right>{fmtKg(d.qty_kg)}</TD><TD right>{fmtBaht(d.amount)}</TD><TD right>{fmtDate(d.created_on)}</TD>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

// ── FR-7.4 deliveries ────────────────────────────────────────────────────────

function DeliveryStatus({ from, to }: { from: string; to: string }) {
  const { data = [], isLoading, error } = useDeliveryReport(from, to);
  const late = data.filter(r => r.is_current && r.is_late).sort((a, b) => b.days_late - a.days_late);
  const statuses = Object.entries(th.fish.deliveryStatus);
  return (
    <Section title={B.delivery} hint={B.deliveryHint} loading={isLoading} error={error}>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {statuses.map(([s, label]) => <Tile key={s} label={label} value={String(data.filter(r => r.delivery_status === s).length)} />)}
        <Tile label={B.late} value={String(late.length)} />
      </div>
      {late.length === 0 ? <Empty text={B.noLate} /> : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <TH>{th.fish.deliveries.soNo}</TH><TH>{th.fish.deliveries.customer}</TH><TH>{th.fish.deliveries.dueDate}</TH><TH>{B.soStatus}</TH><TH>{th.fish.deliveries.deliveryNo}</TH><TH right>{B.daysLate}</TH>
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {late.map(r => (
                <tr key={r.so_id}>
                  <TD><Link to={`/fish/orders/${r.so_id}`} className="font-mono text-xs hover:underline" style={{ color: '#0891b2' }}>{r.so_no}</Link></TD>
                  <TD>{r.customer_name}</TD><TD>{fmtDate(r.delivery_date)}</TD>
                  <TD>{th.fish.soStatus[r.so_status as keyof typeof th.fish.soStatus]}</TD>
                  <TD>{r.delivery_id ? <Link to={`/fish/deliveries/${r.delivery_id}`} className="font-mono text-xs hover:underline" style={{ color: '#0891b2' }}>{r.delivery_no}</Link> : '–'}</TD>
                  <td className="px-3 py-2 text-right tabular-nums font-medium text-red-600 dark:text-red-400"><span className="inline-flex items-center gap-1"><AlertTriangle size={13} />{r.days_late}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ── FR-7.1 stock ─────────────────────────────────────────────────────────────

type LotCol = 'lot_no' | 'species' | 'on_hand_kg' | 'held_kg' | 'available_kg' | 'stock_value' | 'age_days';
const PAGE = 25;

function Stock() {
  const { data, isLoading, error } = usePoolSummary();
  const [sort, setSort] = useState<{ col: LotCol; dir: SortDir }>({ col: 'age_days', dir: 'desc' });
  const [page, setPage] = useState(1);
  const species = useMemo(() => bySpecies(data ?? []), [data]);
  const lots = useMemo(() => [...(data ?? [])].sort(compareBy(r => r[sort.col], sort.dir)), [data, sort]);
  const t = species.reduce((s, r) => ({ on: s.on + r.on_hand, held: s.held + r.held, av: s.av + r.available, v: s.v + r.value }), { on: 0, held: 0, av: 0, v: 0 });
  const pages = Math.ceil(lots.length / PAGE);
  const cur = Math.min(page, Math.max(pages, 1));
  const onSort = (col: LotCol) => setSort(s => ({ col, dir: s.col === col && s.dir === 'desc' ? 'asc' : 'desc' }));
  const kg = th.fish.pool.unitKg;

  return (
    <Section title={B.stock} hint={B.stockHint} loading={isLoading} error={error}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label={`${th.fish.terms.onHand} (${kg})`} value={fmtKg(t.on)} />
        <Tile label={`${th.fish.terms.held} (${kg})`} value={fmtKg(t.held)} />
        <Tile label={`${th.fish.terms.available} (${kg})`} value={fmtKg(t.av)} />
        <Tile label={B.stockValue} value={fmtBaht(t.v)} />
      </div>
      {lots.length === 0 ? <Empty text={th.fish.pool.empty} /> : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <TH>{th.fish.species}</TH><TH right>{th.fish.pool.lots}</TH><TH right>{th.fish.terms.onHand}</TH><TH right>{th.fish.terms.held}</TH><TH right>{th.fish.terms.available}</TH><TH right>{B.stockValue}</TH><TH right>{B.oldest}</TH>
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {species.map(s => (
                  <tr key={s.species_id}><TD>{s.species}</TD><TD right>{s.lots}</TD><TD right>{fmtKg(s.on_hand)}</TD><TD right>{fmtKg(s.held)}</TD><TD right>{fmtKg(s.available)}</TD><TD right>{fmtBaht(s.value)}</TD><TD right>{s.oldest}</TD></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border)' }}>
            <table className="w-full text-sm">
              <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <SortHeader label={th.fish.lots.lotNo} col="lot_no" sort={sort} onSort={onSort} />
                <SortHeader label={th.fish.species} col="species" sort={sort} onSort={onSort} />
                <SortHeader label={th.fish.terms.onHand} col="on_hand_kg" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={th.fish.terms.held} col="held_kg" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={th.fish.terms.available} col="available_kg" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={B.stockValue} col="stock_value" sort={sort} onSort={onSort} align="right" />
                <SortHeader label={th.fish.pool.ageDays} col="age_days" sort={sort} onSort={onSort} align="right" />
              </tr></thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {lots.slice((cur - 1) * PAGE, cur * PAGE).map(r => (
                  <tr key={r.lot_id}>
                    <TD><Link to={`/fish/lots/${r.lot_id}`} className="font-mono text-xs hover:underline" style={{ color: '#0891b2' }}>{r.lot_no}</Link></TD>
                    <TD>{r.species}</TD><TD right>{fmtKg(r.on_hand_kg)}</TD><TD right>{fmtKg(r.held_kg)}</TD><TD right>{fmtKg(r.available_kg)}</TD><TD right>{fmtBaht(r.stock_value)}</TD><TD right>{r.age_days}</TD>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={cur} pages={pages} total={lots.length} onPage={setPage} />
          </div>
        </>
      )}
    </Section>
  );
}

export default FishDashboardPage;
