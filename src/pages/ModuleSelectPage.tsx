import { useNavigate } from 'react-router-dom';
import { ArrowRight, Clock, ShieldAlert, LogOut } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useAppStore } from '@/stores/appStore';
import { MODULE_ICONS, FALLBACK_MODULE_ICON, MODULE_ROLE_LABELS, type ModuleDef, type ModuleKey } from '@/types/modules';
import { ROLE_LABELS } from '@/types/auth';
import { th } from '@/i18n/th';

/** Only modules with their own role vocabulary show a module-role line. */
function hasModuleRoles(key: string): boolean {
  return Object.keys(MODULE_ROLE_LABELS[key as ModuleKey] ?? {}).length > 0;
}

/**
 * Post-login module launcher.
 *
 * Reached at /modules. App.tsx handles the "smart" behaviour around it: a user
 * with exactly one module is sent straight into it, and a returning user goes
 * to their last module. This page is what they see when there is a real choice
 * to make, or when they come back to switch.
 */
export function ModuleSelectPage() {
  const navigate = useNavigate();
  const { profile, company, modules, moduleRole, signOut } = useAuthStore();
  const { lastModule, setLastModule } = useAppStore();

  const open = (m: ModuleDef) => {
    setLastModule(m.key);
    navigate(m.base_path);
  };

  const displayName = profile?.full_name ?? profile?.email ?? 'ผู้ใช้งาน';

  return (
    <div
      className="min-h-screen flex flex-col items-center px-4 py-10 sm:py-16"
      style={{ backgroundColor: 'var(--bg-alt)' }}
    >
      <div className="w-full max-w-4xl">

        {/* ── Header ── */}
        <div className="flex items-start justify-between gap-4 mb-8">
          <div className="min-w-0">
            <h1
              className="text-2xl sm:text-3xl font-bold tracking-tight"
              style={{ color: 'var(--text)' }}
            >
              {th.modules.chooseTitle}
            </h1>
            <p className="text-sm mt-1.5" style={{ color: 'var(--text-muted)' }}>
              {displayName}
              {profile?.role && <> · {ROLE_LABELS[profile.role]}</>}
              {company?.name && <> · {company.name}</>}
            </p>
          </div>
          <button
            onClick={signOut}
            className="shrink-0 flex items-center gap-2 px-3 py-2 rounded-lg text-sm border transition-colors hover:bg-red-50 dark:hover:bg-red-900/20 text-red-500"
            style={{ borderColor: 'var(--border)' }}
          >
            <LogOut size={16} />
            <span className="hidden sm:inline">ออกจากระบบ</span>
          </button>
        </div>

        {/* ── No module granted ── */}
        {modules.length === 0 ? (
          <div
            className="rounded-2xl border flex flex-col items-center text-center gap-3 px-6 py-16"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <ShieldAlert size={40} style={{ color: 'var(--text-muted)' }} />
            <p className="text-base font-semibold" style={{ color: 'var(--text)' }}>
              {th.modules.noAccessTitle}
            </p>
            <p className="text-sm max-w-sm" style={{ color: 'var(--text-muted)' }}>
              {th.modules.noAccessBody}
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm mb-4" style={{ color: 'var(--text-muted)' }}>
              {th.modules.chooseSubtitle}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {modules.map(m => {
                const Icon     = MODULE_ICONS[m.icon ?? ''] ?? FALLBACK_MODULE_ICON;
                const accent   = m.color ?? 'var(--color-primary)';
                const isLast   = lastModule === m.key;
                const role     = moduleRole(m.key as ModuleKey);
                const roleText = role
                  ? MODULE_ROLE_LABELS[m.key]?.[role] ?? role
                  : null;

                return (
                  <button
                    key={m.key}
                    onClick={() => open(m)}
                    className="group text-left rounded-2xl border p-5 transition-all hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus-visible:ring-2"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    <div className="flex items-start gap-4">
                      <div
                        className="w-12 h-12 rounded-xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: accent }}
                      >
                        <Icon size={24} className="text-white" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2
                            className="text-base font-semibold truncate"
                            style={{ color: 'var(--text)' }}
                          >
                            {m.name_th}
                          </h2>
                          {isLast && (
                            <span
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium"
                              style={{ backgroundColor: 'var(--bg-alt)', color: 'var(--text-muted)' }}
                            >
                              <Clock size={10} />
                              {th.modules.lastUsed}
                            </span>
                          )}
                        </div>

                        <p
                          className="text-xs mt-0.5 truncate"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {m.name}
                        </p>

                        {m.description && (
                          <p
                            className="text-sm mt-2 line-clamp-2"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {m.description}
                          </p>
                        )}

                        {/* Module role, or a nudge when the grant exists but no
                            role was assigned — that user would land on an empty
                            module, so say so here instead. */}
                        {hasModuleRoles(m.key) && (
                          <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
                            {roleText
                              ? <>{th.modules.yourRole}: <span className="font-medium" style={{ color: accent }}>{roleText}</span></>
                              : <span className="text-amber-600 dark:text-amber-500">{th.modules.noModuleRole}</span>}
                          </p>
                        )}

                        <span
                          className="inline-flex items-center gap-1.5 text-sm font-medium mt-4"
                          style={{ color: accent }}
                        >
                          {th.modules.open}
                          <ArrowRight
                            size={15}
                            className="transition-transform group-hover:translate-x-0.5"
                          />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default ModuleSelectPage;
