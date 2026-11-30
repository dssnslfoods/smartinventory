SELECT t_ok('v38 helpers stable for ' || full_name || COALESCE(' ' || role, ''), t_helper_drift(id) = '', t_helper_drift(id)) FROM user_profiles;
SELECT t_ok('v38 search_path', string_agg(proname, ',' ORDER BY proname) = 'app_is_super_admin,app_visible_companies,can_access_module,get_my_module_role,my_active_role', string_agg(proname, ',' ORDER BY proname))
FROM pg_proc WHERE proconfig::text = '{"search_path=public, pg_temp"}';
