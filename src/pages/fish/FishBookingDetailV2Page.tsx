import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, CalendarClock, XCircle, ShoppingCart } from 'lucide-react';
import {
  useBooking, useBookingLines, useBookingSchedules, useSetBookingPlan, useCancelBooking,
  type BookingSchedule,
} from '@/hooks/useFishBookingsV2';
import { useCreateOrderV2 } from '@/hooks/useFishOrdersV2';
import { useCustomerSites } from '@/hooks/useFishMasterV2';
import { useFishRole } from '@/hooks/useFishQuery';
import { useAuthStore } from '@/stores/authStore';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtDate, fmtDateTime, todayBangkok } from '@/lib/fishFormat';
import { parseSchedules, plannedPcs, type ScheduleDraft } from '@/lib/fishBookingDraft';
import { bookingSizes, mergePlans, type BookingSize } from '@/lib/fishBookingSizes';
import { th } from '@/i18n/th';
import { BookingStatusBadge, Field, Modal, PrimaryButton, SecondaryButton, FormError } from '@/components/fish/FishUi';
import { BookingScheduleEditor } from '@/components/fish/BookingScheduleEditor';
import { inputCls, inputStyle, ACCENT_INK } from '@/components/fish/fishUiShared';

// Flow v2, FR2-3.5 — one booking: an item per species and size (v73; the lots
// behind it are not shown) with the locked price and its delivery plan,
// re-planning (a shorter plan gives pieces back) and
// cancelling. Since v60 pieces taken into a sales order leave the booking's
// plan; re-planning and cancelling reach only the free pieces, and the
// booking opens a sales order (FR2-4.1). Only the owning sales user or admin
// may change it; the RPCs check the same.

const B = th.fish.bookings;
const fmtPcs = (n: number) => n.toLocaleString('th-TH');

