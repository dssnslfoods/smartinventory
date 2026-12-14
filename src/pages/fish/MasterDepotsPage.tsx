import { useState } from 'react';
import { Plus, Pencil, Loader2, Warehouse, AlertTriangle } from 'lucide-react';
import { useFishDepots, useSaveDepot, type FishDepot } from '@/hooks/useFishQuery';
import { errorMessage } from '@/lib/errors';
import { fmtCoord, type LatLng } from '@/lib/geo';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { PointPicker } from '@/components/fish/FishMap';

// v54 — where deliveries leave from (ต้นทางจัดส่ง). Routing starts at the
// default depot. admin keeps the list; RLS allows only admin to write.
// Box labels print the default depot's origin code (fn2_label_rows, v62),
// so a default depot without one is flagged here.

const M = th.fish.depotMaster;

type Draft = {
  id?: string; code: string; name: string; address: string; origin_code: string;
  point: LatLng | null | undefined; is_default: boolean; is_active: boolean;
};

export function MasterDepotsPage() {
  const { data: rows = [], isLoading } = useFishDepots();
  const save = useSaveDepot();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const defaultDepot = rows.find(r => r.is_default && r.is_active) ?? null;
  const labelBlocked = !isLoading && rows.length > 0 && !defaultDepot?.origin_code;

  const openNew = () => {
    setDraft({ code: '', name: '', address: '', origin_code: '', point: null, is_default: rows.length === 0, is_active: true });
    setError(null);
  };
  const openEdit = (r: FishDepot) => {
    setDraft({
      id: r.id, code: r.code, name: r.name, address: r.address ?? '', origin_code: r.origin_code ?? '',
      point: { lat: r.lat, lng: r.lng }, is_default: r.is_default, is_active: r.is_active,
    });
    setError(null);
  };

  const submit = async () => {
    if (!draft) return;
    const code = draft.code.trim().toUpperCase();
    const name = draft.name.trim();
    if (!code || !name) { setError(M.required); return; }
    if (!draft.point) { setError(M.pointRequired); return; }
    if (draft.is_default && !draft.is_active) { setError(M.defaultActive); return; }
    setError(null);
    try {
      await save.mutateAsync({
        id: draft.id, code, name, address: draft.address.trim() || null,
        origin_code: draft.origin_code.trim().toUpperCase() || null,
        lat: draft.point.lat, lng: draft.point.lng, is_default: draft.is_default, is_active: draft.is_active,
      });
      setDraft(null);
    } catch (e) {
      const dup = e as { code?: string; message?: string };
      setError(dup?.code === '23505'
        ? (String(dup.message ?? '').includes('origin_code') ? th.fish.originDuplicate : th.common.duplicateCode)
        : errorMessage(e));
    }
  };

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.depots}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{M.subtitle}</p>
        </div>
        <PrimaryButton onClick={openNew}><Plus size={16} />{M.add}</PrimaryButton>
      </div>

      {labelBlocked && (
        <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 [.dark_&]:bg-amber-900/20 [.dark_&]:border-amber-800 px-4 py-3 flex flex-wrap items-center gap-3">
          <AlertTriangle size={18} className="text-amber-600 shrink-0" />
          <div className="flex-1 min-w-[16rem]">
            <p className="text-sm font-semibold text-amber-800 [.dark_&]:text-amber-200">{M.bannerTitle}</p>
            <p className="text-xs text-amber-800/90 [.dark_&]:text-amber-200/90">{defaultDepot ? M.bannerBody(defaultDepot.name) : M.bannerNoDefault}</p>
          </div>
          {defaultDepot && <PrimaryButton onClick={() => openEdit(defaultDepot)}>{M.bannerFix}</PrimaryButton>}
        </div>
      )}

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Warehouse size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{M.empty}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="w-full text-sm min-w-[720px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[M.code, th.fish.originCode, M.name, M.point, M.active, ''].map((h, i) => (
                    <th key={i} className={cn('px-4 py-2.5 text-xs font-semibold uppercase tracking-wider', i === 5 ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {rows.map(r => (
                  <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-4 py-2.5 font-mono text-xs" style={{ color: 'var(--text)' }}>{r.code}</td>
                    <td className="px-4 py-2.5 font-mono text-xs" style={{ color: r.origin_code ? 'var(--text)' : 'var(--text-muted)' }}>
                      {r.origin_code ?? (r.is_default
                        ? <span className="font-sans px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-100 text-rose-700 [.dark_&]:bg-rose-900/40 [.dark_&]:text-rose-300 whitespace-nowrap">{th.fish.originMissing}</span>
                        : '—')}
                    </td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>
                      {r.name}
                      {r.is_default && (
                        <span className="ml-2 px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-100 text-cyan-800 [.dark_&]:bg-cyan-900/40 [.dark_&]:text-cyan-200">{M.defaultBadge}</span>
                      )}
                      {r.address && <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{r.address}</span>}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{fmtCoord(r.lat)}, {fmtCoord(r.lng)}</td>
                    <td className="px-4 py-2.5">
                      <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium',
                        r.is_active
                          ? 'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300'
                          : 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400')}
                      >
                        {r.is_active ? M.active : M.inactive}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button onClick={() => openEdit(r)} className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }} title={M.edit} aria-label={`${M.edit} ${r.name}`}>
                        <Pencil size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {draft && (
        <Modal
          title={draft.id ? M.editTitle : M.addTitle}
          width="max-w-lg"
          onClose={() => setDraft(null)}
          footer={<>
            <SecondaryButton onClick={() => setDraft(null)}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={save.isPending} disabled={draft.point === undefined}>{th.common.save}</PrimaryButton>
          </>}
        >
          <div className="grid grid-cols-3 gap-3.5">
            <Field label={M.code}>
              <input value={draft.code} onChange={e => setDraft({ ...draft, code: e.target.value })} placeholder="เช่น BKK1" className={cn(inputCls, 'font-mono')} style={inputStyle} />
            </Field>
            <div className="col-span-2">
              <Field label={M.name}>
                <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="เช่น คลังสินค้าบางซื่อ" className={inputCls} style={inputStyle} />
              </Field>
            </div>
          </div>
          <p className="-mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>{M.code}: {M.codeHint}</p>
          <Field label={th.fish.originCode} hint={th.fish.originCodeHint}>
            <input value={draft.origin_code} onChange={e => setDraft({ ...draft, origin_code: e.target.value })} placeholder={th.fish.originCodePh}
              className={cn(inputCls, 'font-mono', draft.is_default && !draft.origin_code.trim() && 'ring-2 ring-amber-400')} style={inputStyle}
              autoFocus={draft.is_default && !!draft.id && !draft.origin_code} />
          </Field>
          {draft.is_default && !draft.origin_code.trim() && (
            <p className="-mt-2 text-xs font-medium text-amber-700 [.dark_&]:text-amber-300 flex items-center gap-1"><AlertTriangle size={13} />{th.fish.originNeeded}</p>
          )}
          <Field label={M.address}>
            <input value={draft.address} onChange={e => setDraft({ ...draft, address: e.target.value })} className={inputCls} style={inputStyle} />
          </Field>
          <div>
            <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{M.point}</span>
            <PointPicker value={draft.point ?? null} onChange={p => setDraft(d => (d ? { ...d, point: p } : d))} />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.is_default} onChange={e => setDraft({ ...draft, is_default: e.target.checked })} className="w-4 h-4 accent-cyan-600" />
            <span className="text-sm" style={{ color: 'var(--text)' }}>{M.isDefault}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.is_active} onChange={e => setDraft({ ...draft, is_active: e.target.checked })} className="w-4 h-4 accent-cyan-600" />
            <span className="text-sm" style={{ color: 'var(--text)' }}>{M.active}</span>
          </label>
          {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
        </Modal>
      )}
    </div>
  );
}

export default MasterDepotsPage;
