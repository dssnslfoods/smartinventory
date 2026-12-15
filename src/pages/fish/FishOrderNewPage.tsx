import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Handshake, Info, Loader2, Pencil } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishRole, useFishCustomers, useProcessingMethods } from '@/hooks/useFishQuery';
import {
  effectiveStatus,
  useAllocations,
  useAllocationFree,
  useConfirmAllocation,
  useUserDirectory,
  type AllocationRow,
} from '@/hooks/useFishAllocations';
import { useAddSoLine, useCreateSo, useSetSoProcessing } from '@/hooks/useFishOrders';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { DateField, Field, Modal, PrimaryButton, SecondaryButton, FormError } from '@/components/fish/FishUi';
import { inputCls, inputStyle, ACCENT_INK, ACCENT } from '@/components/fish/fishUiShared';
import { AllocationPicker, PickSummary } from '@/components/fish/AllocationPicker';
import { ProcessingSplitEditor } from '@/components/fish/ProcessingSplitEditor';
import { checkSplit, newSplitRow, type SplitRow } from '@/components/fish/processingSplit';
import {
  pickTotals, sortOptions, syncPicks, type PickOption, type PickState,
} from '@/components/fish/allocationPicks';
import { openBookings, type OpenBookingGroup } from '@/components/fish/openBookings';

// FR-4.1 — create the SO and, with it, the lines the user picked from the
// owner's CONFIRMED allocations: the popup takes a tick and a quantity per
// booking (migration_v45 allows part of one), and the form then creates the
// DRAFT and adds those lines in one go. admin creates on behalf of a sales
// user, who becomes the owner (migration_v30 decision 3).

const O = th.fish.orders;

