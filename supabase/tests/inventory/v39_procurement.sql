\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''

--                                          user           co  create edit  delete
SELECT t_matrix39('39 A admin',               'a_admin',      'a', true,  true,  true);
SELECT t_matrix39('39 A supervisor',          'a_supervisor', 'a', false, false, false);
SELECT t_matrix39('39 A executive',           'a_executive',  'a', false, false, false);
SELECT t_matrix39('39 A staff',               'a_staff',      'a', false, false, false);
SELECT t_matrix39('39 A inactive supervisor', 'a_off_supervisor', 'a', false, false, false);
SELECT t_matrix39('39 A inactive admin',      'a_off_admin',  'a', false, false, false);
-- Defaults (tenant B has no role_permissions rows)
SELECT t_matrix39('39 B admin',               'b_admin',      'b', true,  true,  true);
SELECT t_matrix39('39 B supervisor',          'b_supervisor', 'b', false, false, false);
SELECT t_matrix39('39 B executive',           'b_executive',  'b', false, false, false);
SELECT t_matrix39('39 B staff',               'b_staff',      'b', false, false, false);
-- super_admin
SELECT t_matrix39('39 super own company',     'super',        'a', true,  true,  true,  2);
SELECT t_matrix39('39 super other company',   'super',        'b', true,  true,  true,  2);
SELECT t_matrix39('39 inactive super',        'super_off',    'a', false, false, false, 2);
-- Other tenant
SELECT t_matrix39('39 ' || u || ' on A', u, 'a', false, false, false) FROM unnest(ARRAY['b_admin','b_supervisor','b_executive','b_staff']) u;
SELECT t_matrix39('39 ' || u || ' on B', u, 'b', false, false, false) FROM unnest(ARRAY['a_admin','a_supervisor','a_executive','a_staff']) u;
SELECT t_matrix39('39 admin without company', 'no_company',   'a', false, false, false, 0);
SELECT t_matrix39('39 anon',                  'anon',         'a', false, false, false, 0);

-- ── One permission at a time (staff of A) ──
SELECT t_grant39('menu.procurement.suppliers', 'menu.procurement.orders', 'action.procurement.create');
SELECT t_matrix39('39 staff + create', 'a_staff', 'a', true, false, false);
SELECT t_matrix39('39 staff + create on B', 'a_staff', 'b', false, false, false);
SELECT t_grant39('menu.procurement.suppliers', 'menu.procurement.orders', 'action.procurement.edit');
SELECT t_matrix39('39 staff + edit', 'a_staff', 'a', false, true, false);
SELECT t_grant39('menu.procurement.suppliers', 'menu.procurement.orders', 'action.procurement.delete');
SELECT t_matrix39('39 staff + delete', 'a_staff', 'a', false, false, true);
-- One menu at a time, every action.
SELECT t_grant39('menu.procurement.suppliers', 'action.procurement.create', 'action.procurement.edit', 'action.procurement.delete');
SELECT t_matrix39('39 staff + suppliers menu', 'a_staff', 'a', true, true, true, 1, true, false);
SELECT t_grant39('menu.procurement.orders', 'action.procurement.create', 'action.procurement.edit', 'action.procurement.delete');
SELECT t_matrix39('39 staff + orders menu', 'a_staff', 'a', true, true, true, 1, false, true);
-- Actions without a menu, menus without an action, unrelated keys.
SELECT t_grant39('action.procurement.create', 'action.procurement.edit', 'action.procurement.delete');
SELECT t_matrix39('39 staff, actions only', 'a_staff', 'a', false, false, false);
SELECT t_grant39('menu.procurement.suppliers', 'menu.procurement.orders', 'menu.procurement.transit');
SELECT t_matrix39('39 staff, menus only', 'a_staff', 'a', false, false, false);
SELECT t_grant39(VARIADIC '{}');
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'staff';
SELECT t_matrix39('39 staff, every inventory key', 'a_staff', 'a', false, false, false);
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'staff';

-- ── Switched off for the company ──
-- The state production is in: the menus are off.
INSERT INTO company_features (company_id, feature_key, is_enabled)
SELECT :A, 'menu.procurement.' || k, false FROM unnest(ARRAY['suppliers','orders','transit']) k;
SELECT t_matrix39('39 A admin, menus off', 'a_admin', 'a', false, false, false);
SELECT t_matrix39('39 A supervisor, menus off', 'a_supervisor', 'a', false, false, false);
SELECT t_grant39('menu.procurement.suppliers', 'menu.procurement.orders', 'action.procurement.create', 'action.procurement.edit', 'action.procurement.delete');
SELECT t_matrix39('39 staff granted, menus off', 'a_staff', 'a', false, false, false);
SELECT t_grant39(VARIADIC '{}');
SELECT t_matrix39('39 super, menus off', 'super', 'a', true, true, true, 2);
SELECT t_matrix39('39 B admin, A off', 'b_admin', 'b', true, true, true);
DELETE FROM company_features;
INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES (:A, 'action.procurement.edit', false);
SELECT t_matrix39('39 A admin, edit off', 'a_admin', 'a', true, false, true);
DELETE FROM company_features;

