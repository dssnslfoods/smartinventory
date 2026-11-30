-- ============================================================
-- NSL-IIP Migration v38: qualify table names; search pg_temp last
-- ============================================================
--
-- 1. my_active_role() names its table as public.user_profiles.
-- 2. my_active_role() and the shared access helpers below get
--    search_path = public, pg_temp. ALTER FUNCTION changes the setting only:
--    their bodies, owners and grants stay exactly as they are.
--
--      app_visible_companies()      v33
--      app_is_super_admin()         v13
--      can_access_module(text)      v12
--      get_my_module_role(text)     v12
--      user_has_permission(text)    v35
--
-- No result changes for any caller. Needs v36; independent of v37, before or
-- after. Re-running v12, v13, v33, v35 or v36 resets the setting (v36 also the
-- body), so re-run v38 after any of them. A helper that is not installed is
-- skipped with a notice.
--
-- Run in Supabase SQL Editor. Idempotent. All or nothing.
--
-- ROLLBACK: re-run section 1 of v36, then for each helper above
--   ALTER FUNCTION public.<helper> SET search_path = public;
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.my_active_role()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT role FROM public.user_profiles WHERE id = auth.uid() AND is_active;
$$;

REVOKE ALL ON FUNCTION public.my_active_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_active_role() TO authenticated;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.app_visible_companies()',
    'public.app_is_super_admin()',
    'public.can_access_module(text)',
    'public.get_my_module_role(text)',
    'public.user_has_permission(text)'
  ] LOOP
    IF to_regprocedure(f) IS NULL THEN
      RAISE NOTICE 'v38: % is not installed, skipped', f;
    ELSE
      EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', f);
    END IF;
  END LOOP;
END $$;

COMMIT;