export function FishOrderNewPage() {
  const navigate = useNavigate();
  const role = useFishRole();
  const isAdmin = role === 'admin';
  const create = useCreateSo();
  const addLine = useAddSoLine();
  const setProcessing = useSetSoProcessing();
  const { data: customers = [] } = useFishCustomers();
  const { data: directory = [] } = useUserDirectory(isAdmin);
  const { data: allocations = [] } = useAllocations();
  const { data: free } = useAllocationFree();
  const myId = useAuthStore(st => st.profile?.id ?? null);
  const { data: allMethods = [] } = useProcessingMethods();
  const methods = useMemo(() => allMethods.filter(m => m.is_active), [allMethods]);
  const methodName = useMemo(() => new Map(allMethods.map(m => [m.id, m.name_th])), [allMethods]);

  const [customerId, setCustomerId] = useState('');
  const [salesId, setSalesId] = useState('');
  const [delivery, setDelivery] = useState(todayBangkok());
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showAllocations, setShowAllocations] = useState(false);
  // v52 — the processing split of the whole order (methods × kg, ≤ its kg).
  const [splitRows, setSplitRows] = useState<SplitRow[]>(() => [newSplitRow()]);
  // Scoped to the owner and customer whose bookings they are: another
  // customer's are out of reach (v48), so changing either drops the picks
  // without an effect having to reset them.
  const [picks, setPicks] = useState<PickState & { scope: string }>({ scope: '', picked: {}, qty: {} });
  // Set when the SO was created but a line could not be added: the draft is
  // real, so the user is sent to it rather than left with a lost order.
  const [created, setCreated] = useState<{ id: string; so_no: string } | null>(null);

  const active = customers.filter(c => c.is_active);
  const chosen = active.find(c => c.id === customerId);

  // BR-07: a line may only come from the owner's CONFIRMED allocation that
  // still has fish free (migration_v45: not issued, not on an open SO) and
  // that was booked for this order's customer (migration_v48).
  const ownerId = isAdmin ? (salesId || null) : myId;
  const ready = useMemo(() => {
    if (!ownerId || !customerId) return [];
    return allocations.filter(a =>
      a.sales_user_id === ownerId
      && free?.get(a.id)?.customer_id === customerId
      && effectiveStatus(a) === 'CONFIRMED'
      && (free?.get(a.id)?.free_kg ?? 0) > 0);
  }, [allocations, free, ownerId, customerId]);
  const freeKg = (a: AllocationRow) => free?.get(a.id)?.free_kg ?? 0;
  const readyKg = ready.reduce((n, a) => n + freeKg(a), 0);

  const options: PickOption[] = useMemo(
    () => sortOptions(ready.map(a => ({ a, free: free?.get(a.id)?.free_kg ?? 0 }))),
    [ready, free],
  );
  const scope = `${ownerId ?? ''}|${customerId}`;
  const inScope: PickState = useMemo(
    () => (picks.scope === scope ? picks : { picked: {}, qty: {} }),
    [picks, scope],
  );
  const totals = useMemo(() => pickTotals(options, inScope), [options, inScope]);
  const split = checkSplit(splitRows, totals.kg);

  // Allocations the owner has not confirmed yet: the popup lets them confirm
  // without leaving the form (FR-3.3), which is the whole point of showing
  // this here rather than sending them to /fish/allocations.
  const waiting = useMemo(() => {
    if (!ownerId || !customerId) return [];
    return allocations.filter(a =>
      a.sales_user_id === ownerId
      && free?.get(a.id)?.customer_id === customerId
      && effectiveStatus(a) === 'ALLOCATED');
  }, [allocations, free, ownerId, customerId]);

  const open = useMemo(() => openBookings(allocations, free, ownerId), [allocations, free, ownerId]);
  const custName = new Map(customers.map(c => [c.id, c.name]));
  const activeIds = new Set(active.map(c => c.id));

  const busy = create.isPending || addLine.isPending || setProcessing.isPending;

  const submit = async () => {
    if (!customerId || !delivery || (isAdmin && !salesId)) { setError(O.required); return; }
    // Re-checked against the quantities on offer right now: the free kg can
    // have moved while the form was open.
    if (totals.chosen.length > 0 && !totals.allOk) { setError(O.qtyOver); return; }
    if (totals.lines.length > 0 && !split.ok) { setError(O.splitInvalid); return; }
    setError(null);
    let so: { id: string; so_no: string };
    try {
      so = await create.mutateAsync({
        customer_id: customerId, delivery_date: delivery, delivery_address: address.trim(),
        note: note.trim(), sales_user_id: isAdmin ? salesId : null,
      });
    } catch (e) { setError(errorMessage(e)); return; }

    for (const line of totals.lines) {
      try {
        await addLine.mutateAsync({ so_id: so.id, allocation_id: line.a.id, qty_kg: line.qty });
      } catch (e) {
        setCreated({ id: so.id, so_no: so.so_no });
        setError(O.linesPartial(so.so_no, line.a.allocation_no, errorMessage(e)));
        return;
      }
    }
    if (totals.lines.length > 0 && split.items.length > 0) {
      try {
        await setProcessing.mutateAsync({ so_id: so.id, items: split.items });
      } catch (e) {
        setCreated({ id: so.id, so_no: so.so_no });
        setError(O.splitFailed(so.so_no, errorMessage(e)));
        return;
      }
    }
    navigate(`/fish/orders/${so.id}`, { replace: true });
  };

  return (
    <div className="flex flex-col xl:flex-row xl:items-start gap-5">
    <div className="max-w-2xl w-full min-w-0">
      <Link to="/fish/orders" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {O.back}
      </Link>
      <h1 className="text-xl font-bold leading-snug mb-4" style={{ color: 'var(--text)' }}>{O.newOrder}</h1>

      {/* What this page does, and what the lines will need (FR-4.1 / BR-07) */}
      <div
        className="rounded-xl border p-4 mb-4 flex gap-3"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <Info size={16} className="shrink-0 mt-0.5" style={{ color: ACCENT_INK }} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{O.flowTitle}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{O.flowBody}</p>
          {/* v51 — the processing method is chosen per line inside the popup, so say where. */}
          <ol className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs" aria-label={O.flowTitle}>
            {O.flowSteps.map((step, i) => (
              <li key={step} className="inline-flex items-center gap-1.5" style={{ color: 'var(--text)' }}>
                {i > 0 && <ArrowRight size={11} aria-hidden style={{ color: 'var(--text-muted)' }} />}
                <span
                  className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                  style={{ backgroundColor: ACCENT }}
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="text-xs mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Handshake size={12} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
            {!ownerId ? (
              <span style={{ color: 'var(--text-muted)' }}>{O.flowPickSales}</span>
            ) : !chosen ? (
              <span style={{ color: 'var(--text-muted)' }}>{O.flowPickCust}</span>
            ) : ready.length > 0 ? (
              <span style={{ color: 'var(--text)' }}>{O.flowReady(ready.length, fmtKg(readyKg), chosen.name)}</span>
            ) : (
              <span className="text-fish-warning-ink">{O.flowNone(chosen.name)}</span>
            )}
            {/* A popup, not a link: the user keeps the half-filled form. */}
            <button
              type="button"
              disabled={!ownerId || !chosen}
              onClick={() => setShowAllocations(true)}
              className="inline-flex items-center gap-1 hover:underline"
              style={{ color: ACCENT_INK }}
            >
              {O.flowLink}<ArrowRight size={11} />
            </button>
          </p>
          {totals.lines.length > 0 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <span className="text-xs" style={{ color: 'var(--text)' }}>
                {O.flowPicked(totals.lines.length, fmtKg(totals.kg), fmtBaht(totals.avg))}
              </span>
              <button
                type="button"
                onClick={() => setShowAllocations(true)}
                className="inline-flex items-center gap-1 text-xs hover:underline"
                style={{ color: ACCENT_INK }}
              >
                <Pencil size={11} />{O.flowEditPicks}
              </button>
            </div>
          )}
          {totals.lines.length > 0 && (
            <ul className="mt-2 divide-y rounded-lg border text-xs" aria-label={O.flowLinesHead}
                style={{ borderColor: 'var(--border)' }}>
              {totals.lines.map(l => (
                <li key={l.a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
                    style={{ borderColor: 'var(--border)' }}>
                  <span className="font-mono" style={{ color: 'var(--text)' }}>{l.a.allocation_no}</span>
                  <span style={{ color: 'var(--text-muted)' }}>{l.a.lot_no}</span>
                  <span className="ml-auto tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(l.qty)} {th.fish.pool.unitKg}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="rounded-xl border p-5 space-y-3.5" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isAdmin && (
          <Field label={O.pickSales}>
            <select value={salesId} onChange={e => setSalesId(e.target.value)} className={inputCls} style={inputStyle}>
              <option value="">—</option>
              {directory.filter(u => u.role === 'sales').map(u => <option key={u.id} value={u.id}>{u.full_name ?? u.id}</option>)}
            </select>
          </Field>
        )}
        <Field label={O.customer}>
          <select value={customerId} onChange={e => setCustomerId(e.target.value)} className={inputCls} style={inputStyle}>
            <option value="">—</option>
            {active.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>
          {active.length === 0 && <span className="block text-[11px] mt-1 text-fish-warning-ink">{O.noCustomers}</span>}
        </Field>
        <DateField label={O.deliveryDate} min={todayBangkok()} value={delivery} onChange={setDelivery} />
        <Field label={O.address} hint={chosen?.address ? `${O.addressHint}: ${chosen.address}` : O.addressHint}>
          <textarea rows={2} value={address} onChange={e => setAddress(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={O.note}>
          <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
        <div>
          <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{O.splitTitle}</span>
          {totals.lines.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.splitNoLines}</p>
          ) : (
            <>
              <p className="text-[11px] mb-2" style={{ color: 'var(--text-muted)' }}>{O.splitHint}</p>
              <ProcessingSplitEditor
                methods={methods}
                names={methodName}
                rows={splitRows}
                onChange={setSplitRows}
                capKg={totals.kg}
                disabled={busy}
              />
            </>
          )}
        </div>
        {error && <FormError>{error}</FormError>}
        <div className="flex justify-end gap-2 pt-1">
          {created ? (
            <PrimaryButton onClick={() => navigate(`/fish/orders/${created.id}`, { replace: true })}>
              {O.goToOrder(created.so_no)}
            </PrimaryButton>
          ) : (
            <>
              <SecondaryButton onClick={() => navigate('/fish/orders')}>{th.common.cancel}</SecondaryButton>
              <PrimaryButton onClick={submit} busy={busy}>
                {totals.lines.length > 0 ? O.createWithLines(totals.lines.length) : O.newOrder}
              </PrimaryButton>
            </>
          )}
        </div>
      </div>

      {showAllocations && chosen && (
        <AllocationsDialog
          customerName={chosen.name}
          options={options}
          picks={inScope}
          waiting={waiting}
          onConfirm={next => { setPicks({ ...next, scope }); setShowAllocations(false); }}
          onClose={() => setShowAllocations(false)}
        />
      )}
    </div>
    <OpenBookingsPanel
      groups={open}
      hasOwner={!!ownerId}
      selected={customerId}
      names={custName}
      canPick={id => activeIds.has(id)}
      onPick={setCustomerId}
    />
    </div>
  );
}

/**
 * What the owner has booked and not yet put on a sales order, per customer.
 * Picking a customer here fills the form's customer, which is the step the
 * order needs first (v48: an order reaches only its customer's bookings).
 */
function OpenBookingsPanel({ groups, hasOwner, selected, names, canPick, onPick }: {
  groups:   OpenBookingGroup[];
  hasOwner: boolean;
  selected: string;
  names:    Map<string, string>;
  canPick:  (customerId: string) => boolean;
  onPick:   (customerId: string) => void;
}) {
  const totalKg = groups.reduce((n, g) => n + g.kg, 0);
  return (
    <aside
      aria-label={O.openTitle}
      className="xl:sticky xl:top-4 xl:mt-[4.25rem] w-full xl:w-[26rem] shrink-0 rounded-xl border p-4"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
    >
      <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{O.openTitle}</h2>
      <p className="text-[11px] mt-0.5 mb-3" style={{ color: 'var(--text-muted)' }}>{O.openHint}</p>
      {!hasOwner ? (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.openPickSales}</p>
      ) : groups.length === 0 ? (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{O.openEmpty}</p>
      ) : (
        <div className="space-y-3 max-h-[70vh] overflow-y-auto">
          {groups.map(g => {
            const id = g.customerId ?? '';
            const isSel = !!id && id === selected;
            const pickable = !!id && !isSel && canPick(id);
            return (
              <div key={id || '-'} className="rounded-lg border overflow-hidden"
                   style={{ borderColor: isSel ? ACCENT_INK : 'var(--border)' }}>
                <div className="flex items-center gap-2 px-3 py-2 text-xs"
                     style={{ backgroundColor: isSel ? 'rgba(8,145,178,0.08)' : 'var(--bg)' }}>
                  <span className="font-medium truncate" style={{ color: 'var(--text)' }}>
                    {g.customerId ? (names.get(g.customerId) ?? g.customerId) : O.openNoCustomer}
                  </span>
                  <span className="ml-auto tabular-nums shrink-0" style={{ color: 'var(--text)' }}>
                    {fmtKg(g.kg)} {th.fish.pool.unitKg}
                  </span>
                  {pickable && (
                    <button type="button" onClick={() => onPick(id)}
                            className="shrink-0 hover:underline" style={{ color: ACCENT_INK }}>
                      {O.openPick}
                    </button>
                  )}
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr style={{ color: 'var(--text-muted)' }}>
                      <th className="text-left font-normal px-3 py-1">{O.allocation}</th>
                      <th className="text-left font-normal px-2 py-1">{O.lot}</th>
                      <th className="text-right font-normal px-2 py-1">{O.openFree}</th>
                      <th className="text-right font-normal px-3 py-1">{O.price}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map(r => (
                      <tr key={r.a.id} className="border-t" style={{ borderColor: 'var(--border)' }}>
                        <td className="px-3 py-1.5 align-top">
                          <span className="font-mono" style={{ color: 'var(--text)' }}>{r.a.allocation_no}</span>
                          {r.waiting && (
                            <span className="block text-[10px] text-fish-warning-ink">{O.openWaiting}</span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 align-top">
                          <span className="block" style={{ color: 'var(--text)' }}>{r.a.lot_no}</span>
                          <span className="block text-[10px]" style={{ color: 'var(--text-muted)' }}>{r.a.species}</span>
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums align-top" style={{ color: 'var(--text)' }}>{fmtKg(r.free)}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums align-top" style={{ color: 'var(--text)' }}>
                          {r.a.approved_price_per_kg !== null ? fmtBaht(r.a.approved_price_per_kg) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
          <p className="text-xs text-right tabular-nums" style={{ color: 'var(--text)' }}>
            {O.openTotal} {fmtKg(totalKg)} {th.fish.pool.unitKg}
          </p>
        </div>
      )}
    </aside>
  );
}

/**
 * FR-3.3 / BR-07 — the allocations the owner holds for this order's customer,
 * with confirm in place for the ones still waiting and, for the confirmed
 * ones, a tick box and the quantity to sell. migration_v48: an order only
 * reaches the bookings made for its own customer, so this list is the
 * customer's, not the user's.
 */
function AllocationsDialog({ customerName, options, picks, waiting, onConfirm, onClose }: {
  customerName: string;
  options:   PickOption[];
  picks:     PickState;
  waiting:   AllocationRow[];
  onConfirm: (next: PickState) => void;
  onClose:   () => void;
}) {
  const confirm = useConfirmAllocation();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Edited in the dialog and handed to the form only on "confirm quantities",
  // so closing the popup leaves what the form already had. Options that
  // appeared since (a booking confirmed right here) come in ticked.
  const [draft, setDraft] = useState<PickState>(picks);
  // Derived, not stored: an untouched booking comes in ticked at all it has
  // free, and one confirmed right here joins the list the same way.
  const state = useMemo(() => syncPicks(draft, options), [draft, options]);
  const totals = pickTotals(options, state);

  const take = async (id: string) => {
    setError(null);
    setBusyId(id);
    try { await confirm.mutateAsync(id); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusyId(null); }
  };

  const apply = () => {
    if (totals.chosen.length > 0 && !totals.allOk) { setError(O.qtyOver); return; }
    onConfirm(state);
  };

  return (
    <Modal
      title={O.flowModalTitle(customerName)}
      onClose={onClose}
      width="max-w-xl"
      footer={<>
        <Link
          to="/fish/allocations"
          className="text-xs self-center mr-auto hover:underline"
          style={{ color: 'var(--text-muted)' }}
        >
          {O.flowModalFull}
        </Link>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        {options.length > 0 && (
          <PrimaryButton onClick={apply}>{O.flowModalPickQty}</PrimaryButton>
        )}
      </>}
    >
      {options.length === 0 && waiting.length === 0 ? (
        <p className="text-sm py-2" style={{ color: 'var(--text-muted)' }}>{O.flowModalEmpty(customerName)}</p>
      ) : (
        <>
          {waiting.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>
                {O.flowModalWait}
              </p>
              <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                {waiting.map(a => (
                  <div key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <AllocationLabel a={a} />
                    <PrimaryButton onClick={() => take(a.id)} busy={busyId === a.id}>
                      {th.fish.allocations.actConfirm}
                    </PrimaryButton>
                  </div>
                ))}
              </div>
              <p className="text-[11px] mt-1.5" style={{ color: 'var(--text-muted)' }}>{O.flowModalNote}</p>
            </div>
          )}

          {options.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                {O.flowModalReady}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{O.flowModalPick}</p>
              <AllocationPicker options={options} state={state} onChange={setDraft} />
              <PickSummary totals={totals} />
            </div>
          )}
        </>
      )}
      {confirm.isPending && busyId === null && <Loader2 size={14} className="animate-spin" />}
      {error && <FormError>{error}</FormError>}
    </Modal>
  );
}

function AllocationLabel({ a, kg = a.qty_kg - a.issued_kg }: { a: AllocationRow; kg?: number }) {
  return (
    <span className="min-w-0">
      <span className="block text-sm font-medium truncate" style={{ color: 'var(--text)' }}>
        {a.species} · {a.lot_no}
      </span>
      <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
        <span className="font-mono">{a.allocation_no}</span>
        {' · '}
        <span className="tabular-nums">{fmtKg(kg)} {th.fish.pool.unitKg}</span>
        {a.approved_price_per_kg !== null && (
          <>{' · '}<span className="tabular-nums">{fmtBaht(a.approved_price_per_kg)}/{th.fish.pool.unitKg}</span></>
        )}
      </span>
    </span>
  );
}

export default FishOrderNewPage;
