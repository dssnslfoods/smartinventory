-- Rows every v37 case starts from: one of each per company. last_sync_at and
-- cfg belong to A (system_config keys are shared between companies).
CREATE FUNCTION public.t_reset37() RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM purchase_order_lines; DELETE FROM inventory_lots; DELETE FROM inventory_transactions;
  DELETE FROM stock_thresholds; DELETE FROM items; DELETE FROM item_groups; DELETE FROM warehouses;
  DELETE FROM import_logs; DELETE FROM system_config;
  INSERT INTO item_groups (company_id, group_code, group_name) SELECT id, 1, 'G1' FROM companies;
  INSERT INTO warehouses (company_id, code) SELECT id, 'W1' FROM companies;
  INSERT INTO items (company_id, item_code, group_code) SELECT id, i, NULL FROM companies, unnest(ARRAY['I1','I2']) i;
  INSERT INTO inventory_lots (company_id, item_code) SELECT id, 'I1' FROM companies;
  INSERT INTO import_logs (company_id) SELECT id FROM companies;
  INSERT INTO system_config (company_id, key, value) SELECT id, 'cfg_' || slug, 'old' FROM companies;
  INSERT INTO system_config (company_id, key, value) SELECT id, 'last_sync_at', 'old' FROM companies WHERE slug = 'a';
$$;
SELECT t_reset37();

-- One write. Refused is -1 for an INSERT, 0 rows for UPDATE and DELETE.
CREATE FUNCTION public.t_w(p_label TEXT, p_user TEXT, p_sql TEXT, p_ok BOOLEAN, p_refused INT DEFAULT 0) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t_reset37();
  PERFORM t_eq(p_label, t_run(p_user, p_sql), CASE WHEN p_ok THEN 1 ELSE p_refused END);
END $$;

