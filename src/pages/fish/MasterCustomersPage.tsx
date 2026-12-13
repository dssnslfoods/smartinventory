import { useMemo, useState } from 'react';
import { Plus, Pencil, Search, Loader2, Users, X, MapPin, FileSpreadsheet, MapPinned, Trash2 } from 'lucide-react';
import { useDeleteCustomer, useFishCustomers, useFishRole, useSaveCustomer, type FishCustomer } from '@/hooks/useFishQuery';
import { CustomerImportModal } from '@/components/fish/CustomerImportModal';
import { CustomerSitesModal } from '@/components/fish/CustomerSitesModal';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/utils/format';
import { th } from '@/i18n/th';
import { PointPicker } from '@/components/fish/FishMap';
import type { LatLng } from '@/lib/geo';

type Draft = {
  id?:          string;
  code:         string;
  /** v56 — SAP customer code, blank for none. */
  sap_code:     string;
  name:         string;
  address:      string;
  contact_name: string;
  phone:        string;
  /** v54 — undefined while the typed lat/lng is not valid. */
  point:        LatLng | null | undefined;
  is_active:    boolean;
};

const C2 = th.fish.customerV2;

const EMPTY: Draft = { code: '', sap_code: '', name: '', address: '', contact_name: '', phone: '', point: null, is_active: true };

