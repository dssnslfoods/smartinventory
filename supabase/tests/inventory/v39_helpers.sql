-- The procurement tables as on production before v39 (columns, keys, triggers
-- left out; policies read 2026-11-30) and what the v39 tests start from.
DELETE FROM purchase_order_lines;
ALTER TABLE items ADD COLUMN moving_avg NUMERIC;
-- v16 revokes grants on it; the real one belongs to the platform.
CREATE FUNCTION public.rls_auto_enable() RETURNS VOID LANGUAGE sql AS '';
CREATE TABLE public.suppliers (
  supplier_code TEXT PRIMARY KEY, supplier_name TEXT NOT NULL, is_active BOOLEAN DEFAULT true,
  company_id UUID NOT NULL DEFAULT get_my_company_id() REFERENCES companies(id));
CREATE TABLE public.purchase_orders (
  po_number TEXT PRIMARY KEY, supplier_code TEXT NOT NULL REFERENCES suppliers(supplier_code),
  status TEXT NOT NULL DEFAULT 'draft', actual_arrival DATE,
  company_id UUID NOT NULL DEFAULT get_my_company_id() REFERENCES companies(id));
ALTER TABLE purchase_order_lines
  ALTER COLUMN company_id SET DEFAULT get_my_company_id(),
  ADD COLUMN po_number TEXT NOT NULL REFERENCES purchase_orders(po_number) ON DELETE CASCADE,
  ADD COLUMN warehouse TEXT NOT NULL, ADD COLUMN ordered_qty NUMERIC NOT NULL CHECK (ordered_qty > 0),
  ADD COLUMN received_qty NUMERIC NOT NULL DEFAULT 0, ADD COLUMN status TEXT NOT NULL DEFAULT 'pending',
  ADD UNIQUE (po_number, item_code, warehouse),
  ADD FOREIGN KEY (company_id, warehouse) REFERENCES warehouses (company_id, code);
-- Supabase grants every command to both roles; RLS decides.
GRANT SELECT, INSERT, UPDATE, DELETE ON suppliers, purchase_orders, purchase_order_lines TO anon, authenticated;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
DO $$
DECLARE t RECORD;
BEGIN
  FOR t IN SELECT * FROM (VALUES ('suppliers','suppliers'), ('purchase_orders','purchase_orders'), ('purchase_order_lines','pol')) v(tab, pre) LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.tab);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (company_id = get_my_company_id() OR get_my_role() = ''super_admin'')', t.pre || '_select', t.tab);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO authenticated USING (company_id = get_my_company_id() OR get_my_role() = ''super_admin'') WITH CHECK (company_id = get_my_company_id() OR get_my_role() = ''super_admin'')', t.pre || '_write', t.tab);
  END LOOP;
END $$;

-- As on production: every role of A has the action keys, all off.
INSERT INTO role_permissions (company_id, role, permission_key, is_enabled)
SELECT '00000000-0000-0000-0000-00000000000a', r, 'action.procurement.' || k, false
FROM unnest(ARRAY['supervisor','executive','staff']) r, unnest(ARRAY['create','edit','delete']) k;

-- Switches exactly these keys on for staff of A.
CREATE FUNCTION public.t_grant39(VARIADIC p_keys TEXT[]) RETURNS VOID LANGUAGE sql AS $$
  DELETE FROM role_permissions WHERE company_id::text LIKE '%a' AND role = 'staff' AND permission_key LIKE '%procurement%';
  INSERT INTO role_permissions (company_id, role, permission_key, is_enabled)
  SELECT '00000000-0000-0000-0000-00000000000a', 'staff', k, true FROM unnest(p_keys) k;
$$;

-- Per company: suppliers S_ (used) and T_ (free), orders P_ (one line) and Q_ (none).
CREATE FUNCTION public.t_reset39() RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM purchase_order_lines; DELETE FROM purchase_orders; DELETE FROM suppliers;
  SELECT t_reset37();
  INSERT INTO suppliers (supplier_code, supplier_name, company_id) SELECT p || slug, 'n', id FROM companies, unnest(ARRAY['S_','T_']) p;
  INSERT INTO purchase_orders (po_number, supplier_code, company_id) SELECT p || slug, 'S_' || slug, id FROM companies, unnest(ARRAY['P_','Q_']) p;
  INSERT INTO purchase_order_lines (po_number, item_code, warehouse, ordered_qty, company_id) SELECT 'P_' || slug, 'I1', 'W1', 10, id FROM companies;
