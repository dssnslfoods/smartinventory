import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Tag, Search, Send, Check, X as XIcon, Gavel, History } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { usePoolGroupBalance, type PoolGroupBalance } from '@/hooks/useFishLotsV2';
import { usePriceBroadcast } from '@/hooks/useFishPricing';
import { useBookingLines } from '@/hooks/useFishBookingsV2';
import { useUserDirectory } from '@/hooks/useFishAllocations';
import {
  usePriceRounds, useV2GroupCosts, useRequestPriceV2, useDecidePriceV2, useSetGroupPrice,
  type PriceRoundRow,
} from '@/hooks/useFishPricingV2';
import { roundsByGroup, marginPct, parsePrice } from '@/lib/fishPriceRounds';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton, PriceStatusBadge, Pager } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// Flow v2, FR2-2.1–2.5 — prices per weight-class group, in rounds. purchase
// asks; ho_sales / executive / admin decide; executive / admin may set a
// group's price directly. Buttons follow SRS v2 3.2; the fn2_* RPCs enforce
// the same rules. Every reader here is a cost role (route guard + RLS).

type Tab = 'noprice' | 'pending' | 'groups' | 'history';
type Target = { groupId: string; label: string; cost: number | null; costPcs: number | null };
type Dialog =
  | ({ kind: 'request' } & Target)
  | ({ kind: 'set'; current: number | null } & Target)
  | ({ kind: 'history' } & Target)
  | { kind: 'approve' | 'reject'; round: PriceRoundRow; label: string }
  | null;

const P  = th.fish.pricing;
const P2 = th.fish.pricingV2;
const PAGE_SIZE = 25;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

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

function IconBtn({ onClick, children, title, tone }: { onClick: () => void; children: React.ReactNode; title: string; tone?: 'ok' | 'bad' }) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors hover:bg-[var(--bg-alt)]',
        tone === 'ok' && 'text-emerald-700 border-emerald-300 dark:text-emerald-400 dark:border-emerald-800',
        tone === 'bad' && 'text-red-600 border-red-300 dark:text-red-400 dark:border-red-800',
      )}
      style={tone ? undefined : { borderColor: 'var(--border)', color: 'var(--text)' }}
    >
      {children}
    </button>
  );
}

