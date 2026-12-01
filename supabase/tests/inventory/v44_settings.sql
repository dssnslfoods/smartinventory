-- Each company has its own row, and clearing one leaves the other's.
DELETE FROM system_config;
SELECT t_eq('44 own settings ' || u, t_run(u, format('INSERT INTO system_config (company_id, key, value) VALUES (%L, ''ai_provider'', %L) ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value', c, u)), 1)
FROM (VALUES ('a_admin', '00000000-0000-0000-0000-00000000000a'), ('b_admin', '00000000-0000-0000-0000-00000000000b')) t(u, c);
SELECT t_eq('44 two rows', (SELECT string_agg(value, ',' ORDER BY value) FROM system_config), 'a_admin,b_admin');
SELECT t_eq('44 B may not write A''s', t_run('b_admin', 'UPDATE system_config SET value = ''x'' WHERE company_id::text LIKE ''%a'''), 0);
SELECT t_eq('44 B sees its own', t_run('b_admin', 'SELECT 1 FROM system_config'), 1);
INSERT INTO system_config (company_id, key, value) SELECT id, 'last_sync_at', 'old' FROM companies;
SELECT t_eq('44 clear by B', t_clear('b_admin'), 'ok');
SELECT t_eq('44   last_sync_at', (SELECT string_agg(right(company_id::text, 1) || '=' || value, ',' ORDER BY company_id) FROM system_config WHERE key = 'last_sync_at' AND company_id::text ~ '[ab]$'), 'a=old,b=');
SELECT t_eq('44 clear by staff', t_clear('a_staff'), 'E_FORBIDDEN');
SELECT t_eq('44 clear grants', has_function_privilege('anon', 'clear_all_data()', 'EXECUTE') || '/' || has_function_privilege('authenticated', 'clear_all_data()', 'EXECUTE'), 'false/true');
SELECT t_eq('44 primary key', (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'system_config'::regclass AND contype = 'p'), 'PRIMARY KEY (company_id, key)');
SELECT t_eq('44 one key only', (SELECT count(*) FROM pg_index WHERE indrelid = 'system_config'::regclass), 1::bigint);
