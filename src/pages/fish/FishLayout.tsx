import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Bell,
  Fish,
  Users,
  Settings,
  Shield,
  Menu,
  BookOpen,
  LogOut,
  ChevronDown,
  Dot,
  Scissors,
  Warehouse,
  Scale,
  Layers,
  Tag,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishNotifications, useFishRole } from '@/hooks/useFishQuery';
import { useFishWorkflow } from '@/hooks/useFishWorkflow';
import { cn } from '@/utils/format';
import { ROLE_LABELS } from '@/types/auth';
import { FISH_ROLE_LABELS, type FishRole } from '@/types/modules';
import { canSeeItem, type FishNavItem } from '@/config/fishWorkflow';
import { th } from '@/i18n/th';
import { ModuleSwitcher } from '@/components/layout/ModuleSwitcher';
import { focusRing } from '@/components/fish/fishUiShared';

// Focus ring for controls on the dark sidebar.
const sideFocus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70';

// ── Navigation ────────────────────────────────────────────────────────────────
//
// The workflow part of the menu is generated from src/config/fishWorkflow.ts:
// one collapsible group per step of the chain, in the order the work happens,
// each showing how many documents wait in it. Everything that is not a step of
// the workflow — the overview, notifications, master data and the manual —
// keeps its own section so it never hides between two steps.
//
// Role visibility still mirrors the route guards in App.tsx (SRS section 7);
// guards and RLS remain the real boundary, this is only the shape of the menu.

const ALL_ROLES: readonly FishRole[] =
  ['admin', 'purchase', 'ho_sales', 'sales', 'production', 'logistics', 'executive'];

const masterNav: FishNavItem[] = [
  { path: '/fish/master/species',   label: th.fish.species,   icon: Fish,     viewers: ['admin'] },
  { path: '/fish/master/customers', label: th.fish.customers, icon: Users,    viewers: ['sales', 'admin'] },
  { path: '/fish/master/processing', label: th.fish.processingMethods, icon: Scissors, viewers: ['admin'] },
  { path: '/fish/master/depots',    label: th.fish.depots,    icon: Warehouse, viewers: ['admin'] },
  // v56 (flow v2, R1) — master data the v2 flow reads; harmless under v1.
  { path: '/fish/master/weight-classes', label: th.fish.weightClasses, icon: Scale,  viewers: ['admin'] },
  { path: '/fish/master/cut-options',    label: th.fish.cutOptions,    icon: Layers, viewers: ['admin'] },
  { path: '/fish/master/labels',         label: th.fish.labelFormats,  icon: Tag,    viewers: ['admin'] },
  { path: '/fish/settings',         label: th.fish.settings,  icon: Settings, viewers: ['admin'] },
  { path: '/fish/audit',            label: 'Audit Log',       icon: Shield,   viewers: ['admin'] },
];

// ── Pieces ────────────────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-5 pt-5 pb-1.5 text-[11px] font-semibold text-white/60">
      {children}
    </p>
  );
}

function CountBadge({ n, tone }: { n: number | null; tone: 'mine' | 'other' }) {
  if (n === null || n <= 0) return null;
  return (
    <span
      className={cn(
        'shrink-0 text-[11px] rounded-full min-w-5 h-5 px-1.5 flex items-center justify-center font-medium',
        tone === 'mine' ? 'bg-amber-400 text-amber-950' : 'bg-white/15 text-white/70',
      )}
    >
      {n > 99 ? '99+' : n}
    </span>
  );
}

function NavRow({
  item,
  isActive,
  badge,
  indent,
}: {
  item: FishNavItem;
  isActive: boolean;
  badge?: React.ReactNode;
  indent?: boolean;
}) {
  const Icon = item.icon;
  return (
    <Link
      to={item.path}
      aria-current={isActive ? 'page' : undefined}
      className={cn(
        'relative flex items-center gap-3 mx-2 px-3 py-2 rounded-lg text-sm transition-colors duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70',
        indent && 'ml-6 mr-2',
        isActive
          ? 'bg-white/15 text-white font-medium before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-full before:bg-cyan-300'
          : 'text-white/70 hover:bg-white/5 hover:text-white',
      )}
    >
      <Icon size={indent ? 16 : 18} className="shrink-0" />
      <span className="truncate flex-1">{item.label}</span>
      {badge}
    </Link>
  );
}

// ── Layout ────────────────────────────────────────────────────────────────────

