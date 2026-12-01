-- Settings per company (v43, v44). Run after each: :stage is 43 or 44.
CREATE OR REPLACE FUNCTION public.t_sql(p_sql TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RETURN 'ok'; EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE; END $$;

-- ── What may be stored ───────────────────────────────────────────────────────
DELETE FROM system_config; DELETE FROM stock_thresholds; DELETE FROM app_settings;
SELECT t_eq(:'stage' || ' shelf life ' || v, t_sql(format(
  'INSERT INTO system_config (company_id, key, value) VALUES (''00000000-0000-0000-0000-00000000000a'', ''default_shelf_life_days'', %L); DELETE FROM system_config', v)), w)
FROM (VALUES ('1','ok'), ('365','ok'), ('36500','ok'), ('','23514'), ('0','23514'), ('-5','23514'), ('1.5','23514'), ('36501','23514'),
  ('999999999999','23514'), ('x','23514'), (E'365\n','23514')) t(v, w);
SELECT t_eq(:'stage' || ' other keys are free', t_sql('INSERT INTO system_config (company_id, key, value) VALUES (''00000000-0000-0000-0000-00000000000a'', ''vv_x'', ''1.5''); DELETE FROM system_config'), 'ok');
SELECT t_eq(:'stage' || ' threshold ' || v, t_sql(format(
  'INSERT INTO stock_thresholds (company_id, item_code, warehouse, min_level, reorder_point, max_level) VALUES (''00000000-0000-0000-0000-00000000000a'', ''I1'', ''W1'', %s); DELETE FROM stock_thresholds', v)), w)
FROM (VALUES ('0,0,NULL','ok'), ('5,0,NULL','ok'), ('5,6,7','ok'), ('NULL,NULL,NULL','ok'), ('-1,0,NULL','23514'), ('0,-1,NULL','23514'), ('0,0,-1','23514')) t(v, w);
SELECT t_eq(:'stage' || ' hold hours ' || COALESCE(v, 'NULL'), t_sql(format(
  'INSERT INTO app_settings (company_id, key, value) VALUES (''00000000-0000-0000-0000-00000000000a'', ''allocation_hold_hours'', %L); DELETE FROM app_settings', v)), w)
FROM (VALUES (NULL,'ok'), ('null','ok'), ('1','ok'), ('8760','ok'), ('0','23514'), ('1.5','23514'), ('8761','23514'), ('99999999999','23514'), ('"24"','23514'), ('[]','23514')) t(v, w);
SELECT t_eq(:'stage' || ' other settings are free', t_sql('INSERT INTO app_settings (company_id, key, value) VALUES (''00000000-0000-0000-0000-00000000000a'', ''allocator_roles'', ''["sales"]''); DELETE FROM app_settings'), 'ok');

-- ── Expiry of an item: own group, own company's setting, 365 ─────────────────
DELETE FROM items WHERE item_code LIKE 'X%';
INSERT INTO item_groups (company_id, group_code, group_name, shelf_life_days)
  SELECT id, g, 'x', CASE g WHEN 950 THEN 30 END FROM companies, unnest(ARRAY[950, 951]) g ON CONFLICT DO NOTHING;
INSERT INTO system_config (company_id, key, value) VALUES ('00000000-0000-0000-0000-00000000000a', 'default_shelf_life_days', '100');
INSERT INTO items (company_id, item_code, group_code) SELECT id, 'X' || g, g FROM companies, unnest(ARRAY[950, 951]) g;
SELECT t_eq(:'stage' || ' expiry ' || item_code || ' of ' || right(company_id::text, 1), expire_date - current_date,
  CASE WHEN group_code = 950 THEN 30 WHEN company_id::text LIKE '%a' THEN 100 ELSE 365 END)
FROM items WHERE item_code LIKE 'X%';
-- A value from before the CHECK does not stop the write.
BEGIN;
ALTER TABLE system_config DROP CONSTRAINT system_config_shelf_life_check;
UPDATE system_config SET value = '1.5' WHERE key = 'default_shelf_life_days';
INSERT INTO items (company_id, item_code, group_code) VALUES ('00000000-0000-0000-0000-00000000000a', 'X9', 951);
SELECT (expire_date - current_date)::text AS days FROM items WHERE item_code = 'X9' \gset
ROLLBACK;
SELECT t_eq(:'stage' || ' old bad value', :'days'::text, '365'::text);
SELECT t_eq(:'stage' || ' trigger function is not callable', has_function_privilege('anon', 'fn_auto_expire_date()', 'EXECUTE') OR has_function_privilege('authenticated', 'fn_auto_expire_date()', 'EXECUTE'), false);
-- A user whose items are written through the API.
SELECT t_eq(:'stage' || ' importer writes an item', t_run('a_supervisor', 'INSERT INTO items (item_code, group_code) VALUES (''X8'', 951)'), 1);
SELECT t_eq(:'stage' || '   with the own fallback', (SELECT expire_date - current_date FROM items WHERE item_code = 'X8'), 100);
DELETE FROM items WHERE item_code LIKE 'X%'; DELETE FROM item_groups WHERE group_code IN (950, 951); DELETE FROM system_config;

-- ── The new frontend's upsert ────────────────────────────────────────────────
SELECT t_eq(:'stage' || ' upsert by ' || u, t_run(u, format(
  'INSERT INTO system_config (company_id, key, value) VALUES (''00000000-0000-0000-0000-00000000000a'', ''ai_provider'', %L) ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value', u)), w)
FROM (VALUES (1, 'a_admin', 1), (2, 'a_admin', 1), (3, 'a_staff', -1), (4, 'b_admin', -1), (5, 'anon', -1)) t(o, u, w) ORDER BY o;
SELECT t_eq(:'stage' || '   value', (SELECT string_agg(value, ',') FROM system_config WHERE key = 'ai_provider'), 'a_admin');
