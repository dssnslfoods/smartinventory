import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Plus, Pencil, Tag, Trash2, CheckCircle2, XCircle } from 'lucide-react';
import {
  useOrderV2, useSoLines, useSoLineDetails, useSoProductionOrders, useSetSoLine, useSetSalePrice, useRemoveSoLine,
  useConfirmOrderV2, useCancelOrderV2, type SalesOrderV2, type SoLineV2, type SoSchedule,
} from '@/hooks/useFishOrdersV2';
import { useBookingLines, useBookingSchedules, type BookingLine, type BookingSchedule } from '@/hooks/useFishBookingsV2';
import { useCustomerSites, useCutOptions, type CutOption } from '@/hooks/useFishMasterV2';
import { useFishRole } from '@/hooks/useFishQuery';
import { useDeliveriesV2 } from '@/hooks/useFishDeliveriesV2';
import { useAuthStore } from '@/stores/authStore';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtDate, fmtDateTime, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { isBelowFloor, parsePcs, parseSalePrice, type ScheduleDraft } from '@/lib/fishBookingDraft';
import {
  SPEC_TIERS, REQUIRED_TIERS, MULTI_SPEC_TIERS, DETAIL_MAX, emptySpec, parseSoLine, pickOption, setDetail,
  specAdj, specFromRows, takePlan, type SpecDraft, type SpecTier,
} from '@/lib/fishOrderDraft';
import { th } from '@/i18n/th';
import { DeliveryStatusBadge, Field, Modal, PrimaryButton, ProdStatusBadge, SecondaryButton, SoStatusBadge, FormError } from '@/components/fish/FishUi';
import { SpecChips } from '@/components/fish/SpecChips';
import { BookingScheduleEditor } from '@/components/fish/BookingScheduleEditor';
import { inputCls, inputStyle, ACCENT_INK } from '@/components/fish/fishUiShared';

// Flow v2, FR2-4.1–4.7 — one sales order: lines taken from the customer's
// bookings, each with its cut spec and delivery plan; confirm fixes the
// prices and opens one production order per plan row; cancel gives every
// piece back to its booking. Only the order's sales user or admin may change
// it; the RPCs check the same.

const O = th.fish.ordersV2;
const TIERS = th.fish.cutOptionMaster.tiers;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');
const fmtAdj = (n: number | null) => (n ? ` (${n > 0 ? '+' : ''}${fmtBaht(n)}/กก.)` : '');

interface EditTarget {
  line:      SoLineV2 | null;
  spec:      SpecDraft;
  schedules: SoSchedule[];
}

