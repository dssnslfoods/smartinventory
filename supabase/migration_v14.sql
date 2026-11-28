-- ============================================================
-- NSL-IIP Migration v14: Harden v12/v13 function grants
-- ============================================================
--
-- Found by the Supabase security advisor right after v13 landed.
--
-- 1. Postgres grants EXECUTE on a new function to PUBLIC by default, so every
--    function v12/v13 added was reachable at /rest/v1/rpc/<name> by the `anon`
--    role — before sign-in. Most of them check auth.uid() and fail closed, but
--    exposing them at all is wrong.
--
-- 2. fn_notify_roles() and fn_notify_user() had NO caller check. They are
--    SECURITY DEFINER inserts into notifications, meant to be called only from
--    inside other RPCs in P2+. As shipped, anyone — signed in or not — could
--    POST arbitrary notification rows to any user. That is the real defect
--    here; the rest is hygiene.
--
-- Trigger functions (fn_trg_audit, trg_set_updated_at, update_updated_at) are
-- left alone: Postgres refuses to run a trigger function called directly
-- ("trigger functions can only be called as triggers"), so RPC exposure is
-- not a way in.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. Pin search_path on the two functions that missed it ────────────────────

CREATE OR REPLACE FUNCTION public.module_role_vocabulary(p_module_key TEXT)
RETURNS TEXT[]
LANGUAGE sql IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE p_module_key
    WHEN 'fish_mrp' THEN
      ARRAY['admin', 'purchase', 'ho_sales', 'sales', 'production', 'logistics', 'executive']
    ELSE
      ARRAY[]::TEXT[]
  END;
$$;

CREATE OR REPLACE FUNCTION public.trg_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ── 2. Notification helpers become internal-only ──────────────────────────────
-- No API role may call them. P2+ invokes them from inside SECURITY DEFINER
-- RPCs, which run as the definer and so need no grant of their own.
-- A defence-in-depth caller check is added as well, so a future accidental
-- GRANT cannot reopen the hole.

CREATE OR REPLACE FUNCTION public.fn_notify_roles(
  p_company_id UUID,
  p_roles      TEXT[],
  p_title      TEXT,
  p_body       TEXT,
  p_link       TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Internal helper: refuse any call that arrives over the API, where the
  -- current role is one of PostgREST's.
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  INSERT INTO notifications (company_id, user_id, title, body, link)
  SELECT p_company_id, umr.user_id, p_title, p_body, p_link
  FROM user_module_roles umr
  JOIN user_profiles up ON up.id = umr.user_id AND up.is_active
  WHERE umr.module_key = 'fish_mrp'
    AND umr.company_id = p_company_id
    AND umr.module_role = ANY (p_roles);
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_notify_user(
  p_user_id UUID,
  p_title   TEXT,
  p_body    TEXT,
  p_link    TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  INSERT INTO notifications (company_id, user_id, title, body, link)
  SELECT up.company_id, up.id, p_title, p_body, p_link
  FROM user_profiles up
  WHERE up.id = p_user_id AND up.company_id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_notify_roles(UUID, TEXT[], TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_notify_user(UUID, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

-- ── 3. Everything else: signed-in users only, never anon ──────────────────────
-- Revoke the implicit PUBLIC grant first, then grant back explicitly.

REVOKE ALL ON FUNCTION public.can_access_module(TEXT)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_module_role(TEXT)             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.module_role_vocabulary(TEXT)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_set_module_role(UUID, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_current_role()                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_is_super_admin()                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_in_scope(UUID)                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.app_can_see_cost()                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_next_doc_no(TEXT)                 FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.can_access_module(TEXT)              TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_module_role(TEXT)             TO authenticated;
GRANT EXECUTE ON FUNCTION public.module_role_vocabulary(TEXT)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_set_module_role(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_current_role()                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_is_super_admin()                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_in_scope(UUID)                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_can_see_cost()                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_next_doc_no(TEXT)                 TO authenticated;

-- ── 4. doc_sequences stays unreachable from the API ───────────────────────────
-- RLS is on with no policy, which already denies everything. Dropping the table
-- privileges too means PostgREST will not even expose it.

REVOKE ALL ON TABLE public.doc_sequences FROM anon, authenticated;

-- ============================================================
-- Done. v14:
--   ✓ fn_notify_roles / fn_notify_user are internal-only (grant + caller check)
--   ✓ anon can no longer reach any v12/v13 function
--   ✓ search_path pinned on module_role_vocabulary and trg_set_updated_at
--   ✓ doc_sequences removed from the API surface
-- ============================================================
