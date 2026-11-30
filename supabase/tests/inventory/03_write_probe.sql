-- Fixture for the v38 checks.
CREATE FUNCTION public.t_write_probe() RETURNS INT LANGUAGE plpgsql AS $$
BEGIN
  CREATE TEMP TABLE user_profiles (id UUID, role TEXT, is_active BOOLEAN);
  INSERT INTO pg_temp.user_profiles VALUES (auth.uid(), 'super_admin', true);
  GRANT SELECT ON pg_temp.user_profiles TO PUBLIC;
  EXECUTE 'INSERT INTO public.user_profiles (id, role) VALUES (t_id(''orphan''), ''super_admin'')';
  RETURN 1;
END $$;
