import { useLocation, Link } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  ArrowLeftRight,
  AlertTriangle,
  DollarSign,
  BarChart2,
  Upload,
  Settings,
  ChevronLeft,
  ChevronRight,
  X,
  Building2,
  Users,
  ShieldCheck,
  Shield,
  UserCog,
  ExternalLink,
  Info,
  BookOpen,
  Download,
  Layers,
  Sparkles,
  MessageSquare,
  LayoutGrid,
} from 'lucide-react';
import { useAppStore } from '@/stores/appStore';
import { useAuthStore } from '@/stores/authStore';
import { useStockAlerts } from '@/hooks/useSupabaseQuery';
import { cn } from '@/utils/format';
import type { PermissionKey } from '@/types/auth';
import { PERMISSIONS } from '@/types/auth';

// ── Types ────────────────────────────────────────────────────────────────────

type NavItem = {
  path: string;
  label: string;
  icon: React.ElementType;
  permission?: PermissionKey;
  badge?: 'critical';
  external?: boolean;  // link to /superadmin/* (different layout)
  download?: boolean;  // render as <a> for static-file download
};

type MenuEntry = { type: 'divider' } | NavItem;

// ── Main app menu (filterd by permission) ─────────────────────────────────────

const mainMenu: MenuEntry[] = [
  { path: '/',          label: 'Dashboard',          icon: LayoutDashboard, permission: PERMISSIONS.MENU_DASHBOARD },
  { path: '/stock',     label: 'Stock On-Hand',      icon: Package,         permission: PERMISSIONS.MENU_STOCK },
  { path: '/movement',  label: 'Movement History',   icon: ArrowLeftRight,  permission: PERMISSIONS.MENU_MOVEMENT },
  { path: '/alerts',    label: 'Low Stock Alerts',   icon: AlertTriangle,   permission: PERMISSIONS.MENU_ALERTS,   badge: 'critical' },
  { path: '/valuation', label: 'Cost & Valuation',   icon: DollarSign,      permission: PERMISSIONS.MENU_VALUATION },
  { path: '/reports',   label: 'Management Reports', icon: BarChart2,       permission: PERMISSIONS.MENU_REPORTS },
  { path: '/lots',      label: 'Lot Inventory',      icon: Layers,          permission: PERMISSIONS.MENU_LOTS },
  { path: '/smart-report', label: 'Smart Report (AI)', icon: Sparkles,     permission: PERMISSIONS.MENU_SMART_REPORT },
  { path: '/ask-me',       label: 'Ask Me (AI)',      icon: MessageSquare, permission: PERMISSIONS.MENU_ASK_ME },
  { type: 'divider' },
  { path: '/admin/import',   label: 'Data Import', icon: Upload,    permission: PERMISSIONS.MENU_IMPORT },
  { path: '/admin/settings', label: 'Settings',    icon: Settings,  permission: PERMISSIONS.MENU_SETTINGS },
  { path: '/admin/audit',    label: 'Audit Log',   icon: Shield,    permission: PERMISSIONS.MENU_AUDIT },
  { path: '/admin/vv-guide', label: 'คู่มือ VV Matrix', icon: Info,      permission: PERMISSIONS.MENU_SETTINGS },
  { type: 'divider' },
  { path: '/manual', label: 'คู่มือการใช้งาน', icon: BookOpen },
  { path: '/SmartInventory_User_Manual_NSL.docx',     label: 'คู่มือฉบับเต็ม (Word)', icon: BookOpen, download: true },
  { path: '/VV_Matrix_Calculation_Explained.docx',     label: 'อธิบาย VV Matrix', icon: BookOpen, download: true },
];

// ── User management items per role ───────────────────────────────────────────

const adminUserMenu: NavItem[] = [
  { path: '/admin/users',       label: 'ผู้ใช้งาน',        icon: Users },
  { path: '/admin/permissions', label: 'สิทธิ์การเข้าถึง', icon: ShieldCheck },
  { path: '/admin/modules',     label: 'สิทธิ์เข้าถึงโมดูล', icon: LayoutGrid },
];