export function MasterCustomersPage() {
  const { data: rows = [], isLoading } = useFishCustomers();
  const save = useSaveCustomer();
  const isAdmin = useFishRole() === 'admin';

  const [search, setSearch] = useState('');
  const [draft, setDraft]   = useState<Draft | null>(null);
  const [error, setError]   = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [sitesOf, setSitesOf]     = useState<FishCustomer | null>(null);
  const [notice, setNotice]       = useState<string | null>(null);
  const [deleting, setDeleting]   = useState<FishCustomer | null>(null);
  const [delError, setDelError]   = useState<string | null>(null);
  const remove = useDeleteCustomer();

  const confirmDelete = async () => {
    if (!deleting) return;
    try {
      await remove.mutateAsync(deleting.id);
      setNotice(C2.deleted(deleting.name));
      setDeleting(null);
    } catch (e) {
      const code = (e as { code?: string })?.code;
      setDelError(code === '23503' ? C2.deleteInUse : code === '42501' ? C2.deleteDenied : errorMessage(e));
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r =>
      r.code.toLowerCase().includes(q) ||
      (r.sap_code ?? '').toLowerCase().includes(q) ||
      r.name.toLowerCase().includes(q) ||
      (r.phone ?? '').includes(q)
    );
  }, [rows, search]);

  const submit = async () => {
    if (!draft) return;
    const code = draft.code.trim().toUpperCase();
    const name = draft.name.trim();
    const sap_code = draft.sap_code.trim();
    if (!code || !name) {
      setError('กรอกรหัสและชื่อลูกค้าให้ครบ');
      return;
    }
    if (sap_code.length > 50) {
      setError(C2.sapInvalid);
      return;
    }
    if (draft.point === undefined) {
      setError(th.fish.geo.invalid);
      return;
    }
    setError(null);
    try {
      const { point, ...rest } = draft;
      await save.mutateAsync({
        ...rest,
        lat:          point?.lat ?? null,
        lng:          point?.lng ?? null,
        code,
        name,
        address:      draft.address.trim()      || null,
        contact_name: draft.contact_name.trim() || null,
        phone:        draft.phone.trim()        || null,
        sap_code:     sap_code                  || null,
      });
      setDraft(null);
    } catch (e) {
      const dup = (e as { code?: string; message?: string });
      setError(dup?.code === '23505'
        ? (String(dup.message ?? '').includes('sap_code') ? C2.sapDuplicate : th.common.duplicateCode)
        : errorMessage(e));
    }
  };

  const field = (
    label: string,
    key: 'code' | 'sap_code' | 'name' | 'address' | 'contact_name' | 'phone',
    placeholder?: string,
    mono = false,
  ) => (
    <label className="block">
      <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <input
        value={draft?.[key] ?? ''}
        onChange={e => draft && setDraft({ ...draft, [key]: e.target.value })}
        placeholder={placeholder}
        className={cn(
          'w-full px-3 py-2 rounded-lg border text-sm outline-none focus:ring-2 focus:ring-cyan-500/30',
          mono && 'font-mono'
        )}
        style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
      />
    </label>
  );

  return (
    <div>
      {/* ── Heading ── */}
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>{th.fish.customers}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
            ลูกค้าที่ใช้อ้างอิงในความต้องการปลา ใบสั่งขาย และใบจัดส่ง
          </p>
        </div>
        <div className="shrink-0 flex items-center gap-2">
          {isAdmin && (
            <button
              onClick={() => { setImporting(true); setNotice(null); }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm border transition-colors hover:bg-[var(--bg-alt)]"
              style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
            >
              <FileSpreadsheet size={16} />
              {C2.importBtn}
            </button>
          )}
          <button
            onClick={() => { setDraft({ ...EMPTY }); setError(null); }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: '#0891b2' }}
          >
            <Plus size={16} />
            เพิ่มลูกค้า
          </button>
        </div>
      </div>

      {notice && (
        <div className="mb-4 px-4 py-2.5 rounded-lg text-sm bg-emerald-50 text-emerald-800 [.dark_&]:bg-emerald-900/30 [.dark_&]:text-emerald-200" role="status">
          {notice}
        </div>
      )}

      {/* ── Search ── */}
      <div className="relative mb-4 max-w-sm">
        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={`${th.common.search} รหัส รหัส SAP ชื่อ หรือเบอร์โทร`}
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
            <Users size={30} style={{ color: 'var(--text-muted)' }} />
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
              {rows.length === 0 ? 'ยังไม่มีลูกค้า — กดเพิ่มลูกค้าเพื่อเริ่มต้น' : th.common.noData}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  {['รหัส', C2.sapCode, 'ชื่อลูกค้า', 'ผู้ติดต่อ', 'เบอร์โทร', 'สถานะ', ''].map((h, i) => (
                    <th
                      key={i}
                      className={cn('px-4 py-2.5 text-xs font-semibold uppercase tracking-wider whitespace-nowrap', i === 6 ? 'text-right' : 'text-left')}
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {filtered.map((r: FishCustomer) => (
                  <tr key={r.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: 'var(--text)' }}>{r.code}</td>
                    <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap" style={{ color: r.sap_code ? 'var(--text)' : 'var(--text-muted)' }}>{r.sap_code ?? '—'}</td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--text)' }}>
                      {r.name}
                      {r.lat !== null && (
                        <MapPin size={12} className="inline ml-1.5 text-cyan-600" aria-label={th.fish.geo.hasPoint} />
                      )}
                      {r.address && (
                        <span className="block text-xs truncate max-w-xs" style={{ color: 'var(--text-muted)' }}>
                          {r.address}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5" style={{ color: 'var(--text-muted)' }}>{r.contact_name ?? '—'}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{r.phone ?? '—'}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap',
                          r.is_active
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400'
                        )}
                      >
                        {r.is_active ? 'ใช้งาน' : 'ปิดใช้งาน'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <button
                        onClick={() => setSitesOf(r)}
                        className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)]"
                        style={{ color: 'var(--text-muted)' }}
                        title={C2.sitesBtn}
                        aria-label={`${C2.sitesBtn} ${r.name}`}
                      >
                        <MapPinned size={14} />
                      </button>
                      <button
                        onClick={() => {
                          setDraft({
                            id: r.id, code: r.code, sap_code: r.sap_code ?? '', name: r.name,
                            address: r.address ?? '', contact_name: r.contact_name ?? '',
                            phone: r.phone ?? '', is_active: r.is_active,
                            point: r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null,
                          });
                          setError(null);
                        }}
                        className="p-1.5 rounded-md transition-colors hover:bg-[var(--bg-alt)]"
                        style={{ color: 'var(--text-muted)' }}
                        title="แก้ไข"
                        aria-label={`แก้ไข ${r.name}`}
                      >
                        <Pencil size={14} />
                      </button>
                      {isAdmin && (
                        <button
                          onClick={() => { setDeleting(r); setDelError(null); setNotice(null); }}
                          className="p-1.5 rounded-md transition-colors hover:bg-red-50 text-red-500 [.dark_&]:hover:bg-red-900/30"
                          title={C2.deleteBtn}
                          aria-label={`${C2.deleteBtn} ${r.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {importing && (
        <CustomerImportModal
          customers={rows}
          onClose={() => setImporting(false)}
          onDone={msg => { setImporting(false); setNotice(msg); }}
        />
      )}
      {sitesOf && <CustomerSitesModal customer={sitesOf} onClose={() => setSitesOf(null)} />}

      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={C2.deleteTitle}
            className="w-full max-w-md rounded-xl border shadow-xl"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <div className="px-5 py-4 space-y-2">
              <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{C2.deleteTitle}</h2>
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{C2.deleteBody(deleting.name)}</p>
              {delError && <p className="text-sm text-red-500" role="alert">{delError}</p>}
            </div>
            <div className="flex justify-end gap-2 px-5 py-3.5 border-t" style={{ borderColor: 'var(--border)' }}>
              <button
                onClick={() => setDeleting(null)}
                className="px-3.5 py-2 rounded-lg text-sm border transition-colors hover:bg-[var(--bg-alt)]"
                style={{ borderColor: 'var(--border)', color: 'var(--text)' }}
              >
                {th.common.cancel}
              </button>
              <button
                onClick={confirmDelete}
                disabled={remove.isPending}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
              >
                {remove.isPending && <Loader2 size={14} className="animate-spin" />}
                {C2.deleteBtn}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Editor ── */}
      {draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div
            className="w-full max-w-lg rounded-xl border shadow-xl max-h-[90vh] overflow-y-auto"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b sticky top-0" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}>
              <h2 className="font-semibold" style={{ color: 'var(--text)' }}>
                {draft.id ? 'แก้ไขลูกค้า' : 'เพิ่มลูกค้า'}
              </h2>
              <button onClick={() => setDraft(null)} className="p-1 rounded-md hover:bg-[var(--bg-alt)]" style={{ color: 'var(--text-muted)' }}>
                <X size={17} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3.5">
              {field('รหัสลูกค้า', 'code', 'เช่น C001', true)}
              {field(C2.sapCode, 'sap_code', 'เช่น 100001', true)}
              <p className="text-[11px] -mt-2" style={{ color: 'var(--text-muted)' }}>{C2.sapHint}</p>
              {field('ชื่อลูกค้า', 'name', 'เช่น ร้านอาหารทะเลสด')}
              {field('ที่อยู่จัดส่ง', 'address')}
              <div>
                <span className="block text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>{th.fish.geo.customerPoint}</span>
                <PointPicker value={draft.point ?? null} onChange={p => setDraft(d => (d ? { ...d, point: p } : d))} height={200} />
              </div>
              {field('ชื่อผู้ติดต่อ', 'contact_name')}
              {field('เบอร์โทร', 'phone')}

              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={e => setDraft({ ...draft, is_active: e.target.checked })}
                  className="w-4 h-4 accent-cyan-600"
                />
                <span className="text-sm" style={{ color: 'var(--text)' }}>ใช้งาน</span>
              </label>

              {error && <p className="text-xs text-red-500">{error}</p>}
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t sticky bottom-0" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}>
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

export default MasterCustomersPage;
