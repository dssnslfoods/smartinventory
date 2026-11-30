-- The Smart Inventory pieces v35 and v37 touch, in the shape production has after
-- v24: columns, keys and the policies they replace. Loaded after the platform
-- stub (../fish/00_stub.sql).
CREATE TABLE public.company_features (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES companies(id),
  feature_key TEXT NOT NULL, is_enabled BOOLEAN NOT NULL DEFAULT true, UNIQUE (company_id, feature_key));
CREATE TABLE public.role_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), company_id UUID NOT NULL REFERENCES companies(id),
  role TEXT NOT NULL CHECK (role IN ('admin','executive','supervisor','staff')),
  permission_key TEXT NOT NULL, is_enabled BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (company_id, role, permission_key));
CREATE TABLE public.item_groups (
  company_id UUID NOT NULL DEFAULT get_my_company_id(), group_code INT NOT NULL, group_name TEXT,
  shelf_life_days INT, PRIMARY KEY (company_id, group_code));
CREATE TABLE public.warehouses (
  company_id UUID NOT NULL DEFAULT get_my_company_id(), code TEXT NOT NULL, whs_name TEXT,
  PRIMARY KEY (company_id, code));
CREATE TABLE public.items (
  company_id UUID NOT NULL DEFAULT get_my_company_id(), item_code TEXT NOT NULL, itemname TEXT, group_code INT,
  PRIMARY KEY (company_id, item_code),
  FOREIGN KEY (company_id, group_code) REFERENCES item_groups (company_id, group_code) ON UPDATE CASCADE);
CREATE TABLE public.purchase_order_lines (
  id BIGSERIAL PRIMARY KEY, company_id UUID NOT NULL, item_code TEXT NOT NULL,
  FOREIGN KEY (company_id, item_code) REFERENCES items (company_id, item_code));
CREATE TABLE public.inventory_transactions (
  id BIGSERIAL PRIMARY KEY, trans_num BIGINT NOT NULL, doc_date DATE NOT NULL DEFAULT current_date,
  trans_type INT NOT NULL DEFAULT 20, warehouse TEXT NOT NULL DEFAULT 'W1', doc_line_num INT NOT NULL DEFAULT -1,
  item_code TEXT NOT NULL, in_qty NUMERIC DEFAULT 0, out_qty NUMERIC DEFAULT 0, amount NUMERIC DEFAULT 0,
  direction TEXT NOT NULL DEFAULT 'In', company_id UUID NOT NULL DEFAULT get_my_company_id(),
  UNIQUE (company_id, trans_num, item_code, doc_line_num),
  FOREIGN KEY (company_id, item_code) REFERENCES items (company_id, item_code));
CREATE TABLE public.stock_thresholds (
  id BIGSERIAL PRIMARY KEY, item_code TEXT NOT NULL, warehouse TEXT NOT NULL,
  min_level NUMERIC DEFAULT 0, reorder_point NUMERIC DEFAULT 0, max_level NUMERIC,
  company_id UUID NOT NULL DEFAULT get_my_company_id(),
  UNIQUE (company_id, item_code, warehouse),
  FOREIGN KEY (company_id, item_code) REFERENCES items (company_id, item_code));
CREATE TABLE public.inventory_lots (
  id BIGSERIAL PRIMARY KEY, item_code TEXT NOT NULL, snapshot_date DATE NOT NULL DEFAULT current_date,
  qty NUMERIC DEFAULT 0, company_id UUID NOT NULL,
  FOREIGN KEY (company_id, item_code) REFERENCES items (company_id, item_code) ON DELETE CASCADE);
CREATE TABLE public.import_logs (id BIGSERIAL PRIMARY KEY, file_name TEXT NOT NULL DEFAULT 'f.xlsx', status TEXT DEFAULT 'success',
  company_id UUID NOT NULL DEFAULT get_my_company_id());
CREATE TABLE public.system_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, company_id UUID NOT NULL DEFAULT get_my_company_id());
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

DO $$
DECLARE t RECORD;
BEGIN
  FOR t IN SELECT * FROM (VALUES ('inventory_transactions','transactions'),
                                 ('stock_thresholds','thresholds'), ('items','items'),
                                 ('item_groups','item_groups'), ('warehouses','warehouses'),
                                 ('import_logs','import_logs'), ('system_config','system_config')) v(tab, pre) LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.tab);
    EXECUTE format($p$CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (
      company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')$p$, t.pre || '_select', t.tab);
    EXECUTE format($p$CREATE POLICY %I ON %I FOR ALL TO authenticated
      USING (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')
      WITH CHECK (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')$p$, t.pre || '_write', t.tab);
  END LOOP;
END $$;
ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
CREATE POLICY role_perms_read ON role_permissions FOR SELECT TO authenticated USING (true);
ALTER TABLE company_features ENABLE ROW LEVEL SECURITY;
CREATE POLICY features_read ON company_features FOR SELECT TO authenticated USING (true);
ALTER TABLE inventory_lots ENABLE ROW LEVEL SECURITY;
CREATE POLICY lots_select ON inventory_lots FOR SELECT TO authenticated USING (
  company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin');
CREATE POLICY lots_modify ON inventory_lots FOR ALL TO authenticated USING (
  (SELECT get_my_role()) = 'super_admin' OR ((SELECT get_my_role()) IN ('admin','supervisor')
   AND company_id = (SELECT get_my_company_id())));
