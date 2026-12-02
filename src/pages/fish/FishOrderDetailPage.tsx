import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Plus, Trash2, CheckCircle2, Ban, AlertTriangle } from 'lucide-react';
import { useFishRole } from '@/hooks/useFishQuery';
import { useAllocations, useAllocationFree, useUserDirectory, effectiveStatus, type AllocationRow } from '@/hooks/useFishAllocations';
import {
  useSalesOrder, useSoLines, useProductionOrderForSo,
  useAddSoLine, useRemoveSoLine, useConfirmSo, useCancelSo,
} from '@/hooks/useFishOrders';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Modal, Field, PrimaryButton, SecondaryButton, SoStatusBadge } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// FR-4.2–4.4 on one SO. The owner (or admin) edits a DRAFT: add lines from the
// owner's CONFIRMED allocations, each for any quantity up to what is still free
// (migration_v45), remove a line, confirm (re-prices, totals, creates the PO),
// or cancel. The RPCs enforce BR-07 / BR-11; the buttons only mirror them.

const O = th.fish.orders;

export function FishOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const role = useFishRole();
  const { data: so, isLoading } = useSalesOrder(id);
  const { data: allLines = [] } = useSoLines();
  const { data: allocations = [] } = useAllocations();
  const { data: free } = useAllocationFree();
  const { data: directory = [] } = useUserDirectory(role !== 'sales');
  const canSeePo = role === 'ho_sales' || role === 'executive' || role === 'admin' || role === 'production';
  const { data: po } = useProductionOrderForSo(id, canSeePo);

  const [dialog, setDialog] = useState<'add' | 'confirm' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remove = useRemoveSoLine();

  const lines = useMemo(() => allLines.filter(l => l.so_id === id), [allLines, id]);
  const allocById = useMemo(() => new Map(allocations.map(a => [a.id, a])), [allocations]);

  if (isLoading) {
    return <div className="flex justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!so) {
    return (
      <div>
        <Link to="/fish/orders" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {O.back}
        </Link>
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.notFound}</p>
      </div>
    );
  }

  const canWrite = role === 'admin' || role === 'sales';     // RLS already limits sales to its own SOs
  const isDraft = so.status === 'DRAFT';
  const canCancel = canWrite && (so.status === 'DRAFT' || so.status === 'CONFIRMED') && (!po || po.status === 'PLANNED');
  const ownerName = directory.find(u => u.id === so.sales_user_id)?.full_name;

  const removeLine = async (lineId: string) => {
    setError(null);
    try { await remove.mutateAsync(lineId); } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="space-y-5">
      <div>
        <Link to="/fish/orders" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {O.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold font-mono" style={{ color: 'var(--text)' }}>{so.so_no}</h1>
              <SoStatusBadge status={so.status} />
            </div>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {so.customer?.name ?? '–'}{ownerName ? ` · ${O.sales}: ${ownerName}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canCancel && <SecondaryButton onClick={() => setDialog('cancel')}><Ban size={14} />{O.actCancel}</SecondaryButton>}
            {canWrite && isDraft && (
              <PrimaryButton onClick={() => setDialog('confirm')} disabled={lines.length === 0}><CheckCircle2 size={15} />{O.actConfirm}</PrimaryButton>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Info label={O.orderDate}    value={fmtDate(so.order_date)} />
        <Info label={O.deliveryDate} value={fmtDate(so.delivery_date)} />
        <Info label={O.total}        value={<span className="text-lg font-bold">{fmtBaht(so.total_amount)}</span>} />
        <Info label={O.address}      value={so.delivery_address ?? '–'} wide />
        {so.confirmed_at && <Info label={O.confirmedAt} value={fmtDateTime(so.confirmed_at)} />}
        {po && <Info label={O.production} value={<span className="font-mono">{po.po_no} · {th.fish.prodStatus[po.status]}</span>} />}
        {so.note && <Info label={O.note} value={so.note} wide />}
        {so.cancel_reason && <Info label={O.cancelReason} value={so.cancel_reason} wide />}
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        <div className="flex items-center justify-between px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{O.lines}</h2>
          {canWrite && isDraft && <SecondaryButton onClick={() => setDialog('add')}><Plus size={14} />{O.addLine}</SecondaryButton>}
        </div>
        {error && <p className="px-4 pt-3 text-xs text-red-500">{error}</p>}
        {lines.length === 0 ? (
          <p className="px-4 py-6 text-sm" style={{ color: 'var(--text-muted)' }}>{O.noLines}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[O.lineNo, O.lot, O.species, O.allocation, O.qty, O.price, O.amount, ''].map((h, i) => (
                    <th key={i} className={`px-3 py-2 text-xs font-semibold whitespace-nowrap ${i >= 4 && i <= 6 ? 'text-right' : 'text-left'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {lines.map(l => {
                  const a = allocById.get(l.allocation_id);
                  const now = a?.approved_price_per_kg ?? null;
                  const changed = isDraft && now !== null && now !== l.price_per_kg;
                  return (
                    <tr key={l.id}>
                      <td className="px-3 py-2.5" style={{ color: 'var(--text-muted)' }}>{l.line_no}</td>
                      <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{a?.lot_no ?? '–'}</td>
                      <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{l.species?.name_th ?? '–'}</td>
                      <td className="px-3 py-2.5 font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{a?.allocation_no ?? '–'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(l.qty_kg)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>
                        {fmtBaht(l.price_per_kg)}
                        {changed && (
                          <span className="flex justify-end items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                            <AlertTriangle size={11} />{O.priceChanged(fmtBaht(now))}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtBaht(l.line_amount)}</td>
                      <td className="px-3 py-2.5 text-right">
                        {canWrite && isDraft && (
                          <button onClick={() => removeLine(l.id)} disabled={remove.isPending} className="p-1.5 rounded-md text-red-500 hover:bg-[var(--bg-alt)] disabled:opacity-40" title={O.removeLine}>
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {dialog === 'add' && (
        <AddLineDialog
          soId={so.id}
          customerName={so.customer?.name ?? '–'}
          options={allocations
            .filter(a =>
              a.sales_user_id === so.sales_user_id
              && effectiveStatus(a) === 'CONFIRMED'
              && (free?.get(a.id)?.customer_id ?? so.customer_id) === so.customer_id
              && (free?.get(a.id)?.free_kg ?? 0) > 0
              && !lines.some(l => l.allocation_id === a.id))
            .map(a => ({
              a,
              free: free?.get(a.id)?.free_kg ?? 0,
              forCustomer: free?.get(a.id)?.customer_id === so.customer_id,
            }))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'confirm' && <ConfirmDialog soId={so.id} soNo={so.so_no} onClose={() => setDialog(null)} />}
      {dialog === 'cancel'  && <CancelDialog  soId={so.id} soNo={so.so_no} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Info({ label, value, wide }: { label: string; value: React.ReactNode; wide?: boolean }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${wide ? 'md:col-span-3' : ''}`} style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
      <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="block text-sm mt-0.5" style={{ color: 'var(--text)' }}>{value}</span>
    </div>
  );
}

type LineOption = { a: AllocationRow; free: number; forCustomer: boolean };

// migration_v48 — the bookings made for this order's customer, and those an
// allocator granted without naming one; another customer's are out of reach.
// Each is ticked and preset to all it has free, and selling less than that
// hands the rest back to the pool as soon as the line is added.
function AddLineDialog({ soId, customerName, options, onClose }: {
  soId: string;
  customerName: string;
  options: LineOption[];
  onClose: () => void;
}) {
  const add = useAddSoLine();
  const sorted = useMemo(
    () => [...options].sort((x, y) => Number(y.forCustomer) - Number(x.forCustomer)
      || x.a.lot_no.localeCompare(y.a.lot_no) || x.a.allocation_no.localeCompare(y.a.allocation_no)),
    [options],
  );
  // Ticked when the booking was made for this customer; one an allocator
  // granted without naming a customer is offered but left for the user.
  const [picked, setPicked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(options.map(o => [o.a.id, o.forCustomer && o.a.approved_price_per_kg !== null])));
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(options.map(o => [o.a.id, String(o.free)])));
  const [error, setError] = useState<string | null>(null);

  const chosen = sorted.filter(o => picked[o.a.id]);
  // Checked on the typed text (up to 3 decimals) and in grams, so 1.001 is
  // not lost to floating point.
  const qtyOk = (o: LineOption) => {
    const text = (qty[o.a.id] ?? '').trim();
    if (!/^\d+(\.\d{1,3})?$/.test(text)) return false;
    const g = Math.round(Number(text) * 1000);
    return g > 0 && g <= Math.round(o.free * 1000);
  };

  const submit = async () => {
    setError(null);
    if (chosen.length === 0) { setError(O.pickOne); return; }
    if (chosen.some(o => !qtyOk(o))) { setError(O.qtyOver); return; }
    for (const o of chosen) {
      try {
        await add.mutateAsync({ so_id: soId, allocation_id: o.a.id, qty_kg: Number(qty[o.a.id]) });
        setPicked(p => ({ ...p, [o.a.id]: false }));
      } catch (e) {
        setError(`${o.a.allocation_no}: ${errorMessage(e)}`);
        return;
      }
    }
    onClose();
  };

  const firstUnnamed = sorted.findIndex(o => !o.forCustomer);
  return (
    <Modal
      title={O.addTitle}
      onClose={onClose}
      width="max-w-2xl"
      footer={options.length > 0 ? <>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={add.isPending} disabled={chosen.length === 0}>{O.addSelected(chosen.length)}</PrimaryButton>
      </> : undefined}
    >
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.addHint}</p>
      {options.length === 0 ? (
        <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{O.noneForCustomer(customerName)}</p>
      ) : (
        <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--border)' }}>
          {sorted.map((o, i) => {
            const { a } = o;
            const noPrice = a.approved_price_per_kg === null;
            // What this line leaves behind goes back to the pool (v48).
            const typed = Number((qty[a.id] ?? '').trim());
            const back = picked[a.id] && qtyOk(o) ? Math.round((o.free - typed) * 1000) / 1000 : 0;
            return (
              <div key={a.id}>
                {(i === 0 || i === firstUnnamed) && (
                  <p className="px-3 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-alt)' }}>
                    {o.forCustomer ? O.customerOnly(customerName) : O.customerNone}
                  </p>
                )}
                <label className={`flex items-center gap-3 px-3 py-2.5 text-sm ${noPrice ? 'opacity-50' : 'cursor-pointer hover:bg-[var(--bg-alt)]'}`}>
                  <input
                    type="checkbox"
                    checked={!!picked[a.id]}
                    disabled={noPrice || add.isPending}
                    onChange={e => setPicked(p => ({ ...p, [a.id]: e.target.checked }))}
                    aria-label={a.allocation_no}
                  />
                  <span className="flex-1 min-w-0">
                    <span className="block font-medium truncate" style={{ color: 'var(--text)' }}>{a.species} · {a.lot_no}</span>
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-mono">{a.allocation_no}</span>
                      {' · '}{O.freeOf(fmtKg(o.free))}
                      {' · '}
                      <span style={{ color: noPrice ? '#dc2626' : undefined }}>
                        {noPrice ? O.noPrice : `${fmtBaht(a.approved_price_per_kg)} / ${th.fish.pool.unitKg}`}
                      </span>
                    </span>
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={o.free}
                    step="0.001"
                    value={qty[a.id] ?? ''}
                    disabled={noPrice || !picked[a.id] || add.isPending}
                    onChange={e => setQty(q => ({ ...q, [a.id]: e.target.value }))}
                    aria-label={`${O.qty} ${a.allocation_no}`}
                    className={`${inputCls} w-28 text-right tabular-nums`}
                    style={{ ...inputStyle, borderColor: picked[a.id] && !qtyOk(o) ? '#dc2626' : undefined }}
                  />
                </label>
                {back > 0 && (
                  <p className="px-3 pb-2 -mt-1 text-[11px] text-amber-600 dark:text-amber-400">{O.autoRelease(fmtKg(back))}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
      {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
    </Modal>
  );
}

function ConfirmDialog({ soId, soNo, onClose }: { soId: string; soNo: string; onClose: () => void }) {
  const confirm = useConfirmSo();
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try { await confirm.mutateAsync(soId); onClose(); } catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${O.confirmTitle} · ${soNo}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={confirm.isPending}>{O.actConfirm}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.confirmBody}</p>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

function CancelDialog({ soId, soNo, onClose }: { soId: string; soNo: string; onClose: () => void }) {
  const cancel = useCancelSo();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try { await cancel.mutateAsync({ id: soId, reason: reason.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${O.cancelTitle} · ${soNo}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton tone="danger" onClick={submit} busy={cancel.isPending}>{O.actCancel}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.cancelBody}</p>
      <Field label={O.cancelReason}>
        <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

export default FishOrderDetailPage;
