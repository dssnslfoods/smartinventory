-- ============================================================
-- NSL-IIP Migration v36: who may write and read user_profiles
-- ============================================================
--
-- user_profiles decides the role and company every other policy reads, so each
-- write is now allowed explicitly, per command. An inactive caller writes
-- nothing.
--
--   caller       INSERT  DELETE  UPDATE
--   super_admin  any     any     any
--   admin        no      no      executive / supervisor / staff of the same
--                                company: role (one of those three),
--                                is_active, must_change_password, full_name;
--                                own row: full_name
--   others       no      no      own row: full_name
--   anon         no      no      no
--
-- Admins create and delete users through the admin-users edge function, which
-- uses the service role; the app never inserted or deleted a profile itself.
--
-- Reading: super_admin reads all, an active user reads their own company and
-- themselves, an inactive user reads only themselves. The app and the edge
-- functions read nothing else through RLS: every function that reads the table
-- is SECURITY DEFINER, and no view or other policy refers to it.
--
-- Stand-alone: needs v12 or later, not v35 or v37, and may run before or after
-- either of them.
--
-- Two layers for writes:
--   1. Row policies replace the single ALL policy (profiles_write).
--   2. fn_guard_user_profiles(), a BEFORE INSERT/UPDATE/DELETE trigger, checks
--      the columns and repeats the row rule, so a re-run of an old migration
--      that recreates a broad policy does not widen access. A column added
--      later is protected unless it is added to the lists in the function.
--
-- Not restricted, because RLS and the guard see a server-side role rather than
-- an API role: the service role (admin-users), the SQL Editor, and SECURITY
-- DEFINER functions. Of those, handle_new_user and clear_must_change_password
-- are the only ones that write this table. ANY NEW SECURITY DEFINER FUNCTION
-- THAT WRITES user_profiles MUST CHECK ITS CALLER ITSELF.
--
-- The guard is SECURITY INVOKER on purpose: current_user is then the role that
-- really runs the statement. It does not read request.jwt.* for that. Current
-- PostgREST publishes claims only as JSON in request.jwt.claims; the per-claim
-- setting that enforce_role_change_governance() reads is never set. That test
-- is therefore never true, so the service role cannot change a role by UPDATE,
-- which is why admin-users deletes and re-inserts. It fails closed, so the
-- function and its trigger stay as they are and keep running before the guard.
--
-- Unchanged: get_my_role(), get_my_company_id(),
-- handle_new_user(), clear_must_change_password(), fn_set_module_role().
--
-- Do not re-run v9 or v25 after this one: v9 recreates profiles_write (re-run
-- v36 afterwards if it happened) and v25 stops on the missing policy.
--
-- Run in Supabase SQL Editor. Idempotent. All or nothing.
--
-- ROLLBACK. Reopens what this closes, so prefer a forward fix. To undo only
-- the column rules, run the first two statements of this block:
--   DROP TRIGGER  IF EXISTS trg_guard_user_profiles ON public.user_profiles;
--   DROP FUNCTION IF EXISTS public.fn_guard_user_profiles();
-- To undo only the read rule (this one is independent of the rest):
--   ALTER POLICY profiles_read ON public.user_profiles USING (true);
-- To undo all of it, then also:
--   DROP POLICY IF EXISTS profiles_insert ON public.user_profiles;
--   DROP POLICY IF EXISTS profiles_update ON public.user_profiles;
--   DROP POLICY IF EXISTS profiles_delete ON public.user_profiles;
--   -- recreate profiles_write: CREATE POLICY from v9, then ALTER POLICY from v25
--   DROP FUNCTION IF EXISTS public.my_active_role();
-- The revoked table grants need no rollback: no policy ever used them.
-- ============================================================

BEGIN;

-- ── 1. Role of the signed-in, active user (NULL otherwise) ───────────────────
-- SECURITY DEFINER so a user_profiles policy can call it without recursion.
-- get_my_role() does not look at is_active.

CREATE OR REPLACE FUNCTION public.my_active_role()
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM user_profiles WHERE id = auth.uid() AND is_active;
$$;

