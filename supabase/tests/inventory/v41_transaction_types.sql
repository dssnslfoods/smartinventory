-- v41: only an active super_admin adds a transaction type; nobody changes or
-- removes one, and everyone signed in still reads them.
DO $$
DECLARE
  u TEXT;
  ins CONSTANT TEXT := 'INSERT INTO transaction_types VALUES (900, ''New'', ''Cost'')';
BEGIN
  FOR u IN SELECT name FROM t_users UNION ALL SELECT 'anon' LOOP
    PERFORM t_eq('v41 insert ' || u, t_run(u, ins), CASE WHEN u IN ('super','super2') THEN 1 ELSE -1 END);
    DELETE FROM transaction_types WHERE trans_type = 900;
    PERFORM t_eq('v41 update ' || u, t_run(u, 'UPDATE transaction_types SET trans_name = ''x'' WHERE trans_type = 20'), 0);
    PERFORM t_eq('v41 delete ' || u, t_run(u, 'DELETE FROM transaction_types WHERE trans_type = 20'), 0);
    PERFORM t_eq('v41 select ' || u, t_run(u, 'SELECT 1 FROM transaction_types'), CASE WHEN u = 'anon' THEN 0 ELSE 1 END);
  END LOOP;
  PERFORM t_eq('v41 negative code', t_run('super', 'INSERT INTO transaction_types VALUES (-1, ''New'', ''Cost'')'), -1);
  PERFORM t_eq('v41 blank name', t_run('super', 'INSERT INTO transaction_types VALUES (901, ''  '', ''Cost'')'), -1);
  -- An existing code must not be overwritten through an upsert.
  PERFORM t_eq('v41 upsert existing', t_run('super', 'INSERT INTO transaction_types VALUES (20, ''x'', ''Cost'') ON CONFLICT (trans_type) DO UPDATE SET trans_name = ''x'''), -1);
END $$;
