import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Bell,
  Fish,
  Users,
  Settings,
  Shield,
  Boxes,
  Tag,
  Handshake,
  ClipboardList,
  Factory,
  Truck,
  BarChart2,
  Lock,
  Store,
  Menu,
  BookOpen,
  LogOut,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useFishNotifications, useFishRole } from '@/hooks/useFishQuery';
import { cn } from '@/utils/format';
import { ROLE_LABELS } from '@/types/auth';
import { FISH_ROLE_LABELS, type FishRole } from '@/types/modules';
import { th } from '@/i18n/th';
import { ModuleSwitcher } from '@/components/layout/ModuleSwitcher';

// ── Navigation ────────────────────────────────────────────────────────────────
// `roles` lists the Fish MRP roles that may see the item (SRS section 7).
// `phase` marks items whose pages arrive in a later phase — they render as
// disabled so the module shows its real shape without pretending to work.

type FishNav = {
  path:   string;
  label:  string;
  icon:   React.ElementType;
  roles:  readonly FishRole[] | 'all';
  phase?: string;
};

const ALL_ROLES = 'all' as const;

const fishNav: FishNav[] = [
  { path: '/fish',                    label: 'ภาพรวม',            icon: LayoutDashboard, roles: ALL_ROLES },
  { path: '/fish/notifications',      label: 'การแจ้งเตือน',      icon: Bell,            roles: ALL_ROLES },

  { path: '/fish/lots',               label: th.fish.lots.title,  icon: Boxes,       roles: ['purchase', 'ho_sales', 'executive', 'admin'] },
  { path: '/fish/pool',               label: th.fish.pool.title,  icon: Fish,        roles: ['purchase', 'ho_sales', 'production', 'executive', 'admin'] },

  { path: '/fish/pricing',            label: th.fish.pricing.title,  icon: Tag,      roles: ['purchase', 'ho_sales', 'executive', 'admin'] },
  { path: '/fish/sellable',           label: th.fish.sellable.title, icon: Store,    roles: ['purchase', 'ho_sales', 'sales', 'executive', 'admin'] },

  { path: '/fish/demands',            label: th.fish.demands.title,     icon: ClipboardList, roles: ['sales', 'ho_sales', 'purchase', 'executive', 'admin'] },
  { path: '/fish/allocations',        label: th.fish.allocations.title, icon: Handshake,     roles: ['sales', 'ho_sales', 'purchase', 'executive', 'admin'] },

  { path: '/fish/orders',             label: th.fish.orders.title, icon: ClipboardList, roles: ['sales', 'ho_sales', 'executive', 'admin'] },

  { path: '/fish/production',         label: th.fish.production.title, icon: Factory, roles: ['production', 'ho_sales', 'executive', 'admin'] },

  { path: '/fish/deliveries',         label: th.fish.deliveries.title, icon: Truck,   roles: ['logistics', 'ho_sales', 'executive', 'admin', 'sales'] },

  { path: '/fish/dashboard',          label: th.fish.dashboard.title,  icon: BarChart2, roles: ['executive', 'ho_sales', 'admin'] },
];

const fishAdminNav: FishNav[] = [
  { path: '/fish/master/species',   label: th.fish.species,   icon: Fish,     roles: ['admin'] },
  { path: '/fish/master/customers', label: th.fish.customers, icon: Users,    roles: ['sales', 'admin'] },
  { path: '/fish/settings',         label: th.fish.settings,  icon: Settings, roles: ['admin'] },
  { path: '/fish/audit',            label: 'Audit Log',       icon: Shield,   roles: ['admin'] },
];

function visibleTo(item: FishNav, role: FishRole | null): boolean {
  if (!role) return false;
  if (item.roles === ALL_ROLES) return true;
  return item.roles.includes(role);
}

// ── Nav item ──────────────────────────────────────────────────────────────────

function FishNavLink({
  item,
  isActive,
  badgeCount,
}: {
  item: FishNav;
  isActive: boolean;
  badgeCount?: number;
}) {
  const Icon = item.icon;
  const cls = cn(
    'flex items-center gap-3 mx-2 px-3 py-2.5 rounded-lg text-sm transition-colors',
    item.phase
      ? 'text-white/35 cursor-not-allowed'
      : isActive
        ? 'bg-white/15 text-white font-medium'
        : 'text-white/70 hover:bg-white/5 hover:text-white'
  );

  const inner = (
    <>
      <Icon size={18} className="shrink-0" />
      <span className="truncate flex-1">{item.label}</span>
      {item.phase && (
        <span className="shrink-0 flex items-center gap-1 text-[10px] font-medium">
          <Lock size={10} />
          {item.phase}
        </span>
      )}
      {!item.phase && badgeCount !== undefined && badgeCount > 0 && (
        <span className="bg-red-500 text-white text-xs rounded-full min-w-5 h-5 px-1 flex items-center justify-center shrink-0">
          {badgeCount > 99 ? '99+' : badgeCount}
        </span>
      )}
    </>
  );

  if (item.phase) {
    return (
      <div className={cls} title={`พร้อมใช้งานในเฟส ${item.phase}`} aria-disabled>
        {inner}
      </div>
    );
  }
  return <Link to={item.path} className={cls}>{inner}</Link>;
}

