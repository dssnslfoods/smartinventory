import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag, Search, Gavel, History, CheckCircle2, Users, TrendingUp, TrendingDown } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { usePoolGroupBalance, type PoolGroupBalance } from '@/hooks/useFishLotsV2';
import { usePriceBroadcast } from '@/hooks/useFishPricing';
import { useBookingLines, useBookings, type BookingLine } from '@/hooks/useFishBookingsV2';
import { useUserDirectory } from '@/hooks/useFishAllocations';
import {
  usePriceRounds, useSpeciesPrices, useV2GroupCosts, useSetSpeciesPrice,
  type GroupCost, type SpeciesPrice,
} from '@/hooks/useFishPricingV2';
import { marginPct, parsePrice, priceChange, bookingTotals } from '@/lib/fishPriceRounds';
import { priceCards, type PriceCard } from '@/lib/fishPriceCards';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton, BookingStatusBadge, Pager, TableSkeleton, EmptyState } from '@/components/fish/FishUi';
import { ACCENT, inputCls, inputStyle, ACCENT_INK } from '@/components/fish/fishUiShared';

// Flow v2 (v73) — one selling price per species and weight class, whatever
// each lot cost. purchase / admin set it, in as many rounds as needed, and it
// takes effect at once; ho_sales and executive read. The cost of every lot on
// hand is listed under the price. Every reader here is a cost role (route
// guard + RLS).

type Status = 'noprice' | 'priced';
type View = 'all' | Status | 'history';
type Dialog =
  | { kind: 'set' | 'history'; classId: string }
  | { kind: 'track'; classId: string; roundId: string | null }
  | null;

const P  = th.fish.pricing;
const P2 = th.fish.pricingV2;
const PAGE_SIZE = 25;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

// One look per card status: the colour band, the pill and its icon.
const STATUS_LOOK: Record<Status, { band: string; pill: string; Icon: typeof Tag }> = {
  noprice: { band: '#f43f5e', pill: 'bg-rose-100 text-rose-700 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300', Icon: Tag },
  priced:  { band: '#10b981', pill: 'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300', Icon: CheckCircle2 },
};
const ORDER: Record<Status, number> = { noprice: 0, priced: 1 };

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return (
    <th className={cn('px-3 py-2.5 text-xs font-semibold whitespace-nowrap', right ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>
      {children}
    </th>
  );
}

function Td({ children, right, muted, className }: { children: React.ReactNode; right?: boolean; muted?: boolean; className?: string }) {
  return (
    <td className={cn('px-3 py-2.5', right && 'text-right tabular-nums', className)} style={{ color: muted ? 'var(--text-muted)' : 'var(--text)' }}>
      {children}
    </td>
  );
}

function ActBtn({ onClick, children, solid }: { onClick: () => void; children: React.ReactNode; solid?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors',
        solid ? 'text-white border-transparent hover:opacity-90' : 'hover:bg-[var(--bg-alt)]',
      )}
      style={solid ? { backgroundColor: ACCENT } : { borderColor: 'var(--border)', color: 'var(--text)' }}
    >
      {children}
    </button>
  );
}

function MarginPill({ price, cost }: { price: number | null; cost: number | null }) {
  const m = marginPct(price, cost);
  if (m === null) return null;
  return (
    <span className={cn('inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums',
      m >= 0 ? 'bg-emerald-50 text-emerald-700 [.dark_&]:bg-emerald-900/30 [.dark_&]:text-emerald-300'
             : 'bg-red-50 text-red-700 [.dark_&]:bg-red-900/30 [.dark_&]:text-red-300')}>
      {m >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}{P2.marginPct(m.toFixed(1))}
    </span>
  );
}

