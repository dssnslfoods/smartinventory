-- receive_po_line after v40. t_state40 is everything a receipt writes.
\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''

SELECT t_eq('40 defaults: ' || u, t_receive(u, c), w) FROM (VALUES
  ('a_admin','a','ok'), ('b_admin','b','ok'), ('super','a','ok'),
  -- A supervisor holds import.execute; nobody below admin holds the menu by default.
  ('a_supervisor','a','E_FORBIDDEN'), ('b_supervisor','b','E_FORBIDDEN'),
  ('a_executive','a','E_FORBIDDEN'), ('a_staff','a','E_FORBIDDEN'),
  ('b_executive','b','E_FORBIDDEN'), ('b_staff','b','E_FORBIDDEN'),
  ('a_off_supervisor','a','E_FORBIDDEN'), ('a_off_admin','a','E_FORBIDDEN'), ('super_off','a','E_FORBIDDEN'),
  ('no_company','a','E_FORBIDDEN'), ('anon','a','denied'),
  -- Another company's order does not exist for the caller.
  ('a_admin','b','E_NOT_FOUND'), ('b_admin','a','E_NOT_FOUND'), ('super','b','E_NOT_FOUND')) v(u, c, w);

-- A super_admin with no company, and a line under another company's order.
SET session_replication_role = replica;  -- set-up, past the profile guards
UPDATE user_profiles SET company_id = NULL WHERE full_name = 'super';
RESET session_replication_role;
SELECT t_eq('40 super without company', t_receive('super'), 'E_FORBIDDEN');
SET session_replication_role = replica;
UPDATE user_profiles SET company_id = :A WHERE full_name = 'super';
RESET session_replication_role;
SELECT t_reset39();
INSERT INTO purchase_order_lines (po_number, item_code, warehouse, ordered_qty, company_id) VALUES ('P_b', 'I2', 'W1', 1, :A);
SELECT t_eq('40 own line of another company''s order', t_run('a_admin', 'SELECT receive_po_line(''P_b'',''I2'',''W1'',1)'), 1);
SELECT t_eq('  that order is untouched', (SELECT status FROM purchase_orders WHERE po_number = 'P_b'), 'draft');

-- ── One permission at a time ──
SELECT t_grant39('menu.procurement.orders');
SELECT t_eq('40 staff, menu only', t_receive('a_staff'), 'E_FORBIDDEN');
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'staff' AND permission_key = 'action.import.execute';
SELECT t_eq('40 staff, menu + import', t_receive('a_staff'), 'ok');
SELECT t_eq('40 staff, menu + import, on B', t_receive('a_staff', 'b'), 'E_NOT_FOUND');
SELECT t_grant39('menu.procurement.suppliers', 'menu.procurement.transit', 'action.procurement.create', 'action.procurement.edit', 'action.procurement.delete');
SELECT t_eq('40 staff, import + every other procurement key', t_receive('a_staff'), 'E_FORBIDDEN');
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'staff' AND permission_key = 'action.import.execute';
SELECT t_grant39('menu.procurement.orders', 'action.procurement.edit');
SELECT t_eq('40 staff, menu + procurement.edit', t_receive('a_staff'), 'E_FORBIDDEN');
SELECT t_grant39(VARIADIC '{}');
INSERT INTO role_permissions (company_id, role, permission_key, is_enabled) VALUES (:A, 'supervisor', 'menu.procurement.orders', true);
SELECT t_eq('40 supervisor, menu granted', t_receive('a_supervisor'), 'ok');
SELECT t_eq('40 inactive supervisor, menu granted', t_receive('a_off_supervisor'), 'E_FORBIDDEN');
UPDATE role_permissions SET is_enabled = false WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'action.import.execute';
SELECT t_eq('40 supervisor, menu granted, import off', t_receive('a_supervisor'), 'E_FORBIDDEN');
UPDATE role_permissions SET is_enabled = true WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'action.import.execute';

