import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useFishRole, useFishCustomers } from '@/hooks/useFishQuery';
import { useUserDirectory } from '@/hooks/useFishAllocations';
import { useCreateSo } from '@/hooks/useFishOrders';
import { errorMessage } from '@/lib/errors';
import { todayBangkok } from '@/lib/fishFormat';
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

  const [customerId, setCustomerId] = useState('');
  const [salesId, setSalesId] = useState('');
  const [delivery, setDelivery] = useState(todayBangkok());
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const active = customers.filter(c => c.is_active);
  const chosen = active.find(c => c.id === customerId);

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
