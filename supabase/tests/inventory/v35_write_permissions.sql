\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''

-- ── Roles with rows in role_permissions (tenant A) ──
--                                        user          co  tx     th     txdel  thdel
SELECT t_matrix('A admin',               'a_admin',      'a', true,  true,  true,  true);
SELECT t_matrix('A supervisor',          'a_supervisor', 'a', true,  true,  true,  true);
SELECT t_matrix('A executive',           'a_executive',  'a', false, false, false, false);
SELECT t_matrix('A staff',               'a_staff',      'a', false, false, false, false);
SELECT t_matrix('A inactive supervisor', 'a_off_supervisor','a', false, false, false, false);
SELECT t_matrix('A inactive admin',      'a_off_admin',  'a', false, false, false, false);
-- ── Roles on the built-in defaults (tenant B) ──
SELECT t_matrix('B admin',               'b_admin',      'b', true,  true,  true,  true);
SELECT t_matrix('B supervisor',          'b_supervisor', 'b', true,  true,  true,  true);
SELECT t_matrix('B executive',           'b_executive',  'b', false, false, false, false);
SELECT t_matrix('B staff',               'b_staff',      'b', false, false, false, false);
-- ── super_admin writes any company; an inactive one writes none ──
SELECT t_matrix('super own company',     'super',        'a', true,  true,  true,  true, 2);
SELECT t_matrix('super other company',   'super',        'b', true,  true,  true,  true, 2);
SELECT t_matrix('inactive super',        'super_off',    'a', false, false, false, false, 2);
-- ── Other tenant: refused whatever the permission ──
SELECT t_matrix('B admin on A',          'b_admin',      'a', false, false, false, false);
SELECT t_matrix('B supervisor on A',     'b_supervisor', 'a', false, false, false, false);
SELECT t_matrix('A admin on B',          'a_admin',      'b', false, false, false, false);
SELECT t_matrix('A supervisor on B',     'a_supervisor', 'b', false, false, false, false);
-- ── No company, not signed in ──
SELECT t_matrix('admin without company', 'no_company',   'a', false, false, false, false, 0);
SELECT t_matrix('anon',                  'anon',         'a', false, false, false, false, 0);

-- A row cannot be moved into another company, nor an unscoped delete reach it.
SELECT t_reset();
SELECT t_eq('A admin cannot move a transaction to B',
  t_run('a_admin', 'UPDATE inventory_transactions SET company_id = ' || quote_literal(:B)), -1);
SELECT t_eq('A admin cannot move a threshold to B',
  t_run('a_admin', 'UPDATE stock_thresholds SET company_id = ' || quote_literal(:B)), -1);
SELECT t_eq('A admin unscoped Replace All hits A only', t_run('a_admin', 'DELETE FROM inventory_transactions WHERE id > 0'), 1);
SELECT t_eq('  and B keeps its row', (SELECT count(*) FROM inventory_transactions WHERE company_id = :B), 1::bigint);

-- company_id from the column default also passes.
SELECT t_reset();
SELECT t_eq('default company_id, supervisor', t_run('a_supervisor', 'INSERT INTO inventory_transactions (trans_num, item_code) VALUES (7,''I1'')'), 1);
SELECT t_eq('default company_id, staff', t_run('a_staff', 'INSERT INTO inventory_transactions (trans_num, item_code) VALUES (8,''I1'')'), -1);

-- ── One permission at a time (staff of A; its other keys stay off) ──
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'staff' AND permission_key = 'action.thresholds.edit';
SELECT t_matrix('staff + thresholds.edit', 'a_staff', 'a', false, true, false, true);
SELECT t_matrix('staff + thresholds.edit on B', 'a_staff', 'b', false, false, false, false);
UPDATE role_permissions SET is_enabled = (permission_key = 'action.import.execute') WHERE company_id = :A AND role = 'staff';
SELECT t_matrix('staff + import.execute', 'a_staff', 'a', true, true, true, false);
UPDATE role_permissions SET is_enabled = (permission_key = 'action.import.clear') WHERE company_id = :A AND role = 'staff';
SELECT t_matrix('staff + import.clear', 'a_staff', 'a', false, false, true, true);

-- clear_all_data (v15) keeps its own rule.
SELECT t_reset();
DO $$ BEGIN
  PERFORM t_run('a_executive', 'SELECT clear_all_data()');
  PERFORM t_eq('clear_all_data executive raises', 'no error', 'E_FORBIDDEN');
EXCEPTION WHEN raise_exception THEN
  PERFORM t_eq('clear_all_data executive raises', SQLERRM, 'E_FORBIDDEN');
