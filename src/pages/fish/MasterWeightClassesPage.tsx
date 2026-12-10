import { useMemo, useState } from 'react';
import { Plus, Pencil, Loader2, Scale } from 'lucide-react';
import { useFishSpecies } from '@/hooks/useFishQuery';
import { useWeightClasses, useSaveWeightClass, type WeightClass } from '@/hooks/useFishMasterV2';
import { errorCode, errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// v56 (flow v2, FR2-0.1) — weight classes per species. A class covers pieces
// from min_kg up to, not including, max_kg; the database refuses an active
// class that overlaps another active class of the same species.

const M = th.fish.weightClassMaster;
const KG_RE = /^\d+(\.\d{1,3})?$/;

type Draft = {
  id?: string; species_id: string; name: string;
  min_kg: string; max_kg: string; sap_item_code: string; sort_order: string; is_active: boolean;
};

const fmtKg = (n: number) => n.toLocaleString('th-TH', { maximumFractionDigits: 3 });

export function MasterWeightClassesPage() {
  const { data: species = [] } = useFishSpecies();
  const { data: rows = [], isLoading } = useWeightClasses();
  const save = useSaveWeightClass();
  const [filter, setFilter] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const speciesName = useMemo(() => new Map(species.map(s => [s.id, s.name_th])), [species]);
  const shown = useMemo(() => {
    const list = filter ? rows.filter(r => r.species_id === filter) : rows;
    return [...list].sort((a, b) =>
      (speciesName.get(a.species_id) ?? '').localeCompare(speciesName.get(b.species_id) ?? '', 'th')
      || a.sort_order - b.sort_order || a.min_kg - b.min_kg);
  }, [rows, filter, speciesName]);

  const openNew = () => {
    const sid = filter || species.find(s => s.is_active)?.id || '';
    const next = rows.filter(r => r.species_id === sid).reduce((n, r) => Math.max(n, r.sort_order), 0) + 10;
    setDraft({ species_id: sid, name: '', min_kg: '', max_kg: '', sap_item_code: '', sort_order: String(next), is_active: true });
    setError(null);
  };
  const openEdit = (r: WeightClass) => {
    setDraft({
      id: r.id, species_id: r.species_id, name: r.name, min_kg: String(r.min_kg), max_kg: String(r.max_kg),
      sap_item_code: r.sap_item_code ?? '', sort_order: String(r.sort_order), is_active: r.is_active,
    });
    setError(null);
  };

  const submit = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!draft.species_id || !name) { setError(M.required); return; }
    const minT = draft.min_kg.trim();
    const maxT = draft.max_kg.trim();
    if (!KG_RE.test(minT) || !KG_RE.test(maxT) || Number(maxT) <= Number(minT)) { setError(M.rangeInvalid); return; }
    if (!/^-?\d+$/.test(draft.sort_order.trim())) { setError(M.sortInvalid); return; }
    setError(null);
    try {
      await save.mutateAsync({
        id: draft.id, species_id: draft.species_id, name, min_kg: Number(minT), max_kg: Number(maxT),
        sap_item_code: draft.sap_item_code.trim() || null,
        sort_order: Number(draft.sort_order), is_active: draft.is_active,
      });
      setDraft(null);
    } catch (e) {
      const pg = e as { code?: string; message?: string };
      if (pg?.code === '23505' && pg.message?.includes('sap_item_code')) setError(M.sapDuplicate);
      else if (pg?.code === '23505') setError(th.common.duplicateCode);
      else if (errorCode(e) === 'E_QTY_INVALID') setError(M.overlap);
      else setError(errorMessage(e));
    }
  };

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.weightClasses}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{M.subtitle}</p>
        </div>
        <PrimaryButton onClick={openNew} disabled={species.length === 0}><Plus size={16} />{M.add}</PrimaryButton>
      </div>

      <div className="mb-4 max-w-xs">
        <select value={filter} onChange={e => setFilter(e.target.value)} className={inputCls} style={inputStyle} aria-label={M.species}>
          <option value="">{M.allSpecies}</option>
          {species.map(s => <option key={s.id} value={s.id}>{s.name_th}</option>)}
        </select>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : shown.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Scale size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{species.length === 0 ? M.noSpecies : M.empty}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="w-full text-sm min-w-[720px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[M.species, M.name, M.range, M.sapCode, M.sortOrder, M.active, ''].map((h, i) => (
                    <th key={i} className={cn('px-4 py-2.5 text-xs font-semibold uppercase tracking-wider', i === 6 ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {shown.map(r => (
                  <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-4 py-2.5" style={{ color: 'var(--text-muted)' }}>{speciesName.get(r.species_id) ?? '—'}</td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>{r.name}</td>
                    <td className="px-4 py-2.5 tabular-nums whitespace-nowrap" style={{ color: 'var(--text)' }}>
                      {fmtKg(r.min_kg)} – &lt; {fmtKg(r.max_kg)} {M.kg}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs" style={{ color: r.sap_item_code ? 'var(--text)' : 'var(--text-muted)' }}>{r.sap_item_code ?? '—'}</td>
                    <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>{r.sort_order}</td>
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
          onClose={() => setDraft(null)}
          footer={<>
            <SecondaryButton onClick={() => setDraft(null)}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
          </>}
        >
          <Field label={M.species}>
            <select value={draft.species_id} onChange={e => setDraft({ ...draft, species_id: e.target.value })} className={inputCls} style={inputStyle}>
              <option value="">—</option>
              {species.filter(s => s.is_active || s.id === draft.species_id).map(s => <option key={s.id} value={s.id}>{s.name_th}</option>)}
            </select>
          </Field>
          <Field label={M.name}>
            <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="เช่น 1–2 กก." className={inputCls} style={inputStyle} />
          </Field>
          <Field label={M.sapCode} hint={M.sapCodeHint}>
            <input value={draft.sap_item_code} onChange={e => setDraft({ ...draft, sap_item_code: e.target.value })} placeholder="เช่น F10100002" className={cn(inputCls, 'font-mono')} style={inputStyle} />
          </Field>
          <div className="grid grid-cols-2 gap-3.5">
            <Field label={M.minKg}>
              <input inputMode="decimal" value={draft.min_kg} onChange={e => setDraft({ ...draft, min_kg: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
            <Field label={M.maxKg}>
              <input inputMode="decimal" value={draft.max_kg} onChange={e => setDraft({ ...draft, max_kg: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{M.rangeHint}</p>
          <Field label={M.sortOrder}>
            <input type="number" step="1" value={draft.sort_order} onChange={e => setDraft({ ...draft, sort_order: e.target.value })} className={inputCls} style={inputStyle} />
          </Field>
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

export default MasterWeightClassesPage;
