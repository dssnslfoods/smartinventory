import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, Loader2, Handshake, Check, X as XIcon, Ban, TimerReset, Undo2, Pencil } from 'lucide-react';
import { useFishRole, useFishCustomers } from '@/hooks/useFishQuery';
import {
  useAllocations, useAllocationFree, useIsAllocator, useConfirmAllocation, useRejectAllocation,
  useCancelAllocation, useReleaseAllocation, useExpireAllocations, effectiveStatus,
  type AllocationRow, type AllocStatus,
} from '@/hooks/useFishAllocations';
import { errorMessage } from '@/lib/errors';
import { fmtKg, fmtBaht, fmtDateTime } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton, AllocStatusBadge, Pager } from '@/components/fish/FishUi';
import { ACCENT, inputCls, inputStyle } from '@/components/fish/fishUiShared';

// FR-3.2–3.5. Sales sees its own allocations with big confirm / reject
// buttons for the ones waiting on it (BR-05); everyone else sees the
// company's. Admin may cancel until fish is issued, and run expiry now.
// The owner (or admin) may hand the part no SO uses back to the pool
// (migration_v45).

const A = th.fish.allocations;
const PAGE_SIZE = 25;
const STATUSES: AllocStatus[] = ['ALLOCATED', 'CONFIRMED', 'CONSUMED', 'CANCELLED', 'EXPIRED'];
const filterStyle = { backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' } as const;

type ActionKind = 'confirm' | 'reject' | 'cancel' | 'release';
type Dialog =
  | { kind: ActionKind; row: AllocationRow; free?: number }
  | { kind: 'editQty'; row: AllocationRow; free: number }
  | null;

export function FishAllocationsPage() {
  const role = useFishRole();
  const isSales = role === 'sales';
  const isAdmin = role === 'admin';
  const isAllocator = useIsAllocator();
  const { data: rows = [], isLoading } = useAllocations();
  const { data: freeMap, isLoading: freeLoading } = useAllocationFree();
  const { data: customers = [] } = useFishCustomers();
  const expire = useExpireAllocations();

  const [q, setQ] = useState('');
  const [status, setStatus] = useState<AllocStatus | ''>('');
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [flash, setFlash] = useState<string | null>(null);

  // migration_v48: every booking names a customer, and the sales order finds
  // its bookings by that customer. One with none left from before is of no
  // use to anybody, so it is not listed.
  const customerName = useMemo(() => {
    const byId = new Map(customers.map(c => [c.id, `${c.code} · ${c.name}`]));
    return (id: string) => byId.get(freeMap?.get(id)?.customer_id ?? '') ?? null;
  }, [customers, freeMap]);
  const named = useMemo(
    () => rows.filter(r => (freeMap?.get(r.id)?.customer_id ?? null) !== null),
    [rows, freeMap],
  );

  const pendingMine = useMemo(
    () => (isSales ? named.filter(r => effectiveStatus(r) === 'ALLOCATED') : []),
    [named, isSales],
  );

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return named.filter(r =>
      (!status || effectiveStatus(r) === status)
      && (!needle
          || r.allocation_no.toLowerCase().includes(needle)
          || r.lot_no.toLowerCase().includes(needle)
          || (customerName(r.id) ?? '').toLowerCase().includes(needle)
          || (r.sales_name ?? '').toLowerCase().includes(needle)));
  }, [named, customerName, q, status]);
  const pages = Math.ceil(list.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(pages, 1));

  const runExpire = async () => {
    try { const n = await expire.mutateAsync(); setFlash(A.expired(n)); }
    catch (e) { setFlash(errorMessage(e)); }
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{A.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{isSales ? A.subtitleSales : A.subtitleAll}</p>
          {flash && <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{flash}</p>}
        </div>
        <div className="flex gap-2 shrink-0">
          {isAdmin && (
            <SecondaryButton onClick={runExpire} disabled={expire.isPending}><TimerReset size={15} />{A.actExpire}</SecondaryButton>
          )}
          {isAllocator && (
            <Link
              to="/fish/allocations/new"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: ACCENT }}
            >
              <Plus size={16} />{A.newAllocation}
            </Link>
          )}
        </div>
      </div>

      {/* ── Sales: what is waiting on me (large touch targets) ── */}
      {isSales && (
        <div className="space-y-2.5">
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{A.pendingMine} ({pendingMine.length})</h2>
          {pendingMine.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{A.emptyPending}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingMine.map(r => (
                <div key={r.id} className="rounded-xl border p-4 space-y-3" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
                  <div className="flex justify-between gap-3">
                    <div>
                      <p className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{r.allocation_no}</p>
                      <p className="font-semibold" style={{ color: 'var(--text)' }}>{r.species} · {r.lot_no}</p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        {A.allocatedBy}: {r.allocated_by_name ?? '–'} · {r.expires_at ? `${A.expiresAt} ${fmtDateTime(r.expires_at)}` : A.noExpiry}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-bold tabular-nums" style={{ color: 'var(--text)' }}>{fmtKg(r.qty_kg)}</p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{A.price}: {fmtBaht(r.approved_price_per_kg)}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setDialog({ kind: 'confirm', row: r })} className="flex items-center justify-center gap-1.5 py-3 rounded-lg text-sm font-semibold text-white" style={{ backgroundColor: '#059669' }}>
                      <Check size={17} />{A.actConfirm}
                    </button>
                    <button onClick={() => setDialog({ kind: 'reject', row: r })} className="flex items-center justify-center gap-1.5 py-3 rounded-lg text-sm font-semibold border text-red-600 border-red-300 dark:text-red-400 dark:border-red-800">
                      <XIcon size={17} />{A.actReject}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── All rows ── */}
      <div className="flex flex-wrap gap-2.5">
        <div className="relative w-full sm:w-72">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input value={q} onChange={e => { setQ(e.target.value); setPage(1); }} placeholder={`${A.allocationNo} / ${A.lot} / ${A.sales}`} className={`${inputCls} pl-9`} style={filterStyle} />
        </div>
        <select value={status} onChange={e => { setStatus(e.target.value as AllocStatus | ''); setPage(1); }} className={`${inputCls} sm:w-44`} style={filterStyle}>
          <option value="">{A.allStatus}</option>
          {STATUSES.map(s => <option key={s} value={s}>{th.fish.allocStatus[s]}</option>)}
        </select>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading || freeLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : list.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Handshake size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{named.length === 0 ? A.empty : th.common.noData}</p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-sm">
                <thead>
                  <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                    {[
                      { h: A.booking }, { h: A.customer }, { h: A.qty, right: true }, { h: A.price, right: true },
                      { h: A.demand }, { h: A.allocatedAt }, { h: A.status }, { h: '' },
                    ].map((c, i) => (
                      <th key={i} className={cn('px-4 py-3 text-xs font-semibold whitespace-nowrap', c.right ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{c.h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                  {list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map(r => {
                    const st = effectiveStatus(r);
                    const free = freeMap?.get(r.id)?.free_kg ?? 0;
                    const canEdit = (isSales || isAdmin) && st === 'CONFIRMED' && free > 0;
                    const canCancel = isAdmin && (st === 'ALLOCATED' || st === 'CONFIRMED') && r.issued_kg === 0;
                    return (
                      <tr key={r.id} className="align-top transition-colors hover:bg-[var(--bg-alt)]">
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="block font-mono text-xs font-semibold" style={{ color: 'var(--text)' }}>{r.allocation_no}</span>
                          <span className="mt-1 block text-sm" style={{ color: 'var(--text)' }}>{r.species}</span>
                          <span className="block font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{r.lot_no}</span>
                        </td>
                        <td className="px-4 py-3 min-w-[12rem]">
                          <span className="block" style={{ color: 'var(--text)' }}>{customerName(r.id) ?? '–'}</span>
                          {!isSales && (
                            <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{A.salesBy(r.sales_name ?? '–')}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                          <span className="block font-semibold" style={{ color: 'var(--text)' }}>{fmtKg(r.qty_kg)}</span>
                          {st === 'CONFIRMED' && (
                            <span className="block text-[11px] mt-0.5" style={{ color: free > 0 ? '#0891b2' : 'var(--text-muted)' }}>{A.free(fmtKg(free))}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums" style={{ color: 'var(--text)' }}>{fmtBaht(r.approved_price_per_kg)}</td>
                        <td className="px-4 py-3 whitespace-nowrap font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{r.demand_no ?? A.noDemand}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="block tabular-nums" style={{ color: 'var(--text)' }}>{fmtDateTime(r.created_at)}</span>
                          <span className="block text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                            {r.expires_at ? A.expiresLine(fmtDateTime(r.expires_at)) : A.noExpiry}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <AllocStatusBadge status={st} />
                          {r.cancel_reason && <span className="block text-[11px] mt-1 max-w-[12rem]" style={{ color: 'var(--text-muted)' }}>{r.cancel_reason}</span>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1.5">
                            {canEdit && (
                              <>
                                <button
                                  onClick={() => setDialog({ kind: 'editQty', row: r, free })}
                                  className="inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1.5 rounded-lg text-xs font-medium border hover:bg-[var(--bg-alt)]"
                                  style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                                >
                                  <Pencil size={13} />{A.actEditQty}
                                </button>
                                <button
                                  onClick={() => setDialog({ kind: 'release', row: r, free })}
                                  className="inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1.5 rounded-lg text-xs font-medium border text-red-600 border-red-200 hover:bg-red-50 [.dark_&]:text-red-400 [.dark_&]:border-red-900 [.dark_&]:hover:bg-red-950/30"
                                >
                                  <Undo2 size={13} />{free >= r.qty_kg ? A.actReleaseAll : A.actRelease}
                                </button>
                              </>
                            )}
                            {canCancel && (
                              <button
                                onClick={() => setDialog({ kind: 'cancel', row: r })}
                                className="inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1.5 rounded-lg text-xs font-medium border hover:bg-[var(--bg-alt)]"
                                style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
                              >
                                <Ban size={13} />{A.actCancel}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager page={current} pages={pages} total={list.length} onPage={setPage} />
          </>
        )}
      </div>

      {dialog?.kind === 'editQty' && (
        <EditQtyDialog row={dialog.row} free={dialog.free} onClose={() => setDialog(null)} />
      )}
      {dialog && dialog.kind !== 'editQty' && (
        <ActionDialog dialog={dialog} onClose={() => setDialog(null)} />
      )}
    </div>
  );
}

/**
 * migration_v48 — lower the booked quantity. The difference goes straight back
 * to the pool; the floor is what is already issued or on a sales order, which
 * is exactly qty_kg - free.
 */
function EditQtyDialog({ row, free, onClose }: { row: AllocationRow; free: number; onClose: () => void }) {
  const release = useReleaseAllocation();
  const kept = Math.round((row.qty_kg - free) * 1000) / 1000;
  const [qty, setQty] = useState(String(row.qty_kg));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const n = Number(qty);
  const valid = qty.trim() !== '' && Number.isFinite(n);
  const giveBack = valid ? Math.round((row.qty_kg - n) * 1000) / 1000 : 0;

  const submit = async () => {
    if (!valid || n !== Math.round(n * 1000) / 1000) { setError(th.fish.demands.qtyPositive); return; }
    if (n >= row.qty_kg) { setError(A.editTooHigh); return; }
    if (n < kept) { setError(A.editTooLow(fmtKg(kept))); return; }
    try {
      await release.mutateAsync({ id: row.id, reason: reason.trim(), qty_kg: giveBack });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  return (
    <Modal
      title={`${A.editTitle} · ${row.allocation_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton onClick={submit} busy={release.isPending}>{th.common.save}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{A.editBody(fmtKg(free))}</p>
      <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{row.species} · {row.lot_no} · {fmtKg(row.qty_kg)} {th.fish.pool.unitKg}</p>
      <Field label={A.editNewQty}>
        <input
          type="number" inputMode="decimal" min={kept} max={row.qty_kg} step="0.001"
          value={qty} onChange={e => setQty(e.target.value)}
          className={inputCls} style={inputStyle} autoFocus
        />
      </Field>
      {giveBack > 0 && n >= kept && n < row.qty_kg && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{A.editGiveBack(fmtKg(giveBack))}</p>
      )}
      <Field label={A.releaseReason}>
        <textarea rows={2} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} />
      </Field>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

function ActionDialog({ dialog, onClose }: { dialog: { kind: ActionKind; row: AllocationRow; free?: number }; onClose: () => void }) {
  const confirm = useConfirmAllocation();
  const reject = useRejectAllocation();
  const cancel = useCancelAllocation();
  const release = useReleaseAllocation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { kind, row } = dialog;
  const busy = confirm.isPending || reject.isPending || cancel.isPending || release.isPending;

  const submit = async () => {
    if ((kind === 'reject' || kind === 'cancel') && !reason.trim()) { setError(th.fish.lots.reasonRequired); return; }
    try {
      if (kind === 'confirm') await confirm.mutateAsync(row.id);
      else if (kind === 'reject') await reject.mutateAsync({ id: row.id, reason: reason.trim() });
      else if (kind === 'release') await release.mutateAsync({ id: row.id, reason: reason.trim() });
      else await cancel.mutateAsync({ id: row.id, reason: reason.trim() });
      onClose();
    } catch (e) { setError(errorMessage(e)); }
  };

  // Releasing everything the booking has leaves nothing, so say "cancel".
  const whole = kind === 'release' && (dialog.free ?? 0) >= row.qty_kg;
  const title = whole ? A.cancelBookTitle
              : { confirm: A.confirmTitle, reject: A.rejectTitle, cancel: A.cancelTitle, release: A.releaseTitle }[kind];
  const body  = whole ? A.cancelBookBody(fmtKg(dialog.free ?? 0))
              : kind === 'release' ? A.releaseBody(fmtKg(dialog.free ?? 0))
              : { confirm: A.confirmBody, reject: A.rejectBody, cancel: A.cancelBody }[kind];
  const label = whole ? A.actReleaseAll
              : { confirm: A.actConfirm, reject: A.actReject, cancel: A.actCancel, release: A.actRelease }[kind];

  return (
    <Modal
      title={`${title} · ${row.allocation_no}`}
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton tone={kind === 'confirm' ? 'accent' : 'danger'} onClick={submit} busy={busy}>{label}</PrimaryButton>
      </>}
    >
      <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{body}</p>
      <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{row.species} · {row.lot_no} · {fmtKg(row.qty_kg)} {th.fish.pool.unitKg}</p>
      {kind !== 'confirm' && (
        <Field label={kind === 'release' ? A.releaseReason : A.reason}>
          <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={inputCls} style={inputStyle} autoFocus />
        </Field>
      )}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </Modal>
  );
}

export default FishAllocationsPage;
