-- ── Who may call ─────────────────────────────────────────────────────────────
DO $$
DECLARE u TEXT; ok BOOLEAN; r JSONB; f TEXT; x UUID := gen_random_uuid();
BEGIN
  FOR u IN SELECT name FROM t_users WHERE name <> 'a_supervisor2' UNION ALL SELECT 'anon' LOOP
    PERFORM t_reset42();
    ok := u IN ('a_admin','a_peer_admin','super2','a_supervisor','b_admin','b_supervisor','super');
    r := t_call(u, 'fn_import_begin(''append'', 1, 0)');
    PERFORM t_eq('v42 begin ' || u, CASE WHEN jsonb_typeof(r) = 'string' THEN 'ok' ELSE r ->> 'error' END,
      CASE WHEN ok THEN 'ok' WHEN u = 'anon' THEN '42501' ELSE 'E_FORBIDDEN' END);
    FOREACH f IN ARRAY ARRAY[format('fn_import_stage(%L,''inventory_lots'',0,''[]'')', x), format('fn_import_check(%L)', x),
                             format('fn_import_commit(%L)', x), format('fn_import_cancel(%L)', x)] LOOP
      PERFORM t_eq('v42 ' || split_part(f, '(', 1) || ' unknown id ' || u, t_call(u, f) ->> 'error',
        CASE WHEN ok THEN 'E_IMPORT_CLOSED' WHEN u = 'anon' THEN '42501' ELSE 'E_FORBIDDEN' END);
    END LOOP;
    -- Internal helpers and the tables are out of reach for everyone.
    FOREACH f IN ARRAY ARRAY['fn_import_company()', format('fn_import_lock(%L)', x), format('fn_import_problems(%L,%L,true)', x, x),
                             '(SELECT count(*) FROM import_sessions)', '(SELECT count(*) FROM import_chunks)'] LOOP
      PERFORM t_eq('v42 closed ' || f || ' ' || u, t_call(u, f) ->> 'error', '42501'::text);
    END LOOP;
    PERFORM t_eq('v42 direct insert ' || u, t_run(u, 'INSERT INTO import_sessions (user_id, mode, tx_rows, lot_rows) VALUES (gen_random_uuid(), ''append'', 1, 0)'), -1);
  END LOOP;
END $$;
SELECT t_eq('v42 anon/public hold no EXECUTE', (SELECT count(*) FROM pg_proc WHERE proname LIKE 'fn_import_%' AND pronamespace = 'public'::regnamespace AND has_function_privilege('anon', oid, 'EXECUTE')), 0::bigint);
SELECT t_eq('v42 search_path pinned', (SELECT count(*) FROM pg_proc WHERE proname LIKE 'fn_import_%' AND pronamespace = 'public'::regnamespace AND 'search_path=public, pg_temp' = ANY (proconfig)), 8::bigint);
SELECT t_eq('v42 own timeout', (SELECT string_agg(proname, ',' ORDER BY proname) FROM pg_proc WHERE proname LIKE 'fn_import_%' AND 'statement_timeout=300s' = ANY (proconfig)), 'fn_import_check,fn_import_commit'::text);

