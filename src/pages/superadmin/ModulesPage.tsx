import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { cn } from '@/utils/format';
import { saveErrorMessage } from '@/lib/errors';
import { ToggleLeft, ToggleRight, Building2, Loader2, Info } from 'lucide-react';
import type { Company } from '@/types/auth';
import {
  MODULE_ICONS,
  FALLBACK_MODULE_ICON,
  type CompanyModule,
  type ModuleDef,
  type ModuleKey,
} from '@/types/modules';
import { th } from '@/i18n/th';

// super_admin view: tier 1 of the module grant — which companies may use which
// module at all. Tier 2 (role -> module) belongs to each company's own admin.

function useCompanies() {
  return useQuery({
    queryKey: ['companies'],
    queryFn: async () => {
      const { data, error } = await supabase.from('companies').select('*').order('name');
      if (error) throw error;
      return data as Company[];
    },
  });
}

function useAllModules() {
  return useQuery({
    queryKey: ['modules', 'all'],
    queryFn: async () => {
      const { data, error } = await supabase.from('modules').select('*').order('sort_order');
      if (error) throw error;
      return data as ModuleDef[];
    },
  });
}

function useCompanyModules(companyId: string | null) {
  return useQuery({
    queryKey: ['company_modules', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('company_modules')
        .select('*')
        .eq('company_id', companyId!);
      if (error) throw error;
      return data as CompanyModule[];
    },
  });
}

