import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Tag, ListChecks, Search, Send, Check, X as XIcon, Gavel, History, Receipt } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { usePoolBalance, useAuctionLot } from '@/hooks/useFishLots';
import {
  usePriceRequests, usePriceBroadcast, useRequestPrice, useDecidePrice, useSetLotPrice,
  type PriceRequest,
} from '@/hooks/useFishPricing';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDate, fmtDateTime, daysSince } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import {
  Modal, Field, PrimaryButton, SecondaryButton, PriceStatusBadge, Pager,
} from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { PriceHistory } from '@/components/fish/PriceHistory';

// FR-2.1–2.6. purchase requests; ho_sales / executive / admin decide;
// executive / admin may set a lot's price directly. Buttons follow SRS 3.2;
// the RPCs enforce the same rules.

type Tab = 'noprice' | 'pending' | 'lots' | 'history';
type Dialog =
  | { kind: 'request'; lotId: string; lotNo: string }
  | { kind: 'approve' | 'reject'; req: PriceRequest }
  | { kind: 'set'; lotId: string; lotNo: string; current: number | null }
  | { kind: 'history'; lotId: string; lotNo: string }
  | { kind: 'cost'; lotId: string; lotNo: string; price: number | null }
  | null;

const P = th.fish.pricing;
const PAGE_SIZE = 25;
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