export function FishPricingV2Page() {
  const role = useFishRole();
  const canSet = role === 'purchase' || role === 'admin';

  usePriceBroadcast();
  const { data: rounds = [] } = usePriceRounds();
  const { data: prices = [], isLoading } = useSpeciesPrices();
  const { data: pool = [], isLoading: poolLoading } = usePoolGroupBalance();
  const { data: costs = new Map<string, GroupCost>() } = useV2GroupCosts();
  const { data: users = [] } = useUserDirectory();
  const { data: bookingLines = [] } = useBookingLines();

  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);

  const names = useMemo(() => new Map(users.map(u => [u.id, u.full_name ?? '–'])), [users]);
  // Each lot's round points back to its size's round and weight class.
  const lotRound = useMemo(() => new Map(rounds.map(r => [r.id, r])), [rounds]);
  // Pieces still booked at each price round of a size (released ones excluded).
  const booked = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of bookingLines) {
      const id = lotRound.get(l.price_round_id)?.species_price_id;
      if (id) m.set(id, (m.get(id) ?? 0) + l.open_pcs);
    }
    return m;
  }, [bookingLines, lotRound]);

  const cards = useMemo(() => priceCards(pool, prices, costs), [pool, prices, costs]);
  const statusOf = (c: PriceCard<PoolGroupBalance, SpeciesPrice>): Status => (c.current ? 'priced' : 'noprice');

  const needle = q.trim().toLowerCase();
  const matches = (...v: string[]) => !needle || v.some(x => x.toLowerCase().includes(needle));

  const counts = { all: cards.length, noprice: 0, priced: 0 } as Record<'all' | Status, number>;
  for (const c of cards) counts[statusOf(c)] += 1;
  const shown = cards
    .filter(c => (view === 'all' || statusOf(c) === view) && matches(c.species, c.weight_class, ...c.lots.map(l => l.lot_no)))
    .sort((a, b) => ORDER[statusOf(a)] - ORDER[statusOf(b)] || a.species.localeCompare(b.species, 'th') || a.min_kg - b.min_kg);
  const history = prices.filter(r => matches(r.species, r.weight_class));
  const pages = Math.ceil(history.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));

  const views: { id: View; label: string; count?: number; dot?: string }[] = [
    { id: 'all',     label: P2.filterAll,     count: counts.all },
    { id: 'noprice', label: P2.filterNoPrice, count: counts.noprice, dot: STATUS_LOOK.noprice.band },
    { id: 'priced',  label: P2.filterPriced,  count: counts.priced,  dot: STATUS_LOOK.priced.band },
    { id: 'history', label: P2.tabHistory },
  ];

  const card = (c: PriceCard<PoolGroupBalance, SpeciesPrice>) => {
    const status = statusOf(c);
    const look = STATUS_LOOK[status];
    const cur = c.current;
    const label = `${c.species} ${c.weight_class}`;
    return (
      <article key={c.weight_class_id} aria-label={label} data-status={status}
        className="rounded-2xl border overflow-hidden flex flex-col shadow-sm hover:shadow-md transition-shadow"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <div className="h-1.5" style={{ backgroundColor: look.band }} />
        <div className="p-4 flex flex-col gap-3 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 text-base font-bold leading-tight" style={{ color: 'var(--text)' }}>{c.species} <span style={{ color: ACCENT_INK }}>{c.weight_class}</span></h3>
            <span className={cn('inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap', look.pill)} title={P2.cardStatusHint[status]}>
              <look.Icon size={13} />{P2.cardStatus[status]}
            </span>
          </div>

          {/* Stock and cost, every lot together */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <Tile label={P2.availPcs} value={fmtPcs(c.available_pcs)} sub={P2.stock(fmtPcs(c.available_pcs), fmtPcs(c.on_hand_pcs))} />
            <Tile label={P2.onHandKg} value={fmtKg(c.on_hand_kg)} sub={P2.lotCount(c.lots.length)} />
            {c.cost.pcs === null
              ? <Tile label={th.fish.lotsV2.costPerKg} value={fmtBaht(c.cost.kg)} />
              : <Tile label={P2.avgCostPcs} value={fmtBaht(c.cost.pcs)} sub={c.cost.kg === null ? undefined : `≈ ${fmtBaht(c.cost.kg)}/กก.`} />}
          </div>

          {/* The price in force */}
          <div className="rounded-xl px-3 py-2.5 flex items-end justify-between gap-2" style={{ backgroundColor: 'var(--bg-alt)' }}>
            {cur ? (
              <>
                <div>
                  <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{P2.currentPrice}</span>
                  <span className="text-2xl font-extrabold tabular-nums" style={{ color: 'var(--text)' }} data-testid="current-price">{fmtBaht(cur.price_per_kg)}</span>
                  <span className="ml-1 text-xs" style={{ color: 'var(--text-muted)' }}>{P2.perKg}</span>
                </div>
                <div className="text-right space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{P2.roundNo(cur.round_no)} · {fmtDateTime(cur.set_at)}</span>
                  <MarginPill price={cur.price_per_kg} cost={c.cost.kg} />
                </div>
              </>
            ) : (
              <span className="text-sm font-medium" style={{ color: 'var(--text-muted)' }}>{P2.noPriceYet}</span>
            )}
          </div>

          {/* What each lot cost: for setting the price, not part of it */}
          <details className="rounded-lg border px-3 py-2" style={{ borderColor: 'var(--border)' }}>
            <summary className="text-xs font-semibold cursor-pointer" style={{ color: 'var(--text-muted)' }}>{P2.lotCosts(c.lots.length)}</summary>
            <ul className="mt-1.5 space-y-1">
              {c.lots.map(l => {
                const gc = costs.get(l.lot_group_id);
                return (
                  <li key={l.lot_group_id} className="flex items-center justify-between gap-2 text-xs">
                    <Link to={`/fish/lots/${l.lot_id}`} className="font-mono hover:underline" style={{ color: ACCENT_INK }}>{l.lot_no}</Link>
                    <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {P2.lotLine(fmtPcs(l.available_pcs), gc?.pcs == null ? null : fmtBaht(gc.pcs), fmtBaht(gc?.kg ?? null))}
                    </span>
                    {cur && <MarginPill price={cur.price_per_kg} cost={gc?.kg ?? null} />}
                  </li>
                );
              })}
            </ul>
          </details>

          {/* Price history, each round with its bookings */}
          <div>
            <h4 className="text-xs font-semibold mb-1.5 flex items-center gap-1" style={{ color: 'var(--text-muted)' }}><History size={12} />{P2.historyMini}</h4>
            {c.rounds.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P2.historyNone}</p>
            ) : (
              <ol className="space-y-1" aria-label={P2.historyMini}>
                {c.rounds.slice(0, 4).map(r => {
                  const n = booked.get(r.id) ?? 0;
                  return (
                    <li key={r.id} className="flex items-center gap-2 text-xs">
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: r.superseded_at ? '#9ca3af' : '#10b981' }} />
                      <span className="w-12 shrink-0" style={{ color: 'var(--text-muted)' }}>{P2.roundNo(r.round_no)}</span>
                      <span className="w-16 shrink-0 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtBaht(r.price_per_kg)}</span>
                      <span className="hidden sm:inline truncate" style={{ color: 'var(--text-muted)' }}>{fmtDateTime(r.set_at)}</span>
                      <button type="button" onClick={() => setDialog({ kind: 'track', classId: c.weight_class_id, roundId: r.id })}
                        className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium hover:bg-[var(--bg-alt)] whitespace-nowrap"
                        style={{ borderColor: 'var(--border)', color: n > 0 ? ACCENT : 'var(--text-muted)' }}>
                        <Users size={11} />{P2.bookedBtn(fmtPcs(n))}
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
            {c.rounds.length > 4 && (
              <button type="button" onClick={() => setDialog({ kind: 'history', classId: c.weight_class_id })} className="mt-1 text-[11px] hover:underline" style={{ color: ACCENT_INK }}>
                {P2.moreHistory(c.rounds.length)}
              </button>
            )}
          </div>

          <div className="mt-auto pt-2 flex flex-wrap gap-2 border-t" style={{ borderColor: 'var(--border)' }}>
            {canSet && (
              <ActBtn solid={status === 'noprice'} onClick={() => setDialog({ kind: 'set', classId: c.weight_class_id })}><Gavel size={13} />{P.actSetPrice}</ActBtn>
            )}
            <ActBtn onClick={() => setDialog({ kind: 'track', classId: c.weight_class_id, roundId: null })}><Users size={13} />{P2.trackBtn}</ActBtn>
            <ActBtn onClick={() => setDialog({ kind: 'history', classId: c.weight_class_id })}><History size={13} />{P.actHistory}</ActBtn>
          </div>
        </div>
      </article>
    );
  };

  const picked = dialog ? cards.find(c => c.weight_class_id === dialog.classId) : undefined;
  const pickedLabel = picked ? `${picked.species} ${picked.weight_class}` : '';

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold leading-snug" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>{P2.subtitle}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap rounded-xl border p-1 gap-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }} role="tablist">
          {views.map(t => (
            <button
              key={t.id}
              role="tab"
              aria-selected={view === t.id}
              onClick={() => { setView(t.id); setPage(1); }}
              className={cn('inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm transition-colors', view === t.id ? 'text-white font-semibold' : 'hover:bg-[var(--bg-alt)]')}
              style={view === t.id ? { backgroundColor: ACCENT } : { color: 'var(--text)' }}
            >
              {t.dot && <span className="w-2 h-2 rounded-full" style={{ backgroundColor: t.dot }} />}
              {t.label}
              {t.count !== undefined && (
                <span className={cn('text-[11px] px-1.5 rounded-full tabular-nums', view === t.id ? 'bg-white/25' : 'bg-[var(--bg-alt)]')}>{t.count}</span>
              )}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72 ml-auto">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={P2.searchPh} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
      </div>

      {isLoading || poolLoading ? (
        <TableSkeleton />
      ) : view !== 'history' ? (
        shown.length === 0 ? (
          <div className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
            <Empty text={cards.length === 0 ? P2.emptyGroups : P2.emptyFilter} />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">{shown.map(card)}</div>
        )
      ) : (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          {history.length === 0 ? <Empty text={P.emptyHistory} /> : (
            <>
              <RoundTable rows={history.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)} names={names} booked={booked} withSize />
              <Pager page={current} pages={pages} total={history.length} onPage={setPage} />
            </>
          )}
        </div>
      )}

      {dialog?.kind === 'set' && picked && (
        <SetPriceDialog card={picked} label={pickedLabel} names={names} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'history' && picked && (
        <Modal title={`${P2.historyTitle} · ${pickedLabel}`} onClose={() => setDialog(null)} width="max-w-4xl">
          {picked.rounds.length === 0
            ? <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{P.emptyHistory}</p>
            : <RoundTable rows={picked.rounds} names={names} booked={booked} />}
        </Modal>
      )}
      {dialog?.kind === 'track' && picked && (
        <BookingTrackDialog
          label={pickedLabel}
          rounds={picked.rounds}
          lines={bookingLines.filter(l => lotRound.get(l.price_round_id)?.weight_class_id === dialog.classId)}
          roundOf={id => lotRound.get(id)?.species_price_id ?? null}
          initialRound={dialog.roundId}
          names={names}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg px-2 py-2 border" style={{ borderColor: 'var(--border)' }}>
      <span className="block text-[10px] leading-tight" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="block text-sm font-bold tabular-nums" style={{ color: 'var(--text)' }}>{value}</span>
      {sub && <span className="block text-[10px] leading-tight tabular-nums" style={{ color: 'var(--text-muted)' }}>{sub}</span>}
    </div>
  );
}

/** Who booked at each price round of a size: bookings, pieces, what went into sales orders. */
function BookingTrackDialog({ label, rounds, lines, roundOf, initialRound, names, onClose }: {
  label: string; rounds: SpeciesPrice[]; lines: BookingLine[]; roundOf: (lotRoundId: string) => string | null;
  initialRound: string | null; names: Map<string, string>; onClose: () => void;
}) {
  const { data: bookings = [] } = useBookings();
  const [roundId, setRoundId] = useState<string | null>(initialRound);
  const byBooking = useMemo(() => new Map(bookings.map(b => [b.id, b])), [bookings]);
  const roundById = useMemo(() => new Map(rounds.map(r => [r.id, r])), [rounds]);
  const rows = lines
    .filter(l => roundId === null || roundOf(l.price_round_id) === roundId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const sum = bookingTotals(rows);

  return (
    <Modal title={`${P2.trackTitle} · ${label}`} onClose={onClose} width="max-w-5xl">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={P2.round}>
        {[{ id: null as string | null, text: P2.allRounds }, ...rounds.map(r => ({ id: r.id as string | null, text: `${P2.roundNo(r.round_no)} · ${fmtBaht(r.price_per_kg)}` }))].map(c => (
          <button key={c.id ?? 'all'} type="button" role="tab" aria-selected={roundId === c.id} onClick={() => setRoundId(c.id)}
            className={cn('px-3 py-1 rounded-full text-xs font-medium border transition-colors', roundId === c.id ? 'text-white border-transparent' : 'hover:bg-[var(--bg-alt)]')}
            style={roundId === c.id ? { backgroundColor: ACCENT } : { borderColor: 'var(--border)', color: 'var(--text)' }}>
            {c.text}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" aria-label={P2.trackTitle}>
        <Tile label={P2.sumBookings} value={fmtPcs(sum.bookings)} />
        <Tile label={P2.sumPcs} value={fmtPcs(sum.pcs)} />
        <Tile label={P2.sumInSo} value={fmtPcs(sum.inSo)} />
        <Tile label={P2.sumOpen} value={fmtPcs(sum.open)} />
        <Tile label={P2.sumReleased} value={fmtPcs(sum.released)} />
      </div>
      {rows.length === 0 ? (
        <p className="text-sm py-6 text-center" style={{ color: 'var(--text-muted)' }}>{P2.trackEmpty}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--border)' }}>
          <table className="w-full text-sm">
            <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <Th>{P2.colBooking}</Th><Th>{P2.colCustomer}</Th><Th>{P2.colSales}</Th><Th>{P2.colBookedAt}</Th><Th>{P2.colRound}</Th>
              <Th right>{P2.colPcs}</Th><Th right>{P2.colReleased}</Th><Th right>{P2.colInSo}</Th><Th right>{P2.colOpen}</Th><Th>{P2.colStatus}</Th>
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {rows.map(l => {
                const b = byBooking.get(l.booking_id);
                const r = roundById.get(roundOf(l.price_round_id) ?? '');
                return (
                  <tr key={l.line_id}>
                    <Td className="font-mono text-xs whitespace-nowrap"><Link to={`/fish/bookings/${l.booking_id}`} className="hover:underline" style={{ color: ACCENT_INK }}>{l.booking_no}</Link></Td>
                    <Td>{b?.customer?.name ?? '–'}</Td>
                    <Td muted>{l.sales_user_id ? names.get(l.sales_user_id) ?? '–' : '–'}</Td>
                    <Td className="whitespace-nowrap">{fmtDateTime(l.created_at)}</Td>
                    <Td className="whitespace-nowrap">{r ? `${P2.roundNo(r.round_no)} · ` : ''}{fmtBaht(l.price_per_kg)}</Td>
                    <Td right>{fmtPcs(l.pcs)}</Td>
                    <Td right muted>{fmtPcs(l.released_pcs)}</Td>
                    <Td right>{fmtPcs(l.in_so_pcs)}</Td>
                    <Td right><span className="font-semibold">{fmtPcs(l.open_pcs)}</span></Td>
                    <Td><BookingStatusBadge status={l.booking_status} /></Td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

/** FR2-2.5 — the rounds of a size: the price, when, and who set it. */
function RoundTable({ rows, names, booked, withSize }: {
  rows: SpeciesPrice[]; names: Map<string, string>; booked: Map<string, number>; withSize?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
          <Th>{P2.setAt}</Th>
          {withSize && <><Th>{P.species}</Th><Th>{P2.weightClass}</Th></>}
          <Th>{P2.round}</Th><Th right>{P.price}</Th><Th right>{P2.bookedPcs}</Th><Th>{P.status}</Th><Th>{P2.setBy}</Th><Th>{P.note}</Th>
        </tr></thead>
        <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {rows.map(r => (
            <tr key={r.id}>
              <Td className="whitespace-nowrap">{fmtDateTime(r.set_at)}</Td>
              {withSize && <><Td>{r.species}</Td><Td>{r.weight_class}</Td></>}
              <Td>{P2.roundNo(r.round_no)}</Td>
              <Td right><span className="font-medium">{fmtBaht(r.price_per_kg)}</span></Td>
              <Td right>{(booked.get(r.id) ?? 0).toLocaleString('th-TH')}</Td>
              <Td>{r.superseded_at ? P2.replaced : P2.inForce}</Td>
              <Td muted>{r.set_by ? names.get(r.set_by) ?? '–' : '–'}</Td>
              <Td muted>{r.note ?? ''}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <EmptyState icon={Tag} title={text} />
  );
}

// ── Dialogs ───────────────────────────────────────────────────────────────────

function PriceField({ value, onChange, cost, hint }: { value: string; onChange: (v: string) => void; cost: number | null; hint?: string }) {
  const m = marginPct(parsePrice(value), cost);
  const parts = [hint, m !== null ? `${P2.margin} ${P2.marginPct(m.toFixed(1))}` : undefined].filter(Boolean);
  return (
    <Field label={P.price} hint={parts.length ? parts.join(' · ') : undefined}>
      <input type="number" inputMode="decimal" min="0" step="0.01" value={value} onChange={e => onChange(e.target.value)} className={inputCls} style={inputStyle} autoFocus aria-label={P.price} />
    </Field>
  );
}

function checkPrice(s: string): { price: number } | { error: string } {
  if (s.trim() === '') return { error: P.priceRequired };
  const n = parsePrice(s);
  return n === null ? { error: P.priceNonNeg } : { price: n };
}

const signed = (n: number, text: string) => (n > 0 ? `+${text}` : text);

/** "+30.00 (+10.0%)", or that the price stays as it was. */
function changeText(price: number | null, from: number | null): string | null {
  const c = priceChange(price, from);
  if (c === null) return null;
  if (c.baht === 0) return P2.changeSame;
  return P2.change(signed(c.baht, fmtBaht(c.baht)), c.pct === null ? null : signed(c.pct, c.pct.toFixed(1)));
}

/** The size's earlier rounds, newest first, to set the next price against. */
function PriceReference({ rounds, names }: { rounds: SpeciesPrice[]; names: Map<string, string> }) {
  return (
    <section className="rounded-lg border overflow-hidden" style={{ borderColor: 'var(--border)' }}>
      <h3 className="px-3 py-2 text-xs font-semibold flex items-center gap-1" style={{ color: 'var(--text-muted)' }}><History size={12} />{P2.historyRef}</h3>
      {rounds.length === 0 ? (
        <p className="px-3 pb-3 text-sm" style={{ color: 'var(--text-muted)' }}>{P2.refNone}</p>
      ) : (
        <div className="max-h-56 overflow-auto">
          <table className="w-full text-sm" aria-label={P2.historyRef}>
            <thead className="sticky top-0"><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <Th>{P2.refRound}</Th><Th right>{P2.refPrice}</Th><Th right>{P2.refChange}</Th><Th>{P2.refWhen}</Th>
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {rounds.map((r, i) => (
                <tr key={r.id} className="align-top">
                  <Td className="whitespace-nowrap">
                    {P2.roundNo(r.round_no)}
                    {!r.superseded_at && <span className="block text-[11px] text-emerald-700 [.dark_&]:text-emerald-300">{P2.inForce}</span>}
                  </Td>
                  <Td right><span className="font-semibold">{fmtBaht(r.price_per_kg)}</span></Td>
                  <Td right muted className="whitespace-nowrap">{changeText(r.price_per_kg, rounds[i + 1]?.price_per_kg ?? null) ?? '–'}</Td>
                  <Td>
                    <span className="block whitespace-nowrap">{fmtDateTime(r.set_at)}</span>
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                      {[r.set_by ? names.get(r.set_by) ?? '–' : '–', r.note].filter(Boolean).join(' · ')}
                    </span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SetPriceDialog({ card, label, names, onClose }: {
  card: PriceCard<PoolGroupBalance, SpeciesPrice>; label: string; names: Map<string, string>; onClose: () => void;
}) {
  const save = useSetSpeciesPrice();
  const cur = card.current?.price_per_kg ?? null;
  const [price, setPrice] = useState(cur !== null ? String(cur) : '');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const change = changeText(parsePrice(price), cur);

  const submit = async () => {
    const c = checkPrice(price);
    if ('error' in c) { setError(c.error); return; }
    try { await save.mutateAsync({ weightClassId: card.weight_class_id, price: c.price, note }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${P2.setTitle} · ${label}`}
      onClose={onClose}
      width="max-w-2xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P2.setBody}</p>
      <div className="text-sm">
        <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{card.cost.pcs === null ? th.fish.lotsV2.costPerKg : P2.avgCostPcs}</span>
        <span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(card.cost.pcs ?? card.cost.kg)}</span>
        {card.cost.pcs !== null && card.cost.kg !== null && <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{P2.costPerKgEst(fmtBaht(card.cost.kg))}</span>}
      </div>
      <PriceReference rounds={card.rounds} names={names} />
      <PriceField value={price} onChange={setPrice} cost={card.cost.kg} hint={card.current && change !== null ? P2.changeFrom(card.current.round_no, change) : undefined} />
      <Field label={P.setReason}>
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

export default FishPricingV2Page;