export function FishOrderDetailV2Page() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const uid = useAuthStore(s => s.user?.id ?? null);
  const { data: so, isLoading } = useOrderV2(id);
  const { data: lines = [], isSuccess: linesLoaded } = useSoLines(id);
  const { data: details, isSuccess: detailsLoaded } = useSoLineDetails(lines.map(l => l.so_line_id));
  const { data: pos = [] } = useSoProductionOrders(so && so.status !== 'DRAFT' ? so.id : undefined);
  const { data: cutOptions = [] } = useCutOptions();
  const { data: deliveries = [] } = useDeliveriesV2(so?.id, !!so && pos.length > 0);
  // The live delivery of each production order (a FAILED one is replaced by
  // a new plan, so prefer any other).
  const deliveryOf = useMemo(() => {
    const m = new Map<string, (typeof deliveries)[number]>();
    for (const d of deliveries) {
      const cur = m.get(d.po_id);
      if (!cur || cur.status === 'FAILED') m.set(d.po_id, d);
    }
    return m;
  }, [deliveries]);
  const remove = useRemoveSoLine();
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [pricing, setPricing] = useState<SoLineV2 | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const optionById = useMemo(() => new Map(cutOptions.map(o => [o.id, o])), [cutOptions]);
  const specOf = useMemo(() => {
    const rows = new Map<string, NonNullable<typeof details>['options']>();
    for (const o of details?.options ?? []) rows.set(o.so_line_id, [...(rows.get(o.so_line_id) ?? []), o]);
    return new Map([...rows].map(([id, r]) => [id, specFromRows(r)]));
  }, [details]);
  const planOf = useMemo(() => {
    const m = new Map<string, SoSchedule[]>();
    for (const s of details?.schedules ?? []) m.set(s.so_line_id, [...(m.get(s.so_line_id) ?? []), s]);
    return m;
  }, [details]);

  if (isLoading) {
    return <div className="flex items-center justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!so) {
    return (
      <div>
        <Link to="/fish/orders" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}><ArrowLeft size={14} /> {O.back}</Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.notFound}</p>
      </div>
    );
  }

  const mine = role === 'admin' || (role === 'sales' && so.sales_user_id === uid);
  const isDraft = so.status === 'DRAFT';
  // Edits start from the lines' spec and plan: wait for them (an order with
  // no line has none to wait for, and that query never runs).
  const ready = linesLoaded && (lines.length === 0 || detailsLoaded);
  const canEdit = mine && isDraft && ready;
  const canCancel = mine && (isDraft || (so.status === 'CONFIRMED' && pos.every(p => p.status === 'PLANNED')));
  // v64: an option switched to ask for a detail after the line was saved —
  // fn2_confirm_so refuses it, so say which before the round trip.
  const missingDetail = lines.flatMap(l => {
    const spec = specOf.get(l.so_line_id) ?? emptySpec();
    return SPEC_TIERS.flatMap(t => spec.picks[t] ?? [])
      .filter(id => optionById.get(id)?.requires_detail && !spec.details[id])
      .map(id => optionById.get(id)?.name ?? '');
  })[0];
  // v72: every line needs the price sales set before the order is confirmed.
  const unpriced = lines.find(l => l.sale_price_per_kg === null);
  const blocked = unpriced ? O.needSalePrice(`${unpriced.lot_no} ${unpriced.weight_class}`)
    : missingDetail !== undefined ? O.needDetail(missingDetail) : null;
  const totalEst = lines.reduce<number | null>((s, l) => (s === null || l.est_amount === null ? null : s + l.est_amount), 0);
  const weighedPcs = lines.reduce((s, l) => s + l.weighed_pcs, 0);
  const totalReal = Math.round(lines.reduce((s, l) => s + l.amount, 0) * 100) / 100;
  // Once production has weighed every piece, the weighed amount is the price:
  // the estimate is no longer shown, per line and for the order.
  const allWeighed = lines.length > 0 && lines.every(l => l.weighed_pcs >= l.pcs);

  const removeLine = async (lineId: string) => {
    setError(null);
    try {
      await remove.mutateAsync({ lineId });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div className="max-w-5xl space-y-5">
      <Link to="/fish/orders" className="inline-flex items-center gap-1 text-sm hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {O.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{so.so_no}</h1>
            <SoStatusBadge status={so.status} />
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text)' }}>
            {so.customer?.name}
            {so.customer?.sap_code && <span className="ml-2 text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{th.fish.bookings.sapCode} {so.customer.sap_code}</span>}
          </p>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {O.orderDate} {fmtDate(so.order_date)} · {O.deliveryDate} {fmtDate(so.delivery_date)}
            {so.confirmed_at && <> · {th.fish.soStatus.CONFIRMED} {fmtDateTime(so.confirmed_at)}</>}
          </p>
          {so.cancel_reason && <p className="text-sm mt-1 text-red-600">{O.cancelReason}: {so.cancel_reason}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && lines.length > 0 && (
            <PrimaryButton onClick={() => setConfirming(true)}><CheckCircle2 size={15} />{O.actConfirm}</PrimaryButton>
          )}
          {canCancel && (
            <PrimaryButton tone="danger" onClick={() => setCancelling(true)}><XCircle size={15} />{O.actCancel}</PrimaryButton>
          )}
        </div>
      </div>

      {error && <FormError>{error}</FormError>}

      {lines.length === 0 && <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.noLines}</p>}

      {lines.map(l => {
        const spec = specOf.get(l.so_line_id) ?? emptySpec();
        const plan = planOf.get(l.so_line_id) ?? [];
        return (
          <section key={l.so_line_id} className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={`${l.lot_no} ${l.weight_class}`}>
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
              <div>
                <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                  <span className="font-mono">{l.lot_no}</span> · {l.species} {l.weight_class}
                </p>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {O.booking}{' '}
                  <Link to={`/fish/bookings/${l.booking_id}`} className="font-mono hover:underline" style={{ color: ACCENT_INK }}>{l.booking_no}</Link>
                  {l.avg_kg !== null && <> · {th.fish.pricingV2.avgKg} {fmtKg(l.avg_kg)}</>}
                </p>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {l.sale_price_per_kg === null
                    ? O.linePrice(fmtBaht(l.base_price_per_kg), fmtBaht(l.adj_per_kg), fmtBaht(l.price_per_kg))
                    : O.salePriceLine(fmtBaht(l.sale_price_per_kg), fmtBaht(l.adj_per_kg), fmtBaht(l.price_per_kg))}
                  {l.invoiced && <> · {O.priceInvoiced}</>}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {mine && so.status !== 'CANCELLED' && !l.invoiced && (
                  <SecondaryButton onClick={() => setPricing(l)}><Tag size={14} />{O.actSalePrice}</SecondaryButton>
                )}
                {canEdit && <>
                  <SecondaryButton onClick={() => setEditing({ line: l, spec, schedules: plan })}><Pencil size={14} />{O.editLine}</SecondaryButton>
                  <SecondaryButton onClick={() => removeLine(l.so_line_id)} disabled={remove.isPending}><Trash2 size={14} />{O.removeLine}</SecondaryButton>
                </>}
              </div>
            </div>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-5 py-3 text-sm">
              <Stat label={O.pcs}       value={fmtPcs(l.pcs)} />
              <Stat label={O.purchasePrice} value={fmtBaht(l.base_price_per_kg)} />
              <Stat label={O.bookedPrice} value={fmtBaht(l.min_sale_price_per_kg)} />
              <Stat label={O.salePrice} value={l.sale_price_per_kg === null ? O.salePriceNone : fmtBaht(l.sale_price_per_kg)} />
              <Stat label={O.price}     value={fmtBaht(l.price_per_kg)} />
              {l.weighed_pcs < l.pcs && <Stat label={O.estAmount} value={l.est_amount === null ? '–' : fmtBaht(l.est_amount)} />}
              {l.weighed_pcs > 0 && <>
                <Stat label={O.weighed} value={O.weighedOf(l.weighed_pcs, l.pcs, fmtKg(l.weighed_kg))} />
                <Stat label={O.amount}  value={fmtBaht(l.amount)} />
              </>}
            </dl>
            <SpecChips className="px-5 pb-3" rows={SPEC_TIERS.flatMap(t => (spec.picks[t] ?? []).map(id => ({
              tier: t, name: optionById.get(id)?.name ?? '–', detail: spec.details[id] ?? null,
            })))} />
            {plan.length > 0 && <PlanTable rows={plan} />}
          </section>
        );
      })}

      {canEdit && (
        <button type="button" onClick={() => setEditing({ line: null, spec: emptySpec(), schedules: [] })} className="inline-flex items-center gap-1 text-sm font-medium hover:underline" style={{ color: ACCENT_INK }}>
          <Plus size={15} /> {O.addLine}
        </button>
      )}

      {!allWeighed && <>
        <div className="flex items-baseline justify-end gap-3">
          <span className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.total}</span>
          <span className="text-lg font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{totalEst === null ? '–' : fmtBaht(totalEst)}</span>
        </div>
        <p className="text-[11px] text-right" style={{ color: 'var(--text-muted)' }}>{O.estNote}</p>
      </>}
      {weighedPcs > 0 && <>
        <div className="flex items-baseline justify-end gap-3">
          <span className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.totalReal}</span>
          <span className="text-lg font-semibold tabular-nums" style={{ color: 'var(--text)' }} aria-label={O.totalReal}>{fmtBaht(totalReal)}</span>
        </div>
        <p className="text-[11px] text-right" style={{ color: 'var(--text-muted)' }}>{O.realNote}</p>
      </>}

      {pos.length > 0 && (
        <section className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={O.production}>
          <h2 className="px-5 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{O.production}</h2>
          <table className="w-full text-sm">
            <thead>
              <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                <th className="px-5 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.poNo}</th>
                <th className="px-3 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{th.fish.bookings.deliveryDate}</th>
                <th className="px-3 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.site}</th>
                <th className="px-3 py-2 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.pcs}</th>
                <th className="px-3 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.prodStatus}</th>
                <th className="px-5 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{th.fish.deliveriesV2.delivery}</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {pos.map(p => (
                <tr key={p.id}>
                  <td className="px-5 py-2 font-mono text-xs" style={{ color: 'var(--text)' }}>{p.po_no}</td>
                  <td className="px-3 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(p.schedule?.delivery_date)}</td>
                  <td className="px-3 py-2" style={{ color: 'var(--text)' }}>{p.schedule?.site?.name ?? '–'}</td>
                  <td className="px-3 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(p.pcs)}</td>
                  <td className="px-3 py-2"><ProdStatusBadge status={p.status} /></td>
                  <td className="px-5 py-2">
                    {deliveryOf.get(p.id)
                      ? <span className="inline-flex items-center gap-1.5"><DeliveryStatusBadge status={deliveryOf.get(p.id)!.status} /><span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{deliveryOf.get(p.id)!.delivery_no}</span></span>
                      : <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{th.fish.deliveriesV2.notPlanned}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {editing && (
        <LineDialog so={so} target={editing} taken={new Set(lines.map(l => l.booking_line_id))} cutOptions={cutOptions} onClose={() => setEditing(null)} />
      )}
      {pricing && <SalePriceDialog line={pricing} onClose={() => setPricing(null)} />}
      {confirming && <ConfirmDialog soId={so.id} blocked={blocked} onClose={() => setConfirming(false)} />}
      {cancelling && <CancelDialog soId={so.id} onClose={() => setCancelling(false)} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs" style={{ color: 'var(--text-muted)' }}>{label}</dt>
      <dd className="tabular-nums font-medium" style={{ color: 'var(--text)' }}>{value}</dd>
    </div>
  );
}

function PlanTable({ rows }: { rows: { id: string; delivery_date: string; site: { name: string } | null; pcs: number }[] }) {
  return (
    <table className="w-full text-sm border-t" style={{ borderColor: 'var(--border)' }}>
      <thead>
        <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
          <th className="px-5 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{th.fish.bookings.deliveryDate}</th>
          <th className="px-3 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.site}</th>
          <th className="px-5 py-2 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{O.pcs}</th>
        </tr>
      </thead>
      <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
        {rows.map(s => (
          <tr key={s.id}>
            <td className="px-5 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(s.delivery_date)}</td>
            <td className="px-3 py-2" style={{ color: 'var(--text)' }}>{s.site?.name ?? '–'}</td>
            <td className="px-5 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(s.pcs)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Add a line from one of the customer's booking lines, or change one. */
function LineDialog({
  so, target, taken, cutOptions, onClose,
}: { so: SalesOrderV2; target: EditTarget; taken: Set<string>; cutOptions: CutOption[]; onClose: () => void }) {
  const today = todayBangkok();
  const save = useSetSoLine();
  const editing = target.line;
  const { data: allBookingLines = [], isSuccess: linesLoaded } = useBookingLines();
  // BR2-07: the same customer and sales user, an open booking, pieces free.
  const candidates = useMemo(() => allBookingLines.filter(l =>
    editing
      ? l.line_id === editing.booking_line_id
      : l.customer_id === so.customer_id && l.sales_user_id === so.sales_user_id
        && l.booking_status === 'OPEN' && l.free_pcs > 0 && !taken.has(l.line_id)),
  [allBookingLines, editing, so.customer_id, so.sales_user_id, taken]);
  const { data: bookingPlan = [], isSuccess: planLoaded } = useBookingSchedules(candidates.map(l => l.line_id));
  const { data: allSites = [] } = useCustomerSites(so.customer_id);
  const sites = useMemo(() => allSites.filter(s => s.is_active), [allSites]);

  const [lineId, setLineId] = useState(editing?.booking_line_id ?? '');
  const [pcs, setPcs] = useState(editing ? String(editing.pcs) : '');
  const [sale, setSale] = useState(editing?.sale_price_per_kg != null ? String(editing.sale_price_per_kg) : '');
  const [spec, setSpec] = useState<SpecDraft>(target.spec);
  const [rows, setRows] = useState<ScheduleDraft[]>(() =>
    target.schedules.map(s => ({ date: s.delivery_date, siteId: s.site_id, pcs: String(s.pcs) })));
  const [touched, setTouched] = useState(!!editing);
  const [error, setError] = useState<string | null>(null);

  const bl: BookingLine | undefined = candidates.find(l => l.line_id === lineId);
  // Editing: the line's own pieces count as free again.
  const free = bl ? bl.free_pcs + (editing?.pcs ?? 0) : 0;
  const planFor = (id: string): BookingSchedule[] => bookingPlan.filter(s => s.booking_line_id === id);
  const adjOf = useMemo(() => new Map(cutOptions.map(o => [o.id, o.price_adj_per_kg])), [cutOptions]);
  const optionOf = useMemo(() => new Map(cutOptions.map(o => [o.id, o])), [cutOptions]);
  const needsDetail = (id: string) => optionOf.get(id)?.requires_detail ?? false;
  const nameOf = (id: string) => optionOf.get(id)?.name ?? id;
  const adj = specAdj(spec, adjOf);
  const want = parsePcs(pcs);
  // The price agreed at booking; a booking made before v74 has the purchase price.
  const floor = bl ? bl.sale_price_per_kg ?? bl.price_per_kg : 0;
  const saleParsed = bl ? parseSalePrice(sale, floor, O.salePriceTooLow) : null;
  const salePrice = saleParsed && 'price' in saleParsed ? saleParsed.price : null;
  const finalPrice = salePrice === null ? null : salePrice + adj;
  const saleLow = !!bl && isBelowFloor(sale, floor);

  const pickLine = (id: string) => {
    setLineId(id);
    const l = candidates.find(x => x.line_id === id);
    if (!l) return;
    setPcs(String(l.free_pcs));
    setSale(l.sale_price_per_kg === null ? '' : String(l.sale_price_per_kg));
    setRows(takePlan(planFor(id), l.free_pcs));
    setTouched(false);
  };
  const changePcs = (raw: string) => {
    setPcs(raw);
    const n = parsePcs(raw);
    // Until the plan is edited by hand it follows the pieces.
    if (!touched && n !== null && lineId) setRows(takePlan(planFor(lineId), n));
  };

  const submit = async () => {
    if (!bl) { setError(O.needBookingLine); return; }
    const parsed = parseSoLine(pcs, free, spec, rows, today, needsDetail, nameOf);
    if ('error' in parsed) { setError(parsed.error); return; }
    const priced = parseSalePrice(sale, floor, O.salePriceTooLow);
    if ('error' in priced) { setError(priced.error); return; }
    setError(null);
    try {
      await save.mutateAsync({ soId: so.id, bookingLineId: bl.line_id, salePrice: priced.price, ...parsed });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const ready = linesLoaded && planLoaded;
  return (
    <Modal
      title={editing ? `${O.editLine} · ${editing.lot_no} ${editing.weight_class}` : O.addLine}
      onClose={onClose}
      width="max-w-2xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending} disabled={!ready}>{th.common.save}</PrimaryButton>
      </>}
    >
      {!editing && (
        <Field label={O.lineTitle}>
          <select value={lineId} onChange={e => pickLine(e.target.value)} className={inputCls} style={inputStyle} aria-label={O.lineTitle} disabled={!ready}>
            <option value="">{candidates.length === 0 && ready ? O.noBookingLines : O.pickBookingLine}</option>
            {candidates.map(l => (
              <option key={l.line_id} value={l.line_id}>{O.bookingLineOption(l.booking_no, l.lot_no, l.species, l.weight_class, l.free_pcs)}</option>
            ))}
          </select>
        </Field>
      )}
      {bl && (
        <>
          <Field label={O.pcs} hint={th.fish.bookings.avail(free)}>
            <input inputMode="numeric" value={pcs} onChange={e => changePcs(e.target.value)} className={`${inputCls} text-right`} style={inputStyle} aria-label={O.pcs} />
          </Field>
          <div className="grid sm:grid-cols-3 gap-3">
            {SPEC_TIERS.filter(t => !MULTI_SPEC_TIERS.includes(t)).map(t => (
              <TierSelect key={t} tier={t} spec={spec} options={cutOptions} onChange={setSpec} />
            ))}
          </div>
          {MULTI_SPEC_TIERS.map(t => (
            <TierChecks key={t} tier={t} spec={spec} options={cutOptions} onChange={setSpec} />
          ))}
          <Field label={`${O.salePriceInput} *`} hint={O.salePriceHint(fmtBaht(bl.price_per_kg), fmtBaht(floor))}>
            <input inputMode="decimal" value={sale} onChange={e => { setSale(e.target.value); setError(null); }} className={`${inputCls} text-right`}
              style={saleLow ? lowPriceStyle : inputStyle} aria-invalid={saleLow} aria-label={O.salePriceInput} />
          </Field>
          {saleLow && <LowPriceWarning floor={floor} />}
          {salePrice !== null && finalPrice !== null && (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {O.salePriceLine(fmtBaht(salePrice), fmtBaht(adj), fmtBaht(finalPrice))}
              {want !== null && bl.avg_kg !== null && (
                <> · {O.estAmount} {fmtBaht(Math.round(want * bl.avg_kg * finalPrice * 100) / 100)}</>
              )}
            </p>
          )}
          <BookingScheduleEditor
            rows={rows} onChange={r => { setRows(r); setTouched(true); }}
            sites={sites} today={today} want={want}
          />
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{O.planHint}</p>
        </>
      )}
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

const lowPriceStyle = { ...inputStyle, borderColor: '#e11d48' };

/** Shown while a price under the booking's is typed; saving still refuses it. */
function LowPriceWarning({ floor }: { floor: number }) {
  return <p className="text-xs font-semibold text-rose-600 [.dark_&]:text-rose-400" role="status">{O.salePriceTooLow(fmtBaht(floor))}</p>;
}

/** FR2-4.8 — the price per kg this customer pays, not below the booking's (v74). */
function SalePriceDialog({ line, onClose }: { line: SoLineV2; onClose: () => void }) {
  const save = useSetSalePrice();
  const [raw, setRaw] = useState(line.sale_price_per_kg === null ? '' : String(line.sale_price_per_kg));
  const [error, setError] = useState<string | null>(null);
  const parsed = parseSalePrice(raw, line.min_sale_price_per_kg, O.salePriceTooLow);
  const low = isBelowFloor(raw, line.min_sale_price_per_kg);
  const submit = async () => {
    if ('error' in parsed) { setError(parsed.error); return; }
    setError(null);
    try {
      await save.mutateAsync({ lineId: line.so_line_id, price: parsed.price });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Modal
      title={`${O.actSalePrice} · ${line.lot_no} ${line.weight_class}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <Field label={O.salePriceInput} hint={O.salePriceHint(fmtBaht(line.base_price_per_kg), fmtBaht(line.min_sale_price_per_kg))}>
        <input inputMode="decimal" value={raw} onChange={e => { setRaw(e.target.value); setError(null); }} className={`${inputCls} text-right`}
          style={low ? lowPriceStyle : inputStyle} aria-invalid={low} aria-label={O.salePriceInput} autoFocus />
      </Field>
      {low && <LowPriceWarning floor={line.min_sale_price_per_kg} />}
      {'price' in parsed && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {O.salePriceLine(fmtBaht(parsed.price), fmtBaht(line.adj_per_kg), fmtBaht(parsed.price + line.adj_per_kg))}
        </p>
      )}
      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{O.salePriceNote}</p>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

interface TierProps {
  tier:     SpecTier;
  spec:     SpecDraft;
  options:  CutOption[];
  onChange: (next: SpecDraft) => void;
}

// Active options, plus those already picked if they were switched off since.
const optionsOf = (options: CutOption[], tier: SpecTier, picked: string[]) =>
  options.filter(o => o.tier === tier && (o.is_active || picked.includes(o.id)));

/** The text an "อื่นๆ (ระบุ)" option asks for. */
function DetailInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <input value={value} onChange={e => onChange(e.target.value)} maxLength={DETAIL_MAX}
      placeholder={O.detailPlaceholder} className={`${inputCls} mt-1.5`} style={inputStyle} aria-label={label} />
  );
}

/** Tier 1–3: one option or none. */
function TierSelect({ tier, spec, options, onChange }: TierProps) {
  const required = REQUIRED_TIERS.includes(tier);
  const value = spec.picks[tier]?.[0] ?? '';
  const picked = options.find(o => o.id === value);
  return (
    <Field label={required ? `${TIERS[tier]} *` : TIERS[tier]}>
      <select value={value} onChange={e => onChange(pickOption(spec, tier, e.target.value, true))} className={inputCls} style={inputStyle} aria-label={TIERS[tier]}>
        <option value="">{required ? O.pickOption : O.noTier}</option>
        {optionsOf(options, tier, value ? [value] : []).map(o => (
          <option key={o.id} value={o.id}>{o.name}{fmtAdj(o.price_adj_per_kg)}</option>
        ))}
      </select>
      {picked?.requires_detail && (
        <DetailInput label={`${TIERS[tier]} — ${O.detailPlaceholder}`} value={spec.details[value] ?? ''}
          onChange={v => onChange(setDetail(spec, value, v))} />
      )}
    </Field>
  );
}

/** Packing, documents, special processes: any number of options. */
function TierChecks({ tier, spec, options, onChange }: TierProps) {
  const required = REQUIRED_TIERS.includes(tier);
  const picked = spec.picks[tier] ?? [];
  const list = optionsOf(options, tier, picked);
  if (list.length === 0 && !required) return null;
  return (
    <fieldset className="rounded-lg border px-3 py-2.5" style={{ borderColor: 'var(--border)' }} aria-label={TIERS[tier]}>
      <legend className="px-1 text-xs font-medium" style={{ color: 'var(--text)' }}>
        {required ? `${TIERS[tier]} *` : TIERS[tier]}
        <span className="ml-1.5 font-normal" style={{ color: 'var(--text-muted)' }}>{O.multiPick}</span>
      </legend>
      <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5">
        {list.map(o => {
          const on = picked.includes(o.id);
          return (
            <div key={o.id} className={o.requires_detail && on ? 'sm:col-span-2' : undefined}>
              <label className="flex items-start gap-2 cursor-pointer text-sm" style={{ color: 'var(--text)' }}>
                <input type="checkbox" checked={on} onChange={e => onChange(pickOption(spec, tier, o.id, e.target.checked))}
                  className="w-4 h-4 mt-0.5 accent-cyan-600" />
                <span>{o.name}<span style={{ color: 'var(--text-muted)' }}>{fmtAdj(o.price_adj_per_kg)}</span></span>
              </label>
              {o.requires_detail && on && (
                <DetailInput label={`${o.name} — ${O.detailPlaceholder}`} value={spec.details[o.id] ?? ''}
                  onChange={v => onChange(setDetail(spec, o.id, v))} />
              )}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

function ConfirmDialog({
  soId, blocked, onClose,
}: { soId: string; blocked: string | null; onClose: () => void }) {
  const confirm = useConfirmOrderV2();
  const [error, setError] = useState<string | null>(blocked);
  const submit = async () => {
    if (blocked) { setError(blocked); return; }
    setError(null);
    try {
      await confirm.mutateAsync({ id: soId });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Modal
      title={O.confirmTitle}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={confirm.isPending}>{O.actConfirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.confirmBody}</p>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function CancelDialog({ soId, onClose }: { soId: string; onClose: () => void }) {
  const cancel = useCancelOrderV2();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!reason.trim()) { setError(O.needReason); return; }
    setError(null);
    try {
      await cancel.mutateAsync({ id: soId, reason: reason.trim() });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <Modal
      title={O.cancelTitle}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton tone="danger" onClick={submit} busy={cancel.isPending}>{O.actCancel}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.cancelBody}</p>
      <Field label={O.cancelReason}>
        <input value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishOrderDetailV2Page;
