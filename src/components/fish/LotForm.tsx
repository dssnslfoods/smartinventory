import { useState } from 'react';
import { useFishSpecies } from '@/hooks/useFishQuery';
import { fmtBaht } from '@/lib/fishFormat';
import { th } from '@/i18n/th';
import { Field } from './FishUi';
import { inputCls, inputStyle } from './fishUiShared';
import type { LotDraft } from './lotDraft';

// FR-1.1 / FR-1.2 form, shared by /fish/lots/new and the edit dialog.
// Draft parsing lives in lotDraft.ts.

export function LotForm({
  draft,
  onChange,
  currentSpeciesId,
}: {
  draft: LotDraft;
  onChange: (d: LotDraft) => void;
  /** Keeps an inactive species selectable on a lot that already uses it. */
  currentSpeciesId?: string;
}) {
  const { data: species = [] } = useFishSpecies();
  const [touched, setTouched] = useState(false);
  const options = species.filter(s => s.is_active || s.id === currentSpeciesId);

  const qty   = Number(draft.auctioned_qty_kg) || 0;
  const price = Number(draft.unit_price) || 0;
  const other = Number(draft.other_cost) || 0;
  const total = qty * price + other;

  const set = (k: keyof LotDraft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setTouched(true);
    onChange({ ...draft, [k]: e.target.value });
  };

  const L = th.fish.lots;

  return (
    <div className="space-y-3.5">
      {options.length === 0 && (
        <p className="text-xs text-amber-600 dark:text-amber-500">{L.noSpecies}</p>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <Field label={L.auctionDate}>
          <input type="date" value={draft.auction_date} onChange={set('auction_date')} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={L.species}>
          <select value={draft.species_id} onChange={set('species_id')} className={inputCls} style={inputStyle}>
            <option value="">—</option>
            {options.map(s => (
              <option key={s.id} value={s.id}>{s.code} · {s.name_th}</option>
            ))}
          </select>
        </Field>
      </div>

      <Field label={L.source}>
        <input value={draft.source_name} onChange={set('source_name')} className={inputCls} style={inputStyle} />
      </Field>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <Field label={L.auctionedQty}>
          <input type="number" inputMode="decimal" min="0" step="0.001" value={draft.auctioned_qty_kg} onChange={set('auctioned_qty_kg')} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={L.unitPrice}>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.unit_price} onChange={set('unit_price')} className={inputCls} style={inputStyle} />
        </Field>
        <Field label={L.otherCost}>
          <input type="number" inputMode="decimal" min="0" step="0.01" value={draft.other_cost} onChange={set('other_cost')} className={inputCls} style={inputStyle} />
        </Field>
      </div>

      <div
        className="flex items-center justify-between rounded-lg px-3 py-2 text-sm"
        style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text)' }}
      >
        <span style={{ color: 'var(--text-muted)' }}>{L.totalPreview}</span>
        <span className="font-semibold tabular-nums">{(touched || total > 0) ? fmtBaht(total) : '–'}</span>
      </div>

      <Field label={L.note}>
        <textarea rows={2} value={draft.note} onChange={set('note')} className={inputCls} style={inputStyle} />
      </Field>
    </div>
  );
}
