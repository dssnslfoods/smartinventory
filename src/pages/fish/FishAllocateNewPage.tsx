import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { usePoolBalance } from '@/hooks/useFishLots';
import {
  useFishDemands, useAllocations, useUserDirectory, useIsAllocator, useAllocate, countsForDemand,
} from '@/hooks/useFishAllocations';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtDate } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Field, PrimaryButton, SecondaryButton, FormError } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// FR-3.2 — allocate a lot's fish to one sales user. ?demand=<id> pre-fills
// the sales user and species from a demand (migration_v29 decision 2: the
// lot's species and the sales user must match the demand). fn_allocate
// re-checks available_kg under the lot lock (BR-03).

const A = th.fish.allocations;

export function FishAllocateNewPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const isAllocator = useIsAllocator();
  const allocate = useAllocate();

  const { data: pool = [] } = usePoolBalance();
  const { data: directory = [] } = useUserDirectory();
  const { data: demands = [] } = useFishDemands();
  const { data: allocations = [] } = useAllocations();

  const initialDemand = demands.find(d => d.id === params.get('demand'));
  const [demandId, setDemandId] = useState<string>(params.get('demand') ?? '');
  const [salesId, setSalesId] = useState<string>('');
  const [lotId, setLotId] = useState<string>('');
  const [qty, setQty] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  // When arriving from a demand, its sales user drives the form until changed.
  const effectiveSales = salesId || initialDemand?.sales_user_id || '';
  const demand = demands.find(d => d.id === demandId) ?? null;
  const lots = pool.filter(l => l.available_kg > 0 && (!demand || l.species_id === demand.species_id));
  const lot = lots.find(l => l.lot_id === lotId) ?? null;
  const salesUsers = directory.filter(u => u.role === 'sales');

  const covered = useMemo(() => {
    const m = new Map<string, number>();
    allocations.filter(countsForDemand).forEach(a => {
      if (a.demand_id) m.set(a.demand_id, (m.get(a.demand_id) ?? 0) + a.qty_kg);
    });
    return m;
  }, [allocations]);

  const matchingDemands = demands.filter(d =>
    d.status === 'OPEN'
    && (!effectiveSales || d.sales_user_id === effectiveSales)
    && (!lot || d.species_id === lot.species_id));

  const n = Number(qty);
  const over = lot !== null && Number.isFinite(n) && n > lot.available_kg;

  const submit = async () => {
    // migration_v48: the demand names the customer, and a booking with no
    // customer is one no sales order can ever reach.
    if (!lot || !effectiveSales || !demand || qty.trim() === '') { setError(A.required); return; }
    if (!Number.isFinite(n) || n <= 0) { setError(th.fish.lots.qtyPositive); return; }
    if (over) { setError(A.overAvailable); return; }
    try {
      await allocate.mutateAsync({ lot_id: lot.lot_id, sales_user_id: effectiveSales, qty_kg: n, demand_id: demand.id });
      navigate('/fish/allocations', { replace: true });
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="max-w-2xl">
      <Link to="/fish/allocations" className="inline-flex items-center gap-1 rounded text-sm mb-3 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fish-ring)]" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {A.back}
      </Link>
      <h1 className="text-xl font-bold leading-snug mb-4" style={{ color: 'var(--text)' }}>{A.newAllocation}</h1>

      {!isAllocator ? (
        <p className="text-sm text-fish-warning-ink">{A.notAllocator}</p>
      ) : (
        <div className="rounded-xl border p-5 space-y-3.5" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
          <Field label={A.sales}>
            <select
              value={effectiveSales}
              onChange={e => { setSalesId(e.target.value); if (demand && demand.sales_user_id !== e.target.value) setDemandId(''); }}
              className={inputCls} style={inputStyle}
            >
              <option value="">{A.pickSales}</option>
              {salesUsers.map(u => <option key={u.id} value={u.id}>{u.full_name ?? u.id}</option>)}
            </select>
            {salesUsers.length === 0 && <span className="block text-[11px] mt-1 text-fish-warning-ink">{A.noSales}</span>}
          </Field>

          <Field label={A.demand} hint={A.demandHint}>
            <select value={demandId} onChange={e => { setDemandId(e.target.value); setLotId(''); }} className={inputCls} style={inputStyle}>
              <option value="">—</option>
              {matchingDemands.map(d => {
                const left = Math.max(0, d.qty_kg - (covered.get(d.id) ?? 0));
                return (
                  <option key={d.id} value={d.id}>
                    {d.demand_no} · {d.species?.name_th} · {th.fish.demands.remaining} {fmtKg(left)} · {fmtDate(d.needed_date)}
                  </option>
                );
              })}
            </select>
            {effectiveSales && matchingDemands.length === 0 && (
              <span className="block text-[11px] mt-1 text-fish-warning-ink">{A.noDemands}</span>
            )}
          </Field>

          <Field label={A.lot} hint={lot ? A.available(fmtKg(lot.available_kg)) : undefined}>
            <select value={lotId} onChange={e => setLotId(e.target.value)} className={inputCls} style={inputStyle}>
              <option value="">{A.pickLot}</option>
              {lots.map(l => (
                <option key={l.lot_id} value={l.lot_id}>{l.lot_no} · {l.species} · {fmtKg(l.available_kg)} {th.fish.pool.unitKg}</option>
              ))}
            </select>
            {lots.length === 0 && <span className="block text-[11px] mt-1 text-fish-warning-ink">{A.noLots}</span>}
          </Field>

          <Field label={A.qty}>
            <input type="number" inputMode="decimal" min="0" step="0.001" value={qty} onChange={e => setQty(e.target.value)} className={inputCls} style={inputStyle} />
            {over && <span className="block text-[11px] mt-1 text-fish-danger-ink">{A.overAvailable}</span>}
          </Field>

          {error && <FormError>{error}</FormError>}
          <div className="flex justify-end gap-2 pt-1">
            <SecondaryButton onClick={() => navigate('/fish/allocations')}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={allocate.isPending} disabled={over}>{A.newAllocation}</PrimaryButton>
          </div>
        </div>
      )}
    </div>
  );
}

export default FishAllocateNewPage;
