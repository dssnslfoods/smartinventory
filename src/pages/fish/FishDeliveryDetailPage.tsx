import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Pencil, Printer, Truck, Navigation, CheckCircle2, XCircle, Image as ImageIcon } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import {
  useDeliveries, useDeliveryEvents, useDeliveryFeed, useSosForDelivery,
  useUpdateDeliveryStatus, useConfirmDelivery, useFailDelivery,
  proofUrl, isValidProof, ProofUploadError, type Delivery,
} from '@/hooks/useFishDeliveries';
import { errorMessage } from '@/lib/errors';
import { fmtDate, fmtDateTime, fmtKg } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Modal, Field, PrimaryButton, SecondaryButton, DeliveryStatusBadge, FormError } from '@/components/fish/FishUi';
import { PlanDeliveryDialog } from '@/components/fish/PlanDeliveryDialog';
import { inputCls, inputStyle, ACCENT, focusRing } from '@/components/fish/fishUiShared';

// FR-6.2–6.4 on one delivery, with large buttons for a phone or tablet. The
// status chain is enforced by the RPCs; only the next step is offered here.

const D = th.fish.deliveries;
type Dialog = 'edit' | 'DISPATCHED' | 'IN_TRANSIT' | 'confirm' | 'fail' | null;

export function FishDeliveryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const canWrite = role === 'logistics' || role === 'admin';
  useDeliveryFeed();
  const { data: deliveries = [], isLoading } = useDeliveries();
  const { sos } = useSosForDelivery();
  const { data: events = [] } = useDeliveryEvents(id);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const d = deliveries.find(x => x.id === id);
  const so = d ? sos.get(d.so_id) : undefined;

  const back = (
    <Link to="/fish/deliveries" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
      <ArrowLeft size={14} /> {D.back}
    </Link>
  );
  if (isLoading) return <div className="flex justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  if (!d) return <div>{back}<p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.notFound}</p></div>;

  const showProof = async () => {
    setError(null);
    try { setPhoto(await proofUrl(d.proof_path!)); } catch (e) { setError(errorMessage(e)); }
  };

  const info: [string, React.ReactNode][] = [
    [D.customer, so?.customer_name ?? '–'],
    [D.contact, [so?.contact_name, so?.phone].filter(Boolean).join(' · ') || '–'],
    [D.address, so?.delivery_address ?? '–'],
    [D.dueDate, fmtDate(so?.delivery_date)],
    [D.plannedDate, fmtDate(d.planned_date)],
    [D.route, d.route_name ?? '–'],
    [D.stopSeq, d.stop_seq ?? '–'],
    [D.vehicle, d.vehicle_plate ?? '–'],
    [D.driver, d.driver_name ?? '–'],
  ];
  if (d.received_by) info.push([D.receivedBy, d.received_by], [D.deliveredAt, fmtDateTime(d.delivered_at)]);
  if (d.fail_reason) info.push([D.failReason, d.fail_reason]);

  const big = `flex items-center justify-center gap-2 py-3.5 rounded-lg text-base font-semibold transition duration-150 ease-out hover:brightness-110 motion-safe:active:scale-[0.98] ${focusRing}`;

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        {back}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{d.delivery_no}</h1>
              <DeliveryStatusBadge status={d.status} />
            </div>
            <p className="text-sm mt-0.5 font-mono" style={{ color: 'var(--text-muted)' }}>{so?.so_no ?? ''}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canWrite && d.status === 'PLANNED' && so && (
              <SecondaryButton onClick={() => setDialog('edit')}><Pencil size={14} />{D.actEditPlan}</SecondaryButton>
            )}
            <Link to={`/fish/deliveries/${d.id}/print`} className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border hover:bg-[var(--bg-alt)]" style={{ borderColor: 'var(--border)', color: 'var(--text)' }}>
              <Printer size={14} />{D.actPrint}
            </Link>
          </div>
        </div>
      </div>

      {canWrite && (d.status === 'PLANNED' || d.status === 'DISPATCHED' || d.status === 'IN_TRANSIT') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {d.status === 'PLANNED' && <button onClick={() => setDialog('DISPATCHED')} className={`${big} text-white sm:col-span-2`} style={{ backgroundColor: ACCENT }}><Truck size={19} />{D.actDispatch}</button>}
          {d.status === 'DISPATCHED' && <button onClick={() => setDialog('IN_TRANSIT')} className={`${big} text-white`} style={{ backgroundColor: ACCENT }}><Navigation size={19} />{D.actInTransit}</button>}
          {d.status === 'IN_TRANSIT' && <button onClick={() => setDialog('confirm')} className={`${big} text-white`} style={{ backgroundColor: '#059669' }}><CheckCircle2 size={19} />{D.actConfirm}</button>}
          {d.status !== 'PLANNED' && <button onClick={() => setDialog('fail')} className={`${big} border text-red-600 border-red-300 dark:text-red-400 dark:border-red-800`}><XCircle size={19} />{D.actFail}</button>}
        </div>
      )}

      <div className="rounded-xl border p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {info.map(([label, value]) => (
          <div key={label}>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{label}</span>
            <span className="block text-sm" style={{ color: 'var(--text)' }}>{value}</span>
          </div>
        ))}
        {d.proof_path && (
          <div className="sm:col-span-2 lg:col-span-3"><SecondaryButton onClick={showProof}><ImageIcon size={14} />{D.viewProof}</SecondaryButton></div>
        )}
        {error && <FormError>{error}</FormError>}
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <h2 className="px-4 py-3 text-sm font-semibold border-b" style={{ color: 'var(--text)', borderColor: 'var(--border)' }}>{D.lines}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ backgroundColor: 'var(--bg-alt)' }}>
              {[D.species, D.lot, D.ordered, D.shipped].map((h, i) => <th key={h} className={`px-4 py-2 text-xs font-semibold ${i > 1 ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>)}
            </tr></thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
              {(so?.lines ?? []).map(l => (
                <tr key={l.so_line_id}>
                  <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>{l.species}</td>
                  <td className="px-4 py-2.5 font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{l.lot_no}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(l.ordered_qty_kg)}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtKg(l.output_qty_kg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border p-4" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--text)' }}>{D.timeline}</h2>
        <ol className="space-y-2.5">
          {events.map(e => (
            <li key={e.id} className="flex flex-wrap items-center gap-2.5 text-sm">
              <DeliveryStatusBadge status={e.status} />
              <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>{fmtDateTime(e.event_at)}</span>
              {e.note && <span style={{ color: 'var(--text)' }}>{e.note}</span>}
            </li>
          ))}
        </ol>
      </div>

      {dialog === 'edit' && so && <PlanDeliveryDialog so={so} delivery={d} onClose={() => setDialog(null)} />}
      {(dialog === 'DISPATCHED' || dialog === 'IN_TRANSIT') && <StatusDialog delivery={d} status={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'confirm' && <ConfirmDialog delivery={d} onClose={() => setDialog(null)} />}
      {dialog === 'fail' && <FailDialog delivery={d} onClose={() => setDialog(null)} />}
      {photo && <Modal title={D.viewProof} onClose={() => setPhoto(null)} width="max-w-2xl"><img src={photo} alt={D.viewProof} className="w-full rounded-lg" /></Modal>}
    </div>
  );
}

function StatusDialog({ delivery, status, onClose }: { delivery: Delivery; status: 'DISPATCHED' | 'IN_TRANSIT'; onClose: () => void }) {
  const update = useUpdateDeliveryStatus();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try { await update.mutateAsync({ id: delivery.id, status, note: note.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal title={`${th.fish.deliveryStatus[status]} · ${delivery.delivery_no}`} onClose={onClose}
      footer={<><SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton><PrimaryButton onClick={submit} busy={update.isPending}>{th.common.confirm}</PrimaryButton></>}>
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.statusBody(th.fish.deliveryStatus[status])}</p>
      <Field label={D.note}><textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} /></Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function ConfirmDialog({ delivery, onClose }: { delivery: Delivery; onClose: () => void }) {
  const confirm = useConfirmDelivery();
  const [receiver, setReceiver] = useState('');
  const [proof, setProof] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!receiver.trim()) { setError(D.receiverRequired); return; }
    if (proof && !isValidProof(proof)) { setError(D.proofInvalid); return; }
    try { await confirm.mutateAsync({ delivery, received_by: receiver.trim(), proof }); onClose(); }
    catch (e) { setError(e instanceof ProofUploadError ? D.proofFailed : errorMessage(e)); }
  };
  return (
    <Modal title={`${D.actConfirm} · ${delivery.delivery_no}`} onClose={onClose}
      footer={<><SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton><PrimaryButton onClick={submit} busy={confirm.isPending}>{D.actConfirm}</PrimaryButton></>}>
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.confirmBody}</p>
      <Field label={D.receivedBy}><input value={receiver} onChange={e => setReceiver(e.target.value)} className={`${inputCls} py-3`} style={inputStyle} autoFocus /></Field>
      <Field label={D.proof} hint={D.proofHint}>
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => { setProof(e.target.files?.[0] ?? null); setError(null); }} className={inputCls} style={inputStyle} />
      </Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function FailDialog({ delivery, onClose }: { delivery: Delivery; onClose: () => void }) {
  const fail = useFailDelivery();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try { await fail.mutateAsync({ id: delivery.id, reason: reason.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal title={`${D.actFail} · ${delivery.delivery_no}`} onClose={onClose}
      footer={<><SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton><PrimaryButton tone="danger" onClick={submit} busy={fail.isPending}>{D.actFail}</PrimaryButton></>}>
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.failBody}</p>
      <Field label={D.failReason}><textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus /></Field>
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishDeliveryDetailPage;
