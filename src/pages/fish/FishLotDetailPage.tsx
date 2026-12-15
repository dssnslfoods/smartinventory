import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Pencil, PackageCheck, Ban, SlidersHorizontal, AlertTriangle } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import {
  useAuctionLot, useLotLedger, usePoolBalance,
  useUpdateLot, useReceiveLot, useCancelLot, useAdjustPool,
  type AuctionLot,
} from '@/hooks/useFishLots';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtKgSigned, fmtBaht, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { LotForm } from '@/components/fish/LotForm';
import { draftFromLot, parseDraft, type LotDraft } from '@/components/fish/lotDraft';
import { Modal, Field, PrimaryButton, SecondaryButton, LotStatusBadge, FormError } from '@/components/fish/FishUi';
import { inputCls, inputStyle, ACCENT_INK } from '@/components/fish/fishUiShared';
import { PriceHistory } from '@/components/fish/PriceHistory';

// FR-1.2–1.4 on one lot. Buttons follow SRS 3.2 and the lot's state; the RPCs
// enforce the same rules, so a stale button only ever earns a Thai error.

type Dialog = 'edit' | 'receive' | 'cancel' | 'adjust' | null;

const L = th.fish.lots;

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="text-right tabular-nums" style={{ color: 'var(--text)' }}>{value}</span>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border p-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
      <h2 className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>{title}</h2>
      {children}
    </div>
  );
}

