-- Tenant A has permission rows for supervisor, executive and staff (the state
-- production is in). Tenant B has none, so the defaults apply there.
INSERT INTO companies (id, slug, name) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a', 'A'),
  ('00000000-0000-0000-0000-00000000000b', 'b', 'B');
CREATE TABLE public.t_users (name TEXT PRIMARY KEY, id UUID DEFAULT gen_random_uuid());
GRANT SELECT ON t_users TO anon, authenticated;
INSERT INTO t_users (name) VALUES
  ('a_admin'),('a_supervisor'),('a_executive'),('a_staff'),('a_off_supervisor'),('a_off_admin'),
  ('b_admin'),('b_supervisor'),('b_executive'),('b_staff'),
  ('super'),('super_off'),('no_company');
INSERT INTO auth.users SELECT id FROM t_users;
INSERT INTO user_profiles (id, company_id, role, is_active, full_name)
SELECT id,
  CASE WHEN name LIKE 'a\_%' OR name LIKE 'super%' THEN '00000000-0000-0000-0000-00000000000a'::uuid
       WHEN name LIKE 'b\_%' THEN '00000000-0000-0000-0000-00000000000b'::uuid END,
  CASE WHEN name LIKE 'super%' THEN 'super_admin' WHEN name = 'no_company' THEN 'admin'
       ELSE regexp_replace(name, '^._(off_)?', '') END,
  name NOT LIKE '%off%', name
FROM t_users;
INSERT INTO role_permissions (company_id, role, permission_key, is_enabled)
SELECT '00000000-0000-0000-0000-00000000000a', r, k,
       r = 'supervisor' AND k <> 'action.import.clear'
FROM unnest(ARRAY['supervisor','executive','staff']) r,
     unnest(ARRAY['action.import.execute','action.import.clear','action.settings.edit','action.thresholds.edit']) k;
INSERT INTO items (company_id, item_code)
SELECT c.id, i FROM companies c, unnest(ARRAY['I1','I2','I3']) i;

-- Restores the rows every case starts from.
CREATE FUNCTION public.t_reset() RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM inventory_transactions; DELETE FROM stock_thresholds;
  INSERT INTO inventory_transactions (company_id, trans_num, item_code) SELECT id, 1, 'I1' FROM companies;
  INSERT INTO stock_thresholds (company_id, item_code, warehouse) SELECT id, 'I1', 'W1' FROM companies;
$$;

-- Runs p_sql as a signed-in user and returns the rows it changed, or -1 when
-- row-level security raised (42501). Any other error is a broken test.
CREATE FUNCTION public.t_run(p_user TEXT, p_sql TEXT) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE n INT;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', COALESCE((SELECT id::text FROM t_users WHERE name = p_user), ''), true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN p_user = 'anon' THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN n := -1;
  END;
  RESET ROLE;
  RETURN n;
END $$;

CREATE TABLE public.t_results (n SERIAL, name TEXT, ok BOOLEAN, detail TEXT);
CREATE FUNCTION public.t_eq(p_name TEXT, p_got ANYELEMENT, p_want ANYELEMENT) RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO t_results (name, ok, detail)
  VALUES (p_name, p_got IS NOT DISTINCT FROM p_want, 'got ' || COALESCE(p_got::text,'null') || ', want ' || COALESCE(p_want::text,'null')) $$;

-- Every write the app makes, as p_user, in company p_co, against expectations:
--   tx = may import, th = may write thresholds, clr = may clear.
-- "Refused" is -1 for INSERT and 0 rows for UPDATE and DELETE.
CREATE FUNCTION public.t_matrix(p_label TEXT, p_user TEXT, p_co TEXT, p_tx BOOLEAN, p_th BOOLEAN, p_txdel BOOLEAN, p_thdel BOOLEAN, p_all INT DEFAULT 1)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE co TEXT := '00000000-0000-0000-0000-00000000000' || p_co;
BEGIN
  PERFORM t_reset();
  PERFORM t_eq(p_label || ' select transactions', t_run(p_user, 'SELECT 1 FROM inventory_transactions'), p_all);
  PERFORM t_eq(p_label || ' select thresholds',   t_run(p_user, 'SELECT 1 FROM stock_thresholds'), p_all);
  PERFORM t_eq(p_label || ' import: insert+upsert transactions',
    t_run(p_user, format('INSERT INTO inventory_transactions (company_id, trans_num, item_code, in_qty) VALUES (%L,1,''I1'',5),(%L,2,''I2'',5)
      ON CONFLICT (company_id, trans_num, item_code, doc_line_num) DO UPDATE SET in_qty = EXCLUDED.in_qty', co, co)),
    CASE WHEN p_tx THEN 2 ELSE -1 END);
  PERFORM t_eq(p_label || ' update transactions',
    t_run(p_user, format('UPDATE inventory_transactions SET in_qty = 9 WHERE company_id = %L AND trans_num = 1', co)),
    CASE WHEN p_tx THEN 1 ELSE 0 END);
  PERFORM t_eq(p_label || ' threshold insert+upsert',
    t_run(p_user, format('INSERT INTO stock_thresholds (company_id, item_code, warehouse, min_level) VALUES (%L,''I1'',''W1'',5),(%L,''I2'',''W1'',5)
      ON CONFLICT (company_id, item_code, warehouse) DO UPDATE SET min_level = EXCLUDED.min_level', co, co)),
    CASE WHEN p_th THEN 2 ELSE -1 END);
  PERFORM t_eq(p_label || ' threshold update',
    t_run(p_user, format('UPDATE stock_thresholds SET min_level = 9 WHERE company_id = %L AND item_code = ''I1''', co)),
    CASE WHEN p_th THEN 1 ELSE 0 END);
  PERFORM t_reset();
  PERFORM t_eq(p_label || ' threshold delete',
    t_run(p_user, format('DELETE FROM stock_thresholds WHERE company_id = %L AND item_code = ''I1''', co)),
    CASE WHEN p_thdel THEN 1 ELSE 0 END);
  PERFORM t_eq(p_label || ' Replace All delete transactions',
    t_run(p_user, format('DELETE FROM inventory_transactions WHERE id > 0 AND company_id = %L', co)),
    CASE WHEN p_txdel THEN 1 ELSE 0 END);
END $$;