$$;

-- One write. Refused is -1 for an INSERT, 0 rows for UPDATE and DELETE.
CREATE FUNCTION public.t_w39(p_label TEXT, p_user TEXT, p_sql TEXT, p_ok BOOLEAN, p_refused INT DEFAULT 0) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t_reset39();
  PERFORM t_eq(p_label, t_run(p_user, p_sql), CASE WHEN p_ok THEN 1 ELSE p_refused END);
END $$;

-- Every table and command as user u on company c: cr/ed/de = may create / edit
-- / delete, for suppliers when s, for orders and lines when o. The upserts are
-- the ones the pages sent.
CREATE FUNCTION public.t_matrix39(l TEXT, u TEXT, c TEXT, cr BOOLEAN, ed BOOLEAN, de BOOLEAN,
  p_vis INT DEFAULT 1, s BOOLEAN DEFAULT true, o BOOLEAN DEFAULT true)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE co TEXT := quote_literal('00000000-0000-0000-0000-00000000000' || c);
BEGIN
  PERFORM t_reset39();
  PERFORM t_eq(l || ' select suppliers', t_run(u, 'SELECT 1 FROM suppliers'), p_vis * 2);
  PERFORM t_eq(l || ' select orders', t_run(u, 'SELECT 1 FROM purchase_orders'), p_vis * 2);
  PERFORM t_eq(l || ' select lines', t_run(u, 'SELECT 1 FROM purchase_order_lines'), p_vis);

  PERFORM t_w39(l || ' supplier insert', u, format('INSERT INTO suppliers (supplier_code, supplier_name, company_id) VALUES (''N'',''n'',%s)', co), s AND cr, -1);
  PERFORM t_w39(l || ' supplier upsert', u, format('INSERT INTO suppliers (supplier_code, supplier_name, company_id) VALUES (''S_%s'',''x'',%s) ON CONFLICT (supplier_code) DO UPDATE SET supplier_name = EXCLUDED.supplier_name', c, co), s AND cr AND ed, -1);
  PERFORM t_w39(l || ' supplier deactivate', u, format('UPDATE suppliers SET is_active = false WHERE supplier_code = ''S_%s''', c), s AND ed);
  PERFORM t_w39(l || ' supplier delete', u, format('DELETE FROM suppliers WHERE supplier_code = ''T_%s''', c), s AND de);

  PERFORM t_w39(l || ' order insert', u, format('INSERT INTO purchase_orders (po_number, supplier_code, company_id) VALUES (''N'',''S_%s'',%s)', c, co), o AND cr, -1);
  PERFORM t_w39(l || ' order status', u, format('UPDATE purchase_orders SET status = ''shipped'' WHERE po_number = ''P_%s''', c), o AND ed);
  PERFORM t_w39(l || ' order delete', u, format('DELETE FROM purchase_orders WHERE po_number = ''P_%s''', c), o AND de);
  PERFORM t_eq(l || '   lines follow the order', (SELECT count(*) FROM purchase_order_lines WHERE po_number = 'P_' || c), CASE WHEN o AND de THEN 0 ELSE 1 END::bigint);

  PERFORM t_w39(l || ' line insert', u, format('INSERT INTO purchase_order_lines (po_number, item_code, warehouse, ordered_qty, company_id) VALUES (''Q_%s'',''I1'',''W1'',1,%s)', c, co), o AND cr, -1);
  PERFORM t_w39(l || ' line update', u, format('UPDATE purchase_order_lines SET ordered_qty = 99, received_qty = 99 WHERE po_number = ''P_%s''', c), o AND ed);
  PERFORM t_w39(l || ' line delete', u, format('DELETE FROM purchase_order_lines WHERE po_number = ''P_%s''', c), o AND de);
END $$;

-- receive_po_line on company c's order as p_user: 'ok' or the error it raised.
CREATE FUNCTION public.t_receive(p_user TEXT, c TEXT DEFAULT 'a') RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t_reset39();
  IF t_run(p_user, format('SELECT receive_po_line(''P_%s'',''I1'',''W1'',10)', c)) = -1 THEN RETURN 'denied'; END IF;
  RETURN 'ok';
EXCEPTION WHEN raise_exception THEN RETURN SQLERRM;
END $$;
