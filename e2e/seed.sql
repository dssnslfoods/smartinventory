-- Local E2E only: a PostgREST login role, the platform tables the app reads at
-- sign-in, and an e-mail per seeded user. Run after 01_seed.sql.
CREATE ROLE authenticator LOGIN NOINHERIT;
GRANT anon, authenticated TO authenticator;
CREATE TABLE public.company_features (company_id UUID, feature_key TEXT, is_enabled BOOLEAN);
CREATE TABLE public.role_permissions (company_id UUID, role TEXT, permission_key TEXT, is_enabled BOOLEAN);
CREATE TABLE public.audit_log (id UUID DEFAULT gen_random_uuid());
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
  ('00000000-0000-0000-0000-000000000001', 'E2E', 'ลูกค้าทดสอบ', '99 ถนนทดสอบ');
