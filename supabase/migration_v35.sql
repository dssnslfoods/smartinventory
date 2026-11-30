-- ============================================================
-- NSL-IIP Migration v35: writes to transactions and thresholds
--                        follow the company's permission settings
-- ============================================================
--
-- Smart Inventory decides who may import and who may edit thresholds on
-- /admin/permissions. This migration makes the database apply the same
-- settings to inventory_transactions and stock_thresholds.
--
-- What this does
--   1. user_has_permission(key): whether the signed-in user holds a Smart
--      Inventory permission, resolved exactly as authStore.loadProfile does:
--        * inactive or unknown user  → no
--        * super_admin               → yes
--        * the company has the key switched off in company_features → no
--        * admin                     → yes
--        * other roles: when the company has any role_permissions row for the
--          role, those rows decide; otherwise the defaults below decide
--   2. Replaces the single ALL policy on each table with INSERT, UPDATE and
--      DELETE policies. Row scope is unchanged: own company, or super_admin.
--
--        table                   INSERT / UPDATE              DELETE
--        inventory_transactions  action.import.execute        action.import.execute
--                                                             or action.import.clear
--        stock_thresholds        action.thresholds.edit       action.thresholds.edit
--                                or action.import.execute     or action.import.clear
--
--      The importer upserts the Thresholds sheet and Replace All deletes
--      transactions, hence action.import.execute. Clear All deletes both.
--
-- Unchanged: the SELECT policies, every other table, and the SECURITY DEFINER
-- functions that write these tables (clear_all_data, receive_po_line), which
-- do their own checks. The service role and the SQL Editor bypass RLS.
--
-- The defaults mirror DEFAULT_ROLE_PERMISSIONS in src/types/auth.ts;
-- src/lib/permissionDefaults.test.ts fails when the two differ.
--
-- Each helper is wrapped in (SELECT ...) so it runs once per statement, not
-- once per row: an import upserts thousands of rows.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

BEGIN;

-- ── 1. Permission helper ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.user_has_permission(p_permission_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
    SELECT CASE
      WHEN up.role = 'super_admin' THEN true
      WHEN up.company_id IS NULL THEN false
      WHEN EXISTS (
        SELECT 1 FROM company_features cf
        WHERE cf.company_id  = up.company_id
          AND cf.feature_key = p_permission_key
          AND NOT cf.is_enabled
      ) THEN false
      WHEN up.role = 'admin' THEN true
      WHEN EXISTS (
        SELECT 1 FROM role_permissions rp
        WHERE rp.company_id = up.company_id AND rp.role = up.role
      ) THEN EXISTS (
        SELECT 1 FROM role_permissions rp
        WHERE rp.company_id     = up.company_id
          AND rp.role           = up.role
          AND rp.permission_key = p_permission_key
          AND rp.is_enabled
      )
      ELSE (up.role, p_permission_key) IN (
        -- defaults:begin
        ('executive',  'menu.dashboard'),
        ('executive',  'menu.stock'),
        ('executive',  'menu.movement'),
        ('executive',  'menu.alerts'),
        ('executive',  'menu.valuation'),
        ('executive',  'menu.reports'),
        ('executive',  'menu.lots'),
        ('executive',  'menu.smart_report'),
        ('executive',  'menu.ask_me'),
        ('supervisor', 'menu.dashboard'),
        ('supervisor', 'menu.stock'),
        ('supervisor', 'menu.movement'),
        ('supervisor', 'menu.alerts'),
        ('supervisor', 'menu.valuation'),
        ('supervisor', 'menu.reports'),
        ('supervisor', 'menu.lots'),
        ('supervisor', 'menu.smart_report'),
        ('supervisor', 'menu.ask_me'),
        ('supervisor', 'menu.admin.import'),
        ('supervisor', 'menu.admin.settings'),
        ('supervisor', 'action.import.execute'),
        ('supervisor', 'action.settings.edit'),
        ('supervisor', 'action.thresholds.edit'),
        ('staff',      'menu.dashboard'),
        ('staff',      'menu.stock'),
        ('staff',      'menu.alerts')
        -- defaults:end
      )
    END
    FROM user_profiles up
    WHERE up.id = auth.uid() AND up.is_active
  ), false);
