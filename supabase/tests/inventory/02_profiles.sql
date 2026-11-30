-- user_profiles in the shape production has before v36 (the platform stub keeps
-- only what v12+ reads): columns, constraints, triggers and policies.
-- enforce_role_change_governance() is copied from the live definition.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public, auth TO service_role, supabase_auth_admin;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO service_role;
ALTER TABLE auth.users ADD COLUMN email TEXT, ADD COLUMN raw_user_meta_data JSONB;
GRANT ALL ON auth.users TO service_role, supabase_auth_admin;
ALTER TABLE user_profiles
  ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false,
  ALTER COLUMN role SET DEFAULT 'staff', ALTER COLUMN role SET NOT NULL,
  ALTER COLUMN is_active SET NOT NULL,
  ADD CONSTRAINT user_profiles_role_check CHECK (role IN ('super_admin','admin','executive','supervisor','staff')),
  DROP CONSTRAINT user_profiles_id_fkey,
  ADD CONSTRAINT user_profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE FUNCTION public.enforce_role_change_governance() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE caller_role text;
BEGIN
  IF current_setting('request.jwt.claim.role', true) = 'service_role' THEN RETURN NEW; END IF;
  caller_role := get_my_role();
  IF caller_role = 'super_admin' THEN RETURN NEW; END IF;
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NEW.role IN ('admin','super_admin') OR OLD.role IN ('admin','super_admin') THEN
      RAISE EXCEPTION 'Only super_admin may assign or change admin/super_admin roles';
    END IF;
    IF NEW.id = auth.uid() THEN RAISE EXCEPTION 'You cannot change your own role'; END IF;
    IF caller_role = 'admin' THEN
      IF NEW.company_id IS DISTINCT FROM get_my_company_id() OR OLD.company_id IS DISTINCT FROM get_my_company_id() THEN
        RAISE EXCEPTION 'Admin may only manage users in their own company';
      END IF;
    ELSE
      RAISE EXCEPTION 'Insufficient privilege to change user roles';
    END IF;
  END IF;
  IF NEW.company_id IS DISTINCT FROM OLD.company_id THEN
    RAISE EXCEPTION 'Only super_admin may change a user''s company';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_enforce_role_change BEFORE UPDATE ON user_profiles FOR EACH ROW EXECUTE FUNCTION enforce_role_change_governance();
CREATE TRIGGER user_profiles_updated_at BEFORE UPDATE ON user_profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.user_profiles (id, role, email, full_name)
  VALUES (NEW.id, 'staff', NEW.email, COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)))
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();
CREATE FUNCTION public.clear_must_change_password() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.user_profiles SET must_change_password = false, updated_at = now() WHERE id = auth.uid() $$;

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY profiles_read ON user_profiles FOR SELECT TO authenticated USING (true);
CREATE POLICY profiles_write ON user_profiles FOR ALL TO authenticated
  USING ((SELECT get_my_role()) = 'super_admin' OR ((SELECT get_my_role()) = 'admin' AND (id = (SELECT auth.uid()) OR company_id = (SELECT get_my_company_id()))) OR id = (SELECT auth.uid()))
  WITH CHECK ((SELECT get_my_role()) = 'super_admin' OR ((SELECT get_my_role()) = 'admin' AND (id = (SELECT auth.uid()) OR company_id = (SELECT get_my_company_id()))) OR id = (SELECT auth.uid()));

-- More people: a peer admin and a second super_admin in A, an auth user whose
-- profile is missing (orphan), and one no test signs in as (target).
INSERT INTO t_users (name) VALUES ('a_peer_admin'), ('a_target'), ('a_off_staff'), ('super2'), ('orphan');
INSERT INTO auth.users (id, email) SELECT id, name || '@t' FROM t_users WHERE name IN ('a_peer_admin','a_target','a_off_staff','super2','orphan');
CREATE FUNCTION public.t_restore() RETURNS VOID LANGUAGE sql AS $$
  DELETE FROM user_profiles;
  INSERT INTO user_profiles (id, company_id, role, is_active, must_change_password, full_name, email)
  SELECT id,
    CASE WHEN name LIKE 'a\_%' OR name LIKE 'super%' THEN '00000000-0000-0000-0000-00000000000a'::uuid
         WHEN name LIKE 'b\_%' THEN '00000000-0000-0000-0000-00000000000b'::uuid END,
    CASE WHEN name LIKE 'super%' THEN 'super_admin' WHEN name IN ('no_company','a_peer_admin') THEN 'admin'
         WHEN name IN ('a_target') THEN 'staff' ELSE regexp_replace(name, '^._(off_)?', '') END,
    name NOT LIKE '%off%', true, name, name || '@t'
  FROM t_users WHERE name <> 'orphan';
$$;
CREATE FUNCTION public.t_id(p TEXT) RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT id FROM t_users WHERE name = p $$;
GRANT EXECUTE ON FUNCTION t_id(TEXT) TO anon, authenticated, service_role;

-- Runs p_sql the way PostgREST does (JSON claims, then SET ROLE) and undoes it.
-- Returns 'ok', 'none' (no row matched) or 'refused' (a rule raised).
-- p_keep leaves the change in place. Any other error is a broken test.
CREATE FUNCTION public.t_try(p_user TEXT, p_sql TEXT, p_keep BOOLEAN DEFAULT false) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE n INT; r TEXT; v_role TEXT;
BEGIN
  v_role := CASE WHEN p_user IN ('anon','service_role') THEN p_user ELSE 'authenticated' END;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', jsonb_strip_nulls(jsonb_build_object('role', v_role, 'sub', t_id(p_user)))::text, true);
  EXECUTE 'SET LOCAL ROLE ' || v_role;
  BEGIN
    EXECUTE p_sql; GET DIAGNOSTICS n = ROW_COUNT;
    r := CASE WHEN n = 0 THEN 'none' ELSE 'ok' END;
    IF NOT p_keep THEN RAISE EXCEPTION USING ERRCODE = 'TUNDO'; END IF;
  EXCEPTION
    WHEN SQLSTATE 'TUNDO' THEN NULL;
    WHEN insufficient_privilege OR raise_exception THEN r := 'refused';
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN r;
END $$;
CREATE FUNCTION public.t_want(p_name TEXT, p_user TEXT, p_sql TEXT, p_want TEXT) RETURNS VOID LANGUAGE sql AS $$
  SELECT t_eq(p_name, t_try(p_user, p_sql), p_want) $$;
-- Two statements on the caller's own profile in one transaction.
CREATE FUNCTION public.t_two_step(p_user TEXT, p_role TEXT) RETURNS INT LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM user_profiles WHERE id = t_id(p_user);
  INSERT INTO user_profiles (id, role, is_active) VALUES (t_id(p_user), p_role, true);
  RETURN 1;
END $$;
SELECT t_restore();
