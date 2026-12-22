import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Tag, Search, Send, Check, X as XIcon, Gavel, History, Clock, CheckCircle2, Users, TrendingUp, TrendingDown,
} from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { usePoolGroupBalance, type PoolGroupBalance } from '@/hooks/useFishLotsV2';
import { usePriceBroadcast } from '@/hooks/useFishPricing';
import { useBookingLines, useBookings, type BookingLine } from '@/hooks/useFishBookingsV2';
import { useUserDirectory } from '@/hooks/useFishAllocations';
import {
  usePriceRounds, useV2GroupCosts, useRequestPriceV2, useDecidePriceV2, useSetGroupPrice,
  type PriceRoundRow,
} from '@/hooks/useFishPricingV2';
import { roundsByGroup, marginPct, parsePrice, groupCardStatus, bookingTotals, type GroupCardStatus } from '@/lib/fishPriceRounds';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton, PriceStatusBadge, BookingStatusBadge, Pager, TableSkeleton, EmptyState } from '@/components/fish/FishUi';
import { ACCENT, inputCls, inputStyle, ACCENT_INK } from '@/components/fish/fishUiShared';

// Flow v2, FR2-2.1–2.5 — prices per weight-class group, in rounds. purchase
// asks; ho_sales / executive / admin decide; executive / admin may set a
// group's price directly. Buttons follow SRS v2 3.2; the fn2_* RPCs enforce
// the same rules. Every reader here is a cost role (route guard + RLS).
// One card per group (2026-12-14): its status (waiting for a price, waiting
// for approval, ready to sell) stands out, its recent rounds are listed, and
// each round opens who booked at that price.

type View = 'all' | GroupCardStatus | 'history';
type Target = { groupId: string; label: string; cost: number | null; costPcs: number | null };
type Dialog =
  | ({ kind: 'request' } & Target)
  | ({ kind: 'set'; current: number | null } & Target)
  | ({ kind: 'history' } & Target)
  | ({ kind: 'track'; roundId: string | null } & Target)
  | { kind: 'approve' | 'reject'; round: PriceRoundRow; label: string }
  | null;

const P  = th.fish.pricing;
const P2 = th.fish.pricingV2;
const PAGE_SIZE = 25;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

// One look per card status: the colour band, the pill and its icon.
const STATUS_LOOK: Record<GroupCardStatus, { band: string; pill: string; Icon: typeof Clock }> = {
  pending: { band: '#f59e0b', pill: 'bg-amber-100 text-amber-800 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300', Icon: Clock },
  noprice: { band: '#f43f5e', pill: 'bg-rose-100 text-rose-700 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300', Icon: Tag },
  priced:  { band: '#10b981', pill: 'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300', Icon: CheckCircle2 },
};
const ORDER: Record<GroupCardStatus, number> = { pending: 0, noprice: 1, priced: 2 };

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

function ActBtn({ onClick, children, tone, solid }: { onClick: () => void; children: React.ReactNode; tone?: 'ok' | 'bad'; solid?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors',
        solid ? 'text-white border-transparent hover:opacity-90' : 'hover:bg-[var(--bg-alt)]',
        !solid && tone === 'ok' && 'text-emerald-700 border-emerald-300 [.dark_&]:text-emerald-400 [.dark_&]:border-emerald-800',
        !solid && tone === 'bad' && 'text-red-600 border-red-300 [.dark_&]:text-red-400 [.dark_&]:border-red-800',
      )}
      style={solid ? { backgroundColor: tone === 'ok' ? '#059669' : ACCENT } : tone ? undefined : { borderColor: 'var(--border)', color: 'var(--text)' }}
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

const groupLabel = (lotNo: string | null, cls: string | null) => `${lotNo ?? '–'} · ${cls ?? '–'}`;