export function FishLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { profile, company, signOut } = useAuthStore();
  const fishRole = useFishRole();
  const { data: notifications } = useFishNotifications();
  const { stages } = useFishWorkflow();
  // Below lg the sidebar is a drawer, so a phone or tablet gets the full width.
  const [menuOpen, setMenuOpen] = useState(false);

  const asideRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Drawer (below lg): Esc closes, the page behind stops scrolling, focus
  // moves into the menu and back to the menu button on close.
  useEffect(() => {
    if (!menuOpen) return;
    const button = menuButtonRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    asideRef.current?.querySelector<HTMLElement>('a, button')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      button?.focus();
    };
  }, [menuOpen]);

  const unread = notifications?.filter(n => !n.read_at).length ?? 0;

  const isActive = (path: string) =>
    path === '/fish' ? location.pathname === '/fish' : location.pathname.startsWith(path);

  const stageOfPath = useMemo(() => {
    const hit = stages.find(s =>
      s.stage.items.some(i => location.pathname.startsWith(i.path)));
    return hit?.stage.key ?? null;
  }, [stages, location.pathname]);

  // A step opens when it is the user's own, when the page they are on belongs
  // to it, or when folding it would hide a single link; the rest stay folded
  // so the whole chain fits on one screen.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setOpen(prev => {
      const next = { ...prev };
      for (const s of stages) {
        if (next[s.stage.key] !== undefined) continue;
        const visible = s.stage.items.filter(i => canSeeItem(i, fishRole)).length;
        next[s.stage.key] = s.mine || visible <= 1;
      }
      if (stageOfPath) next[stageOfPath] = true;
      return next;
    });
    // `stages` is rebuilt on every count refresh; only its keys matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stages.length, stageOfPath, fishRole]);

  const master = masterNav.filter(i => canSeeItem(i, fishRole));

  return (
    <div className="app-shell flex overflow-hidden" style={{ backgroundColor: 'var(--bg)' }}>
      <a
        href="#fish-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-fish-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        {th.fish.ui.skipToContent}
      </a>

      {/* ── Sidebar ── */}
      {menuOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMenuOpen(false)} />}
      <aside
        ref={asideRef}
        className={cn(
          'w-64 shrink-0 flex flex-col overflow-y-auto fixed inset-y-0 left-0 z-40 lg:static lg:visible lg:translate-x-0 lg:transition-none motion-reduce:transition-none',
          // Opening shows it at once (so focus can move in) and slides it in
          // ease-out; closing slides out ease-in, then hides it.
          menuOpen
            ? 'translate-x-0 visible transition-transform duration-250 ease-out'
            : '-translate-x-full invisible transition-[transform,visibility] duration-200 ease-in',
        )}
        onClick={e => { if ((e.target as HTMLElement).closest('a')) setMenuOpen(false); }}
        style={{ backgroundColor: 'var(--fish-sidebar-bg)' }}
      >
        <div className="h-16 flex items-center gap-2.5 px-4 shrink-0 border-b border-white/10">
          <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--fish-accent)' }}>
            <Fish size={18} className="text-white" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{th.fish.moduleName}</p>
            <p className="text-[11px] text-white/50 truncate">{company?.name ?? th.fish.moduleName}</p>
          </div>
        </div>

        <nav className="flex-1 pb-3" aria-label={th.fish.moduleName}>

          {/* My work */}
          <SectionLabel>{th.fish.workflow.sectionMain}</SectionLabel>
          <NavRow
            item={{ path: '/fish', label: th.fish.workflow.overview, icon: LayoutDashboard, viewers: ALL_ROLES }}
            isActive={isActive('/fish')}
          />

          {/* Notifications — its own section, never mixed into a step */}
          <SectionLabel>{th.fish.workflow.sectionNotify}</SectionLabel>
          <NavRow
            item={{ path: '/fish/notifications', label: th.fish.workflow.sectionNotify, icon: Bell, viewers: ALL_ROLES }}
            isActive={isActive('/fish/notifications')}
            badge={<CountBadge n={unread} tone="mine" />}
          />

          {/* Workflow chain */}
          {stages.length > 0 && <SectionLabel>{th.fish.workflow.sectionFlow}</SectionLabel>}
          {stages.map(({ stage, pending, mine, queues }) => {
            const items = stage.items.filter(i => canSeeItem(i, fishRole));
            if (items.length === 0) return null;
            const expanded = open[stage.key] ?? mine;
            const Icon = stage.icon;
            const mineWaiting = queues.some(q => q.mine && (q.count ?? 0) > 0);

            return (
              <div key={stage.key}>
                <button
                  type="button"
                  onClick={() => setOpen(o => ({ ...o, [stage.key]: !expanded }))}
                  aria-expanded={expanded}
                  className={cn(
                    'w-full flex items-center gap-2 mx-2 px-3 py-2 rounded-lg text-sm transition-colors duration-150 ease-out',
                    mine ? 'text-white' : 'text-white/70',
                    'hover:bg-white/5',
                    sideFocus,
                  )}
                  style={{ width: 'calc(100% - 1rem)' }}
                >
                  <span
                    className={cn(
                      'shrink-0 w-5 h-5 rounded text-[11px] font-semibold flex items-center justify-center',
                      mine ? 'bg-fish-accent text-white' : 'bg-white/10 text-white/70',
                    )}
                  >
                    {stage.step}
                  </span>
                  <Icon size={15} className="shrink-0 opacity-70" />
                  <span className="truncate flex-1 text-left">{stage.label}</span>
                  <CountBadge n={pending} tone={mineWaiting ? 'mine' : 'other'} />
                  <ChevronDown
                    size={14}
                    className={cn('shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none', expanded ? '' : '-rotate-90')}
                  />
                </button>

                {expanded && items.map(item => (
                  <NavRow
                    key={item.path}
                    item={item}
                    isActive={isActive(item.path)}
                    indent
                    badge={(() => {
                      const q = queues.find(x => x.link === item.path && (x.count ?? 0) > 0);
                      return q ? <CountBadge n={q.count} tone={q.mine ? 'mine' : 'other'} /> : null;
                    })()}
                  />
                ))}
              </div>
            );
          })}

          {/* Master data */}
          {master.length > 0 && (
            <>
              <SectionLabel>{th.fish.workflow.sectionMaster}</SectionLabel>
              {master.map(item => (
                <NavRow key={item.path} item={item} isActive={isActive(item.path)} />
              ))}
            </>
          )}

          {/* Every role, and a user with no module role yet, may read the manual. */}
          <SectionLabel>{th.fish.workflow.sectionHelp}</SectionLabel>
          <NavRow
            item={{ path: '/fish/manual', label: th.fish.manual, icon: BookOpen, viewers: ALL_ROLES }}
            isActive={isActive('/fish/manual')}
          />
        </nav>

        <div className="px-4 py-3 pb-safe border-t border-white/10 shrink-0 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-white/70 truncate">
              {profile?.full_name ?? profile?.email ?? 'ผู้ใช้งาน'}
            </p>
            <p className="text-[11px] text-white/60 truncate">
              {fishRole
                ? FISH_ROLE_LABELS[fishRole]
                : profile?.role
                  ? ROLE_LABELS[profile.role]
                  : th.common.notSet}
            </p>
          </div>
          <button
            onClick={signOut}
            className={cn('shrink-0 p-2 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors duration-150 ease-out', sideFocus)}
            title={th.fish.signOut}
            aria-label={th.fish.signOut}
          >
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      {/* ── Content ── */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <header
          className="h-16 flex items-center justify-between px-4 lg:px-6 border-b shrink-0 gap-3"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              ref={menuButtonRef}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(true)}
              className={cn('p-2 -ml-2 rounded-lg hover:bg-[var(--bg-alt)] lg:hidden', focusRing)}
              style={{ color: 'var(--text)' }}
              aria-label={th.fish.menu}
            >
              <Menu size={22} />
            </button>
            <ModuleSwitcher />
            {stageOfPath && (
              <span
                className="hidden md:flex items-center gap-1 text-xs"
                style={{ color: 'var(--text-muted)' }}
              >
                <Dot size={16} className="-mx-1" />
                {(() => {
                  const s = stages.find(x => x.stage.key === stageOfPath)!.stage;
                  return `${th.fish.workflow.stepPrefix(s.step)} · ${s.label}`;
                })()}
              </span>
            )}
          </div>
          <Link
            to="/fish/notifications"
            className={cn('relative p-2 rounded-lg transition-colors duration-150 ease-out hover:bg-[var(--bg-alt)]', focusRing)}
            style={{ color: 'var(--text-muted)' }}
            title={th.fish.workflow.sectionNotify}
            aria-label={th.fish.ui.notificationsLabel(unread)}
          >
            <Bell size={20} aria-hidden />
            {unread > 0 && (
              <span aria-hidden className="absolute -top-0.5 -right-0.5 bg-fish-danger text-white text-[10px] rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Link>
        </header>

        <main
          id="fish-main"
          tabIndex={-1}
          className="flex-1 overflow-y-auto p-4 lg:p-6 focus:outline-none"
          style={{ backgroundColor: 'var(--bg-alt)' }}
        >
          {/* Caps line length on very wide screens; tables still get 1536 px. */}
          <div className="mx-auto w-full max-w-screen-2xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
