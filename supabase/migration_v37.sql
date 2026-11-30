-- ============================================================
-- NSL-IIP Migration v37: the remaining Smart Inventory tables follow the
--                        company's permission settings
-- ============================================================
--
-- Extends v35 (which must be applied first: this uses user_has_permission())
-- to items, item_groups, warehouses, inventory_lots, import_logs and
-- system_config. Row scope is unchanged: own company, or super_admin.
--
--   table           INSERT              UPDATE              DELETE
--   items           import.execute      import.execute      import.clear
--   item_groups     import.execute      import.execute      import.clear
--                                       or settings.edit
--   warehouses      import.execute      import.execute      import.clear
--   inventory_lots  import.execute      import.execute      import.execute
--                                                           or import.clear
--   import_logs     import.execute      -                   -
--   system_config   settings.edit       settings.edit       -
--                   (key last_sync_at: or import.execute)
--
--   * The importer upserts items, groups and warehouses, replaces lots by
--     snapshot date, logs the run and stamps system_config.last_sync_at.
--   * Settings edits item_groups.shelf_life_days and system_config. A policy
--     cannot name a column, so either permission updates an item_groups row.
--   * "-" means no policy: nothing in the app does it. Import history is
--     append-only for users; clear_all_data() removes it.
--
-- clear_all_data() keeps what it deletes, with these changes to v15:
--   * names are qualified and pg_temp is searched last, as in v38
--   * it asks user_has_permission('action.import.clear'), so it follows the
--     company's feature switches like the rest of the app
--   * it resets last_sync_at only on the caller's own company's row (the key
--     is shared between companies until system_config gets a composite key)
--
-- Unchanged: every SELECT policy and every other table. The service role and
-- the SQL Editor bypass RLS. After v37 do not re-run v10, v15, v17 or v24:
-- they restore the policies and the function body replaced here.
--
-- Order: merge, deploy the frontend, then apply. The older Settings page clears
-- table by table and would stop halfway for a user who may import but not
-- clear. Before or after v36 and v38 makes no difference.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

BEGIN;

-- ── 1. items ─────────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS items_write ON public.items;
DROP POLICY IF EXISTS items_insert ON public.items;
DROP POLICY IF EXISTS items_update ON public.items;
DROP POLICY IF EXISTS items_delete ON public.items;

CREATE POLICY items_insert ON public.items
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY items_update ON public.items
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

