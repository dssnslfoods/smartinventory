-- ============================================================
-- NSL-IIP Migration v24: evaluate RLS helper calls once per query
-- ============================================================
--
-- Root-cause fix for the slowdown after v20 (see v22's header).
--
-- Every policy on these six tables called get_my_company_id() and
-- get_my_role() directly. They are SECURITY DEFINER SQL functions, which the
-- planner cannot inline, so each call ran once per row scanned — twice over,
-- because each table has two permissive SELECT policies. Wrapping a call in
-- (SELECT ...) turns it into an InitPlan that runs once per statement and is
-- then a constant (Supabase advisor: auth_rls_initplan).
--
-- Predicates are unchanged — the same functions, the same operators, the
-- same USING / WITH CHECK split, the same roles. Only the evaluation point
-- moves. ALTER POLICY keeps the policy's command and roles as they are.
--
-- Rolled-back trial on production (supervisor, warm, full fetch):
--     v_stock_onhand         ~300 ms -> 25-27 ms   (before v20: 50)
--     v_stock_alerts         ~300 ms -> 28-36 ms   (before v20: 3)
--     v_stock_position       ~300 ms -> 55 ms      (before v20: 51)
--     v_slow_moving          2152 ms -> 1021 ms
--     v_transactions         2990 ms -> 1881 ms
-- All 21 views hashed identical to before the change.
--
-- Applied 2026-11-28; measured results in docs/CHANGELOG.md.
--
-- Not addressed here: the duplicate permissive policies (_select plus the
-- FOR ALL _write) that the advisor reports as multiple_permissive_policies.
-- Merging them changes the policy set, so it is a separate decision.
--
-- Idempotent.
-- ============================================================

ALTER POLICY lots_select ON public.inventory_lots
  USING ((company_id = (SELECT public.get_my_company_id())) OR ((SELECT public.get_my_role()) = 'super_admin'::text));

ALTER POLICY lots_modify ON public.inventory_lots
  USING (((SELECT public.get_my_role()) = 'super_admin'::text)
         OR (((SELECT public.get_my_role()) = ANY (ARRAY['admin'::text, 'supervisor'::text]))
             AND (company_id = (SELECT public.get_my_company_id()))))
  WITH CHECK (((SELECT public.get_my_role()) = 'super_admin'::text)
         OR (((SELECT public.get_my_role()) = ANY (ARRAY['admin'::text, 'supervisor'::text]))
             AND (company_id = (SELECT public.get_my_company_id()))));

DO $$
DECLARE
  t record;
  pred text := '((company_id = (SELECT public.get_my_company_id())) OR ((SELECT public.get_my_role()) = ''super_admin''::text))';
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('inventory_transactions', 'transactions'),
      ('items',                  'items'),
      ('item_groups',            'item_groups'),
      ('warehouses',             'warehouses'),
      ('stock_thresholds',       'thresholds')) AS v(tbl, pfx)
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I USING %s', t.pfx || '_select', t.tbl, pred);
    EXECUTE format('ALTER POLICY %I ON public.%I USING %s WITH CHECK %s', t.pfx || '_write', t.tbl, pred, pred);
  END LOOP;
END $$;