export function FishLotDetailPage() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const { data: lot, isLoading } = useAuctionLot(id);
  const { data: ledger = [] } = useLotLedger(lot?.status === 'IN_POOL' ? id : undefined);
  const { data: balances = [] } = usePoolBalance();
  const [dialog, setDialog] = useState<Dialog>(null);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
      </div>
    );
  }
  if (!lot) {
    return (
      <div>
        <Link to="/fish/lots" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {L.back}
        </Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L.notFound}</p>
      </div>
    );
  }

  const writer   = role === 'purchase' || role === 'admin';
  const isAdmin  = role === 'admin';
  const canEdit    = (lot.status === 'AUCTIONED' && writer) || (lot.status === 'IN_POOL' && isAdmin);
  const canReceive = lot.status === 'AUCTIONED' && writer;
  const canCancel  = lot.status === 'AUCTIONED' && writer;
  const canAdjust  = lot.status === 'IN_POOL' && isAdmin;

  const bal = balances.find(b => b.lot_id === lot.id);

  return (
    <div className="space-y-5">
      <div>
        <Link to="/fish/lots" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {L.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{lot.lot_no}</h1>
              <LotStatusBadge status={lot.status} />
            </div>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {lot.species?.name_th ?? '–'} · {fmtDate(lot.auction_date)}
              {lot.source_name ? ` · ${lot.source_name}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <SecondaryButton onClick={() => setDialog('edit')}><Pencil size={14} />{L.actEdit}</SecondaryButton>
            )}
            {canCancel && (
              <SecondaryButton onClick={() => setDialog('cancel')}><Ban size={14} />{L.actCancel}</SecondaryButton>
            )}
            {canAdjust && (
              <SecondaryButton onClick={() => setDialog('adjust')}><SlidersHorizontal size={14} />{L.actAdjust}</SecondaryButton>
            )}
            {canReceive && (
              <PrimaryButton onClick={() => setDialog('receive')}><PackageCheck size={15} />{L.actReceive}</PrimaryButton>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title={L.cardAuction}>
          <Row label={L.auctionDate}  value={fmtDate(lot.auction_date)} />
          <Row label={L.species}      value={lot.species ? `${lot.species.code} · ${lot.species.name_th}` : '–'} />
          <Row label={L.source}       value={lot.source_name ?? '–'} />
          <Row label={L.auctionedQty} value={fmtKg(lot.auctioned_qty_kg)} />
          <Row label={L.createdAt}    value={fmtDateTime(lot.created_at)} />
          {lot.note && <Row label={L.note} value={lot.note} />}
          {lot.cancel_reason && <Row label={L.cancelReason} value={lot.cancel_reason} />}
        </Card>

        <Card title={L.cardCost}>
          <Row label={L.unitPrice} value={fmtBaht(lot.unit_price)} />
          <Row label={L.otherCost} value={fmtBaht(lot.other_cost)} />
          <Row label={L.totalCost} value={<span className="font-semibold">{fmtBaht(lot.total_cost)}</span>} />
          <Row label={L.costPerKg} value={<span className="font-semibold">{fmtBaht(lot.cost_per_kg)}</span>} />
        </Card>

        <Card title={L.cardPool}>
          <Row label={L.receivedQty}         value={fmtKg(lot.received_qty_kg)} />
          <Row label={L.receivedAt}          value={fmtDateTime(lot.received_at)} />
          <Row label={th.fish.terms.onHand}    value={fmtKg(bal?.on_hand_kg ?? (lot.status === 'IN_POOL' ? 0 : null))} />
          <Row label={th.fish.terms.held}      value={fmtKg(bal?.held_kg ?? null)} />
          <Row label={th.fish.terms.available} value={<span className="font-semibold">{fmtKg(bal?.available_kg ?? null)}</span>} />
        </Card>
      </div>

      {lot.status === 'IN_POOL' && (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <h2 className="px-4 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{L.ledgerTitle}</h2>
          {ledger.length === 0 ? (
            <p className="px-4 py-6 text-sm" style={{ color: 'var(--text-muted)' }}>{L.ledgerEmpty}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    {[L.ledgerAt, L.ledgerMovement, L.ledgerQty, L.ledgerNote].map((h, i) => (
                      <th key={h} className={`px-4 py-2 text-xs font-semibold ${i === 2 ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {ledger.map(e => (
                    <tr key={e.id}>
                      <td className="px-4 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDateTime(e.created_at)}</td>
                      <td className="px-4 py-2" style={{ color: 'var(--text)' }}>{th.fish.poolMovement[e.movement]}</td>
                      <td className={`px-4 py-2 text-right tabular-nums ${e.qty_kg < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                        {fmtKgSigned(e.qty_kg)}
                      </td>
                      <td className="px-4 py-2" style={{ color: 'var(--text-muted)' }}>{e.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {lot.status === 'IN_POOL' && (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{th.fish.pricing.historyTitle}</h2>
            <Link to="/fish/pricing" className="text-xs hover:underline" style={{ color: ACCENT_INK }}>{th.fish.pricing.title}</Link>
          </div>
          <div className="px-1">
            <PriceHistory lotId={lot.id} />
          </div>
        </div>
      )}

      {dialog === 'edit'    && <EditDialog    lot={lot} onClose={() => setDialog(null)} />}
      {dialog === 'receive' && <ReceiveDialog lot={lot} onClose={() => setDialog(null)} />}
      {dialog === 'cancel'  && <CancelDialog  lot={lot} onClose={() => setDialog(null)} />}
      {dialog === 'adjust'  && <AdjustDialog  lot={lot} available={bal?.available_kg ?? 0} onClose={() => setDialog(null)} />}
    </div>
  );
}

// ── Dialogs ───────────────────────────────────────────────────────────────────

function EditDialog({ lot, onClose }: { lot: AuctionLot; onClose: () => void }) {
  const update = useUpdateLot();
  const [draft, setDraft] = useState<LotDraft>(() => draftFromLot(lot));
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const parsed = parseDraft(draft);
    if ('error' in parsed) { setError(parsed.error); return; }
    try {
      await update.mutateAsync({ id: lot.id, ...parsed.input });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${L.editLot} ${lot.lot_no}`}
      onClose={onClose}
      width="max-w-2xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={update.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      {lot.status === 'IN_POOL' && (
        <p className="flex gap-2 text-xs text-fish-warning-ink">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />{L.editAfterPool}
        </p>
      )}
      <LotForm draft={draft} onChange={setDraft} currentSpeciesId={lot.species_id} />
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function ReceiveDialog({ lot, onClose }: { lot: AuctionLot; onClose: () => void }) {
  const receive = useReceiveLot();
  const [qty, setQty] = useState(String(lot.auctioned_qty_kg));
  const [error, setError] = useState<string | null>(null);

  const n = Number(qty);
  const valid = Number.isFinite(n) && n > 0;
  // Decision 2 (migration_v27): above the auctioned weight is allowed, but a
  // gap over 10 % either way is flagged before the user confirms.
  const off = valid && Math.abs(n - lot.auctioned_qty_kg) / lot.auctioned_qty_kg > 0.1;

  const submit = async () => {
    if (!valid) { setError(L.qtyPositive); return; }
    try {
      await receive.mutateAsync({ id: lot.id, qty: n });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${L.receiveTitle} · ${lot.lot_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={receive.isPending} disabled={!valid}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L.receiveBody}</p>
      <Field label={L.receivedQty} hint={`${L.auctionedQty}: ${fmtKg(lot.auctioned_qty_kg)}`}>
        <input type="number" inputMode="decimal" min="0" step="0.001" value={qty} onChange={e => setQty(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      <div className="rounded-lg px-3 py-2 text-sm flex justify-between" style={{ backgroundColor: 'var(--bg-alt)' }}>
        <span style={{ color: 'var(--text-muted)' }}>{L.costPreview}</span>
        <span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>
          {valid ? fmtBaht(lot.total_cost / n) : '–'}
        </span>
      </div>
      {off && (
        <p className="flex gap-2 text-xs text-fish-warning-ink">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />{L.receiveWarn}
        </p>
      )}
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function CancelDialog({ lot, onClose }: { lot: AuctionLot; onClose: () => void }) {
  const cancel = useCancelLot();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!reason.trim()) { setError(L.reasonRequired); return; }
    try {
      await cancel.mutateAsync({ id: lot.id, reason: reason.trim() });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${L.cancelTitle} · ${lot.lot_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton tone="danger" onClick={submit} busy={cancel.isPending}>{L.actCancel}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L.cancelBody}</p>
      <Field label={L.cancelReason}>
        <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function AdjustDialog({ lot, available, onClose }: { lot: AuctionLot; available: number; onClose: () => void }) {
  const adjust = useAdjustPool();
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = Number(qty);
    if (!Number.isFinite(n) || n === 0) { setError(L.adjustNonZero); return; }
    if (!reason.trim()) { setError(L.reasonRequired); return; }
    try {
      await adjust.mutateAsync({ id: lot.id, qty: n, reason: reason.trim() });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${L.adjustTitle} · ${lot.lot_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={adjust.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L.adjustBody}</p>
      <Field label={L.adjustQty} hint={`${th.fish.terms.available}: ${fmtKg(available)}`}>
        <input type="number" inputMode="decimal" step="0.001" value={qty} onChange={e => setQty(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      <Field label={L.adjustReason}>
        <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishLotDetailPage;
