import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Plus, Trash2, CheckCircle2, Ban, AlertTriangle, Check } from 'lucide-react';
import { useFishRole, useProcessingMethods, type ProcessingMethod } from '@/hooks/useFishQuery';
import { useAllocations, useAllocationFree, useUserDirectory, effectiveStatus } from '@/hooks/useFishAllocations';
import {
  useSalesOrder, useSoLines, useProductionOrderForSo,
  useAddSoLine, useRemoveSoLine, useConfirmSo, useCancelSo, useSoProcessing, useSetSoProcessing,
  type SoProcessing,
} from '@/hooks/useFishOrders';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDate, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Modal, Field, PrimaryButton, SecondaryButton, SoStatusBadge, FormError } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { AllocationPicker, PickSummary } from '@/components/fish/AllocationPicker';
import { ProcessingSplitEditor, SplitList } from '@/components/fish/ProcessingSplitEditor';
import { checkSplit, newSplitRow, rowsFromSaved, type SplitRow } from '@/components/fish/processingSplit';
import {
  pickTotals, sortOptions, syncPicks, type PickOption, type PickState,
} from '@/components/fish/allocationPicks';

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
  const { data: allMethods = [] } = useProcessingMethods();
  const methods = useMemo(() => allMethods.filter(m => m.is_active), [allMethods]);
  const methodName = useMemo(() => new Map(allMethods.map(m => [m.id, m.name_th])), [allMethods]);
  const { data: split = [] } = useSoProcessing(id);
  // v52 — unsaved split edits, or a save in flight, hold the confirm back:
  // confirming would drop the edits, or race the save into E_INVALID_STATE.
  const [splitPending, setSplitPending] = useState(false);

  const lines = useMemo(() => allLines.filter(l => l.so_id === id), [allLines, id]);
  const allocById = useMemo(() => new Map(allocations.map(a => [a.id, a])), [allocations]);

  if (isLoading) {
    return <div className="flex justify-center py-24"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>;
  }
  if (!so) {
    return (
      <div>
        <Link to="/fish/orders" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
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
  const orderedKg = lines.reduce((n, l) => n + Math.round(l.qty_kg * 1000), 0) / 1000;
  // v53 — the order confirms only when its saved split covers every kg exactly.
  const splitG = split.reduce((n, x) => n + Math.round(x.qty_kg * 1000), 0);
  const splitExact = splitG === Math.round(orderedKg * 1000);

  return (
    <div className="space-y-5">
      <div>
        <Link to="/fish/orders" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
          <ArrowLeft size={14} /> {O.back}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-bold font-mono leading-snug" style={{ color: 'var(--text)' }}>{so.so_no}</h1>
              <SoStatusBadge status={so.status} />
            </div>
            <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {so.customer?.name ?? '–'}{ownerName ? ` · ${O.sales}: ${ownerName}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canCancel && <SecondaryButton onClick={() => setDialog('cancel')}><Ban size={14} />{O.actCancel}</SecondaryButton>}
            {canWrite && isDraft && (
              <PrimaryButton onClick={() => setDialog('confirm')} disabled={lines.length === 0 || splitPending || !splitExact}><CheckCircle2 size={15} />{O.actConfirm}</PrimaryButton>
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
        {error && <FormError className="mx-4 mt-3">{error}</FormError>}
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
                          <span className="flex justify-end items-center gap-1 text-[11px] text-fish-warning-ink">
                            <AlertTriangle size={11} />{O.priceChanged(fmtBaht(now))}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtBaht(l.line_amount)}</td>
                      <td className="px-3 py-2.5 text-right">
                        {canWrite && isDraft && (
                          <button onClick={() => removeLine(l.id)} disabled={remove.isPending} className="p-1.5 rounded-md text-fish-danger-ink hover:bg-[var(--bg-alt)] disabled:opacity-40" title={O.removeLine}>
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

      <SplitCard
        key={`${so.id}:${so.status}`}
        soId={so.id}
        editable={canWrite && isDraft}
        hasLines={lines.length > 0}
        orderedKg={orderedKg}
        saved={split}
        methods={methods}
        names={methodName}
        onPendingChange={setSplitPending}
      />

      {dialog === 'add' && (
        <AddLineDialog
          soId={so.id}
          customerName={so.customer?.name ?? '–'}
          options={allocations
            .filter(a =>
              a.sales_user_id === so.sales_user_id
              && effectiveStatus(a) === 'CONFIRMED'
              && free?.get(a.id)?.customer_id === so.customer_id
              && (free?.get(a.id)?.free_kg ?? 0) > 0
              && !lines.some(l => l.allocation_id === a.id))
            .map(a => ({
              a,
              free: free?.get(a.id)?.free_kg ?? 0,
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

// migration_v48 — only the bookings made for this order's customer; any
// other customer's, and any with no customer named, are out of reach. Each
// is ticked and preset to all it has free, and selling less than that hands
// the rest back to the pool as soon as the line is added. With more than one
// lot picked the summary shows what the whole pick sells for on average.
function AddLineDialog({ soId, customerName, options, onClose }: {
  soId: string;
  customerName: string;
  options: PickOption[];
  onClose: () => void;
}) {
  const add = useAddSoLine();
  const sorted = useMemo(() => sortOptions(options), [options]);
  const [picks, setPicks] = useState<PickState>({ picked: {}, qty: {} });
  const [error, setError] = useState<string | null>(null);

  // Derived, not stored: an untouched option comes in ticked at all it has
  // free, and one that is gone while the dialog was open drops out.
  const state = useMemo(() => syncPicks(picks, sorted), [picks, sorted]);
  const totals = pickTotals(sorted, state);

  const submit = async () => {
    setError(null);
    if (totals.chosen.length === 0) { setError(O.pickOne); return; }
    if (!totals.allOk) { setError(O.qtyOver); return; }
    // Untick each line that landed, so a failure half-way leaves the dialog
    // showing only what still has to be added.
    const done = { ...state, picked: { ...state.picked } };
    for (const line of totals.lines) {
      try {
        await add.mutateAsync({ so_id: soId, allocation_id: line.a.id, qty_kg: line.qty });
        done.picked[line.a.id] = false;
      } catch (e) {
        setPicks(done);
        setError(`${line.a.allocation_no}: ${errorMessage(e)}`);
        return;
      }
    }
    onClose();
  };

  return (
    <Modal
      title={O.addTitle}
      onClose={onClose}
      width="max-w-2xl"
      footer={options.length > 0 ? <>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={add.isPending} disabled={totals.chosen.length === 0}>{O.addSelected(totals.chosen.length)}</PrimaryButton>
      </> : undefined}
    >
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.addHint}</p>
      {options.length === 0 ? (
        <p className="text-sm py-4" style={{ color: 'var(--text-muted)' }}>{O.noneForCustomer(customerName)}</p>
      ) : (
        <>
          <AllocationPicker
            options={sorted}
            state={state}
            onChange={setPicks}
            heading={O.customerOnly(customerName)}
            busy={add.isPending}
          />
          <PickSummary totals={totals} />
        </>
      )}
      {error && <FormError>{error}</FormError>}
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
      {error && <FormError>{error}</FormError>}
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
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

export default FishOrderDetailPage;

/**
 * v52 — the order's processing split: methods × kg, together no more than the
 * order sells. Editable by the owner (or admin) while DRAFT; read only after.
 * Untouched rows follow the saved split as it loads or changes elsewhere;
 * rows the user is editing are kept, with a notice that the saved split moved.
 */
const splitSig = (saved: SoProcessing[]) => saved.map(x => `${x.method_id}=${x.qty_kg}`).join(',');
const rowsFor = (saved: SoProcessing[]) => (saved.length > 0 ? rowsFromSaved(saved) : [newSplitRow()]);

function SplitCard({ soId, editable, hasLines, orderedKg, saved, methods, names, onPendingChange }: {
  soId:      string;
  editable:  boolean;
  hasLines:  boolean;
  orderedKg: number;
  saved:     SoProcessing[];
  methods:   ProcessingMethod[];
  names:     Map<string, string>;
  onPendingChange: (pending: boolean) => void;
}) {
  const save = useSetSoProcessing();
  const [rows, setRows] = useState(() => rowsFor(saved));
  const [touched, setTouched] = useState(false);
  const [stale, setStale] = useState(false);
  // Derived state, adjusted during render: when the saved split changes, the
  // rows follow it unless the user is in the middle of editing them.
  const sig = splitSig(saved);
  const [syncedSig, setSyncedSig] = useState(sig);
  if (sig !== syncedSig) {
    setSyncedSig(sig);
    if (touched) setStale(true);
    else setRows(rowsFor(saved));
  }
  const [error, setError] = useState<string | null>(null);
  const [savedNow, setSavedNow] = useState(false);
  const check = checkSplit(rows, orderedKg);
  const savedTotalG = saved.reduce((n, x) => n + Math.round(x.qty_kg * 1000), 0);
  const savedOver = savedTotalG > Math.round(orderedKg * 1000);
  const savedShortKg = Math.max(0, Math.round(orderedKg * 1000) - savedTotalG) / 1000;
  const dirty = JSON.stringify(check.items) !== JSON.stringify(saved.map(x => ({ method_id: x.method_id, qty_kg: x.qty_kg })));
  const pending = editable && (dirty || save.isPending);
  useEffect(() => { onPendingChange(pending); }, [pending, onPendingChange]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);

  const reload = () => { setRows(rowsFor(saved)); setTouched(false); setStale(false); };

  const submit = async () => {
    setError(null);
    if (!check.ok) { setError(O.splitInvalid); return; }
    try {
      await save.mutateAsync({ so_id: soId, items: check.items });
      setSavedNow(true);
      setTouched(false);
      setStale(false);
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="rounded-xl border" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
        <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{O.splitTitle}</h2>
        {editable && hasLines && (
          <div className="flex items-center gap-2">
            {savedNow && !dirty && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600"><Check size={13} />{O.splitSaved}</span>
            )}
            <PrimaryButton onClick={submit} busy={save.isPending} disabled={!dirty}>{O.splitSave}</PrimaryButton>
          </div>
        )}
      </div>
      <div className="px-4 py-3 space-y-2">
        {editable && stale && (
          <p className="flex flex-wrap items-center gap-1.5 text-xs text-amber-700" role="alert">
            <AlertTriangle size={13} />{O.splitElsewhere}
            <button type="button" onClick={reload} className="font-medium underline">{O.splitReload}</button>
          </p>
        )}
        {editable && hasLines && dirty && !save.isPending && (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.splitUnsaved}</p>
        )}
        {editable && hasLines && !dirty && savedShortKg > 0 && (
          <p className="flex items-center gap-1.5 text-xs text-amber-700" role="alert"><AlertTriangle size={13} />{O.splitShort(fmtKg(savedShortKg))}</p>
        )}
        {editable && savedOver && (
          <p className="flex items-center gap-1.5 text-xs text-amber-700" role="alert"><AlertTriangle size={13} />{O.splitOverOrder}</p>
        )}
        {editable ? (
          hasLines ? (
            <>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{O.splitHint}</p>
              <ProcessingSplitEditor
                methods={methods}
                names={names}
                rows={rows}
                onChange={(next: SplitRow[]) => { setRows(next); setTouched(true); setSavedNow(false); }}
                capKg={orderedKg}
                disabled={save.isPending}
              />
            </>
          ) : (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{O.splitNoLines}</p>
          )
        ) : (
          <SplitList
            items={saved.map(x => ({ method_id: x.method_id, name: x.method?.name_th ?? names.get(x.method_id) ?? '–', qty_kg: x.qty_kg }))}
            capKg={orderedKg}
          />
        )}
        {error && <FormError>{error}</FormError>}
      </div>
    </div>
  );
}
