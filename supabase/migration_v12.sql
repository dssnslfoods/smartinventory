-- ============================================================
-- NSL-IIP Migration v12: Module Platform
-- Multi-module shell: module catalog, 2-tier module access,
-- per-module roles, and a post-login module launcher.
-- ============================================================
--
-- Concepts
--   modules            global catalog of sub-systems (super_admin owns it)
--   company_modules    tier 1 — super_admin grants a module to a company
--   role_modules       tier 2 — company admin lets a platform role open a module
--   user_module_roles  the role a user holds INSIDE a module (e.g. Fish MRP
--                      `purchase` / `ho_sales` / `sales` / ...). Independent of
--                      the platform role in user_profiles.role.
--
-- Access rule (see fn can_access_module):
--   super_admin                  -> any active module
--   admin / executive /          -> module active
--   supervisor / staff              AND company_modules.is_enabled
--                                   AND role_modules.is_enabled
--
-- Both grant tables are EXPLICIT OPT-IN: a missing row means "no access".
-- This differs from company_features (v9), where a missing row means enabled.
-- Rationale: adding a new sub-system to the catalog must not silently expose
-- it to every existing tenant.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 0. Shared trigger helper (already defined in v9; kept for standalone runs) ─

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ── 1. Module catalog ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS modules (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key         TEXT UNIQUE NOT NULL,          -- stable code used by the frontend registry
  name        TEXT NOT NULL,                 -- English name
  name_th     TEXT NOT NULL,                 -- Thai name shown on the launcher
  description TEXT,
  icon        TEXT,                          -- lucide-react icon name
  color       TEXT,                          -- accent colour (hex) for the launcher card
  base_path   TEXT NOT NULL,                 -- route prefix, e.g. '/' or '/fish'
  sort_order  INT  NOT NULL DEFAULT 100,
  is_active   BOOLEAN NOT NULL DEFAULT true, -- false = not launched yet, hidden everywhere
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS modules_updated_at ON modules;
CREATE TRIGGER modules_updated_at
  BEFORE UPDATE ON modules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── 2. Tier 1 — module granted to a company (super_admin) ─────────────────────

CREATE TABLE IF NOT EXISTS company_modules (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  module_key  TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE ON UPDATE CASCADE,
  is_enabled  BOOLEAN NOT NULL DEFAULT true,
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, module_key)
);

CREATE INDEX IF NOT EXISTS company_modules_company_idx ON company_modules(company_id);

-- ── 3. Tier 2 — module opened to a platform role inside a company (admin) ─────

CREATE TABLE IF NOT EXISTS role_modules (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role        TEXT NOT NULL
                CHECK (role IN ('admin', 'executive', 'supervisor', 'staff')),
  module_key  TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE ON UPDATE CASCADE,
  is_enabled  BOOLEAN NOT NULL DEFAULT false,
  updated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, role, module_key)
);

CREATE INDEX IF NOT EXISTS role_modules_company_idx ON role_modules(company_id, module_key);

-- ── 4. Role a user holds inside a module ──────────────────────────────────────
-- Fish MRP needs purchase / ho_sales / sales / production / logistics, which do
-- not exist on the platform. Keeping them here avoids widening
-- user_profiles.role and lets one user hold a different role per module.
-- Allowed values per module are validated by fn_set_module_role, not a CHECK,
-- so a new module can bring its own role vocabulary without a schema change.

CREATE TABLE IF NOT EXISTS user_module_roles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  module_key  TEXT NOT NULL REFERENCES modules(key) ON DELETE CASCADE ON UPDATE CASCADE,
  module_role TEXT NOT NULL,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, module_key)
);

CREATE INDEX IF NOT EXISTS user_module_roles_user_idx    ON user_module_roles(user_id);
CREATE INDEX IF NOT EXISTS user_module_roles_company_idx ON user_module_roles(company_id, module_key);

DROP TRIGGER IF EXISTS user_module_roles_updated_at ON user_module_roles;
CREATE TRIGGER user_module_roles_updated_at
  BEFORE UPDATE ON user_module_roles
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ── 5. Access helpers ─────────────────────────────────────────────────────────

-- TRUE when the current user may open the module at all.
CREATE OR REPLACE FUNCTION public.can_access_module(p_module_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM user_profiles up
    JOIN modules m ON m.key = p_module_key AND m.is_active
    WHERE up.id = auth.uid()
      AND up.is_active
      AND (
        up.role = 'super_admin'
        OR (
          up.company_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM company_modules cm
            WHERE cm.company_id = up.company_id
              AND cm.module_key = p_module_key
              AND cm.is_enabled
          )
          AND EXISTS (
            SELECT 1 FROM role_modules rm
            WHERE rm.company_id = up.company_id
              AND rm.module_key = p_module_key
              AND rm.role       = up.role
              AND rm.is_enabled
          )
        )
      )
  );
