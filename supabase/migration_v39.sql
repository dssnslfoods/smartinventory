-- ============================================================
-- NSL-IIP Migration v39: procurement writes follow the company's
--                        permission settings
-- ============================================================
--
-- Extends v35 and v37 (both must be applied first) to suppliers,
-- purchase_orders and purchase_order_lines. Row scope is unchanged: own
-- company, or super_admin.
--
--   table                  menu switch                 INSERT   UPDATE  DELETE
--   suppliers              menu.procurement.suppliers  .create  .edit   .delete
--   purchase_orders        menu.procurement.orders     .create  .edit   .delete
--   purchase_order_lines   menu.procurement.orders     .create  .edit   .delete
--
-- A write needs both the menu key and action.procurement.<command>. These are
-- the keys the procurement pages used before the menus were removed from the
-- app; no reachable page, script or edge function writes these tables as a
-- user today. So:
--   * executive, supervisor and staff write only if the company grants both
--     keys: neither is a default
--   * admin writes unless the company has either key switched off
--   * a company whose procurement menus are switched off is closed to everyone
--     but super_admin
-- Both keys are outside /admin/permissions: reopening procurement means adding
-- them back to the app, not changing these policies.
--
-- clear_all_data() is v37's, plus purchase orders: the caller's company's lines
-- go before items (their foreign key used to stop the whole call), then its
-- orders that are left without lines. Suppliers are kept, like other reference
-- data.
--
-- Unchanged: every SELECT policy, and receive_po_line(), which does its own
-- checks. The service role and the SQL Editor bypass RLS.
--
-- After v39 do not re-run v10, v15, v17 or v24, and re-run v39 after any re-run
-- of v37 (it restores the function body replaced here).
--
-- Applied 2026-11-30.
--
-- Run in Supabase SQL Editor. Idempotent. All or nothing.
-- ============================================================

BEGIN;

-- ── 1. suppliers ───────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS suppliers_write ON public.suppliers;
DROP POLICY IF EXISTS suppliers_insert ON public.suppliers;
DROP POLICY IF EXISTS suppliers_update ON public.suppliers;
DROP POLICY IF EXISTS suppliers_delete ON public.suppliers;