export function FishPricingV2Page() {
  const role = useFishRole();
  const canRequest = role === 'purchase' || role === 'admin';
  const canDecide  = role === 'ho_sales' || role === 'executive' || role === 'admin';
  const canSet     = role === 'executive' || role === 'admin';

  usePriceBroadcast();
  const { data: rounds = [], isLoading } = usePriceRounds();
  const { data: pool = [], isLoading: poolLoading } = usePoolGroupBalance();
  const { data: costs } = useV2GroupCosts();
  const { data: users = [] } = useUserDirectory();

  const [view, setView] = useState<View>('all');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);

  const byGroup = useMemo(() => roundsByGroup(rounds), [rounds]);
  const names = useMemo(() => new Map(users.map(u => [u.id, u.full_name ?? '–'])), [users]);
  // FR2-2.1: pieces still booked at each round's price (released ones excluded).
  const { data: bookingLines = [] } = useBookingLines();
  const booked = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of bookingLines) m.set(l.price_round_id, (m.get(l.price_round_id) ?? 0) + l.open_pcs);
    return m;
  }, [bookingLines]);
  const costOf = (groupId: string) => costs?.get(groupId) ?? { pcs: null, kg: null };

  const needle = q.trim().toLowerCase();
  const matches = (lotNo: string | null, species: string | null, cls: string | null) =>
    !needle || [lotNo, species, cls].some(v => (v ?? '').toLowerCase().includes(needle));

  // FR2-2.1: the groups still on hand, plus any with an open request.
  const cards = pool
    .filter(g => g.on_hand_pcs > 0 || byGroup.get(g.lot_group_id)?.pending)
    .map(g => ({ g, state: byGroup.get(g.lot_group_id), status: groupCardStatus(byGroup.get(g.lot_group_id)) }));
  const counts = { all: cards.length, noprice: 0, pending: 0, priced: 0 } as Record<'all' | GroupCardStatus, number>;
  for (const c of cards) counts[c.status] += 1;
  const shown = cards
    .filter(c => (view === 'all' || c.status === view) && matches(c.g.lot_no, c.g.species, c.g.weight_class))
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.g.lot_no.localeCompare(b.g.lot_no) || a.g.min_kg - b.g.min_kg);
  const history = rounds.filter(r => matches(r.lot_no, r.species, r.weight_class));
  const pages = Math.ceil(history.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));

  const target = (g: PoolGroupBalance): Target => ({
    groupId: g.lot_group_id, label: groupLabel(g.lot_no, g.weight_class),
    cost: costOf(g.lot_group_id).kg, costPcs: costOf(g.lot_group_id).pcs,
  });

  const views: { id: View; label: string; count?: number; dot?: string }[] = [
    { id: 'all',     label: P2.filterAll,     count: counts.all },
    { id: 'noprice', label: P2.filterNoPrice, count: counts.noprice, dot: STATUS_LOOK.noprice.band },
    { id: 'pending', label: P2.filterPending, count: counts.pending, dot: STATUS_LOOK.pending.band },
    { id: 'priced',  label: P2.filterPriced,  count: counts.priced,  dot: STATUS_LOOK.priced.band },
    { id: 'history', label: P2.tabHistory },
  ];

  const card = ({ g, state, status }: (typeof cards)[number]) => {
    const look = STATUS_LOOK[status];
    const cur = state?.current ?? null;
    const pend = state?.pending ?? null;
    const gc = costOf(g.lot_group_id);
    const label = groupLabel(g.lot_no, g.weight_class);
    // Newest first; requests not yet decided have no round number.
    const recent = [...(state?.rounds ?? [])].reverse();
    return (
      <article key={g.lot_group_id} aria-label={`${g.lot_no} · ${g.species} ${g.weight_class}`} data-status={status}
        className="rounded-2xl border overflow-hidden flex flex-col shadow-sm hover:shadow-md transition-shadow"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <div className="h-1.5" style={{ backgroundColor: look.band }} />
        <div className="p-4 flex flex-col gap-3 flex-1">
          {/* Who and where */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Link to={`/fish/lots/${g.lot_id}`} className="font-mono text-xs hover:underline" style={{ color: 'var(--text-muted)' }}>{g.lot_no}</Link>
              <h3 className="text-base font-bold leading-tight" style={{ color: 'var(--text)' }}>{g.species} <span style={{ color: ACCENT_INK }}>{g.weight_class}</span></h3>
            </div>
            <span className={cn('inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap', look.pill)} title={P2.cardStatusHint[status]}>
              <look.Icon size={13} />{P2.cardStatus[status]}
            </span>
          </div>

          {/* Stock and cost */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <Tile label={P2.availPcs} value={fmtPcs(g.available_pcs)} sub={P2.stock(fmtPcs(g.available_pcs), fmtPcs(g.on_hand_pcs))} />
            <Tile label={P2.onHandKg} value={fmtKg(g.on_hand_kg)} sub={g.avg_kg === null ? undefined : `${fmtKg(g.avg_kg)} ${P2.avgKg}`} />
            {gc.pcs === null
              ? <Tile label={th.fish.lotsV2.costPerKg} value={fmtBaht(gc.kg)} />
              : <Tile label={th.fish.lotsV2.costPerPcs} value={fmtBaht(gc.pcs)} sub={gc.kg === null ? undefined : `≈ ${fmtBaht(gc.kg)}/กก.`} />}
          </div>

          {/* The price in force */}
          <div className="rounded-xl px-3 py-2.5 flex items-end justify-between gap-2" style={{ backgroundColor: 'var(--bg-alt)' }}>
            {cur ? (
              <>
                <div>
                  <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{P2.currentPrice}</span>
                  <span className="text-2xl font-extrabold tabular-nums" style={{ color: 'var(--text)' }} data-testid="current-price">{fmtBaht(cur.approved_price_per_kg)}</span>
                  <span className="ml-1 text-xs" style={{ color: 'var(--text-muted)' }}>{P2.perKg}</span>
                </div>
                <div className="text-right space-y-1">
                  <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{P2.roundNo(cur.round_no ?? 0)} · {cur.source === 'DIRECT' ? P.sourceDirect : P.sourceRequest}</span>
                  <MarginPill price={cur.approved_price_per_kg} cost={gc.kg} />
                </div>
              </>
            ) : (
              <span className="text-sm font-medium" style={{ color: 'var(--text-muted)' }}>{P2.noPriceYet}</span>
            )}
          </div>

          {/* An open request */}
          {pend && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 [.dark_&]:bg-amber-900/20 [.dark_&]:border-amber-800 px-3 py-2.5 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm" style={{ color: 'var(--text)' }}>
                  <span className="font-semibold">{P2.pendingBox(fmtBaht(pend.requested_price_per_kg), pend.requested_by ? names.get(pend.requested_by) ?? '–' : '–')}</span>
                  <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {fmtDateTime(pend.created_at)}{cur ? ` · ${P2.pendingOver}` : ''}
                  </span>
                </div>
                <MarginPill price={pend.requested_price_per_kg} cost={pend.cost_per_kg_snapshot} />
              </div>
              {canDecide && (
                <div className="grid grid-cols-2 gap-2">
                  <ActBtn solid tone="ok" onClick={() => setDialog({ kind: 'approve', round: pend, label })}><Check size={13} />{P.actApprove}</ActBtn>
                  <ActBtn tone="bad" onClick={() => setDialog({ kind: 'reject', round: pend, label })}><XIcon size={13} />{P.actReject}</ActBtn>
                </div>
              )}
            </div>
          )}

          {/* Price history, each round with its bookings */}
          <div>
            <h4 className="text-xs font-semibold mb-1.5 flex items-center gap-1" style={{ color: 'var(--text-muted)' }}><History size={12} />{P2.historyMini}</h4>
            {recent.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P2.historyNone}</p>
            ) : (
              <ol className="space-y-1" aria-label={P2.historyMini}>
                {recent.slice(0, 4).map(r => {
                  const n = booked.get(r.id) ?? 0;
                  return (
                    <li key={r.id} className="flex items-center gap-2 text-xs">
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: r.status === 'APPROVED' ? '#10b981' : r.status === 'PENDING' ? '#f59e0b' : r.status === 'REJECTED' ? '#ef4444' : '#9ca3af' }} />
                      <span className="w-12 shrink-0" style={{ color: 'var(--text-muted)' }}>{r.round_no === null ? '–' : P2.roundNo(r.round_no)}</span>
                      <span className="w-16 shrink-0 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>
                        {fmtBaht(r.approved_price_per_kg ?? r.requested_price_per_kg)}
                      </span>
                      <PriceStatusBadge status={r.status} />
                      <span className="hidden sm:inline truncate" style={{ color: 'var(--text-muted)' }}>{fmtDateTime(r.decided_at ?? r.created_at)}</span>
                      {r.round_no !== null && (
                        <button type="button" onClick={() => setDialog({ kind: 'track', roundId: r.id, ...target(g) })}
                          className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium hover:bg-[var(--bg-alt)] whitespace-nowrap"
                          style={{ borderColor: 'var(--border)', color: n > 0 ? ACCENT : 'var(--text-muted)' }}>
                          <Users size={11} />{P2.bookedBtn(fmtPcs(n))}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
            {recent.length > 4 && (
              <button type="button" onClick={() => setDialog({ kind: 'history', ...target(g) })} className="mt-1 text-[11px] hover:underline" style={{ color: ACCENT_INK }}>
                {P2.moreHistory(recent.length)}
              </button>
            )}
          </div>

          {/* Actions */}
          <div className="mt-auto pt-2 flex flex-wrap gap-2 border-t" style={{ borderColor: 'var(--border)' }}>
            {canRequest && !pend && (
              <ActBtn solid={status === 'noprice'} onClick={() => setDialog({ kind: 'request', ...target(g) })}><Send size={13} />{P.actRequest}</ActBtn>
            )}
            {canSet && (
              <ActBtn onClick={() => setDialog({ kind: 'set', current: cur?.approved_price_per_kg ?? null, ...target(g) })}><Gavel size={13} />{P.actSetPrice}</ActBtn>
            )}
            <ActBtn onClick={() => setDialog({ kind: 'track', roundId: null, ...target(g) })}><Users size={13} />{P2.trackBtn}</ActBtn>
            <ActBtn onClick={() => setDialog({ kind: 'history', ...target(g) })}><History size={13} />{P.actHistory}</ActBtn>
          </div>
        </div>
      </article>
    );
  };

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
              <RoundTable rows={history.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)} names={names} booked={booked} withGroup />
              <Pager page={current} pages={pages} total={history.length} onPage={setPage} />
            </>
          )}
        </div>
      )}

      {dialog?.kind === 'request' && <RequestDialog target={dialog} onClose={() => setDialog(null)} />}
      {(dialog?.kind === 'approve' || dialog?.kind === 'reject') && (
        <DecideDialog round={dialog.round} label={dialog.label} approve={dialog.kind === 'approve'} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'set' && <SetPriceDialog target={dialog} current={dialog.current} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'history' && (
        <Modal title={`${P2.historyTitle} · ${dialog.label}`} onClose={() => setDialog(null)} width="max-w-5xl">
          {(byGroup.get(dialog.groupId)?.rounds.length ?? 0) === 0
            ? <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{P.emptyHistory}</p>
            : <RoundTable rows={[...byGroup.get(dialog.groupId)!.rounds].reverse()} names={names} booked={booked} />}
        </Modal>
      )}
      {dialog?.kind === 'track' && (
        <BookingTrackDialog
          label={dialog.label}
          rounds={(byGroup.get(dialog.groupId)?.rounds ?? []).filter(r => r.round_no !== null)}
          lines={bookingLines.filter(l => l.lot_group_id === dialog.groupId)}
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

/** Who booked at each price round of a group: bookings, pieces, what went into sales orders. */
function BookingTrackDialog({ label, rounds, lines, initialRound, names, onClose }: {
  label: string; rounds: PriceRoundRow[]; lines: BookingLine[]; initialRound: string | null;
  names: Map<string, string>; onClose: () => void;
}) {
  const { data: bookings = [] } = useBookings();
  const [roundId, setRoundId] = useState<string | null>(initialRound);
  const byBooking = useMemo(() => new Map(bookings.map(b => [b.id, b])), [bookings]);
  const roundById = useMemo(() => new Map(rounds.map(r => [r.id, r])), [rounds]);
  const rows = lines
    .filter(l => roundId === null || l.price_round_id === roundId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const sum = bookingTotals(rows);
  const newest = [...rounds].reverse();

  return (
    <Modal title={`${P2.trackTitle} · ${label}`} onClose={onClose} width="max-w-5xl">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={P2.round}>
        {[{ id: null as string | null, text: P2.allRounds }, ...newest.map(r => ({ id: r.id as string | null, text: `${P2.roundNo(r.round_no ?? 0)} · ${fmtBaht(r.approved_price_per_kg)}` }))].map(c => (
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
                const r = roundById.get(l.price_round_id);
                return (
                  <tr key={l.line_id}>
                    <Td className="font-mono text-xs whitespace-nowrap"><Link to={`/fish/bookings/${l.booking_id}`} className="hover:underline" style={{ color: ACCENT_INK }}>{l.booking_no}</Link></Td>
                    <Td>{b?.customer?.name ?? '–'}</Td>
                    <Td muted>{l.sales_user_id ? names.get(l.sales_user_id) ?? '–' : '–'}</Td>
                    <Td className="whitespace-nowrap">{fmtDateTime(l.created_at)}</Td>
                    <Td className="whitespace-nowrap">{r ? P2.roundNo(r.round_no ?? 0) : P2.roundNo(l.round_no)} · {fmtBaht(l.price_per_kg)}</Td>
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

/** FR2-2.5 — rounds with where each price came from, who asked and who decided. */
function RoundTable({ rows, names, booked, withGroup }: {
  rows: PriceRoundRow[]; names: Map<string, string>; booked: Map<string, number>; withGroup?: boolean;
}) {
  const who = (id: string | null) => (id ? names.get(id) ?? '–' : '–');
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
          <Th>{P.requestedAt}</Th>
          {withGroup && <><Th>{P.lot}</Th><Th>{P2.weightClass}</Th></>}
          <Th>{P2.round}</Th><Th>{P.source}</Th><Th right>{P.costSnapshot}</Th><Th right>{P2.proposed}</Th>
          <Th right>{P.price}</Th><Th right>{P2.bookedPcs}</Th><Th>{P.status}</Th><Th>{P2.requestedBy}</Th><Th>{P2.decidedBy}</Th><Th>{P.note}</Th>
        </tr></thead>
        <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
          {rows.map(r => (
            <tr key={r.id}>
              <Td className="whitespace-nowrap">{fmtDateTime(r.created_at)}</Td>
              {withGroup && <><Td className="font-mono text-xs whitespace-nowrap">{r.lot_no ?? '–'}</Td><Td>{r.weight_class ?? '–'}</Td></>}
              <Td>{r.round_no === null ? '–' : P2.roundNo(r.round_no)}</Td>
              <Td>{r.source === 'DIRECT' ? P.sourceDirect : P.sourceRequest}</Td>
              <Td right>{fmtBaht(r.cost_per_kg_snapshot)}</Td>
              <Td right>{fmtBaht(r.requested_price_per_kg)}</Td>
              <Td right><span className="font-medium">{fmtBaht(r.approved_price_per_kg)}</span></Td>
              <Td right>{r.round_no === null ? '–' : (booked.get(r.id) ?? 0).toLocaleString('th-TH')}</Td>
              <Td>
                <PriceStatusBadge status={r.status} />
                {r.decided_at && <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{fmtDateTime(r.decided_at)}</span>}
              </Td>
              <Td muted>{r.source === 'DIRECT' ? '–' : who(r.requested_by)}</Td>
              <Td muted>{who(r.decided_by)}</Td>
              <Td muted>{r.reject_reason ?? r.decision_note ?? ''}</Td>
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

function CostLine({ cost, costPcs }: { cost: number | null; costPcs: number | null }) {
  if (costPcs === null) {
    return (
      <div className="text-sm">
        <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{th.fish.lotsV2.costPerKg}</span>
        <span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(cost)}</span>
      </div>
    );
  }
  return (
    <div className="text-sm">
      <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{th.fish.lotsV2.costPerPcs}</span>
      <span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(costPcs)}</span>
      {cost !== null && <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{P2.costPerKgEst(fmtBaht(cost))}</span>}
    </div>
  );
}

function checkPrice(s: string): { price: number } | { error: string } {
  if (s.trim() === '') return { error: P.priceRequired };
  const n = parsePrice(s);
  return n === null ? { error: P.priceNonNeg } : { price: n };
}

function RequestDialog({ target, onClose }: { target: Target; onClose: () => void }) {
  const request = useRequestPriceV2();
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    const c = checkPrice(price);
    if ('error' in c) { setError(c.error); return; }
    try { await request.mutateAsync({ groupId: target.groupId, price: c.price }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${P2.requestTitle} · ${target.label}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={request.isPending}>{P.actRequest}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P2.requestBody}</p>
      <CostLine cost={target.cost} costPcs={target.costPcs} />
      <PriceField value={price} onChange={setPrice} cost={target.cost} />
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

function DecideDialog({ round, label, approve, onClose }: { round: PriceRoundRow; label: string; approve: boolean; onClose: () => void }) {
  const decide = useDecidePriceV2();
  const [price, setPrice] = useState(round.requested_price_per_kg !== null ? String(round.requested_price_per_kg) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    let n: number | null = null;
    if (approve) {
      const c = checkPrice(price);
      if ('error' in c) { setError(c.error); return; }
      n = c.price;
    } else if (!reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try {
      await decide.mutateAsync({ id: round.id, approve, price: n, reason: reason.trim() });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${approve ? P.approveTitle : P.rejectTitle} · ${label}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton tone={approve ? 'accent' : 'danger'} onClick={submit} busy={decide.isPending}>
          {approve ? P.actApprove : P.actReject}
        </PrimaryButton>
      </>}
    >
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div><span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{P.costSnapshot}</span><span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(round.cost_per_kg_snapshot)}</span></div>
        <div><span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{P2.proposed}</span><span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(round.requested_price_per_kg)}</span></div>
      </div>
      {approve ? (
        <>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{P2.approveBody}</p>
          <PriceField value={price} onChange={setPrice} cost={round.cost_per_kg_snapshot} />
          <Field label={P.approveNote}>
            <input value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
          </Field>
        </>
      ) : (
        <Field label={P.rejectReason}>
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus aria-label={P.rejectReason} />
        </Field>
      )}
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

function SetPriceDialog({ target, current, onClose }: { target: Target; current: number | null; onClose: () => void }) {
  const setPriceRpc = useSetGroupPrice();
  const [price, setPrice] = useState(current !== null ? String(current) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const c = checkPrice(price);
    if ('error' in c) { setError(c.error); return; }
    try { await setPriceRpc.mutateAsync({ groupId: target.groupId, price: c.price, reason: reason.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${P.setTitle} · ${target.label}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={setPriceRpc.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P2.setBody}</p>
      <CostLine cost={target.cost} costPcs={target.costPcs} />
      <PriceField value={price} onChange={setPrice} cost={target.cost} hint={current !== null ? `${P.currentPrice}: ${fmtBaht(current)}` : undefined} />
      <Field label={P.setReason}>
        <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

export default FishPricingV2Page;