-- Every table and command as p_user on company p_co: ex = may import,
-- se = may edit settings, clr = may clear; p_vis = companies visible to read.
CREATE FUNCTION public.t_matrix37(l TEXT, u TEXT, p_co TEXT, ex BOOLEAN, se BOOLEAN, clr BOOLEAN, p_vis INT DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE co TEXT := quote_literal('00000000-0000-0000-0000-00000000000' || p_co); t TEXT;
BEGIN
  PERFORM t_reset37();
  FOREACH t IN ARRAY ARRAY['item_groups','warehouses','inventory_lots','import_logs'] LOOP
    PERFORM t_eq(l || ' select ' || t, t_run(u, 'SELECT 1 FROM ' || t), p_vis);
  END LOOP;
  PERFORM t_eq(l || ' select items', t_run(u, 'SELECT 1 FROM items'), p_vis * 2);
  PERFORM t_eq(l || ' select system_config', t_run(u, 'SELECT 1 FROM system_config WHERE key LIKE ''cfg%'''), p_vis);

  PERFORM t_w(l || ' items insert', u, format('INSERT INTO items (company_id, item_code) VALUES (%s,''N'')', co), ex, -1);
  PERFORM t_w(l || ' items upsert', u, format('INSERT INTO items (company_id, item_code, itemname) VALUES (%s,''I1'',''x'') ON CONFLICT (company_id, item_code) DO UPDATE SET itemname = EXCLUDED.itemname', co), ex, -1);
  PERFORM t_w(l || ' items update', u, format('UPDATE items SET itemname = ''x'' WHERE item_code = ''I1'' AND company_id = %s', co), ex);
  PERFORM t_w(l || ' items delete', u, format('DELETE FROM items WHERE item_code = ''I2'' AND company_id = %s', co), clr);
  PERFORM t_w(l || ' item_groups insert', u, format('INSERT INTO item_groups (company_id, group_code) VALUES (%s, 9)', co), ex, -1);
  PERFORM t_w(l || ' item_groups upsert', u, format('INSERT INTO item_groups (company_id, group_code, group_name) VALUES (%s, 1,''x'') ON CONFLICT (company_id, group_code) DO UPDATE SET group_name = EXCLUDED.group_name', co), ex, -1);
  PERFORM t_w(l || ' shelf life update', u, format('UPDATE item_groups SET shelf_life_days = 9 WHERE group_code = 1 AND company_id = %s', co), ex OR se);
  PERFORM t_w(l || ' item_groups delete', u, format('DELETE FROM item_groups WHERE group_code <> 0 AND company_id = %s', co), clr);
  PERFORM t_w(l || ' warehouses insert', u, format('INSERT INTO warehouses (company_id, code) VALUES (%s,''N'')', co), ex, -1);
  PERFORM t_w(l || ' warehouses upsert', u, format('INSERT INTO warehouses (company_id, code, whs_name) VALUES (%s,''W1'',''x'') ON CONFLICT (company_id, code) DO UPDATE SET whs_name = EXCLUDED.whs_name', co), ex, -1);
  PERFORM t_w(l || ' warehouses update', u, format('UPDATE warehouses SET whs_name = ''x'' WHERE company_id = %s', co), ex);
  PERFORM t_w(l || ' warehouses delete', u, format('DELETE FROM warehouses WHERE company_id = %s', co), clr);
  PERFORM t_w(l || ' lots insert', u, format('INSERT INTO inventory_lots (company_id, item_code) VALUES (%s,''I1'')', co), ex, -1);
  PERFORM t_w(l || ' lots update', u, format('UPDATE inventory_lots SET qty = 9 WHERE company_id = %s', co), ex);
  PERFORM t_w(l || ' lots delete', u, format('DELETE FROM inventory_lots WHERE company_id = %s', co), ex OR clr);
  PERFORM t_w(l || ' import_logs insert', u, format('INSERT INTO import_logs (company_id) VALUES (%s)', co), ex, -1);
  PERFORM t_w(l || ' import_logs update', u, format('UPDATE import_logs SET status = ''x'' WHERE company_id = %s', co), false);
  PERFORM t_w(l || ' import_logs delete', u, format('DELETE FROM import_logs WHERE company_id = %s', co), false);
  PERFORM t_w(l || ' config insert', u, format('INSERT INTO system_config (company_id, key, value) VALUES (%s,''new'',''x'')', co), se, -1);
  PERFORM t_w(l || ' config upsert', u, format('INSERT INTO system_config (company_id, key, value) VALUES (%s,''cfg_%s'',''x'') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', co, p_co), se, -1);
  PERFORM t_w(l || ' config update', u, format('UPDATE system_config SET value = ''x'' WHERE key LIKE ''cfg%%'' AND company_id = %s', co), se);
  PERFORM t_w(l || ' config delete', u, format('DELETE FROM system_config WHERE company_id = %s', co), false);
  -- last_sync_at is A's row, so only A's users can be tested on it.
  IF p_co = 'a' THEN
    PERFORM t_w(l || ' last_sync_at upsert', u, format('INSERT INTO system_config (company_id, key, value) VALUES (%s,''last_sync_at'',''x'') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', co), ex OR se, -1);
    PERFORM t_w(l || ' last_sync_at renamed', u, format('UPDATE system_config SET key = ''other'' WHERE key = ''last_sync_at'' AND company_id = %s', co), se,
      CASE WHEN ex THEN -1 ELSE 0 END);
  END IF;
END $$;

-- clear_all_data as p_user: 'ok' or the error it raised.
CREATE FUNCTION public.t_clear(p_user TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF t_run(p_user, 'SELECT clear_all_data()') = -1 THEN RETURN 'denied'; END IF;
  RETURN 'ok';
EXCEPTION WHEN raise_exception OR foreign_key_violation THEN
  RETURN CASE SQLSTATE WHEN 'P0001' THEN SQLERRM ELSE SQLSTATE END;
END $$;

-- clear_all_data() in a session that also has temporary tables of the same
-- names. Returns the outcome and the rows left in A and B, then undoes it.
CREATE FUNCTION public.t_clear_names(p_user TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r TEXT; a INT; b INT;
BEGIN
  PERFORM t_reset37();
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', (SELECT id::text FROM t_users WHERE name = p_user), true);
  BEGIN
    SET LOCAL ROLE authenticated;
    CREATE TEMP TABLE user_profiles (id UUID, company_id UUID, role TEXT, is_active BOOLEAN);
    INSERT INTO pg_temp.user_profiles VALUES (auth.uid(), '00000000-0000-0000-0000-00000000000b', 'admin', true);
    CREATE TEMP TABLE company_features (company_id UUID, feature_key TEXT, is_enabled BOOLEAN);
    CREATE TEMP TABLE role_permissions (company_id UUID, role TEXT, permission_key TEXT, is_enabled BOOLEAN);
    GRANT SELECT ON pg_temp.user_profiles, pg_temp.company_features, pg_temp.role_permissions TO PUBLIC;
    BEGIN
      PERFORM public.clear_all_data(); r := 'ok';
    EXCEPTION WHEN raise_exception THEN r := SQLERRM;
    END;
    RESET ROLE;
    SELECT count(*) FILTER (WHERE company_id::text LIKE '%a'), count(*) FILTER (WHERE company_id::text LIKE '%b')
      INTO a, b FROM public.items;
    r := format('%s A=%s B=%s', r, a, b);
    RAISE EXCEPTION USING ERRCODE = 'TUNDO';
  EXCEPTION WHEN SQLSTATE 'TUNDO' THEN NULL;
  END;
  RESET ROLE;
  RETURN r;
END $$;
