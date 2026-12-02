import { useMemo, useState } from 'react';
import { Plus, Pencil, Search, Loader2, Fish, X } from 'lucide-react';
import { useFishSpecies, useSaveSpecies, type FishSpecies } from '@/hooks/useFishQuery';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';

type Draft = { id?: string; code: string; name_th: string; is_active: boolean };

const EMPTY: Draft = { code: '', name_th: '', is_active: true };

export function MasterSpeciesPage() {
  const { data: rows = [], isLoading } = useFishSpecies();
  const save = useSaveSpecies();

  const [search, setSearch] = useState('');
  const [draft, setDraft]   = useState<Draft | null>(null);
  const [error, setError]   = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r =>
      r.code.toLowerCase().includes(q) || r.name_th.toLowerCase().includes(q)
    );
  }, [rows, search]);

  const submit = async () => {
    if (!draft) return;
    const code    = draft.code.trim().toUpperCase();
    const name_th = draft.name_th.trim();
    if (!code || !name_th) {
      setError('กรอกรหัสและชื่อชนิดปลาให้ครบ');
      return;
    }
    setError(null);
    try {
      await save.mutateAsync({ ...draft, code, name_th });
      setDraft(null);
    } catch (e) {
      setError((e as { code?: string })?.code === '23505' ? th.common.duplicateCode : errorMessage(e));
    }
  };

  return (
    <div>
      {/* ── Heading ── */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.species}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            ชนิดปลาที่ใช้อ้างอิงในล็อตประมูล ความต้องการ และใบสั่งขาย
          </p>
        </div>
        <button
          onClick={() => { setDraft({ ...EMPTY }); setError(null); }}
          className="shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
          style={{ backgroundColor: '#0891b2' }}
        >
          <Plus size={16} />
          เพิ่มชนิดปลา
        </button>
      </div>

      {/* ── Search ── */}
      <div className="relative mb-4 max-w-sm">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={`${th.common.search} รหัสหรือชื่อ`}
          className="w-full pl-9 pr-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-cyan-500/30"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', color: 'var(--text)' }}
        />
      </div>

      {/* ── Table ── */}
      <div className="rounded-xl border overflow-hidden" style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}>
        {isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Fish size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              {rows.length === 0 ? 'ยังไม่มีชนิดปลา — กดเพิ่มชนิดปลาเพื่อเริ่มต้น' : th.common.noData}
            </p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="w-full text-sm min-w-[720px]">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {['รหัส', 'ชื่อชนิดปลา', 'สถานะ', ''].map((h, i) => (
                    <th
                      key={i}
                      className={cn('px-4 py-2.5 text-xs font-semibold uppercase tracking-wider', i === 3 ? 'text-right' : 'text-left')}
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {filtered.map((r: FishSpecies) => (
                  <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-4 py-2.5 font-mono text-xs" style={{ color: 'var(--text)' }}>{r.code}</td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>{r.name_th}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-xs font-medium',
                          r.is_active
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                        )}
                      >
                        {r.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => { setDraft({ id: r.id, code: r.code, name_th: r.name_th, is_active: r.is_active }); setError(null); }}
                        className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)]"
                        style={{ color: 'var(--text-muted)' }}
                        title="แก้ไข"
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

      {/* ── Editor ── */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div
            className="w-full max-w-sm rounded-xl border shadow-xl"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
              <h2 className="font-semibold" style={{ color: 'var(--text)' }}>
                {draft.id ? 'แก้ไขชนิดปลา' : 'เพิ่มชนิดปลา'}
              </h2>
              <button onClick={() => setDraft(null)} className="p-1 rounded-md hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }}>
                <X size={17} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3.5">
              <label className="block">
                <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>รหัส</span>
                <input
                  value={draft.code}
                  onChange={e => setDraft({ ...draft, code: e.target.value })}
                  placeholder="เช่น SNAPPER"
                  className="w-full px-3 py-2 rounded-lg border text-sm font-mono outline-none focus:ring-2 focus:ring-cyan-500/30"
                  style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
              </label>

              <label className="block">
                <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>ชื่อชนิดปลา (ไทย)</span>
                <input
                  value={draft.name_th}
                  onChange={e => setDraft({ ...draft, name_th: e.target.value })}
                  placeholder="เช่น ปลากะพง"
                  className="w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-cyan-500/30"
                  style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
                />
              </label>

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={e => setDraft({ ...draft, is_active: e.target.checked })}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="text-sm" style={{ color: 'var(--text)' }}>ใช้งาน</span>
              </label>

              {error && (
                <p className="text-xs text-red-500">{error}</p>
              )}
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t" style={{ borderColor: 'var(--border)' }}>
              <button
                onClick={() => setDraft(null)}
                className="px-3.5 py-2 rounded-lg text-sm border transition-colors hover:bg-[var(--bg-alt)]"
                style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
              >
                {th.common.cancel}
              </button>
              <button
                onClick={submit}
                disabled={save.isPending}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white disabled:opacity-50"
                style={{ backgroundColor: '#0891b2' }}
              >
                {save.isPending && <Loader2 size={14} className="animate-spin" />}
                {th.common.save}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default MasterSpeciesPage;
