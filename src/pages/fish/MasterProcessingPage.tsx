import { useState } from 'react';
import { Plus, Pencil, Loader2, Scissors } from 'lucide-react';
import { useProcessingMethods, useSaveProcessingMethod, type ProcessingMethod } from '@/hooks/useFishQuery';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// v51 — the processing methods (รูปแบบการแปรรูป) a sales order line can name.
// admin keeps the list; RLS allows only admin to write.

const M = th.fish.processingMaster;

type Draft = { id?: string; code: string; name_th: string; sort_order: string; is_active: boolean };

export function MasterProcessingPage() {
  const { data: rows = [], isLoading } = useProcessingMethods();
  const save = useSaveProcessingMethod();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const openNew = () => {
    const next = rows.reduce((n, r) => Math.max(n, r.sort_order), 0) + 10;
    setDraft({ code: '', name_th: '', sort_order: String(next), is_active: true });
    setError(null);
  };
  const openEdit = (r: ProcessingMethod) => {
    setDraft({ id: r.id, code: r.code, name_th: r.name_th, sort_order: String(r.sort_order), is_active: r.is_active });
    setError(null);
  };

  const submit = async () => {
    if (!draft) return;
    const code = draft.code.trim().toUpperCase();
    const name_th = draft.name_th.trim();
    if (!code || !name_th) { setError(M.required); return; }
    if (!/^-?\d+$/.test(draft.sort_order.trim())) { setError(M.sortInvalid); return; }
    setError(null);
    try {
      await save.mutateAsync({ id: draft.id, code, name_th, sort_order: Number(draft.sort_order), is_active: draft.is_active });
      setDraft(null);
    } catch (e) {
      setError((e as { code?: string })?.code === '23505' ? th.common.duplicateCode : errorMessage(e));
    }
  };

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.processingMethods}</h1>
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
            <Scissors size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{M.empty}</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {[M.sortOrder, M.code, M.name, M.active, ''].map((h, i) => (
                    <th
                      key={i}
                      className={cn('px-4 py-2.5 text-xs font-semibold uppercase tracking-wider', i === 4 ? 'text-right' : 'text-left')}
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {rows.map(r => (
                  <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-4 py-2.5 tabular-nums" style={{ color: 'var(--text-muted)' }}>{r.sort_order}</td>
                    <td className="px-4 py-2.5 font-mono text-xs" style={{ color: 'var(--text)' }}>{r.code}</td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>{r.name_th}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-xs font-medium',
                          r.is_active
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
                        )}
                      >
                        {r.is_active ? M.active : M.inactive}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => openEdit(r)}
                        className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)]"
                        style={{ color: 'var(--text-muted)' }}
                        title={M.edit}
                        aria-label={`${M.edit} ${r.name_th}`}
                      >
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
          <div className="grid grid-cols-2 gap-3.5">
            <Field label={M.code}>
              <input value={draft.code} onChange={e => setDraft({ ...draft, code: e.target.value })} placeholder="เช่น FILLET" className={cn(inputCls, 'font-mono')} style={inputStyle} />
            </Field>
            <Field label={M.sortOrder}>
              <input type="number" step="1" value={draft.sort_order} onChange={e => setDraft({ ...draft, sort_order: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <Field label={M.name}>
            <input value={draft.name_th} onChange={e => setDraft({ ...draft, name_th: e.target.value })} placeholder="เช่น แล่ฟิเล่ (Fillet)" className={inputCls} style={inputStyle} />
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

export default MasterProcessingPage;
