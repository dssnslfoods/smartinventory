import { useState } from 'react';
import { Plus, Trash2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useFishSpecies } from '@/hooks/useFishQuery';
import { useWeightClasses } from '@/hooks/useFishMasterV2';
import { fmtBaht, fmtKg } from '@/lib/fishFormat';
import { avgKg, emptyGroup, groupTotals, outsideClass, parsePcs, type GroupDraft } from '@/lib/fishLotGroups';
import { th } from '@/i18n/th';
import { DateField, Field, SecondaryButton } from './FishUi';
import { inputCls, inputStyle } from './fishUiShared';
import type { LotV2Draft } from './lotV2Draft';

// Flow v2 lot form (FR2-1.1 header, FR2-1.2 weight-class groups), shared by
// /fish/lots/new and the edit dialog. Parsing lives in lotV2Draft.ts.

const L  = th.fish.lots;
const L2 = th.fish.lotsV2;

export function LotV2Form({
  draft,
  onChange,
  lockSpecies = false,
}: {
  draft: LotV2Draft;
  onChange: (d: LotV2Draft) => void;
  /** fn2_update_lot keeps the species: an existing lot cannot change it. */
  lockSpecies?: boolean;
}) {
  const { data: species = [] } = useFishSpecies();
  const { data: classes = [] } = useWeightClasses();
  const [touched, setTouched] = useState(false);

  const speciesOptions = species.filter(s => s.is_active || s.id === draft.species_id);
  const used = new Set(draft.groups.map(g => g.weight_class_id));
  // Active classes of the chosen species, plus any inactive one the lot already uses.
  const classOptions = classes
    .filter(c => c.species_id === draft.species_id && (c.is_active || used.has(c.id)))
    .sort((a, b) => a.min_kg - b.min_kg);
  const classById = new Map(classes.map(c => [c.id, c]));

  const kg    = Number(draft.total_kg) || 0;
  const price = Number(draft.unit_price) || 0;
  const other = Number(draft.other_cost) || 0;
  const total = kg * price + other;

  const lotPcs = parsePcs(draft.total_pcs);
  const sums = groupTotals(draft.groups);
  const pcsGap = lotPcs === null ? null : lotPcs - sums.pcs;
  const kgDiff = kg > 0 && sums.kg > 0 ? Math.round((sums.kg - kg) * 1000) / 1000 : 0;

  const set = (k: keyof Omit<LotV2Draft, 'groups'>) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setTouched(true);
      const next = { ...draft, [k]: e.target.value };
      // A new species has other classes: reset the class picks.
      if (k === 'species_id') next.groups = next.groups.map(g => ({ ...g, weight_class_id: '' }));
      onChange(next);
    };

  const setGroup = (i: number, patch: Partial<GroupDraft>) =>
    onChange({ ...draft, groups: draft.groups.map((g, j) => (j === i ? { ...g, ...patch } : g)) });
  const addGroup = () => onChange({ ...draft, groups: [...draft.groups, emptyGroup()] });
  const removeGroup = (i: number) => onChange({ ...draft, groups: draft.groups.filter((_, j) => j !== i) });

  return (
    <div className="space-y-3.5">
      {speciesOptions.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-500">{L.noSpecies}</p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <DateField label={L.auctionDate} value={draft.auction_date} onChange={v => { setTouched(true); onChange({ ...draft, auction_date: v }); }} />
        <Field label={L.species}>
          <select value={draft.species_id} onChange={set('species_id')} disabled={lockSpecies} className={inputCls} style={inputStyle}>
            <option value="">—</option>
            {speciesOptions.map(s => (
              <option key={s.id} value={s.id}>{s.code} · {s.name_th}</option>
            ))}
          </select>
        </Field>
      </div>

      <Field label={L.source}>
        <input value={draft.source_name} onChange={set('source_name')} className={inputCls} style={inputStyle} />
      </Field>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <Field label={L2.totalPcs}>
          <input type="number" inputMode="numeric" min="1" step="1" value={draft.total_pcs} onChange={set('total_pcs')} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={L2.totalKg}>
          <input type="number" inputMode="decimal" min="0" step="0.001" value={draft.total_kg} onChange={set('total_kg')} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={L.unitPrice}>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.unit_price} onChange={set('unit_price')} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={L.otherCost}>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.other_cost} onChange={set('other_cost')} className={inputCls} style={inputStyle} />
        </Field>
      </div>

      <div className="flex items-center justify-between rounded-lg px-3 py-2 text-sm" style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text)' }}>
        <span style={{ color: 'var(--text-muted)' }}>{L.totalPreview}</span>
        <span className="font-semibold tabular-nums">{(touched || total > 0) ? fmtBaht(total) : '–'}</span>
      </div>

      {/* ── Weight-class groups (FR2-1.2) ── */}
      <section className="rounded-lg border" style={{ borderColor: 'var(--border)' }} aria-label={L2.groupsTitle}>
        <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b" style={{ borderColor: 'var(--border)' }}>
          <div>
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{L2.groupsTitle}</h3>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{L2.groupsHint}</p>
          </div>
          <SecondaryButton onClick={addGroup} disabled={!draft.species_id || draft.groups.length >= classOptions.length}>
            <Plus size={14} />{L2.addGroup}
          </SecondaryButton>
        </div>

        {!draft.species_id ? (
          <p className="px-3 py-4 text-xs" style={{ color: 'var(--text-muted)' }}>{L2.pickSpecies}</p>
        ) : classOptions.length === 0 ? (
          <p className="px-3 py-4 text-xs text-amber-600 dark:text-amber-500">{L2.noClasses}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[520px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[L2.weightClass, L2.groupPcs, L2.groupKg, L2.avgKg, ''].map((h, i) => (
                    <th key={i} className={`px-3 py-2 text-xs font-semibold ${i === 0 ? 'text-left' : 'text-right'}`} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {draft.groups.map((g, i) => {
                  const cls = classById.get(g.weight_class_id);
                  const pcs = parsePcs(g.pcs);
                  const avg = pcs !== null ? avgKg(Number(g.kg) || 0, pcs) : null;
                  const off = cls ? outsideClass(avg && avg > 0 ? avg : null, cls.min_kg, cls.max_kg) : false;
                  return (
                    <tr key={i}>
                      <td className="px-3 py-1.5">
                        <select
                          value={g.weight_class_id}
                          onChange={e => setGroup(i, { weight_class_id: e.target.value })}
                          className={inputCls} style={inputStyle}
                          aria-label={`${L2.weightClass} ${i + 1}`}
                        >
                          <option value="">—</option>
                          {classOptions.map(c => (
                            <option key={c.id} value={c.id} disabled={c.id !== g.weight_class_id && used.has(c.id)}>
                              {c.name} ({fmtKg(c.min_kg)}–{fmtKg(c.max_kg)} กก.)
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-1.5 w-28">
                        <input type="number" inputMode="numeric" min="1" step="1" value={g.pcs} onChange={e => setGroup(i, { pcs: e.target.value })}
                          className={`${inputCls} text-right`} style={inputStyle} aria-label={`${L2.groupPcs} ${i + 1}`} />
                      </td>
                      <td className="px-3 py-1.5 w-32">
                        <input type="number" inputMode="decimal" min="0" step="0.001" value={g.kg} onChange={e => setGroup(i, { kg: e.target.value })}
                          className={`${inputCls} text-right`} style={inputStyle} aria-label={`${L2.groupKg} ${i + 1}`} />
                      </td>
                      <td className="px-3 py-1.5 w-24 text-right tabular-nums whitespace-nowrap" style={{ color: off ? '#d97706' : 'var(--text-muted)' }} title={off ? L2.avgOutside : undefined}>
                        {off && <AlertTriangle size={12} className="inline mr-1 -mt-0.5" />}
                        {avg && avg > 0 ? fmtKg(avg) : '–'}
                      </td>
                      <td className="px-2 py-1.5 w-10 text-right">
                        <button
                          type="button"
                          onClick={() => removeGroup(i)}
                          disabled={draft.groups.length === 1}
                          className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)] disabled:opacity-30"
                          style={{ color: 'var(--text-muted)' }}
                          aria-label={`${L2.removeGroup} ${i + 1}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <td className="px-3 py-2 text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>{L2.sumRow}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{sums.pcs.toLocaleString('th-TH')}</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold" style={{ color: 'var(--text)' }}>{fmtKg(sums.kg)}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {draft.species_id && classOptions.length > 0 && pcsGap !== null && (
          <div className="px-3 py-2 space-y-1 text-xs border-t" style={{ borderColor: 'var(--border)' }}>
            {pcsGap === 0 ? (
              <p className="flex gap-1.5 items-center text-emerald-700 dark:text-emerald-400"><CheckCircle2 size={13} />{L2.pcsMatch}</p>
            ) : (
              <p className="flex gap-1.5 items-center text-amber-700 dark:text-amber-400" role="status"><AlertTriangle size={13} />{L2.pcsLeft(pcsGap)}</p>
            )}
            {kgDiff !== 0 && (
              <p className="flex gap-1.5 items-center" style={{ color: 'var(--text-muted)' }}>
                <AlertTriangle size={13} />{L2.kgDiff(`${kgDiff > 0 ? '+' : ''}${fmtKg(kgDiff)}`)}
              </p>
            )}
          </div>
        )}
      </section>

      <Field label={L.note}>
        <textarea rows={2} value={draft.note} onChange={set('note')} className={inputCls} style={inputStyle} />
      </Field>
    </div>
  );
}