// ── Layout ────────────────────────────────────────────────────────────────────

export function FishLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { profile, company, signOut } = useAuthStore();
  const fishRole = useFishRole();
  const { data: notifications } = useFishNotifications();
  // Below lg the sidebar is a drawer, so a phone or tablet gets the full width.
  const [menuOpen, setMenuOpen] = useState(false);

  const unread = notifications?.filter(n => !n.read_at).length ?? 0;

  const main  = fishNav.filter(i => visibleTo(i, fishRole));
  const admin = fishAdminNav.filter(i => visibleTo(i, fishRole));

  const isActive = (path: string) =>
    path === '/fish' ? location.pathname === '/fish' : location.pathname.startsWith(path);

  return (
    <div className="flex h-screen overflow-hidden" style={{ backgroundColor: 'var(--bg)' }}>

      {/* ── Sidebar ── */}
      {menuOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setMenuOpen(false)} />}
      <aside
        className={cn(
          'w-64 shrink-0 flex flex-col overflow-y-auto fixed inset-y-0 left-0 z-40 transition-transform lg:static lg:visible lg:translate-x-0',
          menuOpen ? 'translate-x-0' : '-translate-x-full invisible',
        )}
        onClick={e => { if ((e.target as HTMLElement).closest('a')) setMenuOpen(false); }}
        style={{ backgroundColor: '#0e3a4a' }}
      >
        <div className="h-16 flex items-center gap-2.5 px-4 shrink-0 border-b border-white/10">
          <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: '#0891b2' }}>
            <Fish size={18} className="text-white" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{th.fish.moduleName}</p>
            <p className="text-[11px] text-white/50 truncate">{company?.name ?? th.fish.moduleName}</p>
          </div>
        </div>

        <nav className="flex-1 py-3">
          {main.map(item => (
            <FishNavLink
              key={item.path}
              item={item}
              isActive={isActive(item.path)}
              badgeCount={item.path === '/fish/notifications' ? unread : undefined}
            />
          ))}

          {admin.length > 0 && (
            <>
              <div className="mx-4 my-3 h-px bg-white/10" />
              <p className="px-5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/40">
                ข้อมูลหลัก
              </p>
              {admin.map(item => (
                <FishNavLink key={item.path} item={item} isActive={isActive(item.path)} />
              ))}
            </>
          )}
          {/* Every role, and a user with no module role yet, may read the manual. */}
          <div className="mx-4 my-3 h-px bg-white/10" />
          <FishNavLink
            item={{ path: '/fish/manual', label: th.fish.manual, icon: BookOpen, roles: ALL_ROLES }}
            isActive={isActive('/fish/manual')}
          />
        </nav>

        <div className="px-4 py-3 border-t border-white/10 shrink-0 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-white/70 truncate">
              {profile?.full_name ?? profile?.email ?? 'ผู้ใช้งาน'}
            </p>
            <p className="text-[11px] text-white/40 truncate">
              {fishRole
                ? FISH_ROLE_LABELS[fishRole]
                : profile?.role
                  ? ROLE_LABELS[profile.role]
                  : th.common.notSet}
            </p>
          </div>
          <button
            onClick={signOut}
            className="shrink-0 p-2 rounded-lg text-white/70 hover:text-white hover:bg-white/10 transition-colors"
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
              onClick={() => setMenuOpen(true)}
              className="p-2 -ml-2 rounded-lg hover:bg-[var(--bg-alt)] lg:hidden"
              style={{ color: 'var(--text)' }}
              aria-label={th.fish.menu}
            >
              <Menu size={22} />
            </button>
            <ModuleSwitcher />
          </div>
          <Link
            to="/fish/notifications"
            className="relative p-2 rounded-lg transition-colors hover:bg-[var(--bg-alt)]"
            style={{ color: 'var(--text-muted)' }}
            title="การแจ้งเตือน"
          >
            <Bell size={20} />
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[10px] rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Link>
        </header>

        <main className="flex-1 overflow-y-auto p-4 lg:p-6" style={{ backgroundColor: 'var(--bg-alt)' }}>
          {children}
        </main>
      </div>
    </div>
  );
}
