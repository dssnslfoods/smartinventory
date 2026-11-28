import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useAppStore } from '@/stores/appStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import type { ModuleKey } from '@/types/modules';
import { th } from '@/i18n/th';

/**
 * Post-login dispatcher, mounted at /home.
 *
 * "Smart" launcher behaviour:
 *   no module   -> /modules, which explains that nothing is granted
 *   one module  -> straight in, the launcher would be a pointless click
 *   many        -> resume the last module if it is still granted, else /modules
 */
export function ModuleLanding() {
  const { modules, loading } = useAuthStore();
  const { lastModule } = useAppStore();

  if (!isSupabaseConfigured()) return <Navigate to="/" replace />;
  if (loading) return null;

  if (modules.length === 0) return <Navigate to="/modules" replace />;
  if (modules.length === 1) return <Navigate to={modules[0].base_path} replace />;

  const resume = modules.find(m => m.key === lastModule);
  return <Navigate to={resume ? resume.base_path : '/modules'} replace />;
}

/**
 * Guards a module's route subtree. The real boundary is RLS and the RPCs —
 * this only keeps someone from staring at an empty screen, and records the
 * module as "last used" so /home can resume it.
 */
export function RequireModule({
  module,
  children,
}: {
  module: ModuleKey;
  children: React.ReactNode;
}) {
  const { hasModule, loading, modules } = useAuthStore();
  const { setLastModule } = useAppStore();

  const allowed = hasModule(module);

  // Remember the module as soon as the user is actually inside it, so deep
  // links and bookmarks update "last used" the same way the launcher does.
  useEffect(() => {
    if (allowed && !loading) setLastModule(module);
  }, [allowed, loading, module, setLastModule]);

  if (!isSupabaseConfigured()) return <>{children}</>;
  if (loading) return null;

  if (!allowed) {
    // With other modules available, the launcher is the useful place to land.
    if (modules.length > 0) return <Navigate to="/modules" replace />;

    return (
      <div
        className="flex items-center justify-center min-h-screen px-4"
        style={{ backgroundColor: 'var(--bg)' }}
      >
        <div className="text-center max-w-sm">
          <ShieldAlert size={40} className="mx-auto mb-3" style={{ color: 'var(--text-muted)' }} />
          <p className="text-lg font-semibold mb-1.5" style={{ color: 'var(--text)' }}>
            {th.modules.deniedTitle}
          </p>
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
            {th.modules.deniedBody}
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
