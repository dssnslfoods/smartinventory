-- Two tenants, one user per Fish MRP role in NSL, one purchase user in OTHER.
INSERT INTO companies (id, slug, name) VALUES
  ('00000000-0000-0000-0000-000000000001', 'nsl-food-service', 'NSL'),
  ('00000000-0000-0000-0000-000000000002', 'other', 'OTHER');
INSERT INTO auth.users (id) SELECT ('10000000-0000-0000-0000-00000000000' || n)::uuid FROM generate_series(1,9) n;
INSERT INTO auth.users (id) VALUES ('10000000-0000-0000-0000-000000000010');
INSERT INTO user_profiles (id, company_id, role, is_active, full_name) VALUES
  ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','staff',true,'purchase'),
  ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','staff',true,'ho_sales'),
  ('10000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','staff',true,'sales'),
  ('10000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000001','staff',true,'production'),
  ('10000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000001','staff',true,'logistics'),
  ('10000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000001','staff',true,'executive'),
  ('10000000-0000-0000-0000-000000000007','00000000-0000-0000-0000-000000000001','staff',true,'admin'),
  ('10000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000002','staff',true,'purchase2'),
  ('10000000-0000-0000-0000-000000000009','00000000-0000-0000-0000-000000000001','staff',false,'inactive purchase'),
  ('10000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','staff',true,'sales2');
INSERT INTO company_modules (company_id, module_key, is_enabled)
  SELECT id, 'fish_mrp', true FROM companies ON CONFLICT DO NOTHING;
UPDATE company_modules SET is_enabled = true WHERE module_key = 'fish_mrp';
INSERT INTO role_modules (company_id, role, module_key, is_enabled)
  SELECT id, 'staff', 'fish_mrp', true FROM companies
  ON CONFLICT (company_id, role, module_key) DO UPDATE SET is_enabled = true;
INSERT INTO user_module_roles (company_id, user_id, module_key, module_role)
SELECT up.company_id, up.id, 'fish_mrp',
       CASE up.full_name WHEN 'purchase2' THEN 'purchase' WHEN 'inactive purchase' THEN 'purchase'
                         WHEN 'sales2' THEN 'sales' ELSE up.full_name END
FROM user_profiles up;
INSERT INTO fish_species (id, company_id, code, name_th) VALUES
  ('20000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','SNAPPER','ปลากะพง'),
  ('20000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000002','TUNA','ปลาทูน่า');

-- Test helpers (invoker rights, so they run as whoever is "signed in").
CREATE FUNCTION public.t_as(p_user TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub',
    CASE p_user
      WHEN 'purchase'   THEN '10000000-0000-0000-0000-000000000001'
      WHEN 'ho_sales'   THEN '10000000-0000-0000-0000-000000000002'
      WHEN 'sales'      THEN '10000000-0000-0000-0000-000000000003'
      WHEN 'production' THEN '10000000-0000-0000-0000-000000000004'
      WHEN 'logistics'  THEN '10000000-0000-0000-0000-000000000005'
      WHEN 'executive'  THEN '10000000-0000-0000-0000-000000000006'
      WHEN 'admin'      THEN '10000000-0000-0000-0000-000000000007'
      WHEN 'purchase2'  THEN '10000000-0000-0000-0000-000000000008'
      WHEN 'inactive'   THEN '10000000-0000-0000-0000-000000000009'
      WHEN 'sales2'     THEN '10000000-0000-0000-0000-000000000010'
      ELSE '' END, false);
END $$;
CREATE TABLE public.t_results (n SERIAL, name TEXT, ok BOOLEAN, detail TEXT);
GRANT ALL ON public.t_results TO anon, authenticated;
GRANT ALL ON SEQUENCE public.t_results_n_seq TO anon, authenticated;
CREATE FUNCTION public.t_ok(p_name TEXT, p_ok BOOLEAN, p_detail TEXT DEFAULT NULL) RETURNS VOID
LANGUAGE sql AS $$ INSERT INTO t_results (name, ok, detail) VALUES (p_name, COALESCE(p_ok,false), p_detail) $$;
-- Runs p_sql and records whether it failed with an error containing p_expect.
CREATE FUNCTION public.t_err(p_name TEXT, p_sql TEXT, p_expect TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  PERFORM t_ok(p_name, false, 'no error raised');
EXCEPTION WHEN OTHERS THEN
  PERFORM t_ok(p_name, position(p_expect in SQLERRM) > 0, SQLERRM);
END $$;
GRANT EXECUTE ON FUNCTION t_as(TEXT), t_ok(TEXT,BOOLEAN,TEXT), t_err(TEXT,TEXT,TEXT) TO anon, authenticated;
-- v53: an order confirms only with its whole kg split. Tests about other
-- things split it all as WHOLE right before they confirm. Definer rights: the
-- test roles cannot write the table, which is the point of the table.
CREATE FUNCTION public.t_cover(p_so UUID) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  -- Phases before p12 run without v51's starting list of methods.
  INSERT INTO fish_processing_methods (company_id, code, name_th, sort_order)
  SELECT so.company_id, 'WHOLE', 'ทั้งตัว (ไม่แปรรูป)', 10 FROM sales_orders so WHERE so.id = p_so
  ON CONFLICT (company_id, code) DO NOTHING;
  DELETE FROM sales_order_processing WHERE so_id = p_so;
  INSERT INTO sales_order_processing (company_id, so_id, method_id, qty_kg)
  SELECT so.company_id, so.id, m.id, (SELECT sum(l.qty_kg) FROM sales_order_lines l WHERE l.so_id = so.id)
    FROM sales_orders so
    JOIN fish_processing_methods m ON m.company_id = so.company_id AND m.code = 'WHOLE'
   WHERE so.id = p_so;
END $$;
REVOKE ALL ON FUNCTION t_cover(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION t_cover(UUID) TO authenticated;