-- ── Replace, append, lots ────────────────────────────────────────────────────
DO $$
DECLARE id TEXT; r JSONB; before_b TEXT; keep TEXT;
BEGIN
  PERFORM t_reset42();
  before_b := t_state('b');
  SELECT i.id || '/' || i.created_at INTO keep FROM inventory_transactions i WHERE company_id::text LIKE '%a' AND trans_num = 1;
  -- 1 equal, 2 changed in amount only, 10 new; a third old row goes.
  INSERT INTO inventory_transactions (company_id, trans_num, item_code) VALUES ('00000000-0000-0000-0000-00000000000a', 3, 'I1');
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(
    t_tx('{"trans_num":1,"item_code":"I1","doc_date":"2025-01-01","doc_line_num":-1,"in_qty":5,"amount":50}'),
    t_tx('{"trans_num":2,"item_code":"I1","doc_date":"2025-01-01","doc_line_num":-1,"in_qty":5,"amount":51}'), t_tx()));
  PERFORM t_eq('v42 staging changes nothing', t_nums('a'), '1:I1:5.0000 2:I1:5.0000 3:I1:0.0000');
  PERFORM t_eq('v42 check passes', t_call('a_supervisor', format('fn_import_check(%L)', id)) -> 'total', '0'::jsonb);
  r := t_call('a_supervisor', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 replace result', r -> 'transactions', '{"rows":3,"written":2,"deleted":1}'::jsonb);
  PERFORM t_eq('v42 replace', t_nums('a'), '1:I1:5.0000 2:I1:5.0000 10:I2:1.5000');
  PERFORM t_eq('v42 equal row is kept', (SELECT i.id || '/' || i.created_at FROM inventory_transactions i WHERE company_id::text LIKE '%a' AND trans_num = 1), keep);
  PERFORM t_eq('v42 every column written', (SELECT concat_ws('|', doc_date, trans_type, warehouse, doc_line_num, in_qty, out_qty, amount, direction) FROM inventory_transactions WHERE company_id::text LIKE '%a' AND trans_num = 10),
    '2026-03-01|20|W1|0|1.5000|0.0000|12.25|In');
  PERFORM t_eq('v42 replace without lots leaves lots', t_lots('a'), '0131:OLD:5 0228:OLD:5');
  PERFORM t_eq('v42 other company untouched', t_state('b'), before_b);
  PERFORM t_eq('v42 staged rows are gone', (SELECT count(*) FROM import_chunks), 0::bigint);
  PERFORM t_eq('v42 commit again gives the same answer', t_call('a_supervisor', format('fn_import_commit(%L)', id)), r);
  PERFORM t_eq('v42 cancel after commit', t_call('a_supervisor', format('fn_import_cancel(%L)', id)), jsonb_build_object('status', 'committed', 'result', r));
  PERFORM t_eq('v42   and changes nothing', t_nums('a'), '1:I1:5.0000 2:I1:5.0000 10:I2:1.5000');
  PERFORM t_eq('v42 stage after commit', t_call('a_supervisor', format('fn_import_stage(%L,''inventory_lots'',0,''[]'')', id)) ->> 'error', 'E_IMPORT_CLOSED');

  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'append', jsonb_build_array(t_tx(), t_tx('{"trans_num":2,"item_code":"I1","doc_line_num":-1,"in_qty":9}')));
  r := t_call('a_supervisor', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 append', t_nums('a'), '1:I1:5.0000 2:I1:9.0000 10:I2:1.5000');
  PERFORM t_eq('v42 append deletes nothing', r -> 'transactions', '{"rows":2,"written":2,"deleted":0}'::jsonb);

  -- Replace mode with lots only must not clear transactions.
  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'replace', '[]', jsonb_build_array(t_lot(), t_lot('{"batch_num":"OLD","snapshot_date":"2026-03-31"}')));
  r := t_call('a_supervisor', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 lots replace only their dates', t_lots('a'), '0131:NEW:2 0228:OLD:5 0331:OLD:2');
  PERFORM t_eq('v42 lots result', r -> 'lots', '{"rows":2,"written":2,"deleted":1}'::jsonb);
  PERFORM t_eq('v42 lots only leaves transactions', t_nums('a'), '1:I1:5.0000 2:I1:5.0000');
  PERFORM t_eq('v42 lots of b untouched', t_lots('b'), '0131:OLD:5 0228:OLD:5');
  id := t_stage('a_supervisor', 'append', '[]', jsonb_build_array(t_lot('{"qty":3}')));
  PERFORM t_call('a_supervisor', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 a changed lot', (SELECT concat_ws('|', qty, amount, round(unit_cost, 2), expire_date) FROM inventory_lots WHERE company_id::text LIKE '%a' AND batch_num = 'NEW'), '3|10|3.33|2027-01-01');

  -- Replace equals delete-all + insert, whatever was there before.
  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()), jsonb_build_array(t_lot()));
  PERFORM t_call('a_supervisor', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 both sheets', t_nums('a') || ' / ' || t_lots('a'), '10:I2:1.5000 / 0131:NEW:2 0228:OLD:5');

  -- NULL in a column the old importer could leave empty is a difference.
  PERFORM t_reset42();
  UPDATE inventory_transactions SET in_qty = NULL WHERE company_id::text LIKE '%a' AND trans_num = 1;
  id := t_stage('a_supervisor', 'append', jsonb_build_array(t_tx('{"trans_num":1,"item_code":"I1","doc_date":"2025-01-01","doc_line_num":-1,"in_qty":5,"amount":50}')));
  PERFORM t_call('a_supervisor', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 heals a NULL quantity', t_nums('a'), '1:I1:5.0000 2:I1:5.0000');

  -- A super_admin imports into the own company only.
  PERFORM t_reset42();
  before_b := t_state('b');
  id := t_stage('super', 'replace', jsonb_build_array(t_tx()));
  PERFORM t_call('super', format('fn_import_commit(%L)', id));
  PERFORM t_eq('v42 super_admin own company', t_nums('a'), '10:I2:1.5000');
  PERFORM t_eq('v42 super_admin other company', t_state('b'), before_b);

  -- Another company's codes do not count as known.
  PERFORM t_reset42();
  INSERT INTO warehouses (company_id, code) VALUES ('00000000-0000-0000-0000-00000000000b', 'WB');
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx('{"warehouse":"WB"}')));
  PERFORM t_eq('v42 other company''s warehouse', t_call('a_supervisor', format('fn_import_commit(%L)', id)) #> '{problems,rows,0}',
    '{"sheet":"inventory_transactions","row":7,"field":"warehouse","value":"WB","reason":"unknown"}'::jsonb);