$$;

-- The role the current user holds inside a module.
-- Platform super_admin and admin fall back to the module's own 'admin' role so
-- they are never locked out of a module their company has been granted.
CREATE OR REPLACE FUNCTION public.get_my_module_role(p_module_key TEXT)
RETURNS TEXT
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT umr.module_role
       FROM user_module_roles umr
      WHERE umr.user_id = auth.uid()
        AND umr.module_key = p_module_key),
    (SELECT CASE WHEN up.role IN ('super_admin', 'admin') THEN 'admin' END
       FROM user_profiles up
      WHERE up.id = auth.uid() AND up.is_active)
  );
$$;

-- Role vocabulary per module. Kept in one place so fn_set_module_role and the
-- admin UI agree. Extend this when a new module brings its own roles.
CREATE OR REPLACE FUNCTION public.module_role_vocabulary(p_module_key TEXT)
RETURNS TEXT[]
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_module_key
    WHEN 'fish_mrp' THEN
      ARRAY['admin', 'purchase', 'ho_sales', 'sales', 'production', 'logistics', 'executive']
    ELSE
      ARRAY[]::TEXT[]   -- inventory uses the platform role + permission keys from v9
  END;
$$;

-- Assign (or clear) a user's role inside a module. Callable by super_admin, or
-- by an admin acting on a user of their own company. Validates the role against
-- the module's vocabulary so a typo cannot create an unreachable role.
CREATE OR REPLACE FUNCTION public.fn_set_module_role(
  p_user_id     UUID,
  p_module_key  TEXT,
  p_module_role TEXT        -- NULL clears the assignment
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role     TEXT;
  v_caller_company  UUID;
  v_target_company  UUID;
  v_allowed         TEXT[];
BEGIN
  SELECT role, company_id INTO v_caller_role, v_caller_company
  FROM user_profiles WHERE id = auth.uid() AND is_active;

  IF v_caller_role IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  SELECT company_id INTO v_target_company
  FROM user_profiles WHERE id = p_user_id;

  IF v_target_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF v_caller_role <> 'super_admin'
     AND NOT (v_caller_role = 'admin' AND v_caller_company = v_target_company) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM modules WHERE key = p_module_key) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF p_module_role IS NULL THEN
    DELETE FROM user_module_roles
    WHERE user_id = p_user_id AND module_key = p_module_key;
    RETURN;
  END IF;

  v_allowed := public.module_role_vocabulary(p_module_key);
  IF NOT (p_module_role = ANY (v_allowed)) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  INSERT INTO user_module_roles (company_id, user_id, module_key, module_role, assigned_by)
  VALUES (v_target_company, p_user_id, p_module_key, p_module_role, auth.uid())
  ON CONFLICT (user_id, module_key)
  DO UPDATE SET module_role = EXCLUDED.module_role,
                assigned_by = EXCLUDED.assigned_by,
                updated_at  = NOW();
END;
$$;

-- ── 6. Seed the catalog ───────────────────────────────────────────────────────

INSERT INTO modules (key, name, name_th, description, icon, color, base_path, sort_order) VALUES
  ('inventory', 'Smart Inventory', 'สมาร์ทอินเวนทอรี',
   'สต๊อก คงเหลือ ต้นทุน รายงาน และผู้ช่วย AI', 'Package',  '#2563eb', '/',     10),
  ('fish_mrp',  'SmartFishFlow',   'SmartFishFlow',  -- renamed in v26
   'ปลาประมูล ต้นทุน Lot จัดสรรสิทธิ ใบสั่งขาย ผลิต และขนส่ง', 'Fish', '#0891b2', '/fish', 20)
ON CONFLICT (key) DO UPDATE SET
  name        = EXCLUDED.name,
  name_th     = EXCLUDED.name_th,
  description = EXCLUDED.description,
  icon        = EXCLUDED.icon,
  color       = EXCLUDED.color,
  base_path   = EXCLUDED.base_path,
  sort_order  = EXCLUDED.sort_order;

-- ── 7. Backfill so nothing regresses ──────────────────────────────────────────
-- Every existing company keeps Smart Inventory, open to every platform role.
-- Page-level visibility inside it is still governed by v9 role_permissions.

INSERT INTO company_modules (company_id, module_key, is_enabled)
SELECT c.id, 'inventory', true FROM companies c
ON CONFLICT (company_id, module_key) DO NOTHING;

