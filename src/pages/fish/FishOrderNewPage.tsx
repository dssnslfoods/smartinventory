import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Handshake, Info, Loader2 } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishRole, useFishCustomers } from '@/hooks/useFishQuery';
import {
  effectiveStatus,
  useAllocations,
  useAllocationFree,
  useConfirmAllocation,
  useUserDirectory,
  type AllocationRow,
} from '@/hooks/useFishAllocations';
import { useCreateSo } from '@/hooks/useFishOrders';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtKg, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// FR-4.1 — create a DRAFT SO, then add lines on its page. admin creates on
// behalf of a sales user, who becomes the owner (migration_v30 decision 3).

const O = th.fish.orders;

export function FishOrderNewPage() {
  const navigate = useNavigate();
  const role = useFishRole();
  const isAdmin = role === 'admin';
  const create = useCreateSo();
  const { data: customers = [] } = useFishCustomers();
  const { data: directory = [] } = useUserDirectory(isAdmin);
  const { data: allocations = [] } = useAllocations();
  const { data: free } = useAllocationFree();
  const myId = useAuthStore(st => st.profile?.id ?? null);

  const [customerId, setCustomerId] = useState('');
  const [salesId, setSalesId] = useState('');
  const [delivery, setDelivery] = useState(todayBangkok());
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showAllocations, setShowAllocations] = useState(false);

  const active = customers.filter(c => c.is_active);
  const chosen = active.find(c => c.id === customerId);

  // BR-07: a line may only come from the owner's CONFIRMED allocation that
  // still has fish free (migration_v45: not issued, not on an open SO) and
  // that was booked for this order's customer (migration_v48). Same filter as
  // the add-line dialog, so the number shown here is what step 2 will offer.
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

  const submit = async () => {
    if (!customerId || !delivery || (isAdmin && !salesId)) { setError(O.required); return; }
    try {
      const so = await create.mutateAsync({
        customer_id: customerId, delivery_date: delivery, delivery_address: address.trim(),
        note: note.trim(), sales_user_id: isAdmin ? salesId : null,
      });
      navigate(`/fish/orders/${so.id}`, { replace: true });
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="max-w-2xl">
      <Link to="/fish/orders" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {O.back}
      </Link>
      <h1 className="text-xl font-bold mb-4" style={{ color: 'var(--text)' }}>{O.newOrder}</h1>

      {/* What this page does, and what step 2 will need (FR-4.1 / BR-07) */}
      <div
        className="rounded-xl border p-4 mb-4 flex gap-3"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <Info size={16} className="shrink-0 mt-0.5" style={{ color: '#0891b2' }} />
        <div className="min-w-0">
          <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{O.flowTitle}</p>
          <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{O.flowBody}</p>
          <p className="text-xs mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <Handshake size={12} className="shrink-0" style={{ color: 'var(--text-muted)' }} />
            {!ownerId ? (
              <span style={{ color: 'var(--text-muted)' }}>{O.flowPickSales}</span>
            ) : !chosen ? (
              <span style={{ color: 'var(--text-muted)' }}>{O.flowPickCust}</span>
            ) : ready.length > 0 ? (
              <span style={{ color: 'var(--text)' }}>{O.flowReady(ready.length, fmtKg(readyKg), chosen.name)}</span>
            ) : (
              <span className="text-amber-600 dark:text-amber-500">{O.flowNone(chosen.name)}</span>
            )}
            {/* A popup, not a link: the user keeps the half-filled form. */}
            <button
              type="button"
              disabled={!ownerId || !chosen}
              onClick={() => setShowAllocations(true)}
              className="inline-flex items-center gap-1 hover:underline"
              style={{ color: '#0891b2' }}
            >
              {O.flowLink}<ArrowRight size={11} />
            </button>
          </p>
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
          {active.length === 0 && <span className="block text-[11px] mt-1 text-amber-600 dark:text-amber-500">{O.noCustomers}</span>}
        </Field>
        <Field label={O.deliveryDate}>
          <input type="date" min={todayBangkok()} value={delivery} onChange={e => setDelivery(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={O.address} hint={chosen?.address ? `${O.addressHint}: ${chosen.address}` : O.addressHint}>
          <textarea rows={2} value={address} onChange={e => setAddress(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={O.note}>
          <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
        {error && <p className="text-xs text-red-500">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <SecondaryButton onClick={() => navigate('/fish/orders')}>{th.common.cancel}</SecondaryButton>
          <PrimaryButton onClick={submit} busy={create.isPending}>{O.newOrder}</PrimaryButton>
        </div>
      </div>

      {showAllocations && chosen && (
        <AllocationsDialog
          customerName={chosen.name}
          ready={ready}
          waiting={waiting}
          freeKg={freeKg}
          onClose={() => setShowAllocations(false)}
        />
      )}
    </div>
  );
}

/**
 * FR-3.3 / BR-07 — the allocations the owner holds for this order's customer,
 * with confirm in place. migration_v48: an order only reaches the bookings
 * made for its own customer, so this list is the customer's, not the user's.
 */
function AllocationsDialog({ customerName, ready, waiting, freeKg, onClose }: {
  customerName: string;
  ready:   AllocationRow[];
  waiting: AllocationRow[];
  freeKg:  (a: AllocationRow) => number;
  onClose: () => void;
}) {
  const confirm = useConfirmAllocation();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const take = async (id: string) => {
    setError(null);
    setBusyId(id);
    try { await confirm.mutateAsync(id); }
    catch (e) { setError(errorMessage(e)); }
    finally { setBusyId(null); }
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
      </>}
    >
      {ready.length === 0 && waiting.length === 0 ? (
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

          {ready.length > 0 && (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>
                {O.flowModalReady}
              </p>
              <div className="divide-y rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                {ready.map(a => (
                  <div key={a.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <AllocationLabel a={a} kg={freeKg(a)} />
                    <Check size={16} className="shrink-0 text-emerald-500" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      {confirm.isPending && busyId === null && <Loader2 size={14} className="animate-spin" />}
      {error && <p className="text-xs text-red-500">{error}</p>}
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
