import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search, Loader2, ClipboardList, Handshake, Ban } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishRole, useFishSpecies, useFishCustomers } from '@/hooks/useFishQuery';
import {
  useFishDemands, useAllocations, useUserDirectory, useIsAllocator,
  useCreateDemand, useCancelDemand, countsForDemand,
  type FishDemand, type DemandStatus,
} from '@/hooks/useFishAllocations';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtDate, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton, DemandStatusBadge, Pager } from '@/components/fish/FishUi';
import { ACCENT, inputCls, inputStyle } from '@/components/fish/fishUiShared';

// FR-3.1 — sales records demand; FR-3.6 — what is still not allocated.
// Sales sees its own (RLS); purchase / ho_sales / executive / admin see all
// and allocators jump from a demand straight into the allocation form.

const D = th.fish.demands;
const PAGE_SIZE = 25;
const STATUSES: DemandStatus[] = ['OPEN', 'FULFILLED', 'CANCELLED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

export function FishDemandsPage() {
  const navigate = useNavigate();
  const role = useFishRole();
  const isSales = role === 'sales';
  const isAllocator = useIsAllocator();
  const myName = useAuthStore(s => s.profile?.full_name ?? s.profile?.email ?? '');

  const { data: demands = [], isLoading } = useFishDemands();
  const { data: allocations = [] } = useAllocations();
  const { data: directory = [] } = useUserDirectory(!isSales);

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<DemandStatus | ''>('OPEN');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<FishDemand | null>(null);

  const coveredByDemand = useMemo(() => {
    const m = new Map<string, number>();
    allocations.filter(countsForDemand).forEach(a => {
      if (a.demand_id) m.set(a.demand_id, (m.get(a.demand_id) ?? 0) + a.qty_kg);
    });
    return m;
  }, [allocations]);
  const nameOf = (id: string) => directory.find(u => u.id === id)?.full_name ?? (isSales ? myName : '–');

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return demands.filter(d =>
      (!status || d.status === status)
      && (!needle
          || d.demand_no.toLowerCase().includes(needle)
          || (d.customer?.name ?? '').toLowerCase().includes(needle)
          || (d.species?.name_th ?? '').toLowerCase().includes(needle)));
  }, [demands, q, status]);

  const pages = Math.ceil(rows.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));
  const canCancel = (d: FishDemand) => d.status === 'OPEN' && (role === 'admin' || isSales);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{D.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{isSales ? D.subtitleSales : D.subtitleAll}</p>
        </div>
        {isSales && (
          <button
            onClick={() => setCreating(true)}
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: ACCENT }}
          >
            <Plus size={16} />{D.newDemand}
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={`${D.demandNo} / ${D.customer} / ${D.species}`} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value as DemandStatus | ''); setPage(1); }} className={`${inputCls} sm:w-44`} style={filterStyle}>
          <option value="">{D.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.demandStatus[s]}</option>)}
        </select>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <ClipboardList size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{demands.length === 0 ? D.empty : th.common.noData}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    {[D.demandNo, ...(isSales ? [] : [D.sales]), D.species, D.customer, D.qty, D.covered, D.remaining, D.neededDate, D.status, ''].map((h, i) => (
                      <th key={i} className={cn('px-3 py-2.5 text-xs font-semibold whitespace-nowrap', ([D.qty, D.covered, D.remaining] as string[]).includes(h) ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(d => {
                    const covered = coveredByDemand.get(d.id) ?? 0;
                    const remaining = Math.max(0, d.qty_kg - covered);
                    const late = d.status === 'OPEN' && d.needed_date < todayBangkok();
                    return (
                      <tr key={d.id}>
                        <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{d.demand_no}</td>
                        {!isSales && <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{nameOf(d.sales_user_id)}</td>}
                        <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{d.species?.name_th ?? '–'}</td>
                        <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{d.customer?.name ?? <span style={{ color: 'var(--text-muted)' }}>{D.noCustomer}</span>}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(d.qty_kg)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(covered)}</td>
                        <td className={cn('px-3 py-2.5 text-right tabular-nums font-medium', remaining > 0 && d.status === 'OPEN' && 'text-amber-700 dark:text-amber-400')} style={remaining > 0 && d.status === 'OPEN' ? undefined : { color: 'var(--text)' }}>{fmtKg(remaining)}</td>
                        <td className={cn('px-3 py-2.5 whitespace-nowrap', late && 'text-red-600 dark:text-red-400')} style={late ? undefined : { color: 'var(--text)' }}>{fmtDate(d.needed_date)}</td>
                        <td className="px-3 py-2.5"><DemandStatusBadge status={d.status} /></td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <span className="inline-flex gap-1.5">
                            {isAllocator && d.status === 'OPEN' && (
                              <button
                                onClick={() => navigate(`/fish/allocations/new?demand=${d.id}`)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-white"
                                style={{ backgroundColor: ACCENT }}
                              >
                                <Handshake size={13} />{D.actAllocate}
                              </button>
                            )}
                            {canCancel(d) && (
                              <button
                                onClick={() => setCancelling(d)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs border hover:bg-[var(--bg-alt)]"
                                style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                              >
                                <Ban size={13} />{D.actCancel}
                              </button>
                            )}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager page={current} pages={pages} total={rows.length} onPage={setPage} />
          </>
        )}
      </div>

      {creating && <NewDemandDialog onClose={() => setCreating(false)} />}
      {cancelling && <CancelDemandDialog demand={cancelling} onClose={() => setCancelling(null)} />}
    </div>
  );
}

function NewDemandDialog({ onClose }: { onClose: () => void }) {
  const create = useCreateDemand();
  const { data: species = [] } = useFishSpecies();
  const { data: customers = [] } = useFishCustomers();
  const [speciesId, setSpeciesId] = useState('');
  const [qty, setQty] = useState('');
  const [needed, setNeeded] = useState(todayBangkok());
  const [customerId, setCustomerId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const active = species.filter(s => s.is_active);

  const submit = async () => {
    const n = Number(qty);
    if (!speciesId || qty.trim() === '' || !needed) { setError(D.required); return; }
    if (!Number.isFinite(n) || n <= 0) { setError(D.qtyPositive); return; }
    try {
      await create.mutateAsync({ species_id: speciesId, qty_kg: n, needed_date: needed, customer_id: customerId || null, note: note.trim() });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={D.newDemand}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.cancel}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={create.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      {active.length === 0 && <p className="text-xs text-amber-600 dark:text-amber-500">{D.noSpecies}</p>}
      <Field label={D.species}>
        <select value={speciesId} onChange={e => setSpeciesId(e.target.value)} className={inputCls} style={inputStyle}>
          <option value="">—</option>
          {active.map(s => <option key={s.id} value={s.id}>{s.code} · {s.name_th}</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={D.qty}>
          <input type="number" inputMode="decimal" min="0" step="0.001" value={qty} onChange={e => setQty(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={D.neededDate}>
          <input type="date" value={needed} onChange={e => setNeeded(e.target.value)} className={inputCls} style={inputStyle} />
        </Field>
      </div>
      <Field label={D.customer}>
        <select value={customerId} onChange={e => setCustomerId(e.target.value)} className={inputCls} style={inputStyle}>
          <option value="">{D.noCustomer}</option>
          {customers.filter(c => c.is_active).map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </select>
      </Field>
      <Field label={D.note}>
        <textarea rows={2} value={note} onChange={e => setNote(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

function CancelDemandDialog({ demand, onClose }: { demand: FishDemand; onClose: () => void }) {
  const cancel = useCancelDemand();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try { await cancel.mutateAsync({ id: demand.id, reason: reason.trim() }); onClose(); }
    catch (e) { setError(errorMessage(e)); }
  };
  return (
    <Modal
      title={`${D.cancelTitle} · ${demand.demand_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton tone="danger" onClick={submit} busy={cancel.isPending}>{D.actCancel}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{D.cancelBody}</p>
      <Field label={D.cancelReason}>
        <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
      </Field>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

export default FishDemandsPage;