CREATE POLICY items_delete ON public.items
  FOR DELETE TO authenticated
  USING (
    (SELECT public.user_has_permission('action.import.clear'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 2. item_groups ───────────────────────────────────────────────────────────

DROP POLICY IF EXISTS item_groups_write ON public.item_groups;
DROP POLICY IF EXISTS item_groups_insert ON public.item_groups;
DROP POLICY IF EXISTS item_groups_update ON public.item_groups;
DROP POLICY IF EXISTS item_groups_delete ON public.item_groups;

CREATE POLICY item_groups_insert ON public.item_groups
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY item_groups_update ON public.item_groups
  FOR UPDATE TO authenticated
  USING (
    ((SELECT public.user_has_permission('action.import.execute'))
     OR (SELECT public.user_has_permission('action.settings.edit')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    ((SELECT public.user_has_permission('action.import.execute'))
     OR (SELECT public.user_has_permission('action.settings.edit')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY item_groups_delete ON public.item_groups
  FOR DELETE TO authenticated
  USING (
    (SELECT public.user_has_permission('action.import.clear'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 3. warehouses ────────────────────────────────────────────────────────────

DROP POLICY IF EXISTS warehouses_write ON public.warehouses;
DROP POLICY IF EXISTS warehouses_insert ON public.warehouses;
DROP POLICY IF EXISTS warehouses_update ON public.warehouses;
DROP POLICY IF EXISTS warehouses_delete ON public.warehouses;

CREATE POLICY warehouses_insert ON public.warehouses
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY warehouses_update ON public.warehouses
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

CREATE POLICY warehouses_delete ON public.warehouses
  FOR DELETE TO authenticated
  USING (
    (SELECT public.user_has_permission('action.import.clear'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 4. inventory_lots ────────────────────────────────────────────────────────

DROP POLICY IF EXISTS lots_modify ON public.inventory_lots;
DROP POLICY IF EXISTS lots_insert ON public.inventory_lots;
DROP POLICY IF EXISTS lots_update ON public.inventory_lots;
DROP POLICY IF EXISTS lots_delete ON public.inventory_lots;

CREATE POLICY lots_insert ON public.inventory_lots
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY lots_update ON public.inventory_lots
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

CREATE POLICY lots_delete ON public.inventory_lots
  FOR DELETE TO authenticated
  USING (
    ((SELECT public.user_has_permission('action.import.execute'))
     OR (SELECT public.user_has_permission('action.import.clear')))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 5. import_logs ───────────────────────────────────────────────────────────

DROP POLICY IF EXISTS import_logs_write ON public.import_logs;
DROP POLICY IF EXISTS import_logs_insert ON public.import_logs;
DROP POLICY IF EXISTS import_logs_update ON public.import_logs;
DROP POLICY IF EXISTS import_logs_delete ON public.import_logs;

CREATE POLICY import_logs_insert ON public.import_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.user_has_permission('action.import.execute'))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 6. system_config ─────────────────────────────────────────────────────────

DROP POLICY IF EXISTS system_config_write ON public.system_config;
DROP POLICY IF EXISTS system_config_insert ON public.system_config;
DROP POLICY IF EXISTS system_config_update ON public.system_config;
DROP POLICY IF EXISTS system_config_delete ON public.system_config;

CREATE POLICY system_config_insert ON public.system_config
  FOR INSERT TO authenticated
  WITH CHECK (
    ((SELECT public.user_has_permission('action.settings.edit'))
     OR (key = 'last_sync_at' AND (SELECT public.user_has_permission('action.import.execute'))))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

CREATE POLICY system_config_update ON public.system_config
  FOR UPDATE TO authenticated
  USING (
    ((SELECT public.user_has_permission('action.settings.edit'))
     OR (key = 'last_sync_at' AND (SELECT public.user_has_permission('action.import.execute'))))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  )
  WITH CHECK (
    ((SELECT public.user_has_permission('action.settings.edit'))
     OR (key = 'last_sync_at' AND (SELECT public.user_has_permission('action.import.execute'))))
    AND (company_id = (SELECT public.get_my_company_id())
         OR (SELECT public.get_my_role()) = 'super_admin')
  );

-- ── 7. clear_all_data ────────────────────────────────────────────────────────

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
  -- transaction_types) is left alone, as before.
  DELETE FROM public.inventory_lots         WHERE company_id = v_company;
  DELETE FROM public.inventory_transactions WHERE company_id = v_company;
  DELETE FROM public.stock_thresholds       WHERE company_id = v_company;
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

-- ── 8. Guard ─────────────────────────────────────────────────────────────────
-- Permissive policies are OR-ed, so one leftover would undo the rest; and each
-- table must still have RLS on and the SELECT policy that the dropped ALL
-- policy used to overlap.

DO $$
DECLARE
  v_tables TEXT[] := ARRAY['items','item_groups','warehouses','inventory_lots','import_logs','system_config'];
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
    RAISE EXCEPTION 'v37: unexpected write policy: %', v_bad;
  END IF;

  SELECT string_agg(t, ', ') INTO v_bad
  FROM unnest(v_tables) t
  WHERE NOT (SELECT c.relrowsecurity FROM pg_class c
             WHERE c.oid = format('public.%I', t)::regclass)
     OR NOT EXISTS (SELECT 1 FROM pg_policies p
                    WHERE p.schemaname = 'public' AND p.tablename = t AND p.cmd = 'SELECT');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'v37: RLS off or no SELECT policy on: %', v_bad;
  END IF;
END $$;

COMMIT;

-- Rollback (restores the previous rules; v35 stays). For clear_all_data run v15.
--   BEGIN;
--   DO $r$
--   DECLARE t RECORD;
--     own TEXT := $q$(company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')$q$;
--     lot TEXT := $q$((SELECT get_my_role()) = 'super_admin' OR ((SELECT get_my_role()) IN ('admin','supervisor') AND company_id = (SELECT get_my_company_id())))$q$;
--   BEGIN
--     FOR t IN SELECT * FROM (VALUES ('items','items','items_write'), ('item_groups','item_groups','item_groups_write'),
--       ('warehouses','warehouses','warehouses_write'), ('import_logs','import_logs','import_logs_write'),
--       ('system_config','system_config','system_config_write'), ('inventory_lots','lots','lots_modify')) v(tab, pre, old)
--     LOOP
--       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.pre || '_insert', t.tab);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.pre || '_update', t.tab);
--       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t.pre || '_delete', t.tab);
--       EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING %s WITH CHECK %s', t.old, t.tab,
--         CASE WHEN t.pre = 'lots' THEN lot ELSE own END, CASE WHEN t.pre = 'lots' THEN lot ELSE own END);
--     END LOOP;
--   END $r$;
--   COMMIT;
