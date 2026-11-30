\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''

--                                          user           co  ex     se     clr
SELECT t_matrix37('A admin',               'a_admin',      'a', true,  true,  true);
SELECT t_matrix37('A supervisor',          'a_supervisor', 'a', true,  true,  false);
SELECT t_matrix37('A executive',           'a_executive',  'a', false, false, false);
SELECT t_matrix37('A staff',               'a_staff',      'a', false, false, false);
SELECT t_matrix37('A inactive supervisor', 'a_off_supervisor', 'a', false, false, false);
SELECT t_matrix37('A inactive admin',      'a_off_admin',  'a', false, false, false);
-- Defaults (tenant B has no role_permissions rows)
SELECT t_matrix37('B admin',               'b_admin',      'b', true,  true,  true);
SELECT t_matrix37('B supervisor',          'b_supervisor', 'b', true,  true,  false);
SELECT t_matrix37('B executive',           'b_executive',  'b', false, false, false);
SELECT t_matrix37('B staff',               'b_staff',      'b', false, false, false);
-- super_admin
SELECT t_matrix37('super own company',     'super',        'a', true,  true,  true,  2);
SELECT t_matrix37('super other company',   'super',        'b', true,  true,  true,  2);
SELECT t_matrix37('inactive super',        'super_off',    'a', false, false, false, 2);
-- Other tenant
SELECT t_matrix37('B admin on A',          'b_admin',      'a', false, false, false);
SELECT t_matrix37('B supervisor on A',     'b_supervisor', 'a', false, false, false);
SELECT t_matrix37('A admin on B',          'a_admin',      'b', false, false, false);
SELECT t_matrix37('A supervisor on B',     'a_supervisor', 'b', false, false, false);
SELECT t_matrix37('admin without company', 'no_company',   'a', false, false, false, 0);
SELECT t_matrix37('anon',                  'anon',         'a', false, false, false, 0);

-- ── One permission at a time (staff of A) ──
UPDATE role_permissions SET is_enabled = (permission_key = 'action.import.execute') WHERE company_id = :A AND role = 'staff';
SELECT t_matrix37('staff + import.execute', 'a_staff', 'a', true, false, false);
SELECT t_matrix37('staff + import.execute on B', 'a_staff', 'b', false, false, false);
UPDATE role_permissions SET is_enabled = (permission_key = 'action.settings.edit') WHERE company_id = :A AND role = 'staff';
SELECT t_matrix37('staff + settings.edit', 'a_staff', 'a', false, true, false);
SELECT t_matrix37('staff + settings.edit on B', 'a_staff', 'b', false, false, false);
UPDATE role_permissions SET is_enabled = (permission_key = 'action.import.clear') WHERE company_id = :A AND role = 'staff';
SELECT t_matrix37('staff + import.clear', 'a_staff', 'a', false, false, true);
SELECT t_matrix37('staff + import.clear on B', 'a_staff', 'b', false, false, false);
UPDATE role_permissions SET is_enabled = (permission_key = 'action.thresholds.edit') WHERE company_id = :A AND role = 'staff';
SELECT t_matrix37('staff + thresholds.edit', 'a_staff', 'a', false, false, false);
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'staff';
-- Supervisor with import switched off: the role alone no longer writes lots.
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'action.import.execute';
SELECT t_matrix37('supervisor, import off', 'a_supervisor', 'a', false, true, false);
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'action.import.execute';

-- ── Switched off for the company ──
INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES
  (:A, 'action.import.clear', false), (:A, 'action.settings.edit', false);
SELECT t_matrix37('A admin, clear+settings off', 'a_admin', 'a', true, false, false);
SELECT t_matrix37('super, clear+settings off',   'super',   'a', true, true,  true, 2);
SELECT t_reset37();
SELECT t_eq('clear_all_data admin, company off', t_clear('a_admin'), 'E_FORBIDDEN');
SELECT t_eq('clear_all_data other company unaffected', t_clear('b_admin'), 'ok');
DELETE FROM company_features;