END $$;
SELECT t_eq('  and nothing was deleted', (SELECT count(*) FROM inventory_transactions), 2::bigint);
SELECT t_run('a_staff', 'SELECT clear_all_data()');
SELECT t_eq('clear_all_data with import.clear empties A', (SELECT count(*) FROM inventory_transactions WHERE company_id = :A), 0::bigint);
SELECT t_eq('clear_all_data leaves B', (SELECT count(*) FROM inventory_transactions WHERE company_id = :B), 1::bigint);
INSERT INTO items (company_id, item_code) SELECT :A, i FROM unnest(ARRAY['I1','I2','I3']) i ON CONFLICT DO NOTHING;
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'staff';

-- ── A permission switched off for the role, default or not ──
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'action.thresholds.edit';
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'action.import.execute';
SELECT t_matrix('supervisor with both off', 'a_supervisor', 'a', false, false, false, false);
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'supervisor' AND permission_key LIKE 'action.%' AND permission_key <> 'action.import.clear';

-- One row for a role replaces all its defaults, as in authStore.
INSERT INTO role_permissions (company_id, role, permission_key, is_enabled) VALUES (:B, 'supervisor', 'menu.dashboard', true);
SELECT t_matrix('B supervisor, rows but not these keys', 'b_supervisor', 'b', false, false, false, false);
DELETE FROM role_permissions WHERE company_id = :B;
-- A row for another company's role changes nothing here (B has none again).
SELECT t_matrix('B supervisor back on defaults', 'b_supervisor', 'b', true, true, true, true);

-- ── Switched off for the company: beats role rows, defaults and admin ──
INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES
  (:A, 'action.import.execute', false), (:A, 'action.thresholds.edit', false), (:A, 'action.import.clear', false),
  (:B, 'action.import.execute', false), (:B, 'action.thresholds.edit', true);
SELECT t_matrix('A admin, company off',      'a_admin',      'a', false, false, false, false);
SELECT t_matrix('A supervisor, company off', 'a_supervisor', 'a', false, false, false, false);
SELECT t_matrix('super, company off',        'super',        'a', true,  true,  true,  true, 2);
SELECT t_matrix('B supervisor, import off',  'b_supervisor', 'b', false, true,  false, true);
SELECT t_matrix('B admin, import off',       'b_admin',      'b', false, true,  true,  true);
-- A switched-off menu does not switch off the action (production: menu.alerts).
DELETE FROM company_features;
INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES (:A, 'menu.alerts', false);
SELECT t_matrix('A supervisor, menu.alerts off', 'a_supervisor', 'a', true, true, true, true);
DELETE FROM company_features;

-- ── SQL Editor and service role bypass RLS (seeds) ──
SELECT t_reset();
INSERT INTO stock_thresholds (company_id, item_code, warehouse) VALUES (:A, 'I3', 'W1');
SELECT t_eq('postgres seed insert', (SELECT count(*) FROM stock_thresholds WHERE item_code = 'I3'), 1::bigint);

-- ── Shape ──
SELECT t_eq('policies', (SELECT string_agg(policyname, ',' ORDER BY policyname) FROM pg_policies WHERE tablename IN ('inventory_transactions','stock_thresholds')),
  'thresholds_delete,thresholds_insert,thresholds_select,thresholds_update,transactions_delete,transactions_insert,transactions_select,transactions_update');
SELECT t_eq('anon cannot call helper', has_function_privilege('anon', 'user_has_permission(text)', 'EXECUTE'), false);
SELECT t_eq('authenticated can call helper', has_function_privilege('authenticated', 'user_has_permission(text)', 'EXECUTE'), true);
SELECT t_eq('helper search_path', (SELECT proconfig::text FROM pg_proc WHERE proname = 'user_has_permission'), '{search_path=public}');
SELECT t_eq('unknown key', (SELECT user_has_permission('nope')), false);
-- Once per statement, not per row: the helper must sit in an InitPlan.
SELECT t_reset();
DO $$
DECLARE l TEXT; plan TEXT := '';
BEGIN
  SET LOCAL ROLE authenticated;
  FOR l IN EXPLAIN (VERBOSE) DELETE FROM inventory_transactions WHERE id > 0 LOOP plan := plan || l || E'\n'; END LOOP;
  RESET ROLE;
  PERFORM t_eq('helper runs as InitPlan', plan LIKE '%InitPlan%' AND plan !~ 'Filter:.*user_has_permission', true);
END $$;