-- ── Each switch off for the company (supervisor still holds both keys) ──
CREATE FUNCTION t_switch40(p_key TEXT, p_user TEXT, c TEXT, p_want TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES ('00000000-0000-0000-0000-00000000000a', p_key, false);
  PERFORM t_eq('40 ' || p_key || ' off: ' || p_user, t_receive(p_user, c), p_want);
  DELETE FROM company_features;
END $$;
SELECT t_switch40(k, u, c, w) FROM unnest(ARRAY['action.import.execute','menu.procurement.orders']) k,
  (VALUES ('a_admin','a','E_FORBIDDEN'), ('a_supervisor','a','E_FORBIDDEN'), ('super','a','ok'), ('b_admin','b','ok')) v(u, c, w);
SELECT t_switch40(k, 'a_admin', 'a', 'ok') FROM unnest(ARRAY['menu.procurement.suppliers','menu.procurement.transit','action.procurement.edit','action.import.clear']) k;
DROP FUNCTION t_switch40(TEXT, TEXT, TEXT, TEXT);
DELETE FROM role_permissions WHERE company_id = :A AND role = 'supervisor' AND permission_key = 'menu.procurement.orders';

-- ── Temporary tables of the same names change nothing ──
CREATE FUNCTION t_names40(p_user TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r TEXT; n TEXT;
BEGIN
  PERFORM t_reset39();
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', (SELECT id::text FROM t_users WHERE name = p_user), true);
  BEGIN
    SET LOCAL ROLE authenticated;
    CREATE TEMP TABLE user_profiles (id UUID, company_id UUID, role TEXT, is_active BOOLEAN);
    INSERT INTO pg_temp.user_profiles VALUES (auth.uid(), '00000000-0000-0000-0000-00000000000b', 'admin', true);
    CREATE TEMP TABLE role_permissions (company_id UUID, role TEXT, permission_key TEXT, is_enabled BOOLEAN);
    CREATE TEMP TABLE company_features (company_id UUID, feature_key TEXT, is_enabled BOOLEAN);
    CREATE TEMP TABLE purchase_order_lines (id BIGINT, po_number TEXT, item_code TEXT, warehouse TEXT, company_id UUID, ordered_qty NUMERIC, received_qty NUMERIC, status TEXT);
    GRANT ALL ON pg_temp.user_profiles, pg_temp.role_permissions, pg_temp.company_features, pg_temp.purchase_order_lines TO PUBLIC;
    BEGIN
      PERFORM public.receive_po_line('P_b', 'I1', 'W1', 10); r := 'ok';
    EXCEPTION WHEN raise_exception THEN r := SQLERRM;
    END;
    RESET ROLE;
    RAISE EXCEPTION USING ERRCODE = 'TUNDO';
  EXCEPTION WHEN SQLSTATE 'TUNDO' THEN NULL;
  END;
  RESET ROLE;
  RETURN r;
END $$;
SELECT t_eq('40 names: ' || u, t_names40(u), w) FROM (VALUES ('a_staff','E_FORBIDDEN'), ('a_off_admin','E_FORBIDDEN'),
  ('no_company','E_FORBIDDEN'), ('a_admin','E_NOT_FOUND'), ('b_admin','ok')) v(u, w);
DROP FUNCTION t_names40(TEXT);
SELECT t_eq('40 unqualified names', (SELECT count(*) FROM regexp_matches(
  (SELECT prosrc FROM pg_proc WHERE proname = 'receive_po_line'), '(?:FROM|INTO|^\s*UPDATE)\s+(?!public\.|v_)\w+', 'gn')), 0::bigint);

-- ── Shape: one function, same signature, grants as on production ──
SELECT t_eq('40 shape', (SELECT string_agg(oid::regprocedure::text || ' ' || pg_get_function_result(oid) || ' ' || prosecdef || ' ' || proconfig::text, ';')
  FROM pg_proc WHERE proname = 'receive_po_line'),
  'receive_po_line(text,text,text,numeric,numeric) void true {"search_path=public, pg_temp"}');
SELECT t_eq('40 default price', (SELECT pg_get_function_arguments(oid) LIKE '%p_unit_price numeric DEFAULT NULL%' FROM pg_proc WHERE proname = 'receive_po_line'), true);
SELECT t_eq('40 execute: ' || r, has_function_privilege(r, 'receive_po_line(text,text,text,numeric,numeric)', 'EXECUTE'), r = 'authenticated')
FROM unnest(ARRAY['anon','authenticated']) r;
SELECT t_eq('40 not granted to PUBLIC', (SELECT count(*) FROM pg_proc, aclexplode(proacl) a WHERE proname = 'receive_po_line' AND a.grantee = 0), 0::bigint);
