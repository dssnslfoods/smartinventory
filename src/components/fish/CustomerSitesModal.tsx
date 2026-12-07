import { useState } from 'react';
import { ArrowLeft, Loader2, MapPin, Pencil, Plus } from 'lucide-react';
import { useCustomerSites, useSaveCustomerSite, type CustomerSite } from '@/hooks/useFishMasterV2';
import type { FishCustomer } from '@/hooks/useFishQuery';
import { errorMessage } from '@/lib/errors';
import type { LatLng } from '@/lib/geo';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';
import { PointPicker } from '@/components/fish/FishMap';

// v56 (flow v2, FR2-0.5) — where a customer takes delivery. Sales and admin
// keep the list; one site is primary. The delivery schedule (R4) picks from
// it.

const S = th.fish.customerSites;

type Draft = {
  id?: string; name: string; address: string;
  /** undefined while the typed lat/lng is not valid. */
  point: LatLng | null | undefined; is_primary: boolean; is_active: boolean;
};

export function CustomerSitesModal({ customer, onClose }: { customer: FishCustomer; onClose: () => void }) {
  const { data: sites = [], isLoading } = useCustomerSites(customer.id);
  const save = useSaveCustomerSite();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openNew = () => {
    setDraft({ name: '', address: '', point: null, is_primary: sites.length === 0, is_active: true });
    setError(null);
  };
  const openEdit = (s: CustomerSite) => {
    setDraft({
      id: s.id, name: s.name, address: s.address ?? '',
      point: s.lat !== null && s.lng !== null ? { lat: s.lat, lng: s.lng } : null,
      is_primary: s.is_primary, is_active: s.is_active,
    });
    setError(null);
  };

  const submit = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) { setError(S.required); return; }
    if (draft.point === undefined) { setError(th.fish.geo.invalid); return; }
    if (draft.is_primary && !draft.is_active) { setError(S.primaryActive); return; }
    setError(null);
    try {
      await save.mutateAsync({
        id: draft.id, customer_id: customer.id, name, address: draft.address.trim() || null,
        lat: draft.point?.lat ?? null, lng: draft.point?.lng ?? null,
        is_primary: draft.is_primary, is_active: draft.is_active,
      });
      setDraft(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (draft) {
    return (
      <Modal
        title={draft.id ? S.editTitle : S.addTitle}
        width="max-w-lg"
        onClose={() => setDraft(null)}
        footer={<>
          <SecondaryButton onClick={() => setDraft(null)}><ArrowLeft size={14} />{S.back}</SecondaryButton>
          <PrimaryButton onClick={submit} busy={save.isPending} disabled={draft.point === undefined}>{th.common.save}</PrimaryButton>
        </>}
      >
        <Field label={S.name}>
          <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder={S.namePh} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={S.address}>
          <input value={draft.address} onChange={e => setDraft({ ...draft, address: e.target.value })} className={inputCls} style={inputStyle} />
        </Field>
        <div>
          <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{S.point}</span>
          <PointPicker value={draft.point ?? null} onChange={p => setDraft(d => (d ? { ...d, point: p } : d))} height={200} />
        </div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={draft.is_primary} onChange={e => setDraft({ ...draft, is_primary: e.target.checked })} className="w-4 h-4 accent-cyan-600" />
          <span className="text-sm" style={{ color: 'var(--text)' }}>{S.isPrimary}</span>
        </label>
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={draft.is_active} onChange={e => setDraft({ ...draft, is_active: e.target.checked })} className="w-4 h-4 accent-cyan-600" />
          <span className="text-sm" style={{ color: 'var(--text)' }}>{S.active}</span>
        </label>
        {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
      </Modal>
    );
  }

  return (
    <Modal
      title={S.title(customer.name)}
      width="max-w-lg"
      onClose={onClose}
      footer={<>
        <SecondaryButton onClick={onClose}>{th.common.close}</SecondaryButton>
        <PrimaryButton onClick={openNew}><Plus size={14} />{S.add}</PrimaryButton>
      </>}
    >
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{S.subtitle}</p>
      {isLoading ? (
        <div className="flex justify-center py-8"><Loader2 size={20} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
      ) : sites.length === 0 ? (
        <p className="text-sm text-center py-6" style={{ color: 'var(--text-muted)' }}>{S.empty}</p>
      ) : (
        <ul className="divide-y rounded-lg border" style={{ borderColor: 'var(--border)' }}>
          {sites.map(s => (
            <li key={s.id} className="flex items-start gap-3 px-3 py-2.5">
              <div className="flex-1 min-w-0">
                <p className="text-sm" style={{ color: s.is_active ? 'var(--text)' : 'var(--text-muted)' }}>
                  {s.name}
                  {s.is_primary && (
                    <span className="ml-2 px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-100 text-cyan-800 [.dark_&]:bg-cyan-900/40 [.dark_&]:text-cyan-200">{S.primaryBadge}</span>
                  )}
                  {!s.is_active && <span className="ml-2 text-[11px]">({S.inactive})</span>}
                  {s.lat !== null && <MapPin size={12} className="inline ml-1.5 text-cyan-600" aria-label={th.fish.geo.hasPoint} />}
                </p>
                {s.address && <p className={cn('text-xs truncate')} style={{ color: 'var(--text-muted)' }}>{s.address}</p>}
              </div>
              <button onClick={() => openEdit(s)} className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }} title={S.edit} aria-label={`${S.edit} ${s.name}`}>
                <Pencil size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