$$;

-- The policies below run as the caller, so the caller needs EXECUTE. The
-- function only ever answers about the caller.
REVOKE ALL ON FUNCTION public.user_has_permission(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.user_has_permission(TEXT) TO authenticated;

-- ── 2. inventory_transactions ────────────────────────────────────────────────

DROP POLICY IF EXISTS transactions_write  ON public.inventory_transactions;
DROP POLICY IF EXISTS transactions_insert ON public.inventory_transactions;
DROP POLICY IF EXISTS transactions_update ON public.inventory_transactions;
DROP POLICY IF EXISTS transactions_delete ON public.inventory_transactions;

CREATE POLICY transactions_insert ON public.inventory_transactions
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY transactions_update ON public.inventory_transactions
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY transactions_delete ON public.inventory_transactions
  FOR DELETE TO authenticated
  USING (
    ((SELECT public.user_has_permission('action.import.execute'))
     OR (SELECT public.user_has_permission('action.import.clear')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 3. stock_thresholds ──────────────────────────────────────────────────────

DROP POLICY IF EXISTS thresholds_write  ON public.stock_thresholds;
DROP POLICY IF EXISTS thresholds_insert ON public.stock_thresholds;
DROP POLICY IF EXISTS thresholds_update ON public.stock_thresholds;
DROP POLICY IF EXISTS thresholds_delete ON public.stock_thresholds;

CREATE POLICY thresholds_insert ON public.stock_thresholds
  FOR INSERT TO authenticated
  WITH CHECK (
    ((SELECT public.user_has_permission('action.thresholds.edit'))
     OR (SELECT public.user_has_permission('action.import.execute')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY thresholds_update ON public.stock_thresholds
  FOR UPDATE TO authenticated
  USING (
    ((SELECT public.user_has_permission('action.thresholds.edit'))
     OR (SELECT public.user_has_permission('action.import.execute')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    ((SELECT public.user_has_permission('action.thresholds.edit'))
     OR (SELECT public.user_has_permission('action.import.execute')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY thresholds_delete ON public.stock_thresholds
  FOR DELETE TO authenticated
  USING (
    ((SELECT public.user_has_permission('action.thresholds.edit'))
     OR (SELECT public.user_has_permission('action.import.clear')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 4. Guard: no write policy may survive that skips the permission ──────────
-- Permissive policies are OR-ed, so one leftover would undo the rest.

DO $$
DECLARE
  v_extra TEXT;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_extra
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN ('inventory_transactions', 'stock_thresholds')
    AND permissive = 'PERMISSIVE'
    AND cmd <> 'SELECT'
    AND COALESCE(qual, '') || COALESCE(with_check, '') NOT LIKE '%user_has_permission%';
  IF v_extra IS NOT NULL THEN
    RAISE EXCEPTION 'v35: unexpected write policy: %', v_extra;
  END IF;
END $$;

COMMIT;

-- Rollback (restores the previous rule; leave the helper in place):
--   BEGIN;
--   DROP POLICY IF EXISTS transactions_insert ON public.inventory_transactions;
--   DROP POLICY IF EXISTS transactions_update ON public.inventory_transactions;
--   DROP POLICY IF EXISTS transactions_delete ON public.inventory_transactions;
--   CREATE POLICY transactions_write ON public.inventory_transactions
--     FOR ALL TO authenticated
--     USING      (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')
--     WITH CHECK (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin');
--   DROP POLICY IF EXISTS thresholds_insert ON public.stock_thresholds;
--   DROP POLICY IF EXISTS thresholds_update ON public.stock_thresholds;
--   DROP POLICY IF EXISTS thresholds_delete ON public.stock_thresholds;
--   CREATE POLICY thresholds_write ON public.stock_thresholds
--     FOR ALL TO authenticated
--     USING      (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')
--     WITH CHECK (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin');
--   COMMIT;
