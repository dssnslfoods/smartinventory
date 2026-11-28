import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Check, LayoutGrid } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useAppStore } from '@/stores/appStore';
import { cn } from '@/utils/format';
import { MODULE_ICONS, FALLBACK_MODULE_ICON, moduleForPath, type ModuleDef } from '@/types/modules';
import { th } from '@/i18n/th';

/**
 * Header control for moving between modules without going back to /modules.
 * Renders nothing when the user only has one module — there is nothing to switch.
 */
export function ModuleSwitcher() {
  const navigate  = useNavigate();
  const location  = useLocation();
  const { modules } = useAuthStore();
  const { setLastModule } = useAppStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (modules.length < 2) return null;

  const current = moduleForPath(location.pathname, modules);
  const Icon    = MODULE_ICONS[current?.icon ?? ''] ?? FALLBACK_MODULE_ICON;
  const accent  = current?.color ?? 'var(--color-primary)';

  const go = (m: ModuleDef) => {
    setOpen(false);
    setLastModule(m.key);
    navigate(m.base_path);
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(v => !v)}
        className="flex items-center gap-2 pl-2 pr-2.5 py-1.5 rounded-lg border transition-colors hover:bg-[var(--bg-alt)]"
        style={{ borderColor: 'var(--border)' }}
        aria-haspopup="menu"
        aria-expanded={open}
        title={th.modules.switch}
      >
        <span
          className="w-6 h-6 rounded-md flex items-center justify-center shrink-0"
          style={{ backgroundColor: accent }}
        >
          <Icon size={14} className="text-white" />
        </span>
        <span
          className="text-sm font-medium max-w-[11rem] truncate hidden sm:inline"
          style={{ color: 'var(--text)' }}
        >
          {current?.name_th ?? th.modules.switch}
        </span>
        <ChevronDown size={14} style={{ color: 'var(--text-muted)' }} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 mt-2 w-72 rounded-xl border shadow-lg overflow-hidden z-50"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div
            className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider border-b"
            style={{
              color: 'var(--text-muted)',
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-alt)',
            }}
          >
            {th.modules.switch}
          </div>

          {modules.map(m => {
            const MIcon    = MODULE_ICONS[m.icon ?? ''] ?? FALLBACK_MODULE_ICON;
            const isActive = current?.key === m.key;
            return (
              <button
                key={m.key}
                role="menuitem"
                onClick={() => go(m)}
                className={cn(
                  'w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors',
                  isActive ? 'bg-[var(--bg-alt)]' : 'hover:bg-[var(--bg-alt)]'
                )}
              >
                <span
                  className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                  style={{ backgroundColor: m.color ?? 'var(--color-primary)' }}
                >
                  <MIcon size={15} className="text-white" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium truncate" style={{ color: 'var(--text)' }}>
                    {m.name_th}
                  </span>
                  <span className="block text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    {m.name}
                  </span>
                </span>
                {isActive && <Check size={15} className="shrink-0" style={{ color: 'var(--color-primary)' }} />}
              </button>
            );
          })}

          <button
            role="menuitem"
            onClick={() => { setOpen(false); navigate('/modules'); }}
            className="w-full flex items-center gap-2 px-3 py-2.5 text-left border-t transition-colors hover:bg-[var(--bg-alt)]"
            style={{ borderColor: 'var(--border)' }}
          >
            <LayoutGrid size={15} style={{ color: 'var(--text-muted)' }} />
            <span className="text-sm" style={{ color: 'var(--text-muted)' }}>
              {th.modules.chooseTitle}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
