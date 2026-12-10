import { useMemo, useState } from 'react';
import { Plus, Pencil, Loader2 } from 'lucide-react';
import { useCutOptions, useSaveCutOption, CUT_TIERS, MULTI_TIERS, type CutOption, type CutTier } from '@/hooks/useFishMasterV2';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { Field, Modal, PrimaryButton, SecondaryButton } from '@/components/fish/FishUi';
import { inputCls, inputStyle } from '@/components/fish/fishUiShared';

// v56 (flow v2, FR2-0.6) — the cut spec a sales order names: Tier 1 cut,
// Tier 2 portion, Tier 3 by-products, and packing. Each option may adjust the
// price in baht per kg; blank means no change (owner, 2026-12-07).
// v64 adds special documents and special processes, and options that ask the
// sales user for a detail ("อื่นๆ (ระบุ)").

const M = th.fish.cutOptionMaster;
const PRICE_RE = /^-?\d+(\.\d{1,2})?$/;

type Draft = {
  id?: string; tier: CutTier; name: string; price: string; sort_order: string; is_active: boolean;
  requires_detail: boolean;
};

const fmtAdj = (n: number | null) =>
  n === null ? M.noAdj : `${n > 0 ? '+' : ''}${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function MasterCutOptionsPage() {
  const { data: rows = [], isLoading } = useCutOptions();
  const save = useSaveCutOption();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const byTier = useMemo(() => {
    const m = new Map<CutTier, CutOption[]>(CUT_TIERS.map(t => [t, []]));
    for (const r of rows) m.get(r.tier)?.push(r);
    return m;
  }, [rows]);

  const openNew = (tier: CutTier) => {
    const next = (byTier.get(tier) ?? []).reduce((n, r) => Math.max(n, r.sort_order), 0) + 10;
    setDraft({ tier, name: '', price: '', sort_order: String(next), is_active: true, requires_detail: false });
    setError(null);
  };
  const openEdit = (r: CutOption) => {
    setDraft({
      id: r.id, tier: r.tier, name: r.name, price: r.price_adj_per_kg === null ? '' : String(r.price_adj_per_kg),
      sort_order: String(r.sort_order), is_active: r.is_active, requires_detail: r.requires_detail,
    });
    setError(null);
  };

  const submit = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    const price = draft.price.trim();
    if (!name) { setError(M.required); return; }
    if (price !== '' && !PRICE_RE.test(price)) { setError(M.priceInvalid); return; }
    if (!/^-?\d+$/.test(draft.sort_order.trim())) { setError(M.sortInvalid); return; }
    setError(null);
    try {
      await save.mutateAsync({
        id: draft.id, tier: draft.tier, name, price_adj_per_kg: price === '' ? null : Number(price),
        sort_order: Number(draft.sort_order), is_active: draft.is_active, requires_detail: draft.requires_detail,
      });
      setDraft(null);
    } catch (e) {
      setError((e as { code?: string })?.code === '23505' ? M.duplicate : errorMessage(e));
    }
  };

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.cutOptions}</h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>{M.subtitle}</p>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
        </div>
      ) : (
        <div className="space-y-4">
          {CUT_TIERS.map(tier => {
            const list = byTier.get(tier) ?? [];
            return (
              <section key={tier} className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
                <div className="flex items-center justify-between gap-3 px-4 py-3 border-b" style={{ borderColor: 'var(--border)' }}>
                  <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
                    {M.tiers[tier]}
                    <span className="ml-2 text-xs font-normal" style={{ color: 'var(--text-muted)' }}>
                      {MULTI_TIERS.includes(tier) ? M.multiHint : M.singleHint}
                    </span>
                  </h2>
                  <SecondaryButton onClick={() => openNew(tier)}><Plus size={14} />{M.add}</SecondaryButton>
                </div>
                {list.length === 0 ? (
                  <p className="px-4 py-6 text-sm text-center" style={{ color: 'var(--text-muted)' }}>{M.empty}</p>
                ) : (
                  <div className="table-wrap">
                    <table className="w-full text-sm min-w-[520px]">
                      <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                        {list.map(r => (
                          <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                            <td className="px-4 py-2.5 w-14 tabular-nums" style={{ color: 'var(--text-muted)' }}>{r.sort_order}</td>
                            <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>
                              {r.name}
                              {r.requires_detail && (
                                <span className="ml-2 px-1.5 py-0.5 rounded text-[11px] bg-amber-100 text-amber-800 [.dark_&]:bg-amber-900/40 [.dark_&]:text-amber-300">{M.detailTag}</span>
                              )}
                            </td>
                            <td className="px-4 py-2.5 tabular-nums whitespace-nowrap text-right" style={{ color: r.price_adj_per_kg === null ? 'var(--text-muted)' : 'var(--text)' }}>
                              {fmtAdj(r.price_adj_per_kg)}{r.price_adj_per_kg !== null && <span className="text-xs ml-1" style={{ color: 'var(--text-muted)' }}>บาท/กก.</span>}
                            </td>
                            <td className="px-4 py-2.5 w-28">
                              <span className={cn('px-2 py-0.5 rounded-full text-xs font-medium',
                                r.is_active
                                  ? 'bg-emerald-100 text-emerald-700 [.dark_&]:bg-emerald-900/40 [.dark_&]:text-emerald-300'
                                  : 'bg-gray-100 text-gray-600 [.dark_&]:bg-gray-800 [.dark_&]:text-gray-400')}
                              >
                                {r.is_active ? M.active : M.inactive}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 w-12 text-right">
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
              </section>
            );
          })}
        </div>
      )}

      {draft && (
        <Modal
          title={draft.id ? M.editTitle : M.addTitle}
          onClose={() => setDraft(null)}
          footer={<>
            <SecondaryButton onClick={() => setDraft(null)}>{th.common.cancel}</SecondaryButton>
            <PrimaryButton onClick={submit} busy={save.isPending}>{th.common.save}</PrimaryButton>
          </>}
        >
          <Field label={M.tier}>
            <select value={draft.tier} onChange={e => setDraft({ ...draft, tier: e.target.value as CutTier })} className={inputCls} style={inputStyle}>
              {CUT_TIERS.map(t => <option key={t} value={t}>{M.tiers[t]}</option>)}
            </select>
          </Field>
          <Field label={M.name}>
            <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className={inputCls} style={inputStyle} />
          </Field>
          <div className="grid grid-cols-2 gap-3.5">
            <Field label={M.priceAdj} hint={M.priceAdjHint}>
              <input inputMode="decimal" value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} placeholder={M.noAdj} className={inputCls} style={inputStyle} />
            </Field>
            <Field label={M.sortOrder}>
              <input type="number" step="1" value={draft.sort_order} onChange={e => setDraft({ ...draft, sort_order: e.target.value })} className={inputCls} style={inputStyle} />
            </Field>
          </div>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" checked={draft.requires_detail} onChange={e => setDraft({ ...draft, requires_detail: e.target.checked })} className="w-4 h-4 mt-0.5 accent-cyan-600" />
            <span className="text-sm" style={{ color: 'var(--text)' }}>
              {M.requiresDetail}
              <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{M.requiresDetailHint}</span>
            </span>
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

export default MasterCutOptionsPage;