export function FishBookingDetailV2Page() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const uid = useAuthStore(s => s.user?.id ?? null);
  const { data: booking, isLoading } = useBooking(id);
  const { data: lines = [] } = useBookingLines(id);
  const { data: schedules = [], isSuccess: schedulesLoaded } = useBookingSchedules(lines.map(l => l.line_id));
  const [replan, setReplan] = useState<BookingSize | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const navigate = useNavigate();
  const createOrder = useCreateOrderV2();
  const [orderError, setOrderError] = useState<string | null>(null);

  const byLine = useMemo(() => {
    const m = new Map<string, BookingSchedule[]>();
    for (const s of schedules) m.set(s.booking_line_id, [...(m.get(s.booking_line_id) ?? []), s]);
    return m;
  }, [schedules]);

  if (isLoading) {
    return <div className="flex items-center justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!booking) {
    return (
      <div>
        <Link to="/fish/bookings" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}><ArrowLeft size={14} /> {B.back}</Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{B.notFound}</p>
      </div>
    );
  }

  const canChange = booking.status === 'OPEN'
    && (role === 'admin' || (role === 'sales' && booking.sales_user_id === uid));
  const anyFree = lines.some(l => l.free_pcs > 0);
  const openOrder = async () => {
    setOrderError(null);
    try {
      const soId = await createOrder.mutateAsync({ bookingId: booking.id });
      navigate(`/fish/orders/${soId}`);
    } catch (e) {
      setOrderError(errorMessage(e));
    }
  };
  const totalEst = lines.reduce<number | null>((s, l) => (s === null || l.est_amount === null ? null : s + l.est_amount), 0);

  return (
    <div className="max-w-5xl space-y-5">
      <Link to="/fish/bookings" className="inline-flex items-center gap-1 text-sm hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {B.back}
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{booking.booking_no}</h1>
            <BookingStatusBadge status={booking.status} />
          </div>
          <p className="text-sm mt-1" style={{ color: 'var(--text)' }}>
            {booking.customer?.name}
            {booking.customer?.sap_code && <span className="ml-2 text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{B.sapCode} {booking.customer.sap_code}</span>}
          </p>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{B.createdAt} {fmtDateTime(booking.created_at)}</p>
          {booking.note && <p className="text-sm mt-1" style={{ color: 'var(--text-muted)' }}>{B.note}: {booking.note}</p>}
          {booking.cancel_reason && <p className="text-sm mt-1 text-red-600">{B.cancelReason}: {booking.cancel_reason}</p>}
        </div>
        {canChange && (
          <div className="flex flex-wrap gap-2">
            {anyFree && (
              <PrimaryButton onClick={openOrder} busy={createOrder.isPending}><ShoppingCart size={15} />{B.actOrder}</PrimaryButton>
            )}
            {anyFree && (
              <PrimaryButton tone="danger" onClick={() => setCancelling(true)}><XCircle size={15} />{B.actCancel}</PrimaryButton>
            )}
          </div>
        )}
      </div>
      {orderError && <FormError>{orderError}</FormError>}

      {bookingSizes(lines).map(z => {
        const plan = mergePlans(z.line_ids.flatMap(lineId => byLine.get(lineId) ?? []));
        return (
          <section key={z.key} className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }} aria-label={`${z.species} ${z.weight_class}`}>
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
              <div>
                <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{z.species} {z.weight_class}</p>
                <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  {B.lockedPrice} <span className="font-semibold" style={{ color: ACCENT_INK }}>{fmtBaht(z.price_per_kg)}</span>
                  {z.sale_price_per_kg !== null && <> · {B.salePrice} <span className="font-semibold" style={{ color: ACCENT_INK }}>{fmtBaht(z.sale_price_per_kg)}</span></>}
                </p>
              </div>
              {/* Only once the plan is loaded: the dialog starts from it, and an
                  empty start would release the pieces left out on save. */}
              {canChange && z.free_pcs > 0 && schedulesLoaded && (
                <SecondaryButton onClick={() => setReplan(z)}><CalendarClock size={15} />{B.actReplan}</SecondaryButton>
              )}
            </div>
            <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3 px-5 py-3 text-sm">
              <Stat label={B.bookedPcs}   value={fmtPcs(z.pcs)} />
              <Stat label={B.releasedPcs} value={fmtPcs(z.released_pcs)} />
              <Stat label={B.inSoPcs}     value={fmtPcs(z.in_so_pcs)} />
              <Stat label={B.freePcs}     value={fmtPcs(z.free_pcs)} />
              <Stat label={B.estAmount}   value={z.est_amount === null ? '–' : fmtBaht(z.est_amount)} />
            </dl>
            {z.release_notes.length > 0 && <p className="px-5 pb-2 text-xs" style={{ color: 'var(--text-muted)' }}>{B.releaseNote}: {z.release_notes.join(', ')}</p>}
            {plan.length > 0 && (
              <table className="w-full text-sm border-t" style={{ borderColor: 'var(--border)' }}>
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    <th className="px-5 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{B.deliveryDate}</th>
                    <th className="px-3 py-2 text-left text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{B.site}</th>
                    <th className="px-5 py-2 text-right text-xs font-medium" style={{ color: 'var(--text-muted)' }}>{B.pcs}</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {plan.map(s => (
                    <tr key={s.id}>
                      <td className="px-5 py-2 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(s.delivery_date)}</td>
                      <td className="px-3 py-2" style={{ color: 'var(--text)' }}>{s.site?.name ?? '–'}</td>
                      <td className="px-5 py-2 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtPcs(s.pcs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}

      <div className="flex items-baseline justify-end gap-3">
        <span className="text-sm" style={{ color: 'var(--text-muted)' }}>{B.total}</span>
        <span className="text-lg font-semibold tabular-nums" style={{ color: 'var(--text)' }}>{totalEst === null ? '–' : fmtBaht(totalEst)}</span>
      </div>
      <p className="text-[11px] text-right" style={{ color: 'var(--text-muted)' }}>{B.estNote}</p>

      {replan && (
        <ReplanDialog
          size={replan} customerId={booking.customer_id}
          current={mergePlans(replan.line_ids.flatMap(lineId => byLine.get(lineId) ?? []))}
          onClose={() => setReplan(null)}
        />
      )}
      {cancelling && <CancelDialog bookingId={booking.id} onClose={() => setCancelling(false)} />}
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

function ReplanDialog({
  size, customerId, current, onClose,
}: { size: BookingSize; customerId: string; current: BookingSchedule[]; onClose: () => void }) {
  const today = todayBangkok();
  const save = useSetBookingPlan();
  const { data: allSites = [] } = useCustomerSites(customerId);
  const sites = useMemo(() => allSites.filter(s => s.is_active), [allSites]);
  const [rows, setRows] = useState<ScheduleDraft[]>(() =>
    current.map(s => ({ date: s.delivery_date, siteId: s.site_id, pcs: String(s.pcs) })));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const got = plannedPcs(rows);
  const release = size.free_pcs - got;

  const submit = async () => {
    const parsed = parseSchedules(rows, today);
    if ('error' in parsed) { setError(parsed.error); return; }
    if (parsed.sum > size.free_pcs) { setError(B.replanOver(size.free_pcs)); return; }
    if (parsed.sum < size.free_pcs && !reason.trim()) { setError(B.needReason); return; }
    setError(null);
    try {
      await save.mutateAsync({ lineIds: size.line_ids, schedules: parsed.schedules, reason });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal
      title={`${B.replanTitle} · ${size.species} ${size.weight_class}`}
      onClose={onClose}
      width="max-w-2xl"
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{B.replanBody(size.free_pcs)}</p>
      <BookingScheduleEditor rows={rows} onChange={setRows} sites={sites} today={today} want={size.free_pcs} />
      {release > 0 && (
        <>
          <p className="text-sm text-amber-600">{B.releaseCount(release)}</p>
          <Field label={B.releaseNote}>
            <input value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
          </Field>
        </>
      )}
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function CancelDialog({ bookingId, onClose }: { bookingId: string; onClose: () => void }) {
  const cancel = useCancelBooking();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!reason.trim()) { setError(B.needReason); return; }
    setError(null);
    try {
      await cancel.mutateAsync({ id: bookingId, reason: reason.trim() });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Modal
      title={B.cancelTitle}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton tone="danger" onClick={submit} busy={cancel.isPending}>{B.actCancel}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{B.cancelBody}</p>
      <Field label={B.cancelReason}>
        <input value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishBookingDetailV2Page;