REVOKE ALL ON FUNCTION public.my_active_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_active_role() TO authenticated;

-- ── 2. Guard trigger ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_guard_user_profiles()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_free TEXT[];   -- columns this caller may change on this row
BEGIN
  -- Server-side roles. An allow list: any other role is treated as a client.
  IF current_user IN ('postgres', 'service_role', 'supabase_admin', 'supabase_auth_admin') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  v_role := public.my_active_role();

  IF v_role = 'super_admin' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF v_role IS NOT NULL AND TG_OP = 'UPDATE' THEN
    IF OLD.id = auth.uid() THEN
      v_free := ARRAY['full_name', 'updated_at'];
    ELSIF v_role = 'admin'
      AND OLD.company_id = public.get_my_company_id()
      AND OLD.role IN ('executive', 'supervisor', 'staff')
      AND NEW.role IN ('executive', 'supervisor', 'staff') THEN
      v_free := ARRAY['role', 'is_active', 'must_change_password', 'full_name', 'updated_at'];
    END IF;

    IF v_free IS NOT NULL
       AND (to_jsonb(NEW) - v_free) = (to_jsonb(OLD) - v_free) THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'E_FORBIDDEN';
END;
$$;

REVOKE ALL ON FUNCTION public.fn_guard_user_profiles() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_user_profiles ON public.user_profiles;
CREATE TRIGGER trg_guard_user_profiles
  BEFORE INSERT OR UPDATE OR DELETE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_guard_user_profiles();

-- ── 3. Row policies, one per command ─────────────────────────────────────────

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS profiles_write  ON public.user_profiles;
DROP POLICY IF EXISTS profiles_insert ON public.user_profiles;
DROP POLICY IF EXISTS profiles_update ON public.user_profiles;
DROP POLICY IF EXISTS profiles_delete ON public.user_profiles;

CREATE POLICY profiles_insert ON public.user_profiles
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.my_active_role()) = 'super_admin');

CREATE POLICY profiles_delete ON public.user_profiles
  FOR DELETE TO authenticated
  USING ((SELECT public.my_active_role()) = 'super_admin');

CREATE POLICY profiles_update ON public.user_profiles
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.my_active_role()) = 'super_admin'
    OR ((SELECT public.my_active_role()) = 'admin'
        AND company_id = (SELECT public.get_my_company_id())
        AND role IN ('executive', 'supervisor', 'staff'))
    OR ((SELECT public.my_active_role()) IS NOT NULL
        AND id = (SELECT auth.uid()))
  )
  WITH CHECK (
    (SELECT public.my_active_role()) = 'super_admin'
    OR ((SELECT public.my_active_role()) = 'admin'
        AND company_id = (SELECT public.get_my_company_id())
        AND role IN ('executive', 'supervisor', 'staff'))
    OR ((SELECT public.my_active_role()) IS NOT NULL
        AND id = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS profiles_read ON public.user_profiles;
CREATE POLICY profiles_read ON public.user_profiles
  FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR (SELECT public.my_active_role()) = 'super_admin'
    OR ((SELECT public.my_active_role()) IS NOT NULL
        AND company_id = (SELECT public.get_my_company_id()))
  );

-- ── 4. Table privileges the API roles never needed ───────────────────────────
-- TRUNCATE is not subject to RLS and does not fire row triggers.

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.user_profiles FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.user_profiles FROM authenticated;

-- ── 5. Refuse to finish if another policy is still there ───────────────
-- Permissive policies are OR-ed, so one leftover would undo the rest.

DO $$
DECLARE v_extra TEXT;
BEGIN
  SELECT string_agg(policyname, ', ') INTO v_extra
  FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'user_profiles'
    AND policyname NOT IN ('profiles_read', 'profiles_insert', 'profiles_update', 'profiles_delete');
  IF v_extra IS NOT NULL THEN
    RAISE EXCEPTION 'v36: unexpected policy on user_profiles: %', v_extra;
  END IF;
END $$;

COMMIT;
