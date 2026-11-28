// ── Module platform types ────────────────────────────────────────────────────
//
// A "module" is a sub-system of the platform (Smart Inventory, Fish MRP, ...).
// The database owns who may open which module (migration_v12):
//
//   company_modules    tier 1 — super_admin grants a module to a company
//   role_modules       tier 2 — company admin opens it to a platform role
//   user_module_roles  the role a user holds INSIDE the module
//
// Both grant tables are explicit opt-in: no row means no access.

import {
  Package,
  Fish,
  LayoutDashboard,
  Boxes,
  Truck,
  Factory,
  ShoppingCart,
  Users,
  type LucideIcon,
} from 'lucide-react';

export type ModuleKey = 'inventory' | 'fish_mrp';

// ── Data models (mirror the v12 tables) ──────────────────────────────────────

export interface ModuleDef {
  id:          string;
  key:         ModuleKey;
  name:        string;
  name_th:     string;
  description: string | null;
  /** lucide-react icon name; look up in MODULE_ICONS */
  icon:        string | null;
  /** accent colour (hex) for the launcher card */
  color:       string | null;
  /** route prefix, e.g. '/' or '/fish' */
  base_path:   string;
  sort_order:  number;
  is_active:   boolean;
  created_at:  string;
  updated_at:  string;
}

export interface CompanyModule {
  id:         string;
  company_id: string;
  module_key: ModuleKey;
  is_enabled: boolean;
  updated_at: string;
}

export interface RoleModule {
  id:         string;
  company_id: string;
  role:       'admin' | 'executive' | 'supervisor' | 'staff';
  module_key: ModuleKey;
  is_enabled: boolean;
  updated_at: string;
}

export interface UserModuleRole {
  id:          string;
  company_id:  string;
  user_id:     string;
  module_key:  ModuleKey;
  module_role: string;
  created_at:  string;
  updated_at:  string;
}

// ── Icon registry ─────────────────────────────────────────────────────────────
// modules.icon holds a name, not a component, so the catalog stays data. Only
// the icons listed here can be referenced; unknown names fall back to Boxes.

export const MODULE_ICONS: Record<string, LucideIcon> = {
  Package,
  Fish,
  LayoutDashboard,
  Boxes,
  Truck,
  Factory,
  ShoppingCart,
  Users,
};

/** Icon used when modules.icon is empty or names something unknown. */
export const FALLBACK_MODULE_ICON: LucideIcon = Boxes;

// Components index MODULE_ICONS directly —
// `MODULE_ICONS[m.icon ?? ''] ?? FALLBACK_MODULE_ICON` — rather than going
// through a helper: a function call returning a component trips react-hooks'
// "component created during render" rule, even when it only ever hands back a
// module-level component.

// ── Per-module role vocabulary ───────────────────────────────────────────────
// Must stay in sync with public.module_role_vocabulary() in migration_v12.sql.
// Smart Inventory has no module roles: it uses the platform role plus the
// permission keys from migration_v9.

/** Fish MRP roles — SRS "app_role" (SRS_Fish_MRP.md section 1.4) */
export const FISH_ROLES = [
  'admin',
  'purchase',
  'ho_sales',
  'sales',
  'production',
  'logistics',
  'executive',
] as const;

export type FishRole = typeof FISH_ROLES[number];

export const FISH_ROLE_LABELS: Record<FishRole, string> = {
  admin:      'ผู้ดูแลระบบ',
  purchase:   'ฝ่ายจัดซื้อ',
  ho_sales:   'HO Sales',
  sales:      'ฝ่ายขาย',
  production: 'ฝ่ายผลิต',
  logistics:  'ฝ่ายขนส่ง',
  executive:  'ผู้บริหาร',
};

export const MODULE_ROLE_VOCABULARY: Record<ModuleKey, readonly string[]> = {
  inventory: [],
  fish_mrp:  FISH_ROLES,
};

export const MODULE_ROLE_LABELS: Record<ModuleKey, Record<string, string>> = {
  inventory: {},
  fish_mrp:  FISH_ROLE_LABELS,
};

/** Roles that may see cost figures inside Fish MRP (SRS 3.1, A-05). */
export const FISH_COST_ROLES: readonly FishRole[] = [
  'purchase',
  'ho_sales',
  'executive',
  'admin',
];

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Which module a path belongs to. Longest base_path wins, so '/fish/lots'
 * resolves to fish_mrp rather than to inventory's '/'.
 */
export function moduleForPath(
  pathname: string,
  modules: ModuleDef[],
): ModuleDef | null {
  const matches = modules
    .filter(m => m.base_path === '/'
      ? true
      : pathname === m.base_path || pathname.startsWith(m.base_path + '/'))
    .sort((a, b) => b.base_path.length - a.base_path.length);
  return matches[0] ?? null;
}
