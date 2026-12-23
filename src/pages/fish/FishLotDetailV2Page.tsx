import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink, Loader2, Pencil, PackageCheck, Ban, AlertTriangle, SlidersHorizontal } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { useAuctionLot, useLotLedger, type AuctionLot } from '@/hooks/useFishLots';
import {
  useLotGroups, usePoolGroupBalance, useUpdateLotV2, useReceiveLotV2, useCancelLotV2, useAdjustPoolV2, useAdjustedOut,
  type LotGroup, type PoolGroupBalance,
} from '@/hooks/useFishLotsV2';
import { errorMessage } from '@/lib/errors';
import { costPerKg, estKg, parseAdjust, parseReceive, type AdjustMode, type ReceiveDraft } from '@/lib/fishLotGroups';
import { fmtKg, fmtBaht, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { LotV2Form } from '@/components/fish/LotV2Form';
import { lotOtherCost, v2DraftFromLot, parseV2Draft, type LotV2Draft } from '@/components/fish/lotV2Draft';
import { Modal, Field, PrimaryButton, SecondaryButton, LotStatusBadge, FormError } from '@/components/fish/FishUi';
import { ACCENT, ACCENT_INK, focusRing, inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { PriceHistory } from '@/components/fish/PriceHistory';
import { FishLotDetailPage } from './FishLotDetailPage';

// Flow v2, FR2-1.2–1.5 on one lot: its weight-class groups, the receipt per
// group and the pool per group, all in pieces (v66: bought by the piece; kg
// comes only from production weighing each piece). A v2 lot is edited only
// while AUCTIONED; once in the pool an admin adjusts a group by the piece (v67).

type Dialog = 'edit' | 'receive' | 'cancel' | { adjust: string } | null;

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
  return <LotDetailV2 id={id} />;
}

/** One v2 lot: a page of its own, or a pop-up over the lot list when onClose is given. */
export function LotDetailV2({ id, onClose }: { id: string | undefined; onClose?: () => void }) {
  const role = useFishRole();
  const { data: lot, isLoading } = useAuctionLot(id);
  const { data: groups = [] } = useLotGroups(lot ? id : undefined);
  const { data: ledger = [] } = useLotLedger(lot?.status === 'IN_POOL' ? id : undefined);
  const { data: pool = [] } = usePoolGroupBalance();
  const adjustedOut = useAdjustedOut(lot?.status === 'IN_POOL' && role === 'admin' ? id : undefined);
  const [dialog, setDialog] = useState<Dialog>(null);

  if (isLoading) {
    const spinner = (
      <div className="flex items-center justify-center py-24">
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
      </div>
    );
    return onClose ? <Modal title={L2.detailTitle} onClose={onClose} width="max-w-5xl">{spinner}</Modal> : spinner;
  }
  if (!lot) {
    if (onClose) {
      return (
        <Modal title={L2.detailTitle} onClose={onClose}>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L.notFound}</p>
        </Modal>
      );
    }
    return (
      <div>
        <Link to="/fish/lots" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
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
  let onHandPcs = 0;
  for (const p of poolOf.values()) onHandPcs += p.on_hand_pcs;
  const receivedPcs = groups.reduce((n, g) => n + (g.received_pcs ?? 0), 0);
  const received = lot.status === 'IN_POOL';
  const groupById = new Map(groups.map(g => [g.id, g]));
  const canAdjust = received && role === 'admin';
  // A lot bought by the piece (v66) that was received keeps its per-piece view.
  const byPiece = received && groups.some(g => g.cost_per_pcs !== null);
  // Not yet received and without a price per kg: it must be edited first.
  const needsPrice = lot.status === 'AUCTIONED' && groups.some(g => g.price_per_kg === null);
  const receivedKg = groups.reduce((n, g) => n + (g.received_kg ?? 0), 0);
  // Pieces each group's earlier adjustments took out: the most it can get back.
  const takenOut = adjustedOut.data ?? new Map<string, number>();
  const adjustGroup = dialog && typeof dialog === 'object' ? groupById.get(dialog.adjust) : undefined;

  const subline = (
    <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
      {lot.species?.name_th ?? '–'} · {fmtDate(lot.auction_date)}
      {lot.source_name ? ` · ${lot.source_name}` : ''}
    </p>
  );
  const actions = open && (
    <div className="flex flex-wrap gap-2">
      <SecondaryButton onClick={() => setDialog('edit')}><Pencil size={14} />{L.actEdit}</SecondaryButton>
      <SecondaryButton onClick={() => setDialog('cancel')}><Ban size={14} />{L.actCancel}</SecondaryButton>
      <PrimaryButton onClick={() => setDialog('receive')} disabled={groups.length === 0 || needsPrice}><PackageCheck size={15} />{L.actReceive}</PrimaryButton>
    </div>
  );

  const heading = (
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
            {subline}
          </div>
          {actions}
        </div>
      </div>
  );

  const body = (
    <>
      {open && needsPrice && (
        <p className="flex gap-2 text-sm text-fish-warning-ink" role="status">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" />{L2.needsPrice}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card title={L.cardAuction}>
          <Row label={L.auctionDate} value={fmtDate(lot.auction_date)} />
          <Row label={L.species}     value={lot.species ? `${lot.species.code} · ${lot.species.name_th}` : '–'} />
          <Row label={L.source}      value={lot.source_name ?? '–'} />
          <Row label={L2.totalPcs}   value={`${fmtPcs(lot.total_pcs)} ${L2.pcs}`} />
          <Row label={L.createdAt}   value={fmtDateTime(lot.created_at)} />
          {lot.note && <Row label={L.note} value={lot.note} />}
          {lot.cancel_reason && <Row label={L.cancelReason} value={lot.cancel_reason} />}
        </Card>

        <Card title={L.cardCost}>
          <Row label={received ? L2.purchaseTotal : L2.purchaseTotalEst} value={fmtBaht(lot.purchase_cost)} />
          <Row label={L2.otherCostOnly} value={fmtBaht(lotOtherCost(lot))} />
          <Row label={L.totalCost} value={<span className="font-semibold">{fmtBaht(lot.total_cost)}</span>} />
          {received && !byPiece && <Row label={L2.avgCostPerKg} value={fmtBaht(lot.cost_per_kg)} />}
        </Card>

        <Card title={L.cardPool}>
          <Row label={L2.receivedPcs} value={received ? `${fmtPcs(receivedPcs)} ${L2.pcs}` : '–'} />
          {received && !byPiece && <Row label={L2.receivedKg} value={`${fmtKg(receivedKg)} กก.`} />}
          <Row label={L.receivedAt}  value={fmtDateTime(lot.received_at)} />
          <Row label={L2.onHandPcs}  value={<span className="font-semibold">{received ? `${fmtPcs(onHandPcs)} ${L2.pcs}` : '–'}</span>} />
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
                <th colSpan={byPiece ? 3 : 4} className="px-4 pt-2 text-xs font-semibold text-center" style={{ color: 'var(--text-muted)' }}>{L2.auctioned}</th>
                <th colSpan={byPiece ? 2 : 3} className="px-4 pt-2 text-xs font-semibold text-center" style={{ color: 'var(--text-muted)' }}>{L2.received}</th>
                {received && <th className="px-4 pt-2 text-xs font-semibold text-center" style={{ color: 'var(--text-muted)' }}>{th.fish.terms.onHand}</th>}
                {canAdjust && <th rowSpan={2} />}
              </tr>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                {[...(byPiece
                    ? [L2.pcs, L2.pricePerPcs, L2.purchase, L2.pcs, L2.costPerPcs]
                    : [L2.pcs, L2.pricePerKg, L2.estKg, L2.purchaseEst, L2.pcs, L2.kg, L2.costPerKg]),
                  ...(received ? [L2.pcs] : [])].map((h, i) => (
                  <th key={i} className="px-4 pb-2 text-xs font-medium text-right" style={{ color: 'var(--text-muted)' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {groups.length === 0 ? (
                <tr><td colSpan={11} className="px-4 py-6 text-sm text-center" style={{ color: 'var(--text-muted)' }}>{th.common.noData}</td></tr>
              ) : groups.map(g => {
                const p = poolOf.get(g.id);
                return (
                  <tr key={g.id}>
                    <td className="px-4 py-2" style={{ color: 'var(--text)' }}>
                      {g.weight_class?.name ?? '–'}
                      {g.weight_class && (
                        <span className="block text-[11px] whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{fmtKg(g.weight_class.min_kg)}–{fmtKg(g.weight_class.max_kg)} กก./ตัว</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(g.auctioned_pcs)}</td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(byPiece ? g.price_per_pcs : g.price_per_kg)}</td>
                    {!byPiece && (
                      <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>{fmtKg(g.auctioned_kg)}</td>
                    )}
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>
                      {byPiece
                        ? (g.price_per_pcs === null ? '–' : fmtBaht(g.auctioned_pcs * g.price_per_pcs))
                        : (g.price_per_kg === null ? '–' : fmtBaht(g.auctioned_kg * g.price_per_kg))}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(g.received_pcs)}</td>
                    {!byPiece && (
                      <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{g.received_kg === null ? '–' : fmtKg(g.received_kg)}</td>
                    )}
                    <td className="px-4 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(byPiece ? g.cost_per_pcs : g.cost_per_kg)}</td>
                    {received && (
                      <td className="px-4 py-2 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtPcs(p?.on_hand_pcs ?? 0)}</td>
                    )}
                    {canAdjust && (
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        {(g.received_pcs ?? 0) > 0 && (
                          <SecondaryButton onClick={() => setDialog({ adjust: g.id })}>
                            <SlidersHorizontal size={13} />{L2.adjustAct}
                          </SecondaryButton>
                        )}
                      </td>
                    )}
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
                    {[L.ledgerAt, L.ledgerMovement, L2.weightClass, L2.ledgerPcs, L.ledgerNote].map((h, i) => (
                      <th key={h} className={`px-4 py-2 text-xs font-semibold ${i === 3 ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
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

    </>
  );

  // Beside the pop-up, never inside it: its panel scrolls and is animated.
  const dialogs = (
    <>
      {dialog === 'edit'    && <EditDialog    lot={lot} groups={groups} onClose={() => setDialog(null)} />}
      {dialog === 'receive' && <ReceiveDialog lot={lot} groups={groups} onClose={() => setDialog(null)} />}
      {dialog === 'cancel'  && <CancelDialog  lot={lot} onClose={() => setDialog(null)} />}
      {adjustGroup && (
        <AdjustDialog lot={lot} group={adjustGroup} pool={poolOf.get(adjustGroup.id)}
          takenOut={Math.max(0, takenOut.get(adjustGroup.id) ?? 0)} onClose={() => setDialog(null)} />
      )}
    </>
  );

  if (onClose) {
    return (
      <>
        <Modal
          title={`${L2.detailTitle} ${lot.lot_no}`}
          onClose={onClose}
          width="max-w-5xl"
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <Link to={`/fish/lots/${lot.id}`} className={`inline-flex items-center gap-1 rounded text-sm hover:underline ${focusRing}`} style={{ color: ACCENT_INK }}>
                <ExternalLink size={14} />{L2.openPage}
              </Link>
              {actions}
            </div>
          }
        >
          <div className="flex flex-wrap items-center gap-2.5">{subline}<LotStatusBadge status={lot.status} /></div>
          {body}
        </Modal>
        {dialogs}
      </>
    );
  }
  return <div className="space-y-5">{heading}{body}{dialogs}</div>;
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
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function ReceiveDialog({ lot, groups, onClose }: { lot: AuctionLot; groups: LotGroup[]; onClose: () => void }) {
  const receive = useReceiveLotV2();
  const [rows, setRows] = useState<ReceiveDraft[]>(() =>
    groups.map(g => ({ lot_group_id: g.id, pcs: String(g.auctioned_pcs) })));
  const [error, setError] = useState<string | null>(null);

  const pcsOf = (i: number) => {
    const t = rows[i]?.pcs.trim() ?? '';
    return /^\d+$/.test(t) ? Number(t) : 0;
  };
  const received = groups.reduce((n, _g, i) => n + pcsOf(i), 0);
  // Cost takes each fish at the middle of its class; production weighs it later.
  const kgOf = (i: number) => {
    const cls = groups[i].weight_class;
    return cls ? estKg(pcsOf(i), cls.min_kg, cls.max_kg) : 0;
  };
  const counted = groups.map((g, i) => ({ price_per_kg: g.price_per_kg ?? 0, received_kg: kgOf(i) }));
  const costs = costPerKg(counted, lotOtherCost(lot));
  const totalKg = counted.reduce((n, g) => n + g.received_kg, 0);
  const purchase = counted.reduce((n, g) => n + g.price_per_kg * g.received_kg, 0);
  const short = received > 0 && received !== (lot.total_pcs ?? 0);
  const setPcs = (i: number, pcs: string) =>
    setRows(rs => rs.map((r, j) => (j === i ? { ...r, pcs } : r)));

  const submit = async () => {
    const parsed = parseReceive(rows, id => groups.find(g => g.id === id)?.weight_class);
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
      width="max-w-3xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={receive.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L2.receiveBody}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[560px]">
          <thead>
            <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              {[L2.weightClass, L2.auctioned, L2.receivedPcs, L2.receivedKg, L2.costPerKg].map((h, i) => (
                <th key={h} className={`px-3 py-2 text-xs font-semibold ${i === 0 ? 'text-left' : 'text-right'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
            {groups.map((g, i) => (
              <tr key={g.id}>
                <td className="px-3 py-1.5" style={{ color: 'var(--text)' }}>
                  {g.weight_class?.name ?? '–'}
                  {g.weight_class && (
                    <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{fmtKg(g.weight_class.min_kg)}–{fmtKg(g.weight_class.max_kg)} กก./ตัว</span>
                  )}
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                  {fmtPcs(g.auctioned_pcs)} {L2.pcs} · {fmtBaht(g.price_per_kg)}/กก.
                </td>
                <td className="px-3 py-1.5 w-28">
                  <input type="number" inputMode="numeric" min="0" step="1" value={rows[i]?.pcs ?? ''} onChange={e => setPcs(i, e.target.value)}
                    className={`${inputCls} text-right`} style={inputStyle} aria-label={`${L2.receivedPcs} ${g.weight_class?.name ?? i + 1}`} />
                </td>
                <td className="px-3 py-1.5 w-36 text-right tabular-nums" style={{ color: 'var(--text)' }}>
                  {fmtKg(kgOf(i))}
                  {g.weight_class && (
                    <span className="block text-[11px]" style={{ color: 'var(--text-muted)' }}>{L2.avgPerPcs(fmtKg(estKg(1, g.weight_class.min_kg, g.weight_class.max_kg)))}</span>
                  )}
                </td>
                <td className="px-3 py-1.5 w-32 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtBaht(costs[i])}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              <td className="px-3 py-2 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{L2.sumRow}</td>
              <td className="px-3 py-2 text-right tabular-nums text-xs" style={{ color: 'var(--text-muted)' }}>
                {fmtPcs(lot.total_pcs)} {L2.pcs}
              </td>
              <td className="px-3 py-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtPcs(received)}</td>
              <td className="px-3 py-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtKg(totalKg)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      {totalKg > 0 && (
        <p className="text-sm tabular-nums" style={{ color: 'var(--text)' }} role="status">
          {L2.receiveCost(fmtBaht(purchase), fmtBaht(purchase + lotOtherCost(lot)))}
        </p>
      )}
      {short && (
        <p className="flex gap-2 text-xs text-fish-warning-ink" role="status">
          <AlertTriangle size={14} className="shrink-0 mt-0.5" />{L2.receiveShort}
        </p>
      )}
      {error && <FormError>{error}</FormError>}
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
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function AdjustDialog({ lot, group, pool, takenOut, onClose }: {
  lot: AuctionLot; group: LotGroup; pool: PoolGroupBalance | undefined; takenOut: number; onClose: () => void;
}) {
  const adjust = useAdjustPoolV2();
  const [mode, setMode] = useState<AdjustMode>('out');
  const [pcs, setPcs] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const onHand = pool?.on_hand_pcs ?? 0;
  const held = pool?.held_pcs ?? 0;
  const available = pool?.available_pcs ?? 0;

  const submit = async () => {
    const parsed = parseAdjust(mode, pcs, reason, { available, takenOut });
    if ('error' in parsed) { setError(L2.adjustErr[parsed.error]); return; }
    try {
      await adjust.mutateAsync({ groupId: group.id, pcs: parsed.pcs, reason: parsed.reason });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  const modeBtn = (m: AdjustMode, label: string) => (
    <button type="button" onClick={() => { setMode(m); setError(null); }} aria-pressed={mode === m}
      className="flex-1 px-3 py-1.5 text-sm rounded-lg border"
      style={mode === m
        ? { backgroundColor: ACCENT, color: '#fff', borderColor: 'transparent' }
        : { color: 'var(--text)', borderColor: 'var(--border)' }}>
      {label}
    </button>
  );

  return (
    <Modal
      title={`${L2.adjustTitle} · ${lot.lot_no} · ${group.weight_class?.name ?? ''}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton tone={mode === 'out' ? 'danger' : 'accent'} onClick={submit} busy={adjust.isPending}>{th.common.confirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{L2.adjustBody}</p>
      <p className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }} role="status">
        {L2.adjustLimits(onHand, held, available, takenOut)}
      </p>
      <div className="flex gap-2">
        {modeBtn('out', L2.adjustOut)}
        {modeBtn('back', L2.adjustBack)}
      </div>
      <Field label={L2.adjustPcs}>
        <input type="number" inputMode="numeric" min="1" step="1" value={pcs} onChange={e => setPcs(e.target.value)}
          className={inputCls} style={inputStyle} autoFocus />
      </Field>
      <Field label={L2.adjustReason}>
        <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} placeholder={L2.adjustReasonPh}
          className={inputCls} style={inputStyle} />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishLotDetailV2Page;
