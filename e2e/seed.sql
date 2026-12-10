-- Local E2E only: a PostgREST login role, the platform tables the app reads at
-- sign-in, and an e-mail per seeded user. Run after 01_seed.sql.
CREATE ROLE authenticator LOGIN NOINHERIT;
GRANT anon, authenticated TO authenticator;
CREATE TABLE public.company_features (company_id UUID, feature_key TEXT, is_enabled BOOLEAN);
CREATE TABLE public.role_permissions (company_id UUID, role TEXT, permission_key TEXT, is_enabled BOOLEAN);
-- audit_log with production's columns and policies, so what the app sends is
-- checked by the real rule.
CREATE TABLE public.audit_log (
  id BIGSERIAL PRIMARY KEY, user_id UUID, user_email TEXT NOT NULL, user_role TEXT, action TEXT NOT NULL, resource TEXT,
  ip_address TEXT, user_agent TEXT, payload JSONB, status TEXT NOT NULL DEFAULT 'success', error_message TEXT,
  company_id UUID DEFAULT get_my_company_id(), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
GRANT USAGE ON SEQUENCE audit_log_id_seq TO authenticated;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_log_read ON audit_log FOR SELECT USING (
  (company_id = (SELECT get_my_company_id()) AND (SELECT get_my_role()) IN ('admin', 'super_admin'))
  OR (SELECT get_my_role()) = 'super_admin');
CREATE POLICY audit_log_insert ON audit_log FOR INSERT WITH CHECK (
  user_id = (SELECT auth.uid()) AND (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin'));
-- Smart Inventory users with no Fish role.
INSERT INTO auth.users (id) VALUES ('10000000-0000-0000-0000-000000000021'), ('10000000-0000-0000-0000-000000000022'),
  ('10000000-0000-0000-0000-000000000023'), ('10000000-0000-0000-0000-000000000024');
INSERT INTO user_profiles (id, company_id, role, is_active, full_name) VALUES
  ('10000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000001', 'executive',  true, 'inv executive'),
  ('10000000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-000000000001', 'supervisor', true, 'inv supervisor'),
  ('10000000-0000-0000-0000-000000000023', '00000000-0000-0000-0000-000000000001', 'admin',      true, 'inv admin'),
  ('10000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-000000000001', 'super_admin', true, 'inv super');
INSERT INTO company_modules (company_id, module_key, is_enabled) VALUES
  ('00000000-0000-0000-0000-000000000001', 'inventory', true) ON CONFLICT (company_id, module_key) DO UPDATE SET is_enabled = true;
INSERT INTO role_modules (company_id, role, module_key, is_enabled)
  SELECT '00000000-0000-0000-0000-000000000001', r, 'inventory', true FROM unnest(ARRAY['executive', 'supervisor', 'admin']) r
  ON CONFLICT (company_id, role, module_key) DO UPDATE SET is_enabled = true;
UPDATE user_profiles SET email = replace(full_name, ' ', '') || '@e2e.test';
INSERT INTO customers (company_id, code, name, address) VALUES
  ('00000000-0000-0000-0000-000000000001', 'E2E', 'ลูกค้าทดสอบ', '99 ถนนทดสอบ'),
  -- v48 ties a booking to a customer and a sales order only reaches its own
  -- customer's bookings, so each spec that books gets a customer of its own:
  -- its bookings then stay out of the other specs' pickers.
  ('00000000-0000-0000-0000-000000000001', 'E2E2', 'ลูกค้าจอง', '1 ถนนจอง'),
  ('00000000-0000-0000-0000-000000000001', 'E2E3', 'ลูกค้าแบ่งขาย', '3 ถนนแบ่ง'),
  ('00000000-0000-0000-0000-000000000001', 'E2E4', 'ลูกค้าป๊อปอัป', '4 ถนนป๊อป');
-- v57 (flow v2, R2): the OTHER company runs flow v2, so purchase2 records
-- lots in pieces split by weight class. NSL stays on v1 for the v1 specs.
INSERT INTO app_settings (company_id, key, value)
  VALUES ('00000000-0000-0000-0000-000000000002', 'fish_flow_version', '"v2"')
  ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value;
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg, sort_order) VALUES
  ('00000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'ทูน่า 1–3 กก.', 1, 3, 10),
  ('00000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'ทูน่า 3–6 กก.', 3, 6, 20);
-- v58 (flow v2, R3): ho_sales and sales of the OTHER company, so a v2 price
-- can be requested, approved and seen by sales in that company.
INSERT INTO auth.users (id) VALUES ('10000000-0000-0000-0000-000000000031'), ('10000000-0000-0000-0000-000000000032');
INSERT INTO user_profiles (id, company_id, role, is_active, full_name, email) VALUES
  ('10000000-0000-0000-0000-000000000031', '00000000-0000-0000-0000-000000000002', 'staff', true, 'hosales2', 'hosales2@e2e.test'),
  ('10000000-0000-0000-0000-000000000032', '00000000-0000-0000-0000-000000000002', 'staff', true, 'salesv2',  'salesv2@e2e.test');
INSERT INTO user_module_roles (company_id, user_id, module_key, module_role) VALUES
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000031', 'fish_mrp', 'ho_sales'),
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000032', 'fish_mrp', 'sales');
-- v59 (flow v2, R4): a customer of the OTHER company with an SAP code and two
-- sites, so salesv2 can book pieces and plan deliveries.
INSERT INTO customers (company_id, code, name, address, sap_code) VALUES
  ('00000000-0000-0000-0000-000000000002', 'V2C1', 'ร้านจองตัว', '59 ถนนจอง', '590001');
INSERT INTO fish_customer_sites (company_id, customer_id, name, is_primary)
  SELECT company_id, id, 'หน้าร้าน', true FROM customers WHERE code = 'V2C1';
INSERT INTO fish_customer_sites (company_id, customer_id, name)
  SELECT company_id, id, 'โกดังลาดพร้าว' FROM customers WHERE code = 'V2C1';
-- v61 (flow v2, R6): production of the OTHER company weighs, issues and
-- closes the production orders of salesv2's sales orders.
INSERT INTO auth.users (id) VALUES ('10000000-0000-0000-0000-000000000033');
INSERT INTO user_profiles (id, company_id, role, is_active, full_name, email) VALUES
  ('10000000-0000-0000-0000-000000000033', '00000000-0000-0000-0000-000000000002', 'staff', true, 'production2', 'production2@e2e.test');
INSERT INTO user_module_roles (company_id, user_id, module_key, module_role) VALUES
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000033', 'fish_mrp', 'production');
-- v62 (flow v2, R7): logistics of the OTHER company plans the deliveries of
-- the closed production orders, prints box labels and confirms delivery. The
-- default depot carries the origin code printed on every label.
INSERT INTO auth.users (id) VALUES ('10000000-0000-0000-0000-000000000034');
INSERT INTO user_profiles (id, company_id, role, is_active, full_name, email) VALUES
  ('10000000-0000-0000-0000-000000000034', '00000000-0000-0000-0000-000000000002', 'staff', true, 'logistics2', 'logistics2@e2e.test');
INSERT INTO user_module_roles (company_id, user_id, module_key, module_role) VALUES
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000034', 'fish_mrp', 'logistics');
INSERT INTO fish_depots (company_id, code, name, lat, lng, is_default, origin_code) VALUES
  ('00000000-0000-0000-0000-000000000002', 'MHC', 'ท่ามหาชัย', 13.547, 100.274, true, 'TH-MHC');
-- v63 (flow v2, R8): the executive and the Fish admin of the OTHER company,
-- and a customer only the dashboard spec sells to, so its margin row is its own.
INSERT INTO auth.users (id) VALUES ('10000000-0000-0000-0000-000000000035'), ('10000000-0000-0000-0000-000000000036');
INSERT INTO user_profiles (id, company_id, role, is_active, full_name, email) VALUES
  ('10000000-0000-0000-0000-000000000035', '00000000-0000-0000-0000-000000000002', 'staff', true, 'exec2',  'exec2@e2e.test'),
  ('10000000-0000-0000-0000-000000000036', '00000000-0000-0000-0000-000000000002', 'staff', true, 'admin2', 'admin2@e2e.test');
INSERT INTO user_module_roles (company_id, user_id, module_key, module_role) VALUES
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000035', 'fish_mrp', 'executive'),
  ('00000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000036', 'fish_mrp', 'admin');
INSERT INTO customers (company_id, code, name, address, sap_code) VALUES
  ('00000000-0000-0000-0000-000000000002', 'V2C2', 'ร้านแดชบอร์ด', '63 ถนนรายงาน', '590002');
INSERT INTO fish_customer_sites (company_id, customer_id, name, is_primary)
  SELECT company_id, id, 'หน้าร้าน', true FROM customers WHERE code = 'V2C2';

-- v64: an "other" cut that asks for a detail, a special document and a
-- special process for the v2 company (v56's starting list has none of them).
INSERT INTO fish_cut_options (company_id, tier, name, sort_order, requires_detail) VALUES
  ('00000000-0000-0000-0000-000000000002', 'TIER1_CUT',       'แล่แบบอื่นๆ (ระบุ)',        90, true),
  ('00000000-0000-0000-0000-000000000002', 'DOCUMENT',        'ใบรับรองผลวิเคราะห์ (COA)', 10, false),
  ('00000000-0000-0000-0000-000000000002', 'SPECIAL_PROCESS', 'ถ่ายภาพน้ำหนักรายตัว',       10, false)
ON CONFLICT (company_id, tier, name) DO NOTHING;
