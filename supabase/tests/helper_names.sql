-- v38 checks, shared by the inventory and Fish suites: the helpers resolve
-- their tables by qualified name. Returns the helpers that do not.
CREATE FUNCTION public.t_helper_drift(p_uid UUID) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE q TEXT; a TEXT; b TEXT; r TEXT := ''; first TEXT[] := '{}'; i INT := 0;
  qs TEXT[] := ARRAY['my_active_role()', 'app_is_super_admin()', 'can_access_module(''fish_mrp'')',
                     'get_my_module_role(''fish_mrp'')', 'user_has_permission(''action.import.clear'')', 'app_visible_companies()'];
BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    FOREACH q IN ARRAY qs LOOP
      i := i + 1;
      IF to_regproc('public.' || split_part(q, '(', 1)) IS NULL THEN first[i] := NULL; CONTINUE; END IF;
      EXECUTE format('SELECT COALESCE(string_agg(x::text, '','' ORDER BY x::text), ''-'') FROM public.%s x', q) INTO a;
      first[i] := a;
    END LOOP;
    CREATE TEMP TABLE user_profiles (id UUID, company_id UUID, role TEXT, is_active BOOLEAN);
    INSERT INTO pg_temp.user_profiles VALUES (p_uid, gen_random_uuid(), 'super_admin', true);
    CREATE TEMP TABLE companies (id UUID);
    CREATE TEMP TABLE user_module_roles (user_id UUID, module_key TEXT, module_role TEXT);
    INSERT INTO pg_temp.user_module_roles VALUES (p_uid, 'fish_mrp', 'purchase');
    GRANT SELECT ON pg_temp.user_profiles, pg_temp.companies, pg_temp.user_module_roles TO PUBLIC;
    i := 0;
    FOREACH q IN ARRAY qs LOOP
      i := i + 1;
      CONTINUE WHEN first[i] IS NULL;
      BEGIN
        EXECUTE format('SELECT COALESCE(string_agg(x::text, '','' ORDER BY x::text), ''-'') FROM public.%s x', q) INTO b;
      EXCEPTION WHEN OTHERS THEN b := SQLERRM; END;
      IF b IS DISTINCT FROM first[i] THEN r := r || split_part(q, '(', 1) || ' '; END IF;
    END LOOP;
    RAISE EXCEPTION USING ERRCODE = 'TUNDO';
  EXCEPTION WHEN SQLSTATE 'TUNDO' THEN NULL;
  END;
  RESET ROLE;
  RETURN trim(r);
END $$;
