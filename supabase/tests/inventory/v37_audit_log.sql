-- audit_log as on production (columns and policies read 2026-11-30), and the row
-- recordAudit() sends. Plain insert: the app does not read the row back.
CREATE TABLE public.audit_log (
  id BIGSERIAL PRIMARY KEY, user_id UUID, user_email TEXT NOT NULL, user_role TEXT, action TEXT NOT NULL, resource TEXT,
  ip_address TEXT, user_agent TEXT, payload JSONB, status TEXT NOT NULL DEFAULT 'success', error_message TEXT,
  company_id UUID DEFAULT get_my_company_id(), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
GRANT USAGE ON SEQUENCE audit_log_id_seq TO anon, authenticated;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_log_read ON audit_log FOR SELECT USING (
  (company_id = (SELECT get_my_company_id()) AND (SELECT get_my_role()) = ANY (ARRAY['admin','super_admin']))
  OR (SELECT get_my_role()) = 'super_admin');
CREATE POLICY audit_log_insert ON audit_log FOR INSERT WITH CHECK (
  user_id = (SELECT auth.uid()) AND (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin'));

CREATE FUNCTION public.t_audit(p_user TEXT, p_co TEXT, p_as TEXT DEFAULT NULL) RETURNS TEXT LANGUAGE sql AS $$
  SELECT t_try(p_user, format('INSERT INTO audit_log (user_id, user_email, user_role, action, company_id) VALUES (%L, %L, %L, ''CLEAR_ALL_DATA_FROM_SETTINGS'', %L)',
    t_id(COALESCE(p_as, p_user)), p_user || '@t', 'r', '00000000-0000-0000-0000-00000000000' || p_co)) $$;
SELECT t_eq('audit own company: ' || u, t_audit(u, left(u, 1)), 'ok'::text)
FROM unnest(ARRAY['a_admin','a_supervisor','a_executive','a_staff','b_admin','b_staff']) u;
SELECT t_eq('audit own company: super', t_audit('super', 'a'), 'ok'::text);
SELECT t_eq('audit null company: ' || u, t_audit(u, NULL), 'refused'::text)
FROM unnest(ARRAY['a_admin','a_supervisor','a_staff','b_admin','no_company','orphan']) u;
SELECT t_eq('audit other company: ' || u, t_audit(u, CASE left(u, 1) WHEN 'a' THEN 'b' ELSE 'a' END), 'refused'::text)
FROM unnest(ARRAY['a_admin','a_staff','b_admin','b_staff']) u;
SELECT t_eq('audit as someone else: ' || u, t_audit(u, 'a', 'a_staff'), 'refused'::text)
FROM unnest(ARRAY['a_admin','super','b_admin']) u;
SELECT t_eq('audit anon', t_audit('anon', 'a'), 'refused'::text);
