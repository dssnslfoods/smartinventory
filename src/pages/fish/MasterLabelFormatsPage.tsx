import { useState } from 'react';
import { Plus, Pencil, Loader2, Tag } from 'lucide-react';
import { useLabelFormats, useSaveLabelFormat, DEFAULT_LABEL_MM, type LabelFormat } from '@/hooks/useFishMasterV2';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// v56 (flow v2, FR2-0.8) — sticker sizes for the box labels logistics prints
// (R7). One is the company default; with none, labels print at 100 × 75 mm.

const M = th.fish.labelFormatMaster;
const MM_RE = /^\d+(\.\d)?$/;

type Draft = { id?: string; name: string; width: string; height: string; is_default: boolean };

const fmtMm = (n: number) => n.toLocaleString('th-TH', { maximumFractionDigits: 1 });

/** The label's outline at a fixed scale, so sizes compare at a glance. */
function SizePreview({ w, h }: { w: number; h: number }) {
  const scale = 1.2;   // px per mm
  const ok = w > 0 && h > 0 && w <= 500 && h <= 500;
  return (
    <div className="flex items-center justify-center rounded-lg border p-3 overflow-hidden" style={{ borderColor: 'var(--border)', minHeight: 120 }}>
      {ok && (
        <div
          className="rounded-sm border-2 border-dashed flex items-center justify-center text-[11px] tabular-nums"
          style={{ width: Math.min(w * scale, 300), height: Math.min(h * scale, 240), borderColor: '#0891b2', color: 'var(--text-muted)' }}
        >
          {fmtMm(w)} × {fmtMm(h)} {M.mm}
        </div>
      )}
    </div>
  );
}

export function MasterLabelFormatsPage() {
  const { data: rows = [], isLoading } = useLabelFormats();
  const save = useSaveLabelFormat();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openNew = () => {
    setDraft({ name: '', width: String(DEFAULT_LABEL_MM.width_mm), height: String(DEFAULT_LABEL_MM.height_mm), is_default: rows.length === 0 });
    setError(null);
  };
  const openEdit = (r: LabelFormat) => {
    setDraft({ id: r.id, name: r.name, width: String(r.width_mm), height: String(r.height_mm), is_default: r.is_default });
    setError(null);
  };

  const submit = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    const w = draft.width.trim();
    const h = draft.height.trim();
    if (!name) { setError(M.required); return; }
    if (!MM_RE.test(w) || !MM_RE.test(h) || Number(w) <= 0 || Number(h) <= 0 || Number(w) > 500 || Number(h) > 500) {
      setError(M.sizeInvalid);
      return;
    }
    setError(null);
    try {
      await save.mutateAsync({ id: draft.id, name, width_mm: Number(w), height_mm: Number(h), is_default: draft.is_default });
      setDraft(null);
    } catch (e) {
      setError((e as { code?: string })?.code === '23505' ? th.common.duplicateCode : errorMessage(e));
    }
  };

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.labelFormats}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{M.subtitle}</p>
        </div>
        <PrimaryButton onClick={openNew}><Plus size={16} />{M.add}</PrimaryButton>
      </div>

      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Tag size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{M.empty}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="w-full text-sm min-w-[460px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[M.name, M.size, ''].map((h, i) => (
                    <th key={i} className={cn('px-4 py-2.5 text-xs font-semibold uppercase tracking-wider', i === 2 ? 'text-right' : 'text-left')} style={{ color: 'var(--text-muted)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {rows.map(r => (
                  <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>
                      {r.name}
                      {r.is_default && (
                        <span className="ml-2 px-2 py-0.5 rounded-full text-[11px] font-medium bg-cyan-100 text-cyan-800 [.dark_&]:bg-cyan-900/40 [.dark_&]:text-cyan-200">{M.defaultBadge}</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums whitespace-nowrap" style={{ color: 'var(--text)' }}>
                      {fmtMm(r.width_mm)} × {fmtMm(r.height_mm)} {M.mm}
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
          <Field label={M.name}>
            <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="เช่น สติกเกอร์กล่องใหญ่" className={inputCls} style={inputStyle} />
          </Field>
          <div className="grid grid-cols-2 gap-3.5">
            <Field label={M.width}>
              <input inputMode="decimal" value={draft.width} onChange={e => setDraft({ ...draft, width: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
            <Field label={M.height}>
              <input inputMode="decimal" value={draft.height} onChange={e => setDraft({ ...draft, height: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <div>
            <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{M.preview}</span>
            <SizePreview w={Number(draft.width)} h={Number(draft.height)} />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.is_default} onChange={e => setDraft({ ...draft, is_default: e.target.checked })} className="w-4 h-4 accent-cyan-600" />
            <span className="text-sm" style={{ color: 'var(--text)' }}>{M.isDefault}</span>
          </label>
          {error && <p className="text-xs text-red-500" role="alert">{error}</p>}
        </Modal>
      )}
    </div>
  );
}

export default MasterLabelFormatsPage;
