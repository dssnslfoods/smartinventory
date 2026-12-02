import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Plus, Pencil, Trash2, Loader2, ListChecks } from 'lucide-react';
import { useFishRole, useFishSpecies } from '@/hooks/useFishQuery';
import {
  usePriceRules, useSavePriceRule, useDeletePriceRule,
  type PriceRule, type PriceMethod, type PriceRuleInput,
} from '@/hooks/useFishPricing';
import { errorMessage } from '@/lib/errors';
import { fmtBaht, fmtDate, todayBangkok } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { cn } from '@/utils/format';
import { Modal, Field, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { ACCENT, inputCls, inputStyle } from '@/components/fish/fishUiShared';

// FR-2.2 — rule CRUD for ho_sales / executive / admin; purchase reads only
// (migration_v28 decision 4). Writes go straight to price_rules under RLS.

const R = th.fish.rules;
const METHODS: PriceMethod[] = ['markup_pct', 'margin_per_kg'];

type Draft = {
  id?: string; name: string; species_id: string; method: PriceMethod;
  value: string; is_active: boolean; valid_from: string; valid_to: string;
};

const EXAMPLE_COST = 100;

function suggest(method: PriceMethod, value: number, cost: number) {
  return method === 'markup_pct' ? cost * (1 + value / 100) : cost + value;
}

export function FishPriceRulesPage() {
  const role = useFishRole();
  const canWrite = role === 'ho_sales' || role === 'executive' || role === 'admin';
  const { data: rules = [], isLoading } = usePriceRules();
  const { data: species = [] } = useFishSpecies();
  const save = useSavePriceRule();
  const del = useDeletePriceRule();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [toDelete, setToDelete] = useState<PriceRule | null>(null);
  const [error, setError] = useState<string | null>(null);

  const speciesName = (id: string | null) => (id ? species.find(s => s.id === id)?.name_th ?? '–' : R.allSpecies);
  const fmtValue = (r: { method: PriceMethod; value: number }) =>
    r.method === 'markup_pct' ? `+${r.value}%` : `+${fmtBaht(r.value)} /${th.fish.pool.unitKg}`;

  const openNew = () => {
    setError(null);
    setDraft({ name: '', species_id: '', method: 'markup_pct', value: '', is_active: true, valid_from: todayBangkok(), valid_to: '' });
  };
  const openEdit = (r: PriceRule) => {
    setError(null);
    setDraft({
      id: r.id, name: r.name, species_id: r.species_id ?? '', method: r.method, value: String(r.value),
      is_active: r.is_active, valid_from: r.valid_from, valid_to: r.valid_to ?? '',
    });
  };

  const submit = async () => {
    if (!draft) return;
    const v = Number(draft.value);
    if (!draft.name.trim() || draft.value.trim() === '' || !draft.valid_from) { setError(R.required); return; }
    if (!Number.isFinite(v) || v < 0) { setError(R.valueNonNeg); return; }
    if (draft.valid_to && draft.valid_to < draft.valid_from) { setError(R.datesOrder); return; }
    const input: PriceRuleInput = {
      id: draft.id, name: draft.name.trim(), species_id: draft.species_id || null, method: draft.method,
      value: v, is_active: draft.is_active, valid_from: draft.valid_from, valid_to: draft.valid_to || null,
    };
    try { await save.mutateAsync(input); setDraft(null); }
    catch (e) { setError(errorMessage(e) === errorMessage(null) ? R.saveFailed : errorMessage(e)); }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    try { await del.mutateAsync(toDelete.id); setToDelete(null); }
    catch (e) { setError(errorMessage(e)); }
  };

  const draftValue = draft ? Number(draft.value) : NaN;

  return (
    <div>
      <Link to="/fish/pricing" className="inline-flex items-center gap-1 text-sm mb-3 hover:underline" style={{ color: 'var(--text-muted)' }}>
        <ArrowLeft size={14} /> {th.fish.pricing.title}
      </Link>
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{R.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{R.subtitle}</p>
          {!canWrite && <p className="text-xs mt-1 text-amber-600 dark:text-amber-500">{R.readOnly}</p>}
        </div>
        {canWrite && (
          <button
            onClick={openNew}
            className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: ACCENT }}
          >
            <Plus size={16} />{R.newRule}
          </button>
        )}
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16"><Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} /></div>
        ) : rules.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <ListChecks size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{R.empty}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[R.name, R.species, R.method, R.value, R.validFrom, R.validTo, th.fish.lots.status, ''].map((h, i) => (
                    <th key={i} className={cn('px-3 py-2.5 text-xs font-semibold whitespace-nowrap', i === 3 ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {rules.map(r => (
                  <tr key={r.id} className={cn(!r.is_active && 'opacity-60')}>
                    <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{r.name}</td>
                    <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{speciesName(r.species_id)}</td>
                    <td className="px-3 py-2.5" style={{ color: 'var(--text)' }}>{th.fish.priceMethod[r.method]}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-medium" style={{ color: 'var(--text)' }}>{fmtValue(r)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{fmtDate(r.valid_from)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.valid_to ? fmtDate(r.valid_to) : R.noEnd}</td>
                    <td className="px-3 py-2.5">
                      <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium',
                        r.is_active ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                                    : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400')}>
                        {r.is_active ? R.active : R.inactive}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      {canWrite && (
                        <span className="inline-flex gap-1">
                          <button onClick={() => openEdit(r)} className="p-1.5 rounded-md hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }} title={R.editRule}><Pencil size={14} /></button>
                          <button onClick={() => { setError(null); setToDelete(r); }} className="p-1.5 rounded-md hover:bg-[var(--bg-alt)] text-red-500" title={R.delete}><Trash2 size={14} /></button>
                        </span>
                      )}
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
          title={draft.id ? R.editRule : R.newRule}
          onClose={() => setDraft(null)}
          footer={<>
            <SecondaryButton onClick={() => setDraft(null)}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
          </>}
        >
          <Field label={R.name}>
            <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className={inputCls} style={inputStyle} autoFocus />
          </Field>
          <Field label={R.species}>
            <select value={draft.species_id} onChange={e => setDraft({ ...draft, species_id: e.target.value })} className={inputCls} style={inputStyle}>
              <option value="">{R.allSpecies}</option>
              {species.filter(s => s.is_active || s.id === draft.species_id).map(s => <option key={s.id} value={s.id}>{s.code} · {s.name_th}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Field label={R.method}>
              <select value={draft.method} onChange={e => setDraft({ ...draft, method: e.target.value as PriceMethod })} className={inputCls} style={inputStyle}>
                {METHODS.map(m => <option key={m} value={m}>{th.fish.priceMethod[m]}</option>)}
              </select>
            </Field>
            <Field
              label={draft.method === 'markup_pct' ? R.valuePct : R.valueKg}
              hint={Number.isFinite(draftValue) && draft.value.trim() !== ''
                ? R.example(fmtBaht(EXAMPLE_COST), fmtBaht(suggest(draft.method, draftValue, EXAMPLE_COST)))
                : undefined}
            >
              <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.value} onChange={e => setDraft({ ...draft, value: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Field label={R.validFrom}>
              <input type="date" value={draft.valid_from} onChange={e => setDraft({ ...draft, valid_from: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
            <Field label={R.validTo}>
              <input type="date" value={draft.valid_to} onChange={e => setDraft({ ...draft, valid_to: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.is_active} onChange={e => setDraft({ ...draft, is_active: e.target.checked })} className="w-4 h-4 accent-cyan-600" />
            <span className="text-sm" style={{ color: 'var(--text)' }}>{R.active}</span>
          </label>
          {error && <p className="text-xs text-red-500">{error}</p>}
        </Modal>
      )}

      {toDelete && (
        <Modal
          title={`${R.deleteTitle} · ${toDelete.name}`}
          onClose={() => setToDelete(null)}
          footer={<>
            <SecondaryButton onClick={() => setToDelete(null)}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton tone="danger" onClick={confirmDelete} busy={del.isPending}>{R.delete}</PrimaryButton>
          </>}
        >
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{R.deleteBody}</p>
          {error && <p className="text-xs text-red-500">{error}</p>}
        </Modal>
      )}
    </div>
  );
}

export default FishPriceRulesPage;