INSERT INTO role_modules (company_id, role, module_key, is_enabled)
SELECT c.id, r.role, 'inventory', true
FROM companies c
CROSS JOIN (VALUES ('admin'), ('executive'), ('supervisor'), ('staff')) AS r(role)
ON CONFLICT (company_id, role, module_key) DO NOTHING;

-- Fish MRP starts granted to NSL Food Service only, open to admin and
-- executive. Other roles get in once an admin assigns them a module role.
INSERT INTO company_modules (company_id, module_key, is_enabled)
SELECT c.id, 'fish_mrp', true
FROM companies c WHERE c.slug = 'nsl-food-service'
ON CONFLICT (company_id, module_key) DO NOTHING;

INSERT INTO role_modules (company_id, role, module_key, is_enabled)
SELECT c.id, r.role, 'fish_mrp', r.enabled
FROM companies c
CROSS JOIN (VALUES ('admin', true), ('executive', true), ('supervisor', false), ('staff', false))
  AS r(role, enabled)
WHERE c.slug = 'nsl-food-service'
ON CONFLICT (company_id, role, module_key) DO NOTHING;

-- Give the people who can already reach everything a usable Fish MRP role, so
-- the module is not empty on first open.
INSERT INTO user_module_roles (company_id, user_id, module_key, module_role)
SELECT up.company_id, up.id, 'fish_mrp',
       CASE WHEN up.role = 'executive' THEN 'executive' ELSE 'admin' END
FROM user_profiles up
JOIN companies c ON c.id = up.company_id AND c.slug = 'nsl-food-service'
WHERE up.role IN ('super_admin', 'admin', 'executive')
ON CONFLICT (user_id, module_key) DO NOTHING;

-- ── 8. Row Level Security ─────────────────────────────────────────────────────

-- modules: readable by all authenticated users; only super_admin writes.
ALTER TABLE modules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS modules_select ON modules;
CREATE POLICY modules_select ON modules
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS modules_write ON modules;
CREATE POLICY modules_write ON modules
  FOR ALL TO authenticated
  USING      (public.get_my_role() = 'super_admin')
  WITH CHECK (public.get_my_role() = 'super_admin');

-- company_modules: readable by all (the launcher needs it); only super_admin writes.
ALTER TABLE company_modules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS company_modules_select ON company_modules;
CREATE POLICY company_modules_select ON company_modules
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS company_modules_write ON company_modules;
CREATE POLICY company_modules_write ON company_modules
  FOR ALL TO authenticated
  USING      (public.get_my_role() = 'super_admin')
  WITH CHECK (public.get_my_role() = 'super_admin');

-- role_modules: readable by all; super_admin writes anywhere, admin in own company.
ALTER TABLE role_modules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS role_modules_select ON role_modules;
CREATE POLICY role_modules_select ON role_modules
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS role_modules_write ON role_modules;
CREATE POLICY role_modules_write ON role_modules
  FOR ALL TO authenticated
  USING (
    public.get_my_role() = 'super_admin'
    OR (public.get_my_role() = 'admin' AND company_id = public.get_my_company_id())
  )
  WITH CHECK (
    public.get_my_role() = 'super_admin'
    OR (public.get_my_role() = 'admin' AND company_id = public.get_my_company_id())
  );

-- user_module_roles: a user sees their own; super_admin sees all; admin sees
-- their company. Writes go through fn_set_module_role, which validates the
-- role vocabulary — no direct INSERT/UPDATE policy for authenticated users.
ALTER TABLE user_module_roles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_module_roles_select ON user_module_roles;
CREATE POLICY user_module_roles_select ON user_module_roles
  FOR SELECT TO authenticated
  USING (
    user_id = auth.uid()
    OR public.get_my_role() = 'super_admin'
    OR (public.get_my_role() = 'admin' AND company_id = public.get_my_company_id())
  );

-- ── 9. Grants ─────────────────────────────────────────────────────────────────

GRANT EXECUTE ON FUNCTION public.can_access_module(TEXT)              TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_module_role(TEXT)             TO authenticated;
GRANT EXECUTE ON FUNCTION public.module_role_vocabulary(TEXT)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_set_module_role(UUID, TEXT, TEXT) TO authenticated;

-- ============================================================
-- Done. v12 adds:
--   ✓ modules catalog (super_admin owns it)
--   ✓ company_modules  — tier 1 grant, explicit opt-in
--   ✓ role_modules     — tier 2 grant, explicit opt-in
--   ✓ user_module_roles + fn_set_module_role — role inside a module
--   ✓ can_access_module() / get_my_module_role() for RLS and the frontend
--   ✓ Smart Inventory backfilled for every company and role (no regression)
-- ============================================================