-- ── A row cannot be moved to, or taken from, another company ──
SELECT t_w39('39 ' || t || ' moved to B', 'a_admin', format('UPDATE %s SET company_id = %L WHERE company_id = %L AND %s', t, :B, :A, f), false, -1)
FROM (VALUES ('suppliers','supplier_code = ''T_a'''), ('purchase_orders','po_number = ''Q_a'''), ('purchase_order_lines','true')) v(t, f);
SELECT t_w39('39 A admin upserts B''s supplier', 'a_admin', 'INSERT INTO suppliers (supplier_code, supplier_name) VALUES (''T_b'',''x'') ON CONFLICT (supplier_code) DO UPDATE SET supplier_name = EXCLUDED.supplier_name', false, -1);
SELECT t_w39('39 unscoped line delete', 'a_admin', 'DELETE FROM purchase_order_lines WHERE id > 0', true);
SELECT t_eq('  B keeps its line', (SELECT count(*) FROM purchase_order_lines WHERE company_id = :B), 1::bigint);
-- No WHERE: a WHERE clause would also bring in the SELECT policy, which hides
-- the other company's rows by itself. A USING or WITH CHECK without the
-- company would delete or change both companies' rows here.
SELECT t_reset39();
DELETE FROM purchase_order_lines WHERE company_id = :B;  -- the order has no line left to cascade to
SELECT t_eq('39 bare delete of lines, B admin', t_run('b_admin', 'DELETE FROM purchase_order_lines'), 0);
SELECT t_eq('  A keeps its line', (SELECT count(*) FROM purchase_order_lines WHERE company_id = :A), 1::bigint);
SELECT t_reset39();
SELECT t_eq('39 bare delete of orders, B admin', t_run('b_admin', 'DELETE FROM purchase_orders'), 2);
SELECT t_eq('  A keeps its orders', (SELECT count(*) FROM purchase_orders WHERE company_id = :A), 2::bigint);
SELECT t_reset39();
DELETE FROM purchase_order_lines; DELETE FROM purchase_orders;
SELECT t_eq('39 bare delete of suppliers, B admin', t_run('b_admin', 'DELETE FROM suppliers'), 2);
SELECT t_eq('  A keeps its suppliers', (SELECT count(*) FROM suppliers WHERE company_id = :A), 2::bigint);
SELECT t_reset39();
SELECT t_eq('39 bare update of ' || t, t_run('b_admin', format('UPDATE %s SET %s', t, x)), n)
FROM (VALUES ('suppliers','supplier_name = ''x''',2), ('purchase_orders','status = ''shipped''',2), ('purchase_order_lines','status = ''partial''',1)) v(t, x, n);
SELECT t_eq('  A unchanged', (SELECT count(*) FROM suppliers WHERE company_id = :A AND supplier_name = 'n') + (SELECT count(*) FROM purchase_orders WHERE company_id = :A AND status = 'draft')
  + (SELECT count(*) FROM purchase_order_lines WHERE company_id = :A AND status = 'pending'), 5::bigint);
SELECT t_w39('39 default company', 'b_admin', 'INSERT INTO suppliers (supplier_code, supplier_name) VALUES (''N'',''n'')', true);
SELECT t_eq('  is the caller''s', (SELECT company_id FROM suppliers WHERE supplier_code = 'N'), :B::uuid);

-- ── clear_all_data ──
CREATE FUNCTION t_po() RETURNS TEXT LANGUAGE sql AS $$
  SELECT (SELECT string_agg(supplier_code, ',' ORDER BY supplier_code) FROM suppliers) || ' ' ||
    (SELECT COALESCE(string_agg(po_number, ',' ORDER BY po_number), '') FROM purchase_orders) || ' ' ||
    (SELECT COALESCE(string_agg(po_number || '/' || right(company_id::text, 1), ',' ORDER BY po_number), '') FROM purchase_order_lines) || ' ' ||
    (SELECT string_agg(DISTINCT right(company_id::text, 1), '') FROM items) $$;
