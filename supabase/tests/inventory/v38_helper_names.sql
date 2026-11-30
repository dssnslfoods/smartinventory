DO $$
DECLARE u TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_admin','a_supervisor','a_executive','a_staff','a_off_admin','a_off_staff','b_admin','b_staff','no_company','super','super_off','orphan'] LOOP
    PERFORM t_eq('v38 helpers stable for ' || u, t_helper_drift(t_id(u)), '');
  END LOOP;
END $$;
SELECT t_eq('v38 search_path', (SELECT string_agg(proname, ',' ORDER BY proname) FROM pg_proc WHERE proconfig::text = '{"search_path=public, pg_temp"}' AND proname <> 'clear_all_data'),
  'can_access_module,get_my_module_role,my_active_role,user_has_permission');
SELECT t_eq('v38 bodies and flags unchanged', (SELECT count(*) FROM pg_proc WHERE proname IN ('can_access_module','get_my_module_role','my_active_role','user_has_permission') AND prosecdef AND provolatile = 's'), 4::bigint);
SELECT t_eq('v38 grants ' || f, has_function_privilege('anon', f, 'EXECUTE')::text || has_function_privilege('authenticated', f, 'EXECUTE')::text, 'falsetrue')
FROM unnest(ARRAY['my_active_role()','user_has_permission(text)']) f;
SELECT t_eq('v38 profile write ' || u, t_try(u, 'SELECT t_write_probe()'), 'refused') FROM unnest(ARRAY['a_admin','a_staff','a_off_staff','b_admin','no_company']) u;