-- ── A row cannot be moved to another company, with or without the key ──
SELECT t_w(t || ' moved to B', 'a_admin', format('UPDATE %s SET company_id = %L WHERE company_id = %L', t, :B, :A), false, -1)
FROM unnest(ARRAY['item_groups','warehouses','inventory_lots','system_config']) t;
SELECT t_w('items moved to B', 'a_admin', format('UPDATE items SET company_id = %L WHERE item_code = ''I2'' AND company_id = %L', :B, :A), false, -1);
-- An unscoped delete by an admin stops at their own company.
SELECT t_w('unscoped lots delete', 'a_admin', 'DELETE FROM inventory_lots WHERE id > 0', true);
SELECT t_eq('  B keeps its lot', (SELECT count(*) FROM inventory_lots WHERE company_id = :B), 1::bigint);
-- The exact statements the app sends for a super_admin stop at one company.
SELECT t_w('super scoped lot snapshot', 'super', format('DELETE FROM inventory_lots WHERE company_id = %L AND snapshot_date = current_date', :A), true);
SELECT t_eq('  B keeps its lot', (SELECT count(*) FROM inventory_lots WHERE company_id = :B), 1::bigint);
-- A tenant cannot overwrite a config key that another tenant holds.
SELECT t_w('B supervisor upserts A''s last_sync_at', 'b_supervisor', 'INSERT INTO system_config (key, value) VALUES (''last_sync_at'',''x'') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', false, -1);
SELECT t_w('B admin upserts A''s setting', 'b_admin', 'INSERT INTO system_config (key, value) VALUES (''cfg_a'',''x'') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', false, -1);
-- Defaulted company_id, the way the app writes logs and config.
SELECT t_w('default company log', 'a_supervisor', 'INSERT INTO import_logs (file_name) VALUES (''x'')', true);
SELECT t_w('default company config', 'b_supervisor', 'INSERT INTO system_config (key, value) VALUES (''new'',''x'')', true);

-- ── clear_all_data ──
SELECT t_reset37();
SELECT t_eq('clear: ' || u, t_clear(u), 'E_FORBIDDEN')
FROM unnest(ARRAY['a_supervisor','a_executive','a_staff','a_off_admin','super_off','no_company','b_supervisor','b_staff']) u;
SELECT t_eq('clear: anon', t_clear('anon'), 'denied');
SELECT t_eq('  nothing deleted', (SELECT count(*) FROM items), 4::bigint);
SELECT t_eq('clear: b_admin', t_clear('b_admin'), 'ok');
SELECT t_eq('  B empty', (SELECT count(*) FROM items WHERE company_id = :B) + (SELECT count(*) FROM inventory_lots WHERE company_id = :B)
  + (SELECT count(*) FROM import_logs WHERE company_id = :B), 0::bigint);
SELECT t_eq('  A kept', (SELECT count(*) FROM items WHERE company_id = :A) + (SELECT count(*) FROM inventory_lots WHERE company_id = :A)
  + (SELECT count(*) FROM import_logs WHERE company_id = :A), 4::bigint);
SELECT t_eq('  A''s last_sync_at kept', (SELECT value FROM system_config WHERE key = 'last_sync_at'), 'old');
SELECT t_eq('  master data kept', (SELECT count(*) FROM warehouses) + (SELECT count(*) FROM item_groups), 4::bigint);
SELECT t_reset37();
SELECT t_eq('clear: super clears own company', t_clear('super'), 'ok');
SELECT t_eq('  A empty, B kept', (SELECT string_agg(DISTINCT company_id::text, ',') FROM items), :B);
SELECT t_eq('  own last_sync_at reset', (SELECT value FROM system_config WHERE key = 'last_sync_at'), '');
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'staff' AND permission_key = 'action.import.clear';
SELECT t_reset37();
SELECT t_eq('clear: staff granted import.clear', t_clear('a_staff'), 'ok');
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'staff';
-- Purchase orders still pointing at items: all or nothing.
SELECT t_reset37();
INSERT INTO purchase_order_lines (company_id, item_code) VALUES (:A, 'I1');
SELECT t_eq('clear with purchase order lines', t_clear('a_admin'), '23503');
SELECT t_eq('  nothing deleted', (SELECT count(*) FROM inventory_lots WHERE company_id = :A), 1::bigint);

-- ── Shape ──
SELECT t_eq('policies', (SELECT string_agg(policyname, ',' ORDER BY policyname COLLATE "C") FROM pg_policies
  WHERE tablename IN ('items','item_groups','warehouses','inventory_lots','import_logs','system_config')),
  'import_logs_insert,import_logs_select,item_groups_delete,item_groups_insert,item_groups_select,item_groups_update,items_delete,items_insert,items_select,items_update,lots_delete,lots_insert,lots_select,lots_update,system_config_insert,system_config_select,system_config_update,warehouses_delete,warehouses_insert,warehouses_select,warehouses_update');
SELECT t_eq('anon cannot call clear_all_data', has_function_privilege('anon', 'clear_all_data()', 'EXECUTE'), false);
SELECT t_eq('clear_all_data search_path', (SELECT proconfig::text FROM pg_proc WHERE proname = 'clear_all_data'), '{"search_path=public, pg_temp"}');
DO $$
DECLARE l TEXT; plan TEXT := '';
BEGIN
  SET LOCAL ROLE authenticated;
  FOR l IN EXPLAIN (VERBOSE) UPDATE items SET itemname = 'x' LOOP plan := plan || l || E'\n'; END LOOP;
  RESET ROLE;
  PERFORM t_eq('v37 helper runs as InitPlan', plan LIKE '%InitPlan%' AND plan !~ 'Filter:.*user_has_permission', true);
END $$;
