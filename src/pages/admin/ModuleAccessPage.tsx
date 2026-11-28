import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { cn } from '@/utils/format';
import { ToggleLeft, ToggleRight, Loader2, Info, AlertTriangle } from 'lucide-react';
import { ROLE_LABELS, type UserRole, type UserProfile } from '@/types/auth';
import {
  MODULE_ICONS,
  FALLBACK_MODULE_ICON,
  MODULE_ROLE_LABELS,
  MODULE_ROLE_VOCABULARY,
  type CompanyModule,
  type ModuleDef,
  type ModuleKey,
  type RoleModule,
  type UserModuleRole,
} from '@/types/modules';
import { errorMessage } from '@/lib/errors';
import { th } from '@/i18n/th';

// Company admin view: tier 2 of the module grant (which platform roles may open
// a module) plus each user's role INSIDE a module. Tier 1 belongs to super_admin.

const PLATFORM_ROLES: Exclude<UserRole, 'super_admin'>[] = [
  'admin', 'executive', 'supervisor', 'staff',
];

export function ModuleAccessPage() {
  const { user, profile } = useAuthStore();
  const companyId = profile?.company_id ?? null;
  const qc = useQueryClient();

  const [busy, setBusy]   = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: modules = [], isLoading: loadingModules } = useQuery({
    queryKey: ['modules', 'active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('modules').select('*').eq('is_active', true).order('sort_order');
      if (error) throw error;
      return data as ModuleDef[];
    },
  });

  const { data: companyGrants = [] } = useQuery({
    queryKey: ['company_modules', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('company_modules').select('*').eq('company_id', companyId!);
      if (error) throw error;
      return data as CompanyModule[];
    },
  });

  const { data: roleGrants = [], isLoading: loadingRoles } = useQuery({
    queryKey: ['role_modules', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('role_modules').select('*').eq('company_id', companyId!);
      if (error) throw error;
      return data as RoleModule[];
    },
  });

  const { data: users = [] } = useQuery({
    queryKey: ['company_users', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('company_id', companyId!)
        .order('full_name');
      if (error) throw error;
      return data as UserProfile[];
    },
  });

  const { data: userModuleRoles = [] } = useQuery({
    queryKey: ['user_module_roles', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('user_module_roles').select('*').eq('company_id', companyId!);
      if (error) throw error;
      return data as UserModuleRole[];
    },
  });

  // Only modules super_admin granted to this company can be handed to a role.
  const grantedModules = modules.filter(
    m => companyGrants.find(g => g.module_key === m.key)?.is_enabled ?? false
  );
  const ungrantedModules = modules.filter(m => !grantedModules.includes(m));

  const roleEnabled = (role: string, key: ModuleKey) =>
    roleGrants.find(r => r.role === role && r.module_key === key)?.is_enabled ?? false;

  const userRoleFor = (userId: string, key: ModuleKey) =>
    userModuleRoles.find(r => r.user_id === userId && r.module_key === key)?.module_role ?? '';

  const toggleRole = async (role: string, key: ModuleKey) => {
    if (!companyId || busy) return;
    const id = `${role}:${key}`;
    setBusy(id);
    setError(null);
    try {
      const { error: e } = await supabase.from('role_modules').upsert(
        {
          company_id: companyId,
          role,
          module_key: key,
          is_enabled: !roleEnabled(role, key),
          updated_by: user?.id,
        },
        { onConflict: 'company_id,role,module_key' }
      );
      if (e) throw e;
      qc.invalidateQueries({ queryKey: ['role_modules', companyId] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const setModuleRole = async (userId: string, key: ModuleKey, role: string) => {
    if (busy) return;
    const id = `u:${userId}:${key}`;
    setBusy(id);
    setError(null);
    try {
      // Goes through the RPC so the role vocabulary is validated server-side.
      const { error: e } = await supabase.rpc('fn_set_module_role', {
        p_user_id:     userId,
        p_module_key:  key,
        p_module_role: role === '' ? null : role,
      });
      if (e) throw e;
      qc.invalidateQueries({ queryKey: ['user_module_roles', companyId] });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  // Modules that carry their own role vocabulary need a per-user assignment.
  const modulesNeedingRoles = grantedModules.filter(
    m => MODULE_ROLE_VOCABULARY[m.key]?.length > 0
  );

  if (loadingModules || loadingRoles) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--text-muted)' }} />
      </div>
    );
  }

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-xl font-bold" style={{ color: 'var(--text)' }}>
          {th.moduleAdmin.accessTitle}
        </h1>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
          {th.moduleAdmin.accessSubtitle}
        </p>
      </div>

      {error && (
        <div className="mb-4 px-4 py-2.5 rounded-lg text-sm bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300">
          {error}
        </div>
      )}

      {/* ── Tier 2: role x module ── */}
      <section
        className="rounded-xl border overflow-hidden mb-6"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
          <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
            {th.moduleAdmin.byRole}
          </h2>
        </div>

        {grantedModules.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            {th.moduleAdmin.notGrantedToCompany}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <th className="px-5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    บทบาทในระบบ
                  </th>
                  {grantedModules.map(m => {
                    const Icon = MODULE_ICONS[m.icon ?? ''] ?? FALLBACK_MODULE_ICON;
                    return (
                      <th key={m.key} className="px-5 py-2.5 text-center">
                        <span className="inline-flex flex-col items-center gap-1">
                          <span
                            className="w-7 h-7 rounded-md flex items-center justify-center"
                            style={{ backgroundColor: m.color ?? 'var(--color-primary)' }}
                          >
                            <Icon size={14} className="text-white" />
                          </span>
                          <span className="text-xs font-medium" style={{ color: 'var(--text)' }}>
                            {m.name_th}
                          </span>
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {PLATFORM_ROLES.map(role => (
                  <tr key={role} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-5 py-3" style={{ color: 'var(--text)' }}>
                      {ROLE_LABELS[role]}
                    </td>
                    {grantedModules.map(m => {
                      const on = roleEnabled(role, m.key);
                      const id = `${role}:${m.key}`;
                      return (
                        <td key={m.key} className="px-5 py-3 text-center">
                          <button
                            onClick={() => toggleRole(role, m.key)}
                            disabled={!!busy}
                            className={cn('transition-all', busy === id && 'opacity-50')}
                          >
                            {busy === id
                              ? <Loader2 size={20} className="animate-spin text-gray-400 mx-auto" />
                              : on
                                ? <ToggleRight size={24} className="text-green-500 mx-auto" />
                                : <ToggleLeft size={24} className="text-gray-400 mx-auto" />}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {ungrantedModules.length > 0 && (
          <p
            className="flex items-start gap-1.5 text-xs px-5 py-3 border-t"
            style={{ color: 'var(--text-muted)', borderColor: 'var(--border)' }}
          >
            <Info size={13} className="shrink-0 mt-0.5" />
            ยังไม่ได้รับสิทธิ์จาก Super Admin: {ungrantedModules.map(m => m.name_th).join(', ')}
          </p>
        )}
      </section>

      {/* ── Per-user module role ── */}
      {modulesNeedingRoles.length > 0 && (
        <section
          className="rounded-xl border overflow-hidden"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div className="px-5 py-3.5 border-b" style={{ borderColor: 'var(--border)' }}>
            <h2 className="font-semibold text-sm" style={{ color: 'var(--text)' }}>
              {th.moduleAdmin.byUser}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {th.moduleAdmin.roleNeedsModuleRole}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr style={{ backgroundColor: 'var(--bg-alt)' }}>
                  <th className="px-5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    ผู้ใช้
                  </th>
                  <th className="px-5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    บทบาทในระบบ
                  </th>
                  {modulesNeedingRoles.map(m => (
                    <th
                      key={m.key}
                      className="px-5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider whitespace-nowrap"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {th.moduleAdmin.moduleRole} · {m.name_th}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--border)' }}>
                {users.map(u => (
                  <tr key={u.id} className="hover:bg-[var(--bg-alt)] transition-colors">
                    <td className="px-5 py-3" style={{ color: 'var(--text)' }}>
                      {u.full_name ?? u.email ?? u.id}
                      {!u.is_active && (
                        <span className="ml-2 text-xs text-amber-600 dark:text-amber-500">ถูกระงับ</span>
                      )}
                    </td>
                    <td className="px-5 py-3" style={{ color: 'var(--text-muted)' }}>
                      {ROLE_LABELS[u.role]}
                    </td>

                    {modulesNeedingRoles.map(m => {
                      const current  = userRoleFor(u.id, m.key);
                      const id       = `u:${u.id}:${m.key}`;
                      const vocab    = MODULE_ROLE_VOCABULARY[m.key] ?? [];
                      const labels   = MODULE_ROLE_LABELS[m.key] ?? {};
                      // The role grant is what lets them in at all; without it
                      // a module role is stored but unusable.
                      const roleOpen = roleEnabled(u.role, m.key);

                      return (
                        <td key={m.key} className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <select
                              value={current}
                              disabled={busy === id}
                              onChange={e => setModuleRole(u.id, m.key, e.target.value)}
                              className="px-2.5 py-1.5 rounded-lg border text-sm outline-none disabled:opacity-50"
                              style={{ backgroundColor: 'var(--bg)', borderColor: 'var(--border)', color: 'var(--text)' }}
                            >
                              <option value="">{th.common.none}</option>
                              {vocab.map(r => (
                                <option key={r} value={r}>{labels[r] ?? r}</option>
                              ))}
                            </select>

                            {busy === id && <Loader2 size={14} className="animate-spin text-gray-400" />}

                            {current && !roleOpen && (
                              <span
                                className="flex items-center gap-1 text-xs text-amber-600 dark:text-amber-500"
                                title={`บทบาท ${ROLE_LABELS[u.role]} ยังไม่ได้รับสิทธิ์เข้าโมดูลนี้`}
                              >
                                <AlertTriangle size={13} />
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

export default ModuleAccessPage;