export default function ModulesPage() {
  const { user } = useAuthStore();
  const qc = useQueryClient();

  const { data: companies = [], isLoading: loadingCompanies } = useCompanies();
  const { data: modules = [],   isLoading: loadingModules }   = useAllModules();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toggling, setToggling]     = useState<string | null>(null);
  const [error, setError]           = useState('');

  const selected = companies.find(c => c.id === selectedId) ?? null;
  const { data: grants = [], isLoading: loadingGrants } = useCompanyModules(selectedId);

  // No row means not granted — company_modules is explicit opt-in (v12).
  const isEnabled = (key: ModuleKey) =>
    grants.find(g => g.module_key === key)?.is_enabled ?? false;

  const enabledCount = modules.filter(m => isEnabled(m.key)).length;

  const toggle = async (key: ModuleKey) => {
    if (!selectedId || toggling) return;
    setToggling(key);
    setError('');
    try {
      const { error: e } = await supabase.from('company_modules').upsert(
        { company_id: selectedId, module_key: key, is_enabled: !isEnabled(key), updated_by: user?.id },
        { onConflict: 'company_id,module_key' }
      );
      if (e) throw e;
      qc.invalidateQueries({ queryKey: ['company_modules', selectedId] });
    } catch (e) {
      setError(`บันทึกไม่สำเร็จ: ${saveErrorMessage(e)}`);
    } finally {
      setToggling(null);
    }
  };

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>
          {th.moduleAdmin.companyTitle}
        </h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {th.moduleAdmin.companySubtitle}
        </p>
      </div>

      {error && (
        <div role="alert" className="mb-4 p-3 rounded-lg text-sm bg-red-50 text-red-700 border border-red-200">{error}</div>
      )}

      <div className="flex flex-col lg:flex-row gap-4 lg:gap-6 items-stretch lg:items-start">

        {/* ── Companies ── */}
        <div
          className="w-full lg:w-64 shrink-0 rounded-xl border overflow-hidden"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div
            className="px-4 py-3 border-b text-xs font-semibold uppercase tracking-wider"
            style={{ borderColor: 'var(--border)', color: 'var(--text-muted)', backgroundColor: 'var(--bg-alt)' }}
          >
            Companies
          </div>
          {loadingCompanies ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 size={20} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
            </div>
          ) : (
            <div className="py-1">
              {companies.map(c => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={cn(
                    'w-full text-left px-4 py-3 flex items-center gap-3 transition-colors',
                    selectedId === c.id ? 'bg-[var(--color-primary)] text-white' : 'hover:bg-[var(--bg-alt)]'
                  )}
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold shrink-0"
                    style={selectedId === c.id
                      ? { backgroundColor: 'rgba(255,255,255,0.2)', color: '#fff' }
                      : { backgroundColor: 'var(--bg-alt)', color: 'var(--color-primary)' }}
                  >
                    {c.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div
                      className={cn('text-sm font-medium truncate', selectedId === c.id && 'text-white')}
                      style={selectedId !== c.id ? { color: 'var(--text)' } : {}}
                    >
                      {c.name}
                    </div>
                    <div
                      className={cn('text-xs truncate', selectedId === c.id && 'text-white/70')}
                      style={selectedId !== c.id ? { color: 'var(--text-muted)' } : {}}
                    >
                      {c.is_active ? 'Active' : 'Inactive'}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Module grants ── */}
        <div className="flex-1 min-w-0">
          {!selectedId ? (
            <div
              className="rounded-xl border flex flex-col items-center justify-center py-24 gap-3"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
            >
              <Building2 size={36} style={{ color: 'var(--text-muted)' }} />
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                {th.moduleAdmin.pickCompany}
              </p>
            </div>
          ) : (
            <div
              className="rounded-xl border overflow-hidden"
              style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
            >
              <div className="px-5 py-4 border-b" style={{ borderColor: 'var(--border)' }}>
                <h2 className="font-semibold" style={{ color: 'var(--text)' }}>{selected?.name}</h2>
                {!loadingGrants && (
                  <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {th.moduleAdmin.grantedCount}{' '}
                    <span className="font-semibold" style={{ color: 'var(--color-primary)' }}>{enabledCount}</span>
                    {' / '}{modules.length} โมดูล
                  </p>
                )}
              </div>

              {loadingGrants || loadingModules ? (
                <div className="flex items-center justify-center py-16">
                  <Loader2 size={24} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
                </div>
              ) : (
                <div className="p-5 space-y-2.5">
                  {modules.map(m => {
                    const on   = isEnabled(m.key);
                    const busy = toggling === m.key;
                    const Icon = MODULE_ICONS[m.icon ?? ''] ?? FALLBACK_MODULE_ICON;
                    return (
                      <div
                        key={m.key}
                        className="flex items-center gap-4 px-4 py-3.5 rounded-lg border transition-all"
                        style={on
                          ? { backgroundColor: 'rgba(22,163,74,0.05)', borderColor: 'rgba(22,163,74,0.3)' }
                          : { backgroundColor: 'var(--bg-alt)', borderColor: 'var(--border)' }}
                      >
                        <span
                          className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                          style={{ backgroundColor: m.color ?? 'var(--color-primary)', opacity: on ? 1 : 0.45 }}
                        >
                          <Icon size={18} className="text-white" />
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>
                              {m.name_th}
                            </span>
                            {!m.is_active && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-medium"
                                style={{ backgroundColor: 'var(--bg-card)', color: 'var(--text-muted)' }}
                              >
                                ยังไม่เปิดใช้ทั้งระบบ
                              </span>
                            )}
                          </div>
                          <span className="block text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                            {m.description ?? m.name}
                          </span>
                        </div>

                        <button
                          onClick={() => toggle(m.key)}
                          disabled={!!toggling}
                          className={cn('shrink-0 transition-all', busy && 'opacity-50')}
                          title={on ? th.common.off : th.common.on}
                        >
                          {busy
                            ? <Loader2 size={22} className="animate-spin text-gray-400" />
                            : on
                              ? <ToggleRight size={26} className="text-green-500" />
                              : <ToggleLeft size={26} className="text-gray-400" />}
                        </button>
                      </div>
                    );
                  })}

                  <p
                    className="flex items-start gap-1.5 text-xs pt-2"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Info size={13} className="shrink-0 mt-0.5" />
                    เปิดที่นี่คือให้สิทธิ์ระดับบริษัท ผู้ใช้จะเข้าได้เมื่อ Admin ของบริษัท
                    เปิดสิทธิ์ให้บทบาทของเขาด้วย (หน้า “สิทธิ์เข้าถึงโมดูล”)
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