CREATE POLICY suppliers_insert ON public.suppliers
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('menu.procurement.suppliers'))
    AND (SELECT public.user_has_permission('action.procurement.create'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY suppliers_update ON public.suppliers
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.user_has_permission('menu.procurement.suppliers'))
    AND (SELECT public.user_has_permission('action.procurement.edit'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    (SELECT public.user_has_permission('menu.procurement.suppliers'))
    AND (SELECT public.user_has_permission('action.procurement.edit'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY suppliers_delete ON public.suppliers
  FOR DELETE TO authenticated
  USING (
    (SELECT public.user_has_permission('menu.procurement.suppliers'))
    AND (SELECT public.user_has_permission('action.procurement.delete'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 2. purchase_orders ─────────────────────────────────────────────────────────

DROP POLICY IF EXISTS purchase_orders_write ON public.purchase_orders;
DROP POLICY IF EXISTS purchase_orders_insert ON public.purchase_orders;
DROP POLICY IF EXISTS purchase_orders_update ON public.purchase_orders;
DROP POLICY IF EXISTS purchase_orders_delete ON public.purchase_orders;

CREATE POLICY purchase_orders_insert ON public.purchase_orders
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.create'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY purchase_orders_update ON public.purchase_orders
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.edit'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.edit'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY purchase_orders_delete ON public.purchase_orders
  FOR DELETE TO authenticated
  USING (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.delete'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 3. purchase_order_lines ────────────────────────────────────────────────────

DROP POLICY IF EXISTS pol_write ON public.purchase_order_lines;
DROP POLICY IF EXISTS pol_insert ON public.purchase_order_lines;
DROP POLICY IF EXISTS pol_update ON public.purchase_order_lines;
DROP POLICY IF EXISTS pol_delete ON public.purchase_order_lines;

CREATE POLICY pol_insert ON public.purchase_order_lines
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.create'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY pol_update ON public.purchase_order_lines
  FOR UPDATE TO authenticated
  USING (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.edit'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.edit'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY pol_delete ON public.purchase_order_lines
  FOR DELETE TO authenticated
  USING (
    (SELECT public.user_has_permission('menu.procurement.orders'))
    AND (SELECT public.user_has_permission('action.procurement.delete'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 4. clear_all_data ────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.clear_all_data()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID;
BEGIN
  -- Signed in, active and allowed to wipe data (v35 resolves all three).
  IF NOT public.user_has_permission('action.import.clear') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- A user with no company has no scope to wipe.
  SELECT company_id INTO v_company FROM public.user_profiles WHERE id = auth.uid();
  IF v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- The caller's company only. Reference data (warehouses, item_groups,
  -- transaction_types, suppliers) is left alone, as before.
  DELETE FROM public.inventory_lots         WHERE company_id = v_company;
  DELETE FROM public.inventory_transactions WHERE company_id = v_company;
  DELETE FROM public.stock_thresholds       WHERE company_id = v_company;
  -- Lines before items: they refer to them. An order that still has a line is
  -- another company's business and stays.
  DELETE FROM public.purchase_order_lines   WHERE company_id = v_company;
  DELETE FROM public.purchase_orders o      WHERE o.company_id = v_company
    AND NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.po_number = o.po_number);
  DELETE FROM public.items                  WHERE company_id = v_company;
  DELETE FROM public.import_logs            WHERE company_id = v_company;

  INSERT INTO public.system_config AS c (company_id, key, value)
  VALUES (v_company, 'last_sync_at', '')
  ON CONFLICT (key) DO UPDATE SET value = ''
    WHERE c.company_id = EXCLUDED.company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_all_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_all_data() TO authenticated;

-- ── 5. Guard ─────────────────────────────────────────────────────────────────
-- Permissive policies are OR-ed, so one leftover would undo the rest; and each
-- table must still have RLS on and the SELECT policy that the dropped ALL
-- policy used to overlap.

DO $$
DECLARE
  v_tables TEXT[] := ARRAY['suppliers','purchase_orders','purchase_order_lines'];
  v_bad    TEXT;
BEGIN
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_bad
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename = ANY (v_tables)
    AND permissive = 'PERMISSIVE'
    AND cmd <> 'SELECT'
    AND COALESCE(qual, '') || COALESCE(with_check, '') NOT LIKE '%user_has_permission%';
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'v39: unexpected write policy: %', v_bad;
  END IF;

  SELECT string_agg(t, ', ') INTO v_bad
  FROM unnest(v_tables) t
  WHERE NOT (SELECT c.relrowsecurity FROM pg_class c
             WHERE c.oid = format('public.%I', t)::regclass)
     OR NOT EXISTS (SELECT 1 FROM pg_policies p
                    WHERE p.schemaname = 'public' AND p.tablename = t AND p.cmd = 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'v39: RLS off or no SELECT policy on: %', v_bad;
  END IF;
END $$;

COMMIT;

-- Rollback (restores the previous rules; v35 and v37 stay). For clear_all_data
-- run section 7 of v37.
--   BEGIN;
--   DO $r$
--   DECLARE t RECORD;
--     own TEXT := $q$(company_id = public.get_my_company_id() OR public.get_my_role() = 'super_admin')$q$;
--   BEGIN
--     FOR t IN SELECT * FROM (VALUES ('suppliers','suppliers'), ('purchase_orders','purchase_orders'),
--       ('purchase_order_lines','pol')) v(tab, pre)
--     LOOP
--       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.pre || '_insert', t.tab);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.pre || '_update', t.tab);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.pre || '_delete', t.tab);
--       EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING %s WITH CHECK %s', t.pre || '_write', t.tab, own, own);
--     END LOOP;
--   END $r$;
--   COMMIT;