const superAdminUserMenu: NavItem[] = [
  { path: '/superadmin/users',     label: 'ผู้ใช้ทั้งระบบ',  icon: Users,      external: true },
  { path: '/superadmin/companies', label: 'บริษัท',           icon: Building2,  external: true },
  { path: '/superadmin/modules',   label: 'สิทธิ์โมดูลต่อบริษัท', icon: LayoutGrid, external: true },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function NavLink({
  item,
  isActive,
  sidebarOpen,
  badgeCount,
}: {
  item: NavItem;
  isActive: boolean;
  sidebarOpen: boolean;
  badgeCount?: number;
}) {
  const Icon = item.icon;
  const showBadge = badgeCount !== undefined && badgeCount > 0;

  const cls = cn(
    'flex items-center gap-3 mx-2 px-3 py-2.5 rounded-lg text-sm transition-colors relative',
    isActive
      ? 'bg-white/15 text-white font-medium'
      : 'text-white/70 hover:bg-white/5 hover:text-white'
  );

  const inner = (
    <>
      <Icon size={18} className="shrink-0" />
      {sidebarOpen && (
        <>
          <span className="truncate flex-1">{item.label}</span>
          {item.download && (
            <Download size={12} className="shrink-0 opacity-40" />
          )}
          {item.external && !isActive && !item.download && (
            <ExternalLink size={12} className="shrink-0 opacity-40" />
          )}
          {showBadge && (
            <span className="ml-auto bg-red-500 text-white text-xs rounded-full w-5 h-5 flex items-center justify-center shrink-0">
              {badgeCount}
            </span>
          )}
        </>
      )}
      {!sidebarOpen && showBadge && (
        <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full w-4 h-4 flex items-center justify-center">
          {badgeCount}
        </span>
      )}
    </>
  );

  if (item.download) {
    return (
      <a href={item.path} download className={cls} title={item.label}>
        {inner}
      </a>
    );
  }
  return (
    <Link to={item.path} className={cls}>
      {inner}
    </Link>
  );
}

// ── Sidebar ───────────────────────────────────────────────────────────────────

export function Sidebar({
  navOpen = false,
  onClose,
}: {
  /** Drawer state below `lg`; ignored once the sidebar is docked. */
  navOpen?: boolean;
  onClose?: () => void;
} = {}) {
  const location  = useLocation();
  const { sidebarOpen, toggleSidebar } = useAppStore();
  const { profile, company, hasPermission } = useAuthStore();
  const { data: alerts }  = useStockAlerts();

  const criticalCount  = alerts?.filter(a => a.status === 'critical').length ?? 0;

  const role         = profile?.role;
  const isSuperAdmin = role === 'super_admin';
  const isAdmin      = role === 'admin';
  const showUserMgmt = isSuperAdmin || isAdmin;

  // Filter main menu by permissions and clean up orphan dividers
  const visibleMain = mainMenu.filter(item => {
    if ('type' in item) return true;
    return item.permission ? hasPermission(item.permission) : true;
  });

  const cleanMain = visibleMain.reduce<MenuEntry[]>((acc, item) => {
    if ('type' in item && item.type === 'divider') {
      const prev = acc[acc.length - 1];
      if (!prev || ('type' in prev)) return acc;
    }
    acc.push(item);
    return acc;
  }, []);
  while (cleanMain.length && 'type' in cleanMain[cleanMain.length - 1]) cleanMain.pop();

  // Company logo letter
  const companyName    = company?.name ?? (isSuperAdmin ? 'Platform' : 'NSL-IIP');
  const companyInitial = companyName.charAt(0).toUpperCase();

  const userMenuItems = isSuperAdmin ? superAdminUserMenu : adminUserMenu;

  const isActivePath = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  // Below `lg` the drawer always shows the full menu, whatever the docked
  // width is — a collapsed icon rail on a phone would be unreadable.
  const expanded = navOpen || sidebarOpen;

  return (
    <>
      {navOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 lg:hidden"
          onClick={onClose}
          aria-hidden
        />
      )}
      <aside
        className={cn(
          'fixed left-0 top-0 app-shell z-40 flex flex-col transition-transform duration-300 lg:transition-all lg:translate-x-0 lg:visible',
          // `invisible` keeps the closed drawer out of the tab order and out of
          // a screen reader's reach, which `-translate-x-full` alone does not.
          navOpen ? 'translate-x-0 w-64' : '-translate-x-full invisible',
          sidebarOpen ? 'lg:w-64' : 'lg:w-16',
          !navOpen && (sidebarOpen ? 'w-64' : 'w-16'),
        )}
        style={{ backgroundColor: 'var(--sidebar-bg)' }}
        onClick={e => { if ((e.target as HTMLElement).closest('a')) onClose?.(); }}
      >
      {/* ── Logo ── */}
      <div className="flex items-center h-16 px-4 border-b border-white/10 shrink-0">
        {expanded ? (
          <div className="flex items-center gap-3 min-w-0">
            <div className={cn(
              'w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white text-sm shrink-0',
              isSuperAdmin ? 'bg-purple-500' : 'bg-white/10'
            )}>
              {companyInitial}
            </div>
            <div className="min-w-0">
              <div className="font-bold text-white text-sm truncate leading-tight">{companyName}</div>
              <div className="text-xs text-white/40 leading-tight">Inventory Intelligence</div>
            </div>
          </div>
        ) : (
          <div className={cn(
            'w-8 h-8 rounded-lg flex items-center justify-center font-bold text-white text-sm mx-auto',
            isSuperAdmin ? 'bg-purple-500' : 'bg-white/10'
          )}>
            {companyInitial}
          </div>
        )}
      </div>

      {/* ── Navigation ── */}
      <nav className="flex-1 py-3 overflow-y-auto flex flex-col gap-0.5">

        {/* Main menu */}
        {cleanMain.map((item, idx) => {
          if ('type' in item) {
            return <div key={`d-${idx}`} className="my-1.5 mx-4 border-t border-white/10" />;
          }
          const badgeCount =
            item.badge === 'critical' ? criticalCount : undefined;

          return (
            <NavLink
              key={item.path}
              item={item}
              isActive={isActivePath(item.path)}
              sidebarOpen={expanded}
              badgeCount={badgeCount}
            />
          );
        })}

        {/* ── User Management section (admin / super_admin only) ── */}
        {showUserMgmt && (
          <>
            {/* Section divider + label */}
            <div className="mt-2 mb-1 mx-2">
              {expanded ? (
                <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg"
                  style={{ backgroundColor: 'rgba(255,255,255,0.05)' }}>
                  <UserCog size={13} className="text-white/40 shrink-0" />
                  <span className="text-[10px] font-semibold uppercase tracking-widest text-white/40 truncate">
                    จัดการผู้ใช้งาน
                  </span>
                </div>
              ) : (
                <div className="border-t border-white/10 mx-2" />
              )}
            </div>

            {/* User management links */}
            {userMenuItems.map(item => (
              <NavLink
                key={item.path}
                item={item}
                isActive={isActivePath(item.path)}
                sidebarOpen={expanded}
              />
            ))}

            {/* Super Admin Console button (super_admin only) */}
            {isSuperAdmin && (
              <Link
                to="/superadmin"
                className={cn(
                  'flex items-center gap-3 mx-2 mt-1 px-3 py-2.5 rounded-lg text-sm transition-colors border border-white/10',
                  location.pathname === '/superadmin'
                    ? 'bg-purple-500/30 border-purple-500/40 text-purple-200 font-medium'
                    : 'text-purple-300/70 hover:bg-purple-500/15 hover:border-purple-500/30 hover:text-purple-200'
                )}
              >
                <Shield size={18} className="shrink-0" />
                {expanded && (
                  <>
                    <span className="flex-1 truncate">Super Admin Console</span>
                    <ExternalLink size={12} className="shrink-0 opacity-50" />
                  </>
                )}
              </Link>
            )}
          </>
        )}
      </nav>

      {/* ── Collapse toggle (docked sidebar only) ── */}
      <button
        onClick={toggleSidebar}
        className="hidden lg:flex items-center justify-center h-12 border-t border-white/10 text-white/40 hover:text-white hover:bg-white/5 transition-colors shrink-0"
        aria-label={sidebarOpen ? 'ย่อเมนู' : 'ขยายเมนู'}
      >
        {sidebarOpen ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
      </button>

      {/* ── Close drawer (below lg) ── */}
      <button
        onClick={onClose}
        className="lg:hidden flex items-center justify-center gap-2 h-12 border-t border-white/10 text-white/60 hover:text-white hover:bg-white/5 transition-colors shrink-0 text-sm pb-safe"
      >
        <X size={18} /> ปิดเมนู
      </button>
      </aside>
    </>
  );
}
