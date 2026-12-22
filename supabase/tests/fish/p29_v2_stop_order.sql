-- v69 tests (SmartFishFlow v2, R13): the stop order set by hand. Run through
-- run.sh after p28. The fixture puts three existing deliveries of NSL on a day
-- of their own, all PLANNED: a and b on route A, c on route B, no numbers.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v69.sql
\ir ../../migration_v69.sql
RESET client_min_messages;

SELECT t_ok('V69 the RPC is for signed-in users only and pins its search_path',
  has_function_privilege('authenticated', 'public.fn2_set_stop_order(date,text,uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_stop_order(date,text,uuid[])', 'EXECUTE')
  AND (SELECT prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc
        WHERE proname = 'fn2_set_stop_order'));

SELECT (current_date + 40)::TEXT AS d \gset
CREATE TEMP TABLE st AS
  SELECT id, row_number() OVER (ORDER BY delivery_no) AS n FROM fish_deliveries
   WHERE company_id = :NSL AND status <> 'FAILED' ORDER BY delivery_no LIMIT 3;
SELECT t_ok('V69 fixture: three deliveries', count(*) = 3) FROM st;
UPDATE fish_deliveries d
   SET status = 'PLANNED', planned_date = :'d', stop_seq = NULL, box_count = 7, vehicle_plate = 'V69', driver_name = 'คนขับ',
       route_name = CASE WHEN st.n = 3 THEN 'B' ELSE 'A' END
  FROM st WHERE st.id = d.id;
SELECT id AS a FROM st WHERE n = 1 \gset
SELECT id AS b FROM st WHERE n = 2 \gset
SELECT id AS c FROM st WHERE n = 3 \gset
SELECT set_config('t.ids', format('{%s,%s,%s}', :'a', :'b', :'c'), false);

SET ROLE authenticated;

-- ── Who may ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase', 'ho_sales', 'sales', 'production', 'executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V69 ' || r || ' cannot order the stops',
      format('SELECT * FROM fn2_set_stop_order(current_date + 40, NULL, %L)', current_setting('t.ids')), 'E_FORBIDDEN');
  END LOOP;
END $$;

-- ── The whole day, from scratch ──
SELECT t_as('logistics');
SELECT t_ok('V69 the order given is the order returned, from 1',
  array_agg(delivery_id ORDER BY stop_seq) = ARRAY[:'c', :'a', :'b']::uuid[] AND min(stop_seq) = 1 AND max(stop_seq) = 3)
  FROM fn2_set_stop_order(:'d', NULL, ARRAY[:'c', :'a', :'b']::uuid[]);
SELECT t_ok('V69 it is stored and nothing else of the plan changes',
  array_agg(id ORDER BY stop_seq) = ARRAY[:'c', :'a', :'b']::uuid[]
  AND bool_and(box_count = 7 AND vehicle_plate = 'V69' AND driver_name = 'คนขับ' AND status = 'PLANNED')
  AND string_agg(route_name, '' ORDER BY stop_seq) = 'BAA')
  FROM fish_deliveries WHERE planned_date = :'d';

-- ── After the automatic routing ──
SELECT count(*) FROM fn2_route_deliveries(:'d'::date, NULL);
SELECT fn2_set_stop_order(:'d', '', ARRAY[:'b', :'c', :'a']::uuid[]);
SELECT t_ok('V69 a hand-made order replaces the automatic one; a blank route is every route',
  array_agg(id ORDER BY stop_seq) = ARRAY[:'b', :'c', :'a']::uuid[]) FROM fish_deliveries WHERE planned_date = :'d';

-- ── One route only ──
SELECT fn2_set_stop_order(:'d', 'A', ARRAY[:'a', :'b']::uuid[]);
SELECT t_ok('V69 ordering one route leaves the other alone',
  (SELECT stop_seq FROM fish_deliveries WHERE id = :'a') = 1
  AND (SELECT stop_seq FROM fish_deliveries WHERE id = :'b') = 2
  AND (SELECT stop_seq FROM fish_deliveries WHERE id = :'c') = 2);

-- ── A list that is not the day's own ──
SELECT t_err('V69 a missing stop is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, NULL, ARRAY[%L, %L]::uuid[])', :'d', :'a', :'b'), 'E_INVALID_STATE');
SELECT t_err('V69 a repeated stop is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, ''A'', ARRAY[%L, %L, %L]::uuid[])', :'d', :'a', :'b', :'b'), 'E_INVALID_STATE');
SELECT t_err('V69 a stop of another route is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, ''A'', ARRAY[%L, %L]::uuid[])', :'d', :'a', :'c'), 'E_INVALID_STATE');
SELECT t_err('V69 an unknown stop is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, ''A'', ARRAY[%L, %L]::uuid[])', :'d', :'a', gen_random_uuid()), 'E_INVALID_STATE');
SELECT t_err('V69 a NULL in the list is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, ''A'', ARRAY[%L, %L, NULL]::uuid[])', :'d', :'a', :'b'), 'E_INVALID_STATE');
SELECT t_err('V69 an empty list is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, ''A'', ''{}'')', :'d'), 'E_INVALID_STATE');
SELECT t_err('V69 an empty list is refused on an empty day too',
  'SELECT * FROM fn2_set_stop_order(current_date + 400, NULL, NULL)', 'E_INVALID_STATE');
SELECT t_err('V69 a date is needed',
  format('SELECT * FROM fn2_set_stop_order(NULL, ''A'', ARRAY[%L]::uuid[])', :'a'), 'E_INVALID_STATE');
SELECT t_ok('V69 a refused order changes nothing',
  (SELECT stop_seq FROM fish_deliveries WHERE id = :'a') = 1 AND (SELECT stop_seq FROM fish_deliveries WHERE id = :'b') = 2);

-- ── A stop that has left keeps its number ──
RESET ROLE;
UPDATE fish_deliveries SET status = 'DISPATCHED', dispatched_at = now(), stop_seq = 1 WHERE id = :'a';
SET ROLE authenticated;
SELECT t_as('admin');
SELECT t_err('V69 a stop that has left cannot be moved',
  format('SELECT * FROM fn2_set_stop_order(%L, NULL, ARRAY[%L, %L, %L]::uuid[])', :'d', :'b', :'a', :'c'), 'E_INVALID_STATE');
SELECT fn2_set_stop_order(:'d', NULL, ARRAY[:'c', :'b']::uuid[]);
SELECT t_ok('V69 the rest are numbered after it',
  array_agg(id ORDER BY stop_seq) = ARRAY[:'a', :'c', :'b']::uuid[] AND array_agg(stop_seq ORDER BY stop_seq) = ARRAY[1, 2, 3])
  FROM fish_deliveries WHERE planned_date = :'d';

-- ── Another company's stops ──
RESET ROLE;
UPDATE fish_deliveries SET company_id = '00000000-0000-0000-0000-000000000002' WHERE id = :'c';
SET ROLE authenticated;
SELECT t_as('logistics');
SELECT t_err('V69 another company''s stop is refused',
  format('SELECT * FROM fn2_set_stop_order(%L, NULL, ARRAY[%L, %L]::uuid[])', :'d', :'c', :'b'), 'E_INVALID_STATE');
RESET ROLE;
UPDATE fish_deliveries SET company_id = :NSL WHERE id = :'c';
