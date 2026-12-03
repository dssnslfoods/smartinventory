import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Lightbulb, ExternalLink, CalendarDays, Clock } from 'lucide-react';
import { useLotLedger, type PoolBalance } from '@/hooks/useFishLots';
import { useLotAllocations } from '@/hooks/useFishAllocations';
import { fmtKg, fmtDate, daysSince } from '@/lib/fishFormat';
import { allocSummary, isDepletedKg, lotFlow, pct, poolRank } from '@/lib/lotInsights';
import { th } from '@/i18n/th';
import { DepletedBadge, Modal } from '@/components/fish/FishUi';
import { ACCENT } from '@/components/fish/fishUiShared';

// Pool lot dashboard (popup on FishPoolPage). Cost-free like the pool page.
// purchase / ho_sales / executive / admin also read the lot's ledger and
// allocations (RLS allows them); production sees the balance row only.

const D = th.fish.pool.dash;
const T = th.fish.terms;

const COLORS = {
  consumed:  '#64748b',
  loss:      '#f43f5e',
  held:      '#f59e0b',
  available: '#0891b2',
} as const;

const ALLOC_COLORS: Record<string, string> = {
  ALLOCATED: '#f59e0b',
  CONFIRMED: '#0891b2',
  CONSUMED:  '#64748b',
  EXPIRED:   '#f43f5e',
  CANCELLED: '#cbd5e1',
};

const card = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' } as const;
const p1 = (n: number) => n.toFixed(1);

interface Segment { key: string; label: string; kg: number; color: string }

function Donut({ segments, center, sub }: { segments: Segment[]; center: string; sub: string }) {
  const total = segments.reduce((t, s) => t + s.kg, 0);
  const r = 52, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <svg viewBox="0 0 140 140" className="w-32 h-32 shrink-0" role="img" aria-label={`${sub} ${center}`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="var(--bg-alt)" strokeWidth="16" />
      {total > 0 && segments.filter(s => s.kg > 0).map(s => {
        const len = (s.kg / total) * c;
        const el = (
          <circle
            key={s.key} cx="70" cy="70" r={r} fill="none" stroke={s.color} strokeWidth="16"
            strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset}
            transform="rotate(-90 70 70)"
          />
        );
        offset += len;
        return el;
      })}
      <text x="70" y="68" textAnchor="middle" className="font-bold" style={{ fontSize: 20, fill: 'var(--text)' }}>{center}</text>
      <text x="70" y="88" textAnchor="middle" style={{ fontSize: 11, fill: 'var(--text-muted)' }}>{sub}</text>
    </svg>
  );
}