SELECT t_reset39();
SELECT t_eq('39 clear: ' || u, t_clear(u), 'E_FORBIDDEN'::text)
FROM unnest(ARRAY['a_supervisor','a_executive','a_staff','a_off_admin','a_off_supervisor','super_off','no_company','b_supervisor','b_executive','b_staff']) u;
SELECT t_eq('39 clear: anon', t_clear('anon'), 'denied'::text);
SELECT t_eq('  nothing deleted', t_po(), 'S_a,S_b,T_a,T_b P_a,P_b,Q_a,Q_b P_a/a,P_b/b ab'::text);
SELECT t_eq('39 clear with lines: a_admin', t_clear('a_admin'), 'ok'::text);
SELECT t_eq('  A''s orders and items gone, suppliers and B kept', t_po(), 'S_a,S_b,T_a,T_b P_b,Q_b P_b/b b'::text);
SELECT t_reset39();
SELECT t_eq('39 clear with lines: b_admin', t_clear('b_admin'), 'ok'::text);
SELECT t_eq('  A kept', t_po(), 'S_a,S_b,T_a,T_b P_a,Q_a P_a/a a'::text);
SELECT t_reset39();
SELECT t_eq('39 clear with lines: super', t_clear('super'), 'ok'::text);
SELECT t_eq('  own company only', t_po(), 'S_a,S_b,T_a,T_b P_b,Q_b P_b/b b'::text);
-- Follows import.clear, not the procurement keys.
INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES (:A, 'menu.procurement.orders', false);
SELECT t_reset39();
SELECT t_eq('39 clear, procurement off', t_clear('a_admin'), 'ok'::text);
SELECT t_eq('  cleared', t_po(), 'S_a,S_b,T_a,T_b P_b,Q_b P_b/b b'::text);
DELETE FROM company_features;
INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES (:A, 'action.import.clear', false);
SELECT t_reset39();
SELECT t_eq('39 clear, import.clear off', t_clear('a_admin'), 'E_FORBIDDEN'::text);
DELETE FROM company_features;
-- A line of B under A's order: neither the line nor its order goes.
SELECT t_reset39();
INSERT INTO purchase_order_lines (po_number, item_code, warehouse, ordered_qty, company_id) VALUES ('P_a', 'I2', 'W1', 1, :B);
SELECT t_eq('39 clear beside another company''s line', t_clear('a_admin'), 'ok'::text);
SELECT t_eq('  the other line stays', t_po(), 'S_a,S_b,T_a,T_b P_a,P_b,Q_b P_a/b,P_b/b b'::text);
SELECT t_eq('39 unqualified names', (SELECT count(*) FROM regexp_matches(
  (SELECT prosrc FROM pg_proc WHERE proname = 'clear_all_data'), '(?:DELETE FROM|INTO|SELECT 1 FROM)\s+(?!public\.|v_)\w+', 'g')), 0::bigint);
SELECT t_eq('39 search_path', (SELECT proconfig::text FROM pg_proc WHERE proname = 'clear_all_data'), '{"search_path=public, pg_temp"}'::text);
SELECT t_eq('39 anon cannot call clear_all_data', has_function_privilege('anon', 'clear_all_data()', 'EXECUTE'), false);

-- ── receive_po_line is unchanged and not affected by the new policies ──
SELECT t_eq('39 receive ' || u, t_receive(u), w) FROM (VALUES ('a_admin','ok'), ('a_supervisor','ok'), ('super','ok'),
  ('a_executive','E_FORBIDDEN'), ('a_staff','E_FORBIDDEN'), ('a_off_supervisor','E_FORBIDDEN'), ('a_off_admin','E_FORBIDDEN'),
  ('b_admin','E_NOT_FOUND'), ('no_company','E_FORBIDDEN'), ('anon','denied')) v(u, w);
SELECT t_receive('a_admin');
SELECT t_eq('39 receive completes line and order', (SELECT l.status || ' ' || o.status FROM purchase_order_lines l JOIN purchase_orders o USING (po_number) WHERE po_number = 'P_a'), 'complete arrived'::text);

-- ── Shape ──
SELECT t_eq('39 policies', (SELECT string_agg(policyname, ',' ORDER BY policyname COLLATE "C") FROM pg_policies
  WHERE tablename IN ('suppliers','purchase_orders','purchase_order_lines')),
  'pol_delete,pol_insert,pol_select,pol_update,purchase_orders_delete,purchase_orders_insert,purchase_orders_select,purchase_orders_update,suppliers_delete,suppliers_insert,suppliers_select,suppliers_update'::text);
SELECT t_eq('39 write policies are for authenticated only', (SELECT count(*) FROM pg_policies
  WHERE tablename IN ('suppliers','purchase_orders','purchase_order_lines') AND roles <> '{authenticated}'), 0::bigint);
SELECT t_eq('39 helpers wrapped', (SELECT count(*) FROM pg_policies
  WHERE tablename IN ('suppliers','purchase_orders','purchase_order_lines') AND cmd <> 'SELECT'
    AND regexp_replace(COALESCE(qual,'') || COALESCE(with_check,''), 'SELECT (public\.)?(user_has_permission|get_my_company_id|get_my_role)\(', '', 'g')
        ~ '(user_has_permission|get_my_company_id|get_my_role)\('), 0::bigint);
DROP FUNCTION t_po();
