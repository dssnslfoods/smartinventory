import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Pencil, PackageCheck, Ban, AlertTriangle } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { useAuctionLot, useLotLedger, type AuctionLot } from '@/hooks/useFishLots';
import {
  useLotGroups, usePoolGroupBalance, useUpdateLotV2, useReceiveLotV2, useCancelLotV2, type LotGroup,
} from '@/hooks/useFishLotsV2';
import { errorMessage } from '@/lib/errors';
import { avgKg, costPerKg, groupTotals, outsideClass, parseReceive, type ReceiveDraft } from '@/lib/fishLotGroups';
import { fmtKg, fmtKgSigned, fmtBaht, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { LotV2Form } from '@/components/fish/LotV2Form';
import { v2DraftFromLot, parseV2Draft, type LotV2Draft } from '@/components/fish/lotV2Draft';
import { Modal, Field, PrimaryButton, SecondaryButton, LotStatusBadge } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { PriceHistory } from '@/components/fish/PriceHistory';
import { FishLotDetailPage } from './FishLotDetailPage';

// Flow v2, FR2-1.2–1.4 on one lot: its weight-class groups, the receipt per
// group and the pool per group. A v2 lot is edited only while AUCTIONED and
// has no manual pool adjustment yet (that comes with the v2 stock phases).

type Dialog = 'edit' | 'receive' | 'cancel' | null;

const L  = th.fish.lots;
const L2 = th.fish.lotsV2;
const fmtPcs = (n: number | null | undefined) => (n === null || n === undefined ? '–' : n.toLocaleString('th-TH'));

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

export function FishLotDetailV2Page() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const { data: lot, isLoading } = useAuctionLot(id);
  const { data: groups = [] } = useLotGroups(lot ? id : undefined);
  const { data: ledger = [] } = useLotLedger(lot?.status === 'IN_POOL' ? id : undefined);
  const { data: pool = [] } = usePoolGroupBalance();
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
        <Link to="/fish/lots" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {L.back}
        </Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L.notFound}</p>
      </div>
    );
  }

  // A lot recorded before the company switched to v2 keeps its v1 page.
  if (lot.total_pcs === null || lot.total_pcs === undefined) return <FishLotDetailPage />;

  const writer = role === 'purchase' || role === 'admin';
  const open   = lot.status === 'AUCTIONED' && writer;
  const poolOf = new Map(pool.filter(p => p.lot_id === lot.id).map(p => [p.lot_group_id, p]));
  const onHand = { pcs: 0, kg: 0 };
  for (const p of poolOf.values()) { onHand.pcs += p.on_hand_pcs; onHand.kg += p.on_hand_kg; }
  const received = lot.status === 'IN_POOL';
  const groupById = new Map(groups.map(g => [g.id, g]));

  return (
    <div className="space-y-5">
      <div>
        <Link to="/fish/lots" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {L.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold font-mono" style={{ color: 'var(--text)' }}>{lot.lot_no}</h1>
              <LotStatusBadge status={lot.status} />
            </div>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {lot.species?.name_th ?? '–'} · {fmtDate(lot.auction_date)}
              {lot.source_name ? ` · ${lot.source_name}` : ''}
            </p>
          </div>
          {open && (
            <div className="flex flex-wrap gap-2">
              <SecondaryButton onClick={() => setDialog('edit')}><Pencil size={14} />{L.actEdit}</SecondaryButton>
              <SecondaryButton onClick={() => setDialog('cancel')}><Ban size={14} />{L.actCancel}</SecondaryButton>
              <PrimaryButton onClick={() => setDialog('receive')} disabled={groups.length === 0}><PackageCheck size={15} />{L.actReceive}</PrimaryButton>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title={L.cardAuction}>
          <Row label={L.auctionDate} value={fmtDate(lot.auction_date)} />
          <Row label={L.species}     value={lot.species ? `${lot.species.code} · ${lot.species.name_th}` : '–'} />
          <Row label={L.source}      value={lot.source_name ?? '–'} />
          <Row label={L2.totalPcs}   value={`${fmtPcs(lot.total_pcs)} ${L2.pcs}`} />
          <Row label={L2.totalKg}    value={fmtKg(lot.auctioned_qty_kg)} />
          <Row label={L.createdAt}   value={fmtDateTime(lot.created_at)} />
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
          <Row label={L.receivedQty} value={fmtKg(lot.received_qty_kg)} />
          <Row label={L.receivedAt}  value={fmtDateTime(lot.received_at)} />
          <Row label={L2.onHandPcs}  value={received ? fmtPcs(onHand.pcs) : '–'} />
          <Row label={L2.onHandKg}   value={<span className="font-semibold">{received ? fmtKg(onHand.kg) : '–'}</span>} />
        </Card>
      </div>

      {/* ── Groups ── */}
      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <h2 className="px-4 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{L2.groupsTitle}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]" aria-label={L2.groupsTitle}>
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <th rowSpan={2} className="px-4 py-2 text-xs font-semibold text-left align-bottom" style={{ color: 'var(--text-muted)' }}>{L2.weightClass}</th>
                <th colSpan={3} className="px-4 pt-2 text-xs font-semibold text-center" style={{ color: 'var(--text-muted)' }}>{L2.auctioned}</th>
                <th colSpan={2} className="px-4 pt-2 text-xs font-semibold text-center" style={{ color: 'var(--text-muted)' }}>{L2.received}</th>
                {received && <th colSpan={2} className="px-4 pt-2 text-xs font-semibold text-center" style={{ color: 'var(--text-muted)' }}>{th.fish.terms.onHand}</th>}
              </tr>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                {[L2.pcs, 'กก.', L2.avgKg, L2.pcs, 'กก.', ...(received ? [L2.pcs, 'กก.'] : [])].map((h, i) => (
                  <th key={i} className="px-4 pb-2 text-xs font-medium text-right" style={{ color: 'var(--text-muted)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {groups.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-6 text-sm text-center" style={{ color: 'var(--text-muted)' }}>{th.common.noData}</td></tr>
              ) : groups.map(g => {
                const avg = avgKg(g.auctioned_kg, g.auctioned_pcs);
                const off = g.weight_class ? outsideClass(avg, g.weight_class.min_kg, g.weight_class.max_kg) : false;
                const p = poolOf.get(g.id);
                return (
                  <tr key={g.id}>
                    <td className="px-4 py-2" style={{ color: 'var(--text)' }}>
                      {g.weight_class?.name ?? '–'}
                      {g.weight_class && (
                        <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{fmtKg(g.weight_class.min_kg)}–{fmtKg(g.weight_class.max_kg)} กก./ตัว</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(g.auctioned_pcs)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(g.auctioned_kg)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: off ? '#d97706' : 'var(--text-muted)' }} title={off ? L2.avgOutside : undefined}>
                      {off && <AlertTriangle size={12} className="inline mr-1 -mt-0.5" />}{fmtKg(avg)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(g.received_pcs)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(g.received_kg)}</td>
                    {received && <>
                      <td className="px-4 py-2 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtPcs(p?.on_hand_pcs ?? 0)}</td>
                      <td className="px-4 py-2 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtKg(p?.on_hand_kg ?? 0)}</td>
                    </>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {received && (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <h2 className="px-4 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{L.ledgerTitle}</h2>
          {ledger.length === 0 ? (
            <p className="px-4 py-6 text-sm" style={{ color: 'var(--text-muted)' }}>{L.ledgerEmpty}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    {[L.ledgerAt, L.ledgerMovement, L2.weightClass, L2.ledgerPcs, L.ledgerQty, L.ledgerNote].map((h, i) => (
                      <th key={h} className={`px-4 py-2 text-xs font-semibold ${i === 3 || i === 4 ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {ledger.map(e => {
                    const row = e as typeof e & { lot_group_id?: string | null; qty_pcs?: number | null };
                    const pcs = row.qty_pcs === null || row.qty_pcs === undefined ? null : Number(row.qty_pcs);
                    return (
                      <tr key={e.id}>
                        <td className="px-4 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDateTime(e.created_at)}</td>
                        <td className="px-4 py-2" style={{ color: 'var(--text)' }}>{th.fish.poolMovement[e.movement]}</td>
                        <td className="px-4 py-2" style={{ color: 'var(--text)' }}>{groupById.get(row.lot_group_id ?? '')?.weight_class?.name ?? '–'}</td>
                        <td className={`px-4 py-2 text-right tabular-nums ${pcs !== null && pcs < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          {pcs === null ? '–' : `${pcs > 0 ? '+' : ''}${fmtPcs(pcs)}`}
                        </td>
                        <td className={`px-4 py-2 text-right tabular-nums ${e.qty_kg < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                          {fmtKgSigned(e.qty_kg)}
                        </td>
                        <td className="px-4 py-2" style={{ color: 'var(--text-muted)' }}>{e.note ?? ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {received && (
        <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{th.fish.pricing.historyTitle}</h2>
          </div>
          <div className="px-1">
            <PriceHistory lotId={lot.id} />
          </div>
        </div>
      )}

      {dialog === 'edit'    && <EditDialog    lot={lot} groups={groups} onClose={() => setDialog(null)} />}
      {dialog === 'receive' && <ReceiveDialog lot={lot} groups={groups} onClose={() => setDialog(null)} />}
      {dialog === 'cancel'  && <CancelDialog  lot={lot} onClose={() => setDialog(null)} />}
    </div>
  );
}

// ── Dialogs ───────────────────────────────────────────────────────────────────

function EditDialog({ lot, groups, onClose }: { lot: AuctionLot; groups: LotGroup[]; onClose: () => void }) {
  const update = useUpdateLotV2();
  const [draft, setDraft] = useState<LotV2Draft>(() => v2DraftFromLot(lot, groups));
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const parsed = parseV2Draft(draft);
    if ('error' in parsed) { setError(parsed.error); return; }
    try {
      await update.mutateAsync({ id: lot.id, input: parsed.input, groups: parsed.groups });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${L.editLot} ${lot.lot_no}`}
      onClose={onClose}
      width="max-w-3xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={update.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <LotV2Form draft={draft} onChange={setDraft} lockSpecies />
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

function ReceiveDialog({ lot, groups, onClose }: { lot: AuctionLot; groups: LotGroup[]; onClose: () => void }) {
  const receive = useReceiveLotV2();
  const [rows, setRows] = useState<ReceiveDraft[]>(() =>
    groups.map(g => ({ lot_group_id: g.id, pcs: String(g.auctioned_pcs), kg: String(g.auctioned_kg) })));
  const [error, setError] = useState<string | null>(null);

  const sums = groupTotals(rows);
  const cpk = costPerKg(lot.total_cost, sums.kg);
  // Decision 2 (v27) carried over: a gap over 10 % from the auction is flagged.
  const off = sums.kg > 0 && Math.abs(sums.kg - lot.auctioned_qty_kg) / lot.auctioned_qty_kg > 0.1;
  const setRow = (i: number, patch: Partial<ReceiveDraft>) =>
    setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    const parsed = parseReceive(rows);
    if ('error' in parsed) { setError(L2.receiveErr[parsed.error]); return; }
    try {
      await receive.mutateAsync({ id: lot.id, groups: parsed.groups });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${L.receiveTitle} · ${lot.lot_no}`}
      onClose={onClose}
      width="max-w-2xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={receive.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L2.receiveBody}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[480px]">
          <thead>
            <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              {[L2.weightClass, L2.auctioned, L2.receivedPcs, L2.receivedKg].map((h, i) => (
                <th key={h} className={`px-3 py-2 text-xs font-semibold ${i === 0 ? 'text-left' : 'text-right'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {groups.map((g, i) => (
              <tr key={g.id}>
                <td className="px-3 py-1.5" style={{ color: 'var(--text)' }}>{g.weight_class?.name ?? '–'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                  {fmtPcs(g.auctioned_pcs)} {L2.pcs} · {fmtKg(g.auctioned_kg)} กก.
                </td>
                <td className="px-3 py-1.5 w-28">
                  <input type="number" inputMode="numeric" min="0" step="1" value={rows[i]?.pcs ?? ''} onChange={e => setRow(i, { pcs: e.target.value })}
                    className={`${inputCls} text-right`} style={inputStyle} aria-label={`${L2.receivedPcs} ${g.weight_class?.name ?? i + 1}`} />
                </td>
                <td className="px-3 py-1.5 w-32">
                  <input type="number" inputMode="decimal" min="0" step="0.001" value={rows[i]?.kg ?? ''} onChange={e => setRow(i, { kg: e.target.value })}
                    className={`${inputCls} text-right`} style={inputStyle} aria-label={`${L2.receivedKg} ${g.weight_class?.name ?? i + 1}`} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <td className="px-3 py-2 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{L2.sumRow}</td>
              <td className="px-3 py-2 text-right tabular-nums text-xs" style={{ color: 'var(--text-muted)' }}>
                {fmtPcs(lot.total_pcs)} {L2.pcs} · {fmtKg(lot.auctioned_qty_kg)} กก.
              </td>
              <td className="px-3 py-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtPcs(sums.pcs)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtKg(sums.kg)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="rounded-lg px-3 py-2 text-sm flex justify-between" style={{ backgroundColor: 'var(--bg-alt)' }}>
        <span style={{ color: 'var(--text-muted)' }}>{L.costPreview}</span>
        <span className="font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(cpk)}</span>
      </div>
      {off && (
        <p className="flex gap-2 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />{L.receiveWarn}
        </p>
      )}
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

function CancelDialog({ lot, onClose }: { lot: AuctionLot; onClose: () => void }) {
  const cancel = useCancelLotV2();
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
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

export default FishLotDetailV2Page;
