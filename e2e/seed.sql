-- Local E2E only: a PostgREST login role, the platform tables the app reads at
-- sign-in, and an e-mail per seeded user. Run after 01_seed.sql.
CREATE ROLE authenticator LOGIN NOINHERIT;
GRANT anon, authenticated TO authenticator;
CREATE TABLE public.company_features (company_id UUID, feature_key TEXT, is_enabled BOOLEAN);
CREATE TABLE public.role_permissions (company_id UUID, role TEXT, permission_key TEXT, is_enabled BOOLEAN);
CREATE TABLE public.audit_log (id UUID DEFAULT gen_random_uuid());
UPDATE user_profiles SET email = replace(full_name, ' ', '') || '@e2e.test';
INSERT INTO customers (company_id, code, name, address) VALUES
  ('00000000-0000-0000-0000-000000000001', 'E2E', 'ลูกค้าทดสอบ', '99 ถนนทดสอบ');
