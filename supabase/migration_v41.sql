-- ============================================================
-- NSL-IIP Migration v41: super_admin may add transaction types
-- ============================================================
--
-- transaction_types is shared by every company. Until now it had RLS on and
-- only a SELECT policy, so a Tx Type the importer does not know could be added
-- from the SQL Editor alone.
--
--   * INSERT: an active super_admin only, with a non-negative code and a name.
--   * UPDATE, DELETE: still no policy. The code, name and direction of a type
--     appear in every company's history, so a correction stays a SQL Editor
--     task.
--
-- Unchanged: the SELECT policy, the table and its keys, and every function.
-- Needs v36 (my_active_role()). Independent of v37 to v40.
--
-- Run in Supabase SQL Editor. Idempotent.
--
-- Rollback:
--   DROP POLICY IF EXISTS transaction_types_insert ON public.transaction_types;
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS transaction_types_insert ON public.transaction_types;

CREATE POLICY transaction_types_insert ON public.transaction_types
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.my_active_role()) = 'super_admin'
    AND trans_type >= 0
    AND btrim(trans_name) <> ''
  );

COMMIT;
