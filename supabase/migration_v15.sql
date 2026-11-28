-- ============================================================
-- NSL-IIP Migration v15: Lock down clear_all_data()
-- ============================================================
--
-- As shipped, public.clear_all_data() was:
--   * SECURITY DEFINER with NO caller check at all
--   * granted to PUBLIC, so the `anon` role could call it at
--     /rest/v1/rpc/clear_all_data — the anon key is in the shipped JS bundle,
--     so this needed no login and no stolen credentials
--   * unscoped by company_id: it deleted EVERY tenant's rows, not the
--     caller's, which on a multi-tenant deployment is a cross-tenant wipe
--   * missing `SET search_path`
--
-- This migration keeps the feature (Import -> Dangerous Zone -> Clear All) and
-- fixes all four. Table set is unchanged except inventory_lots, which the page
-- already deleted by hand right after the RPC; doing it inside the function
-- puts the whole wipe in one transaction behind one authorization check.
--
-- Authorization: super_admin and admin always; any other role only when the
-- company's admin has explicitly granted action.import.clear in
-- role_permissions. That matches DEFAULT_ROLE_PERMISSIONS in src/types/auth.ts,
-- where no default role carries that key — supervisors may import but not wipe.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

CREATE OR REPLACE FUNCTION public.clear_all_data()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role    TEXT;
  v_company UUID;
BEGIN
  -- 1. Caller must be a signed-in, active user.
  SELECT role, company_id INTO v_role, v_company
  FROM user_profiles
  WHERE id = auth.uid() AND is_active;

  IF v_role IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- 2. Caller must be allowed to wipe data.
  IF NOT (
    v_role IN ('super_admin', 'admin')
    OR EXISTS (
      SELECT 1 FROM role_permissions rp
      WHERE rp.company_id     = v_company
        AND rp.role           = v_role
        AND rp.permission_key = 'action.import.clear'
        AND rp.is_enabled
    )
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- 3. A user with no company has no scope to wipe.
  IF v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- 4. Delete the caller's company only. Reference data (warehouses,
  --    item_groups, transaction_types) is left alone, as before.
  DELETE FROM inventory_lots         WHERE company_id = v_company;
  DELETE FROM inventory_transactions WHERE company_id = v_company;
  DELETE FROM stock_thresholds       WHERE company_id = v_company;
  DELETE FROM items                  WHERE company_id = v_company;
  DELETE FROM import_logs            WHERE company_id = v_company;

  -- system_config is keyed by (key) alone, not (company_id, key) — a
  -- pre-existing gap left as is here, since changing the primary key is a
  -- separate migration.
  INSERT INTO system_config (company_id, key, value)
  VALUES (v_company, 'last_sync_at', '')
  ON CONFLICT (key) DO UPDATE SET value = '';
END;
$$;

-- Signed-in users only. The function decides for itself who may proceed.
REVOKE ALL ON FUNCTION public.clear_all_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_all_data() TO authenticated;

-- ============================================================
-- Done. v15:
--   ✓ clear_all_data() refuses anon and any user without the permission
--   ✓ deletes only the caller's company, never another tenant's
--   ✓ search_path pinned
--   ✓ anon can no longer reach it over the REST API
-- ============================================================
