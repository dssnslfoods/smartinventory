-- The same calls the controls make, after the change: the caller's own company
-- and permission decide.
SELECT t_eq('v37 names: admin of A', t_clear_names('a_admin'), 'ok A=0 B=2'::text);
SELECT t_eq('v37 names: admin of B', t_clear_names('b_admin'), 'ok A=2 B=0'::text);
SELECT t_eq('v37 names: super', t_clear_names('super'), 'ok A=0 B=2'::text);
SELECT t_eq('v37 names: ' || u, t_clear_names(u), 'E_FORBIDDEN A=2 B=2'::text)
FROM unnest(ARRAY['a_staff','a_supervisor','a_executive','a_off_admin','b_staff','no_company','super_off']) u;
-- Every table the body names is qualified.
SELECT t_eq('v37 unqualified names', (SELECT count(*) FROM regexp_matches(
  (SELECT prosrc FROM pg_proc WHERE proname = 'clear_all_data'), '(?:FROM|INTO)\s+(?!public\.|v_)\w+', 'g')), 0::bigint);
