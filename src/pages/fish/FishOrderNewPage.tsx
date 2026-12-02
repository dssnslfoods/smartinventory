import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Handshake, Info } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishRole, useFishCustomers } from '@/hooks/useFishQuery';
import { effectiveStatus, useAllocations, useUserDirectory } from '@/hooks/useFishAllocations';
import { useCreateSo, useSoLines } from '@/hooks/useFishOrders';
import { errorMessage } from '@/lib/errors';
import { fmtKg, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Field, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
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
  const { data: lines = [] } = useSoLines();
  const myId = useAuthStore(st => st.profile?.id ?? null);

  const [customerId, setCustomerId] = useState('');
  const [salesId, setSalesId] = useState('');
  const [delivery, setDelivery] = useState(todayBangkok());
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const active = customers.filter(c => c.is_active);
  const chosen = active.find(c => c.id === customerId);

  // BR-07: a line may only come from the owner's CONFIRMED allocation that no
  // other SO line holds. Same filter as the add-line dialog, so the number
  // shown here is exactly what step 2 will offer.
  const ownerId = isAdmin ? (salesId || null) : myId;
  const ready = useMemo(() => {
    if (!ownerId) return [];
    return allocations.filter(a =>
      a.sales_user_id === ownerId
      && effectiveStatus(a) === 'CONFIRMED'
      && a.qty_kg - a.issued_kg > 0
      && !lines.some(l => l.allocation_id === a.id));
  }, [allocations, lines, ownerId]);
  const readyKg = ready.reduce((n, a) => n + (a.qty_kg - a.issued_kg), 0);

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
            ) : ready.length > 0 ? (
              <span style={{ color: 'var(--text)' }}>{O.flowReady(ready.length, fmtKg(readyKg))}</span>
            ) : (
              <span className="text-amber-600 dark:text-amber-500">{O.flowNone}</span>
            )}
            <Link to="/fish/allocations" className="inline-flex items-center gap-1 hover:underline" style={{ color: '#0891b2' }}>
              {O.flowLink}<ArrowRight size={11} />
            </Link>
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
    </div>
  );
}

export default FishOrderNewPage;