function Margin({ price, cost }: { price: number | null; cost: number | null }) {
  const m = marginPct(price, cost);
  if (m === null) return null;
  return (
    <span className="block text-[11px] tabular-nums" style={{ color: m >= 0 ? '#059669' : '#dc2626' }}>
      {P2.margin} {P2.marginPct(m.toFixed(1))}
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

  const [tab, setTab] = useState<Tab>(canDecide ? 'pending' : 'noprice');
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
  const poolById = useMemo(() => new Map(pool.map(g => [g.lot_group_id, g])), [pool]);
  const costOf = (groupId: string) => costs?.get(groupId) ?? { pcs: null, kg: null };

  const needle = q.trim().toLowerCase();
  const matches = (lotNo: string | null, species: string | null, cls: string | null) =>
    !needle || [lotNo, species, cls].some(v => (v ?? '').toLowerCase().includes(needle));

  // FR2-2.1: the groups still on hand, unpriced ones first in their own tab.
  const live = pool.filter(g => g.on_hand_pcs > 0);
  const groups = live
    .filter(g => matches(g.lot_no, g.species, g.weight_class))
    .sort((a, b) => a.lot_no.localeCompare(b.lot_no) || a.min_kg - b.min_kg);
  const noPriceAll = live.filter(g => !byGroup.get(g.lot_group_id)?.current);
  const noPrice = groups.filter(g => !byGroup.get(g.lot_group_id)?.current);
  const pending = rounds.filter(r => r.status === 'PENDING');
  const history = rounds.filter(r => matches(r.lot_no, r.species, r.weight_class));
  const pages = Math.ceil(history.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));

  const target = (g: PoolGroupBalance): Target => ({
    groupId: g.lot_group_id, label: groupLabel(g.lot_no, g.weight_class),
    cost: costOf(g.lot_group_id).kg, costPcs: costOf(g.lot_group_id).pcs,
  });

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'noprice', label: P2.tabNoPrice, count: noPriceAll.length },
    { id: 'pending', label: P2.tabPending, count: pending.length },
    { id: 'groups',  label: P2.tabGroups },
    { id: 'history', label: P2.tabHistory },
  ];

  const groupTable = (list: PoolGroupBalance[], empty: string, hint?: string) => (
    list.length === 0 ? <Empty text={empty} /> : (
      <div className="overflow-x-auto">
        {hint && <p className="px-3 py-2 text-xs" style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-alt)' }}>{hint}</p>}
        <table className="w-full text-sm">
          <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
            <Th>{P.lot}</Th><Th>{P.species}</Th><Th>{P2.weightClass}</Th><Th right>{P2.availPcs}</Th>
            <Th right>{P2.onHandKg}</Th><Th right>{P2.avgKg}</Th><Th right>{th.fish.lotsV2.costPerPcs}</Th>
            <Th right>{P2.currentPrice}</Th><Th>{P.status}</Th><Th>{''}</Th>
          </tr></thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {list.map(g => {
              const st = byGroup.get(g.lot_group_id);
              const cur = st?.current ?? null;
              const pend = st?.pending ?? null;
              const gc = costOf(g.lot_group_id);
              const cost = gc.kg;
              return (
                <tr key={g.lot_group_id} data-testid={`group-${g.lot_group_id}`}>
                  <Td className="font-mono text-xs whitespace-nowrap">
                    <Link to={`/fish/lots/${g.lot_id}`} className="hover:underline">{g.lot_no}</Link>
                  </Td>
                  <Td>{g.species}</Td>
                  <Td>{g.weight_class}</Td>
                  <Td right>{fmtPcs(g.available_pcs)}</Td>
                  <Td right>{fmtKg(g.on_hand_kg)}</Td>
                  <Td right>{g.avg_kg === null ? '–' : fmtKg(g.avg_kg)}</Td>
                  <Td right>
                    {fmtBaht(gc.pcs)}
                    {gc.kg !== null && <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{P2.costPerKgEst(fmtBaht(gc.kg))}</span>}
                  </Td>
                  <Td right>
                    {cur ? (
                      <>
                        <span className="font-semibold">{fmtBaht(cur.approved_price_per_kg)}</span>
                        <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {P2.roundNo(cur.round_no ?? 0)} · {cur.source === 'DIRECT' ? P.sourceDirect : P.sourceRequest}
                        </span>
                        <Margin price={cur.approved_price_per_kg} cost={cost} />
                      </>
                    ) : <span style={{ color: 'var(--text-muted)' }}>{P.noPrice}</span>}
                  </Td>
                  <Td>
                    {pend ? (
                      <span className="inline-flex flex-col gap-0.5">
                        <PriceStatusBadge status="PENDING" />
                        <span className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>{P2.pendingAt(fmtBaht(pend.requested_price_per_kg))}</span>
                      </span>
                    ) : null}
                  </Td>
                  <Td className="text-right whitespace-nowrap">
                    <span className="inline-flex gap-1.5">
                      {canRequest && !pend && (
                        <IconBtn title={P.actRequest} onClick={() => setDialog({ kind: 'request', ...target(g) })}><Send size={13} />{P.actRequest}</IconBtn>
                      )}
                      {canDecide && pend && (
                        <IconBtn tone="ok" title={P.actApprove} onClick={() => setDialog({ kind: 'approve', round: pend, label: groupLabel(g.lot_no, g.weight_class) })}><Check size={13} />{P.actApprove}</IconBtn>
                      )}
                      {canSet && (
                        <IconBtn title={P.actSetPrice} onClick={() => setDialog({ kind: 'set', current: cur?.approved_price_per_kg ?? null, ...target(g) })}><Gavel size={13} />{P.actSetPrice}</IconBtn>
                      )}
                      <IconBtn title={P.actHistory} onClick={() => setDialog({ kind: 'history', ...target(g) })}><History size={13} /></IconBtn>
                    </span>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )
  );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{P.title}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{P2.subtitle}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-lg border p-0.5" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}>
          {tabs.map(t => (
            <button
              key={t.id}
              onClick={() => { setTab(t.id); setPage(1); }}
              className={cn('px-3 py-1.5 rounded-md text-sm transition-colors', tab === t.id ? 'text-white font-medium' : 'hover:bg-[var(--bg-alt)]')}
              style={tab === t.id ? { backgroundColor: '#0891b2' } : { color: 'var(--text)' }}
            >
              {t.label}
              {t.count !== undefined && t.count > 0 && (
                <span className={cn('ml-1.5 text-[11px] px-1.5 rounded-full', tab === t.id ? 'bg-white/25' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300')}>{t.count}</span>
              )}
            </button>
          ))}
        </div>
        {tab !== 'pending' && (
          <div className="relative w-full sm:w-64 ml-auto">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
            <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={th.fish.lots.lotNo} className={`${inputCls} pl-9`} style={filterStyle} />
          </div>
        )}
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading || poolLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : tab === 'noprice' ? (
          groupTable(noPrice, P2.emptyNoPrice, P2.noPriceHint)
        ) : tab === 'groups' ? (
          groupTable(groups, P2.emptyGroups)
        ) : tab === 'pending' ? (
          pending.length === 0 ? <Empty text={P.emptyPending} /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <Th>{P.lot}</Th><Th>{P.species}</Th><Th>{P2.weightClass}</Th><Th right>{P2.availPcs}</Th>
                  <Th right>{P.costSnapshot}</Th><Th right>{P2.proposed}</Th><Th right>{P2.currentPrice}</Th>
                  <Th>{P2.requestedBy}</Th><Th>{P.requestedAt}</Th><Th>{''}</Th>
                </tr></thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {pending.map(r => {
                    const g = poolById.get(r.lot_group_id);
                    const cur = byGroup.get(r.lot_group_id)?.current ?? null;
                    const label = groupLabel(r.lot_no, r.weight_class);
                    return (
                      <tr key={r.id}>
                        <Td className="font-mono text-xs whitespace-nowrap">{r.lot_no ?? '–'}</Td>
                        <Td>{r.species ?? '–'}</Td>
                        <Td>{r.weight_class ?? '–'}</Td>
                        <Td right>{g ? fmtPcs(g.available_pcs) : '–'}</Td>
                        <Td right>{fmtBaht(r.cost_per_kg_snapshot)}</Td>
                        <Td right>
                          <span className="font-semibold">{fmtBaht(r.requested_price_per_kg)}</span>
                          <Margin price={r.requested_price_per_kg} cost={r.cost_per_kg_snapshot} />
                        </Td>
                        <Td right>{cur ? `${fmtBaht(cur.approved_price_per_kg)} (${P2.roundNo(cur.round_no ?? 0)})` : P.noPrice}</Td>
                        <Td muted>{r.requested_by ? names.get(r.requested_by) ?? '–' : '–'}</Td>
                        <Td className="whitespace-nowrap">{fmtDateTime(r.created_at)}</Td>
                        <Td className="text-right whitespace-nowrap">
                          {canDecide && (
                            <span className="inline-flex gap-1.5">
                              <IconBtn tone="ok" title={P.actApprove} onClick={() => setDialog({ kind: 'approve', round: r, label })}><Check size={13} />{P.actApprove}</IconBtn>
                              <IconBtn tone="bad" title={P.actReject} onClick={() => setDialog({ kind: 'reject', round: r, label })}><XIcon size={13} />{P.actReject}</IconBtn>
                            </span>
                          )}
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : history.length === 0 ? <Empty text={P.emptyHistory} /> : (
          <>
            <RoundTable rows={history.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)} names={names} booked={booked} withGroup />
            <Pager page={current} pages={pages} total={history.length} onPage={setPage} />
          </>
        )}
      </div>

      {dialog?.kind === 'request' && <RequestDialog target={dialog} onClose={() => setDialog(null)} />}
      {(dialog?.kind === 'approve' || dialog?.kind === 'reject') && (
        <DecideDialog round={dialog.round} label={dialog.label} approve={dialog.kind === 'approve'} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'set' && <SetPriceDialog target={dialog} current={dialog.current} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'history' && (
        <Modal title={`${P2.historyTitle} · ${dialog.label}`} onClose={() => setDialog(null)} width="max-w-5xl">
          {(byGroup.get(dialog.groupId)?.rounds.length ?? 0) === 0
            ? <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{P.emptyHistory}</p>
            : <RoundTable rows={byGroup.get(dialog.groupId)!.rounds} names={names} booked={booked} />}
        </Modal>
      )}
    </div>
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
    <div className="flex flex-col items-center justify-center py-16 gap-2">
      <Tag size={30} style={{ color: 'var(--text-muted)' }} />
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{text}</p>
    </div>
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