function Legend({ segments, whole }: { segments: Segment[]; whole: number }) {
  return (
    <ul className="space-y-2 text-sm flex-1 min-w-0">
      {segments.map(s => (
        <li key={s.key} className="flex items-start gap-2">
          <span className="w-2.5 h-2.5 rounded-sm shrink-0 mt-1.5" style={{ backgroundColor: s.color }} />
          <div className="min-w-0">
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{s.label}</span>
            <span className="tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtKg(s.kg)}</span>
            <span className="ml-1.5 tabular-nums text-xs" style={{ color: 'var(--text-muted)' }}>{p1(pct(s.kg, whole))}%</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Kpi({ label, value, color, strong }: { label: string; value: number; color?: string; strong?: boolean }) {
  return (
    <div className="rounded-lg border px-3 py-2" style={card}>
      <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{label} ({th.fish.pool.unitKg})</span>
      <span className={strong ? 'block text-lg font-bold tabular-nums' : 'block text-lg font-semibold tabular-nums'} style={{ color: color ?? 'var(--text)' }}>
        {fmtKg(value)}
      </span>
    </div>
  );
}

/** Horizontal bars, each as long as its share of the largest value. */
function FlowBars({ rows }: { rows: { label: string; kg: number; color: string; sign?: string }[] }) {
  const max = Math.max(...rows.map(r => Math.abs(r.kg)), 0);
  return (
    <div className="space-y-2">
      {rows.map(r => (
        <div key={r.label} className="grid grid-cols-[7.5rem_1fr_6.5rem] items-center gap-2 text-sm">
          <span className="truncate" style={{ color: 'var(--text-muted)' }}>{r.label}</span>
          <div className="h-3 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-alt)' }}>
            <div className="h-full rounded-full" style={{ width: `${pct(Math.abs(r.kg), max)}%`, backgroundColor: r.color }} />
          </div>
          <span className="text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{r.sign ?? ''}{fmtKg(Math.abs(r.kg))}</span>
        </div>
      ))}
    </div>
  );
}

/** Step line of the running balance. */
function Trend({ points }: { points: { at: string; balance: number }[] }) {
  const W = 320, H = 90, PAD = 6;
  // The line runs on to the moment the popup opened.
  const [now] = useState(() => Date.now());
  const t0 = new Date(points[0].at).getTime();
  const t1 = Math.max(now, new Date(points[points.length - 1].at).getTime());
  const span = Math.max(t1 - t0, 1);
  const max = Math.max(...points.map(p => p.balance), 1);
  const x = (at: number) => PAD + ((at - t0) / span) * (W - 2 * PAD);
  const y = (v: number) => H - PAD - (Math.max(v, 0) / max) * (H - 2 * PAD);
  let d = '';
  points.forEach((p, i) => {
    const px = x(new Date(p.at).getTime());
    d += i === 0 ? `M${px},${y(p.balance)}` : `H${px}V${y(p.balance)}`;
  });
  d += `H${x(t1)}`;
  const area = `${d}V${H - PAD}H${x(t0)}Z`;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-24" preserveAspectRatio="none" role="img" aria-label={D.balanceTrend}>
        <path d={area} fill={ACCENT} opacity="0.12" />
        <path d={d} fill="none" stroke={ACCENT} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
        <span>{fmtDate(points[0].at)}</span>
        <span>{fmtDate(new Date(t1).toISOString())}</span>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border p-4" style={card}>
      <h3 className="text-xs font-semibold mb-3 uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{title}</h3>
      {children}
    </section>
  );
}

export function PoolLotDashboard({
  lot, all, canSeeDetail, onClose,
}: {
  lot: PoolBalance;
  all: PoolBalance[];
  /** purchase / ho_sales / executive / admin: ledger, allocations and the lot page. */
  canSeeDetail: boolean;
  onClose: () => void;
}) {
  const { data: ledger = [], isLoading: ledgerLoading } = useLotLedger(canSeeDetail ? lot.lot_id : undefined);
  const { data: allocs = [], isLoading: allocLoading } = useLotAllocations(lot.lot_id, canSeeDetail);
  const loading = canSeeDetail && (ledgerLoading || allocLoading);

  const flow = useMemo(() => (canSeeDetail && ledger.length > 0 ? lotFlow(ledger) : null), [canSeeDetail, ledger]);
  const alloc = useMemo(() => allocSummary(allocs, D.unnamed), [allocs]);
  const rank = useMemo(() => poolRank(lot, all), [lot, all]);
  const age = daysSince(lot.received_at);
  const depleted = isDepletedKg(lot.on_hand_kg);

  // Composition: with the ledger, of everything that came in; without it, of what is on hand.
  const loss = flow && flow.adjusted < 0 ? -flow.adjusted : 0;
  const segments: Segment[] = [
    ...(flow ? [{ key: 'consumed', label: D.consumed, kg: flow.consumed, color: COLORS.consumed }] : []),
    ...(loss > 0 ? [{ key: 'loss', label: D.adjusted, kg: loss, color: COLORS.loss }] : []),
    { key: 'held', label: T.held, kg: lot.held_kg, color: COLORS.held },
    { key: 'available', label: T.available, kg: lot.available_kg, color: COLORS.available },
  ];
  const whole = segments.reduce((t, s) => t + s.kg, 0);
  const usedPct = flow ? pct(flow.consumed + loss, whole) : 0;

  const insights: string[] = [];
  if (depleted) insights.push(D.insDepleted);
  if (flow) {
    insights.push(flow.consumed > 0 ? D.insUsed(p1(pct(flow.consumed, flow.received)), fmtKg(flow.consumed)) : D.insUntouched);
    if (flow.adjusted < 0) insights.push(D.insLoss(fmtKg(-flow.adjusted)));
    if (flow.adjusted > 0) insights.push(D.insGain(fmtKg(flow.adjusted)));
  }
  if (!depleted) {
    if (isDepletedKg(lot.available_kg)) insights.push(D.insAllHeld);
    else {
      if (lot.held_kg > 0) insights.push(D.insHeld(p1(pct(lot.held_kg, lot.on_hand_kg))));
      insights.push(D.insFree(fmtKg(lot.available_kg)));
    }
  }
  if (rank.ageRank !== null && rank.rankedOf > 0) {
    insights.push(D.insOldest(rank.ageRank, rank.rankedOf));
    insights.push(D.insShare(p1(rank.speciesShare)));
  }
  const expired = alloc.byStatus.find(s => s.status === 'EXPIRED');
  if (expired) insights.push(D.insExpired(expired.count));

  const allocTotal = alloc.byStatus.reduce((t, s) => t + s.kg, 0);
  const salesMax = Math.max(...alloc.bySales.map(s => s.kg), 0);

  return (
    <Modal
      title={D.title(lot.lot_no)}
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          {canSeeDetail && (
            <Link
              to={`/fish/lots/${lot.lot_id}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white"
              style={{ backgroundColor: ACCENT }}
            >
              <ExternalLink size={15} /> {D.openLot}
            </Link>
          )}
          <button onClick={onClose} className="px-3.5 py-2 rounded-lg text-sm border" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
            {th.common.close}
          </button>
        </>
      }
    >
      {/* Header */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm">
        <span className="font-semibold" style={{ color: 'var(--text)' }}>{lot.species}</span>
        <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
          <CalendarDays size={14} /> {D.receivedOn} {fmtDate(lot.received_at)}
        </span>
        {age !== null && (
          <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <Clock size={14} /> {D.ageDays(age)}
          </span>
        )}
        {depleted && <DepletedBadge />}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--text-muted)' }}>
          <Loader2 size={18} className="animate-spin" /> {D.loading}
        </div>
      ) : (
        <>
          {/* KPI tiles */}
          <div className={flow ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5' : 'grid grid-cols-3 gap-2.5'}>
            {flow && <Kpi label={D.received} value={flow.received} />}
            <Kpi label={T.onHand} value={lot.on_hand_kg} />
            <Kpi label={T.held} value={lot.held_kg} color={COLORS.held} />
            <Kpi label={T.available} value={lot.available_kg} color={COLORS.available} strong />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <Section title={D.composition}>
              <div className="flex items-center gap-4">
                <Donut
                  segments={segments}
                  center={flow ? `${p1(usedPct)}%` : `${p1(pct(lot.available_kg, lot.on_hand_kg))}%`}
                  sub={flow ? D.usedPct : T.available}
                />
                <Legend segments={segments} whole={whole} />
              </div>
            </Section>

            {flow ? (
              <Section title={D.flow}>
                <FlowBars rows={[
                  { label: D.received, kg: flow.received, color: '#10b981', sign: '+' },
                  { label: D.consumed, kg: flow.consumed, color: COLORS.consumed, sign: '−' },
                  ...(flow.adjusted !== 0
                    ? [{ label: D.adjusted, kg: flow.adjusted, color: flow.adjusted < 0 ? COLORS.loss : '#10b981', sign: flow.adjusted < 0 ? '−' : '+' }]
                    : []),
                  { label: T.onHand, kg: flow.onHand, color: ACCENT, sign: '=' },
                ]} />
                {flow.timeline.length >= 2 && (
                  <div className="mt-4">
                    <p className="text-[11px] mb-1" style={{ color: 'var(--text-muted)' }}>{D.balanceTrend}</p>
                    <Trend points={flow.timeline} />
                  </div>
                )}
              </Section>
            ) : (
              <Section title={D.insights}>
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.limited}</p>
              </Section>
            )}
          </div>

          {canSeeDetail && (
            <Section title={D.allocations}>
              {alloc.byStatus.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.noAllocations}</p>
              ) : (
                <div className="space-y-4">
                  <div>
                    <div className="flex h-4 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-alt)' }}>
                      {alloc.byStatus.map(s => (
                        <div
                          key={s.status}
                          style={{ width: `${pct(s.kg, allocTotal)}%`, backgroundColor: ALLOC_COLORS[s.status] }}
                          title={`${th.fish.allocStatus[s.status]} ${fmtKg(s.kg)}`}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs">
                      {alloc.byStatus.map(s => (
                        <span key={s.status} className="inline-flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                          <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: ALLOC_COLORS[s.status] }} />
                          {th.fish.allocStatus[s.status]}
                          <span className="tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtKg(s.kg)}</span>
                          ({D.items(s.count)})
                        </span>
                      ))}
                    </div>
                  </div>

                  {alloc.bySales.length > 0 && (
                    <div>
                      <p className="text-[11px] mb-2" style={{ color: 'var(--text-muted)' }}>{D.bySales}</p>
                      <div className="space-y-1.5">
                        {alloc.bySales.slice(0, 6).map(s => (
                          <div key={s.name} className="grid grid-cols-[8rem_1fr_6.5rem] items-center gap-2 text-sm">
                            <span className="truncate" style={{ color: 'var(--text)' }}>{s.name}</span>
                            <div className="h-2.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-alt)' }}>
                              <div className="h-full rounded-full" style={{ width: `${pct(s.kg, salesMax)}%`, backgroundColor: COLORS.available }} />
                            </div>
                            <span className="text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(s.kg)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Section>
          )}

          {insights.length > 0 && (
            <section className="rounded-xl border p-4" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-alt)' }}>
              <h3 className="flex items-center gap-1.5 text-sm font-semibold mb-2" style={{ color: 'var(--text)' }}>
                <Lightbulb size={16} style={{ color: COLORS.held }} /> {D.insights}
              </h3>
              <ul className="list-disc pl-5 space-y-1 text-sm" style={{ color: 'var(--text)' }}>
                {insights.map(s => <li key={s}>{s}</li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </Modal>
  );
}