export function FishPricingPage() {
  const role = useFishRole();
  const canRequest = role === 'purchase' || role === 'admin';
  const canDecide  = role === 'ho_sales' || role === 'executive' || role === 'admin';
  const canSet     = role === 'executive' || role === 'admin';

  usePriceBroadcast();
  const { data: requests = [], isLoading } = usePriceRequests();
  const { data: pool = [] } = usePoolBalance();

  // The unpriced lots lead the page; whoever approves still lands on their
  // own queue, and everyone else on the lots waiting for a price.
  const [tab, setTab] = useState<Tab>(canDecide ? 'pending' : 'noprice');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);

  const pending = useMemo(() => requests.filter(r => r.status === 'PENDING'), [requests]);
  const approvedByLot = useMemo(
    () => new Map(requests.filter(r => r.status === 'APPROVED').map(r => [r.lot_id, r])),
    [requests],
  );
  const pendingLots = useMemo(() => new Set(pending.map(r => r.lot_id)), [pending]);

  const needle = q.trim().toLowerCase();
  const lots = pool.filter(l => !needle || l.lot_no.toLowerCase().includes(needle) || l.species.toLowerCase().includes(needle));
  // v48: a lot sitting in the pool that nobody can sell yet, because it has
  // no approved price. These are the ones the pricing work is about.
  const noPriceAll = pool.filter(l => !approvedByLot.has(l.lot_id));
  const noPrice = noPriceAll.filter(l => !needle || l.lot_no.toLowerCase().includes(needle) || l.species.toLowerCase().includes(needle));
  const history = requests.filter(r => !needle || (r.lot?.lot_no ?? '').toLowerCase().includes(needle));
  const pages = Math.ceil(history.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'noprice', label: P.tabNoPrice, count: noPriceAll.length },
    { id: 'pending', label: P.tabPending, count: pending.length },
    { id: 'lots',    label: P.tabLots },
    { id: 'history', label: P.tabHistory },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{P.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{P.subtitle}</p>
        </div>
        <Link
          to="/fish/pricing/rules"
          className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border transition-colors hover:bg-[var(--bg-alt)]"
          style={{ borderColor: 'var(--border)', color: 'var(--text)', backgroundColor: 'var(--bg-card)' }}
        >
          <ListChecks size={15} />{P.rulesLink}
        </Link>
      </div>

      {/* ── Tabs + search ── */}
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
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : tab === 'noprice' ? (
          noPrice.length === 0 ? <Empty text={P.emptyNoPrice} /> : (
            <div className="overflow-x-auto">
              <p className="px-3 py-2 text-xs" style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-alt)' }}>{P.noPriceHint}</p>
              <table className="w-full text-sm">
                <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <Th>{P.lot}</Th><Th>{P.species}</Th><Th right>{P.available}</Th><Th>{P.inPoolSince}</Th><Th>{P.status}</Th><Th>{''}</Th>
                </tr></thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {noPrice.map(l => {
                    const isPending = pendingLots.has(l.lot_id);
                    const age = daysSince(l.received_at);
                    return (
                      <tr key={l.lot_id}>
                        <Td className="font-mono text-xs whitespace-nowrap">
                          <Link to={`/fish/lots/${l.lot_id}`} className="hover:underline">{l.lot_no}</Link>
                        </Td>
                        <Td>{l.species}</Td>
                        <Td right>{fmtKg(l.available_kg)}</Td>
                        <Td muted className="whitespace-nowrap">{age === null ? '–' : P.days(age)}</Td>
                        <Td>{isPending ? <PriceStatusBadge status="PENDING" /> : <span style={{ color: 'var(--text-muted)' }}>{P.noPrice}</span>}</Td>
                        <Td className="text-right whitespace-nowrap">
                          <span className="inline-flex gap-1.5">
                            <IconBtn title={P.actCost} onClick={() => setDialog({ kind: 'cost', lotId: l.lot_id, lotNo: l.lot_no, price: null })}><Receipt size={13} />{P.actCost}</IconBtn>
                            {canRequest && !isPending && (
                              <IconBtn title={P.actRequest} onClick={() => setDialog({ kind: 'request', lotId: l.lot_id, lotNo: l.lot_no })}><Send size={13} />{P.actRequest}</IconBtn>
                            )}
                            {canSet && (
                              <IconBtn title={P.actSetPrice} onClick={() => setDialog({ kind: 'set', lotId: l.lot_id, lotNo: l.lot_no, current: null })}><Gavel size={13} />{P.actSetPrice}</IconBtn>
                            )}
                            <IconBtn title={P.actHistory} onClick={() => setDialog({ kind: 'history', lotId: l.lot_id, lotNo: l.lot_no })}><History size={13} /></IconBtn>
                          </span>
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : tab === 'pending' ? (
          pending.length === 0 ? <Empty text={P.emptyPending} /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <Th>{P.lot}</Th><Th>{P.species}</Th><Th right>{P.costSnapshot}</Th><Th right>{P.suggested}</Th><Th>{P.rule}</Th><Th>{P.requestedAt}</Th><Th>{''}</Th>
                </tr></thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {pending.map(r => (
                    <tr key={r.id}>
                      <Td className="font-mono text-xs whitespace-nowrap">{r.lot?.lot_no ?? '–'}</Td>
                      <Td>{r.lot?.species?.name_th ?? '–'}</Td>
                      <Td right>{fmtBaht(r.cost_per_kg_snapshot)}</Td>
                      <Td right>{fmtBaht(r.suggested_price_per_kg)}</Td>
                      <Td muted>{r.rule?.name ?? P.noRule}</Td>
                      <Td className="whitespace-nowrap">{fmtDateTime(r.created_at)}</Td>
                      <Td className="text-right whitespace-nowrap">
                        {canDecide && (
                          <span className="inline-flex gap-1.5">
                            <IconBtn tone="ok" title={P.actApprove} onClick={() => setDialog({ kind: 'approve', req: r })}><Check size={13} />{P.actApprove}</IconBtn>
                            <IconBtn tone="bad" title={P.actReject} onClick={() => setDialog({ kind: 'reject', req: r })}><XIcon size={13} />{P.actReject}</IconBtn>
                          </span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : tab === 'lots' ? (
          lots.length === 0 ? <Empty text={P.emptyLots} /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <Th>{P.lot}</Th><Th>{P.species}</Th><Th right>{P.available}</Th><Th right>{P.currentPrice}</Th><Th>{P.source}</Th><Th>{''}</Th>
                </tr></thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {lots.map(l => {
                    const cur = approvedByLot.get(l.lot_id);
                    const isPending = pendingLots.has(l.lot_id);
                    return (
                      <tr key={l.lot_id}>
                        <Td className="font-mono text-xs whitespace-nowrap">
                          <Link to={`/fish/lots/${l.lot_id}`} className="hover:underline">{l.lot_no}</Link>
                        </Td>
                        <Td>{l.species}</Td>
                        <Td right>{fmtKg(l.available_kg)}</Td>
                        <Td right>{cur ? <span className="font-semibold">{fmtBaht(cur.approved_price_per_kg)}</span> : <span style={{ color: 'var(--text-muted)' }}>{P.noPrice}</span>}</Td>
                        <Td muted>
                          {cur ? (cur.source === 'DIRECT' ? P.sourceDirect : P.sourceRequest) : ''}
                          {isPending && <span className="ml-1.5"><PriceStatusBadge status="PENDING" /></span>}
                        </Td>
                        <Td className="text-right whitespace-nowrap">
                          <span className="inline-flex gap-1.5">
                            {canRequest && !isPending && (
                              <IconBtn title={P.actRequest} onClick={() => setDialog({ kind: 'request', lotId: l.lot_id, lotNo: l.lot_no })}><Send size={13} />{P.actRequest}</IconBtn>
                            )}
                            {canSet && (
                              <IconBtn title={P.actSetPrice} onClick={() => setDialog({ kind: 'set', lotId: l.lot_id, lotNo: l.lot_no, current: cur?.approved_price_per_kg ?? null })}><Gavel size={13} />{P.actSetPrice}</IconBtn>
                            )}
                            <IconBtn title={P.actCost} onClick={() => setDialog({ kind: 'cost', lotId: l.lot_id, lotNo: l.lot_no, price: cur?.approved_price_per_kg ?? null })}><Receipt size={13} /></IconBtn>
                            <IconBtn title={P.actHistory} onClick={() => setDialog({ kind: 'history', lotId: l.lot_id, lotNo: l.lot_no })}><History size={13} /></IconBtn>
                          </span>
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
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <Th>{P.requestedAt}</Th><Th>{P.lot}</Th><Th>{P.source}</Th><Th right>{P.costSnapshot}</Th><Th right>{P.price}</Th><Th>{P.status}</Th><Th>{P.note}</Th>
                </tr></thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {history.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => (
                    <tr key={r.id}>
                      <Td className="whitespace-nowrap">{fmtDateTime(r.created_at)}</Td>
                      <Td className="font-mono text-xs whitespace-nowrap">{r.lot?.lot_no ?? '–'}</Td>
                      <Td>{r.source === 'DIRECT' ? P.sourceDirect : P.sourceRequest}</Td>
                      <Td right>{fmtBaht(r.cost_per_kg_snapshot)}</Td>
                      <Td right>{fmtBaht(r.approved_price_per_kg)}</Td>
                      <Td><PriceStatusBadge status={r.status} /></Td>
                      <Td muted>{r.reject_reason ?? r.decision_note ?? ''}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={current} pages={pages} total={history.length} onPage={setPage} />
          </>
        )}
      </div>

      {dialog?.kind === 'request' && <RequestDialog lotId={dialog.lotId} lotNo={dialog.lotNo} onClose={() => setDialog(null)} />}
      {(dialog?.kind === 'approve' || dialog?.kind === 'reject') && (
        <DecideDialog req={dialog.req} approve={dialog.kind === 'approve'} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'set' && <SetPriceDialog lotId={dialog.lotId} lotNo={dialog.lotNo} current={dialog.current} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cost' && (
        <CostDialog lotId={dialog.lotId} lotNo={dialog.lotNo} price={dialog.price} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'history' && (
        <Modal title={`${P.historyTitle} · ${dialog.lotNo}`} onClose={() => setDialog(null)} width="max-w-4xl">
          <PriceHistory lotId={dialog.lotId} />
        </Modal>
      )}
    </div>
  );
}

/**
 * migration_v48 — the auction and the cost behind one lot, so the price can be
 * set against what the fish actually cost. Only purchase, ho_sales, executive
 * and admin reach this page, and RLS on auction_lots allows exactly those four
 * roles, so no cost reaches sales, production or logistics.
 */
function CostDialog({ lotId, lotNo, price, onClose }: {
  lotId: string; lotNo: string; price: number | null; onClose: () => void;
}) {
  const { data: lot, isLoading } = useAuctionLot(lotId);
  const L = th.fish.lots;
  const margin = price !== null && lot?.cost_per_kg != null ? price - lot.cost_per_kg : null;
  const marginPct = margin !== null && lot?.cost_per_kg ? (margin / lot.cost_per_kg) * 100 : null;

  return (
    <Modal title={`${P.costTitle} · ${lotNo}`} onClose={onClose} width="max-w-2xl">
      {isLoading ? (
        <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{P.costLoading}</p>
      ) : !lot ? (
        <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{P.costDenied}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <CostCell label={L.auctionDate} value={fmtDate(lot.auction_date)} />
            <CostCell label={L.source} value={lot.source_name ?? '–'} />
            <CostCell label={L.species} value={lot.species?.name_th ?? '–'} />
            <CostCell label={L.auctionedQty} value={fmtKg(lot.auctioned_qty_kg)} />
            <CostCell label={L.unitPrice} value={fmtBaht(lot.unit_price)} />
            <CostCell label={L.otherCost} value={fmtBaht(lot.other_cost)} />
            <CostCell label={L.receivedQty} value={lot.received_qty_kg === null ? '–' : fmtKg(lot.received_qty_kg)} />
            <CostCell label={L.receivedAt} value={lot.received_at ? fmtDateTime(lot.received_at) : '–'} />
            <CostCell label={L.totalCost} value={fmtBaht(lot.total_cost)} />
          </div>
          <div className="rounded-lg border px-4 py-3" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-alt)' }}>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{L.costPerKg}</span>
            <span className="text-2xl font-bold tabular-nums" style={{ color: 'var(--text)' }}>
              {lot.cost_per_kg === null ? '–' : fmtBaht(lot.cost_per_kg)}
            </span>
            {margin !== null && (
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                {P.marginAt(fmtBaht(price))}: <span className="font-semibold tabular-nums" style={{ color: margin >= 0 ? '#059669' : '#dc2626' }}>{fmtBaht(margin)}</span>
                {marginPct !== null && ` · ${P.marginPct(marginPct.toFixed(1))}`}
              </p>
            )}
          </div>
          {lot.note && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{L.note}: {lot.note}</p>}
        </>
      )}
    </Modal>
  );
}

function CostCell({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="block text-sm font-medium tabular-nums mt-0.5" style={{ color: 'var(--text)' }}>{value}</span>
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

function RequestDialog({ lotId, lotNo, onClose }: { lotId: string; lotNo: string; onClose: () => void }) {
  const request = useRequestPrice();
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try { await request.mutateAsync(lotId); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${P.requestTitle} · ${lotNo}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={request.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.requestBody}</p>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

function DecideDialog({ req, approve, onClose }: { req: PriceRequest; approve: boolean; onClose: () => void }) {
  const decide = useDecidePrice();
  const [price, setPrice] = useState(req.suggested_price_per_kg !== null ? String(req.suggested_price_per_kg) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const n = Number(price);
  const valid = price.trim() !== '' && Number.isFinite(n) && n >= 0;
  const margin = valid && n > 0 ? ((n - req.cost_per_kg_snapshot) / n) * 100 : null;

  const submit = async () => {
    if (approve && price.trim() === '') { setError(P.priceRequired); return; }
    if (approve && !valid) { setError(P.priceNonNeg); return; }
    if (!approve && !reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try {
      await decide.mutateAsync({ id: req.id, approve, price: approve ? n : null, reason: reason.trim() });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${approve ? P.approveTitle : P.rejectTitle} · ${req.lot?.lot_no ?? ''}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton tone={approve ? 'accent' : 'danger'} onClick={submit} busy={decide.isPending}>
          {approve ? P.actApprove : P.actReject}
        </PrimaryButton>
      </>}
    >
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div><span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{P.costSnapshot}</span><span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(req.cost_per_kg_snapshot)}</span></div>
        <div><span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{P.suggested}</span><span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(req.suggested_price_per_kg)}</span><span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{req.rule?.name ?? P.noRule}</span></div>
      </div>
      {approve ? (
        <>
          <Field label={P.price} hint={margin !== null ? `${P.margin}: ${margin.toFixed(1)}%` : undefined}>
            <input type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
          </Field>
          <Field label={P.approveNote}>
            <input value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
          </Field>
        </>
      ) : (
        <Field label={P.rejectReason}>
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
        </Field>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

function SetPriceDialog({ lotId, lotNo, current, onClose }: { lotId: string; lotNo: string; current: number | null; onClose: () => void }) {
  const setPriceRpc = useSetLotPrice();
  const [price, setPrice] = useState(current !== null ? String(current) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = Number(price);
    if (price.trim() === '') { setError(P.priceRequired); return; }
    if (!Number.isFinite(n) || n < 0) { setError(P.priceNonNeg); return; }
    if (!reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try { await setPriceRpc.mutateAsync({ lotId, price: n, reason: reason.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${P.setTitle} · ${lotNo}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={setPriceRpc.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{P.setBody}</p>
      <Field label={P.price} hint={current !== null ? `${P.currentPrice}: ${fmtBaht(current)}` : undefined}>
        <input type="number" inputMode="decimal" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      <Field label={P.setReason}>
        <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

export default FishPricingPage;