END $$;

-- ── Every bad row stops the import, and nothing has changed ──────────────────
DO $$
DECLARE c RECORD; id TEXT; r JSONB; st TEXT; at_check BOOLEAN;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('tx', '{"warehouse":""}', 'warehouse', 'blank'), ('tx', '{"warehouse":"  "}', 'warehouse', 'blank'), ('tx', '{"warehouse":null}', 'warehouse', 'blank'),
    ('tx', '{"warehouse":"WX"}', 'warehouse', 'unknown'), ('tx', '{"item_code":""}', 'item_code', 'blank'), ('tx', '{"item_code":"IX"}', 'item_code', 'unknown'),
    ('tx', '{"doc_date":""}', 'doc_date', 'blank'), ('tx', '{"doc_date":null}', 'doc_date', 'blank'),
    ('tx', '{"doc_date":"31/12/2026"}', 'doc_date', 'invalid'), ('tx', '{"doc_date":"03/04/2026"}', 'doc_date', 'invalid'),
    ('tx', '{"doc_date":"2026-02-30"}', 'doc_date', 'invalid'), ('tx', '{"doc_date":"today"}', 'doc_date', 'invalid'), ('tx', '{"doc_date":"infinity"}', 'doc_date', 'invalid'),
    ('tx', '{"trans_type":null}', 'trans_type', 'blank'), ('tx', '{"trans_type":13}', 'trans_type', 'unknown'), ('tx', '{"trans_type":1.5}', 'trans_type', 'invalid'), ('tx', '{"trans_type":99999999999}', 'trans_type', 'invalid'),
    ('tx', '{"trans_num":null}', 'trans_num', 'blank'), ('tx', '{"trans_num":1.5}', 'trans_num', 'invalid'), ('tx', '{"trans_num":"0x1F"}', 'trans_num', 'invalid'), ('tx', '{"trans_num":99999999999999999999}', 'trans_num', 'invalid'),
    ('tx', '{"doc_line_num":null}', 'doc_line_num', 'blank'),
    ('tx', '{"in_qty":null}', 'in_qty', 'blank'), ('tx', '{"in_qty":"NaN"}', 'in_qty', 'invalid'), ('tx', '{"out_qty":"Infinity"}', 'out_qty', 'invalid'), ('tx', '{"amount":1e30}', 'amount', 'invalid'),
    ('tx', '{"direction":""}', 'direction', 'blank'),
    ('tx', 'dup', 'trans_num', 'duplicate'),
    ('lot', '{"warehouse":""}', 'warehouse', 'blank'), ('lot', '{"warehouse":"WX"}', 'warehouse', 'unknown'), ('lot', '{"item_code":"IX"}', 'item_code', 'unknown'), ('lot', '{"batch_num":""}', 'batch_num', 'blank'),
    ('lot', '{"qty":null}', 'qty', 'blank'), ('lot', '{"qty":"NaN"}', 'qty', 'invalid'), ('lot', '{"amount":null}', 'amount', 'blank'),
    ('lot', '{"expire_date":"31/12/2026"}', 'expire_date', 'invalid'), ('lot', '{"in_date":"x"}', 'in_date', 'invalid'), ('lot', '{"production_date":"2026-13-01"}', 'production_date', 'invalid'),
    ('lot', '{"snapshot_date":null}', 'snapshot_date', 'blank'), ('lot', '{"snapshot_date":"31/12/2026"}', 'snapshot_date', 'invalid'),
    ('lot', 'dup', 'batch_num', 'duplicate')) v(sheet, bad, field, reason) LOOP
    PERFORM t_reset42();
    st := t_state('a');
    IF c.sheet = 'tx' THEN
      id := t_stage('a_supervisor', 'replace', CASE WHEN c.bad = 'dup' THEN jsonb_build_array(t_tx(), t_tx())
        ELSE jsonb_build_array(t_tx('{"trans_num":11,"_row":6}'), t_tx(c.bad::jsonb)) END, jsonb_build_array(t_lot()));
    ELSE
      id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()), CASE WHEN c.bad = 'dup' THEN jsonb_build_array(t_lot(), t_lot())
        ELSE jsonb_build_array(t_lot('{"batch_num":"OK","_row":6}'), t_lot(c.bad::jsonb)) END);
    END IF;
    -- Unknown warehouses and items are added by the importer after the check.
    at_check := NOT (c.reason = 'unknown' AND c.field <> 'trans_type');
    r := t_call('a_supervisor', format('fn_import_check(%L)', id));
    PERFORM t_eq(format('v42 %s %s: check', c.sheet, c.bad), (r ->> 'total')::int, CASE WHEN at_check THEN 1 ELSE 0 END);
    r := t_call('a_supervisor', format('fn_import_commit(%L)', id));
    PERFORM t_eq(format('v42 %s %s: refused', c.sheet, c.bad), r -> 'ok', 'false'::jsonb);
    PERFORM t_eq(format('v42 %s %s: named', c.sheet, c.bad),
      concat_ws('/', r #>> '{problems,total}', r #>> '{problems,rows,0,sheet}', r #>> '{problems,rows,0,row}', r #>> '{problems,rows,0,field}', r #>> '{problems,rows,0,reason}'),
      concat_ws('/', 1, CASE c.sheet WHEN 'tx' THEN 'inventory_transactions/7' ELSE 'inventory_lots/8' END, c.field, c.reason));
    PERFORM t_eq(format('v42 %s %s: nothing changed', c.sheet, c.bad), t_state('a'), st);
  END LOOP;

  -- A good Tx Type 0 and optional lot dates are fine.
  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx('{"trans_type":0}')), jsonb_build_array(t_lot('{"expire_date":null}')));
  PERFORM t_eq('v42 Tx Type 0', t_call('a_supervisor', format('fn_import_commit(%L)', id)) -> 'ok', 'true'::jsonb);

  -- All bad rows of both sheets come together; the list stops at 100.
  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'replace',
    (SELECT jsonb_agg(t_tx(jsonb_build_object('trans_num', n, '_row', n, 'trans_type', 100 + n % 30, 'warehouse', ''))) FROM generate_series(1, 120) n),
    jsonb_build_array(t_lot('{"qty":null}')));
  r := t_call('a_supervisor', format('fn_import_check(%L)', id));
  PERFORM t_eq('v42 all bad rows', concat_ws('/', r ->> 'total', r ->> 'transactions', r ->> 'lots', jsonb_array_length(r -> 'rows'), jsonb_array_length(r -> 'unknown_types'), r #>> '{unknown_types,0}'),
    '241/240/1/100/20/100');
  PERFORM t_eq('v42 in file order', concat_ws('/', r #>> '{rows,0,row}', r #>> '{rows,1,row}', r #>> '{rows,2,row}', r #>> '{rows,99,row}'), '1/1/2/50');
END $$;

-- ── Incomplete uploads, sessions, locks ──────────────────────────────────────
DO $$
DECLARE id TEXT; id2 TEXT; st TEXT; f TEXT;
BEGIN
  PERFORM t_reset42();
  st := t_state('a');
  -- The tab closed after one of two rows.
  id := t_call('a_supervisor', 'fn_import_begin(''replace'', 2, 0)') #>> '{}';
  PERFORM t_call('a_supervisor', format('fn_import_stage(%L, ''inventory_transactions'', 0, %L)', id, jsonb_build_array(t_tx())));
  PERFORM t_eq('v42 missing batch: check', t_call('a_supervisor', format('fn_import_check(%L)', id)) ->> 'error', 'E_IMPORT_INCOMPLETE');
  PERFORM t_eq('v42 missing batch: commit', t_call('a_supervisor', format('fn_import_commit(%L)', id)) ->> 'error', 'E_IMPORT_INCOMPLETE');
  PERFORM t_eq('v42 missing batch: nothing changed', t_state('a'), st);
  -- A batch sent twice counts once.
  PERFORM t_call('a_supervisor', format('fn_import_stage(%L, ''inventory_transactions'', 0, %L)', id, jsonb_build_array(t_tx())));
  PERFORM t_call('a_supervisor', format('fn_import_stage(%L, ''inventory_transactions'', 1, %L)', id, jsonb_build_array(t_tx('{"trans_num":11}'))));
  PERFORM t_call('a_supervisor', format('fn_import_stage(%L, ''inventory_transactions'', 1, %L)', id, jsonb_build_array(t_tx('{"trans_num":11}'))));
  PERFORM t_eq('v42 batch sent twice', t_call('a_supervisor', format('fn_import_commit(%L)', id)) #>> '{transactions,rows}', '2');
  PERFORM t_eq('v42   once in the table', t_nums('a'), '10:I2:1.5000 11:I2:1.5000');

  -- Bad arguments.
  PERFORM t_eq('v42 bad mode', t_call('a_supervisor', 'fn_import_begin(''x'', 1, 0)') ->> 'error', 'E_IMPORT_INVALID');
  PERFORM t_eq('v42 null mode', t_call('a_supervisor', 'fn_import_begin(NULL, 1, 0)') ->> 'error', 'E_IMPORT_INVALID');
  PERFORM t_eq('v42 no rows', t_call('a_supervisor', 'fn_import_begin(''append'', 0, 0)') ->> 'error', 'E_IMPORT_INVALID');
  id := t_call('a_supervisor', 'fn_import_begin(''append'', 1, 0)') #>> '{}';
  FOREACH f IN ARRAY ARRAY['''items'',0,''[]''', '''inventory_lots'',-1,''[]''', '''inventory_lots'',0,''{}''', '''inventory_lots'',0,NULL',
      '''inventory_lots'',0,(SELECT jsonb_agg(n) FROM generate_series(1,5001) n)'] LOOP
    PERFORM t_eq('v42 stage ' || f, t_call('a_supervisor', format('fn_import_stage(%L,%s)', id, f)) ->> 'error', 'E_IMPORT_INVALID');
  END LOOP;

  -- One open import per company; somebody else's is not touched.
  PERFORM t_reset42();
  st := t_state('a');
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()));
  PERFORM t_eq('v42 second person is refused', t_call('a_supervisor2', 'fn_import_begin(''append'', 1, 0)') ->> 'error', 'E_IMPORT_BUSY:a_supervisor');
  FOREACH f IN ARRAY ARRAY['fn_import_check(%L)', 'fn_import_commit(%L)', 'fn_import_cancel(%L)', 'fn_import_stage(%L,''inventory_lots'',0,''[]'')'] LOOP
    PERFORM t_eq('v42 other person ' || f, t_call('a_supervisor2', format(f, id)) ->> 'error', 'E_IMPORT_CLOSED');
    PERFORM t_eq('v42 other company ' || f, t_call('b_admin', format(f, id)) ->> 'error', 'E_IMPORT_CLOSED');
  END LOOP;
  PERFORM t_eq('v42 other company may import meanwhile', jsonb_typeof(t_call('b_admin', 'fn_import_begin(''append'', 1, 0)')), 'string');
  -- The same person starts again: the first one is closed.
  id2 := t_stage('a_supervisor', 'append', jsonb_build_array(t_tx()));
  PERFORM t_eq('v42 restart closes the first', t_call('a_supervisor', format('fn_import_commit(%L)', id)) ->> 'error', 'E_IMPORT_CLOSED');
  PERFORM t_eq('v42 restart drops its rows', (SELECT count(*) FROM import_chunks WHERE session_id::text = id), 0::bigint);
  -- Silent for 10 minutes: taken over, and the first can no longer commit.
  UPDATE import_sessions SET last_activity_at = now() - interval '11 minutes' WHERE import_sessions.id::text = id2;
  PERFORM t_eq('v42 takeover', jsonb_typeof(t_call('a_supervisor2', 'fn_import_begin(''append'', 1, 0)')), 'string');
  PERFORM t_eq('v42 taken over cannot commit', t_call('a_supervisor', format('fn_import_commit(%L)', id2)) ->> 'error', 'E_IMPORT_CLOSED');
  PERFORM t_eq('v42 nothing changed', t_state('a'), st);

  -- Cancel, then commit arriving late.
  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()));
  PERFORM t_eq('v42 cancel', t_call('a_supervisor', format('fn_import_cancel(%L)', id)), '{"status":"cancelled"}'::jsonb);
  PERFORM t_eq('v42 cancel twice', t_call('a_supervisor', format('fn_import_cancel(%L)', id)), '{"status":"cancelled"}'::jsonb);
  PERFORM t_eq('v42 late commit', t_call('a_supervisor', format('fn_import_commit(%L)', id)) ->> 'error', 'E_IMPORT_CLOSED');
  PERFORM t_eq('v42 cancelled rows are gone', (SELECT count(*) FROM import_chunks), 0::bigint);

  -- Another company's abandoned rows go after 24 hours, not before.
  PERFORM t_reset42();
  id := t_stage('b_admin', 'replace', jsonb_build_array(t_tx()));
  PERFORM t_call('a_supervisor', 'fn_import_begin(''append'', 1, 0)');
  PERFORM t_eq('v42 fresh rows stay', (SELECT count(*) FROM import_chunks), 1::bigint);
  UPDATE import_sessions SET last_activity_at = now() - interval '25 hours' WHERE company_id::text LIKE '%b';
  PERFORM t_call('a_supervisor', 'fn_import_begin(''append'', 1, 0)');
  PERFORM t_eq('v42 abandoned rows go', (SELECT count(*) FROM import_chunks), 0::bigint);
  PERFORM t_eq('v42 abandoned import is closed', (SELECT status FROM import_sessions s WHERE s.company_id::text LIKE '%b'), 'cancelled');

  -- The permission is read again at commit.
  PERFORM t_reset42();
  st := t_state('a');
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()));
  UPDATE role_permissions SET is_enabled = false WHERE role = 'supervisor' AND permission_key = 'action.import.execute';
  PERFORM t_eq('v42 permission withdrawn', t_call('a_supervisor', format('fn_import_commit(%L)', id)) ->> 'error', 'E_FORBIDDEN');
  UPDATE role_permissions SET is_enabled = true WHERE role = 'supervisor' AND permission_key = 'action.import.execute';
  PERFORM t_eq('v42   nothing changed', t_state('a'), st);

  -- A failure inside the write undoes the delete too.
  PERFORM t_reset42();
  st := t_state('a');
  CREATE FUNCTION pg_temp.boom() RETURNS TRIGGER LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''boom''; END';
  CREATE TRIGGER boom BEFORE INSERT ON inventory_lots FOR EACH ROW EXECUTE FUNCTION pg_temp.boom();
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()), jsonb_build_array(t_lot()));
  PERFORM t_eq('v42 write fails at the last step', t_call('a_supervisor', format('fn_import_commit(%L)', id)) ->> 'error', 'boom');
  PERFORM t_eq('v42   everything is as before', t_state('a'), st);
  DROP TRIGGER boom ON inventory_lots;
  PERFORM t_eq('v42   and it can be tried again', t_call('a_supervisor', format('fn_import_commit(%L)', id)) -> 'ok', 'true'::jsonb);
  DROP FUNCTION pg_temp.boom();
END $$;

-- A caller's temporary tables of the same names are not used.
DO $$
DECLARE id TEXT; r JSONB;
BEGIN
  PERFORM t_reset42();
  id := t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()));
  SET LOCAL ROLE authenticated;
  CREATE TEMP TABLE user_profiles (id UUID, company_id UUID, role TEXT, is_active BOOLEAN);
  INSERT INTO pg_temp.user_profiles VALUES (auth.uid(), '00000000-0000-0000-0000-00000000000b', 'admin', true);
  CREATE TEMP TABLE imp_lots (row_no TEXT);
  GRANT SELECT ON pg_temp.user_profiles TO PUBLIC;
  RESET ROLE;
  r := t_call('a_supervisor', format('public.fn_import_commit(%L)', id));
  DROP TABLE IF EXISTS pg_temp.user_profiles, pg_temp.imp_lots;
  PERFORM t_eq('v42 temporary tables', concat_ws('|', r ->> 'ok', t_nums('a'), t_nums('b')), 'true|10:I2:1.5000|1:I1:5.0000 2:I1:5.0000');
END $$;
