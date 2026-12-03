-- v55 tests: routing one day's deliveries by a road-distance table the client
-- brings. Runs after p14 and reuses its fixture: depot BSUE, and on
-- current_date + 5 four PLANNED stops (Ari and the no-point stop on no route,
-- Silom and Bang Na on route 'ใต้') plus a DISPATCHED one at stop 9.
\set ON_ERROR_STOP 1

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v55.sql
\ir ../../migration_v55.sql
RESET client_min_messages;

SELECT t_ok('V55 anon cannot route by road',
  NOT has_function_privilege('anon', 'public.fn_route_deliveries_by_road(date,text,uuid[],jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn_route_deliveries_by_road(date,text,uuid[],jsonb)', 'EXECUTE'));

SELECT d.id AS ari FROM deliveries d WHERE d.delivery_no = 'DL-RT-R-ARI' \gset
SELECT d.id AS slm FROM deliveries d WHERE d.delivery_no = 'DL-RT-R-SLM' \gset
SELECT d.id AS bna FROM deliveries d WHERE d.delivery_no = 'DL-RT-R-BNA' \gset
SELECT d.id AS non FROM deliveries d WHERE d.delivery_no = 'DL-RT-R-NONE' \gset

-- Road metres; index 0 = depot, then Ari, Silom, Bang Na. By road Bang Na
-- comes first, the opposite of the straight-line order v54 gives.
SELECT quote_literal('{' || :'ari' || ',' || :'slm' || ',' || :'bna' || '}') AS "IDS" \gset
\set ROAD '''[[0,5000,3000,1000],[5000,0,1500,9000],[3000,1500,0,2000],[1000,9000,2000,0]]'''

SET ROLE authenticated;

SELECT t_as('sales');
SELECT t_err('V55 sales cannot route by road',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5, :IDS, :ROAD), 'E_FORBIDDEN');

SELECT t_as('logistics');
SELECT t_err('V55 a date is required',
  format('SELECT * FROM fn_route_deliveries_by_road(NULL, NULL, %L, %L)', :IDS, :ROAD), 'E_INVALID_STATE');
SELECT t_err('V55 a table missing a stop is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5,
         '{' || :'ari' || ',' || :'slm' || '}', '[[0,1,2],[1,0,1],[2,1,0]]'), 'E_INVALID_STATE');
SELECT t_err('V55 a stop twice is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5,
         '{' || :'ari' || ',' || :'slm' || ',' || :'slm' || '}', :ROAD), 'E_INVALID_STATE');
SELECT t_err('V55 the stop with no point cannot be in the table',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5,
         '{' || :'ari' || ',' || :'slm' || ',' || :'bna' || ',' || :'non' || '}',
         '[[0,1,1,1,1],[1,0,1,1,1],[1,1,0,1,1],[1,1,1,0,1],[1,1,1,1,0]]'), 'E_INVALID_STATE');
SELECT t_err('V55 a table of the wrong size is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5, :IDS, '[[0,1,2],[1,0,1],[2,1,0]]'), 'E_INVALID_STATE');
SELECT t_err('V55 a ragged row is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5, :IDS,
         '[[0,5000,3000,1000],[5000,0,1500],[3000,1500,0,2000],[1000,9000,2000,0]]'), 'E_INVALID_STATE');
SELECT t_err('V55 a negative distance is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5, :IDS,
         '[[0,5000,3000,-1],[5000,0,1500,9000],[3000,1500,0,2000],[1000,9000,2000,0]]'), 'E_INVALID_STATE');
SELECT t_err('V55 a distance as text is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5, :IDS,
         '[[0,"5000",3000,1000],[5000,0,1500,9000],[3000,1500,0,2000],[1000,9000,2000,0]]'), 'E_INVALID_STATE');

-- Whole day, by road: Bang Na (1 km), Silom (2 km), Ari (1.5 km), no-point last.
CREATE TEMP TABLE road AS
SELECT * FROM fn_route_deliveries_by_road(current_date + 5, NULL, :IDS, :ROAD);
SELECT t_ok('V55 by road: Bang Na, Silom, Ari, then the stop with no point',
  string_agg(d.delivery_no || '=' || COALESCE(r.leg_km::text, '-'), ',' ORDER BY r.stop_seq)
    = 'DL-RT-R-BNA=1.00,DL-RT-R-SLM=2.00,DL-RT-R-ARI=1.50,DL-RT-R-NONE=-',
  string_agg(d.delivery_no || '=' || COALESCE(r.leg_km::text, '-'), ',' ORDER BY r.stop_seq))
  FROM road r JOIN fn_delivery_stops(current_date + 5) d ON d.delivery_id = r.delivery_id;
SELECT t_ok('V55 the order is saved on the deliveries',
  string_agg(delivery_no || '=' || stop_seq, ',' ORDER BY delivery_no) = 'DL-RT-R-ARI=3,DL-RT-R-BNA=1,DL-RT-R-NONE=4,DL-RT-R-SLM=2',
  string_agg(delivery_no || '=' || stop_seq, ',' ORDER BY delivery_no))
  FROM fn_delivery_stops(current_date + 5) WHERE delivery_no LIKE 'DL-RT-R-%';
SELECT t_ok('V55 a dispatched delivery keeps its stop',
  stop_seq = 9) FROM fn_delivery_stops(current_date + 5) WHERE delivery_no = 'DL-RT-X2';

-- A stop no road reaches comes after the reachable ones, before no-point.
SELECT t_ok('V55 a stop no road reaches goes after the reachable ones',
  string_agg(d.delivery_no, ',' ORDER BY r.stop_seq) = 'DL-RT-R-BNA,DL-RT-R-ARI,DL-RT-R-SLM,DL-RT-R-NONE',
  string_agg(d.delivery_no, ',' ORDER BY r.stop_seq))
  FROM fn_route_deliveries_by_road(current_date + 5, NULL, :IDS,
         '[[0,5000,null,1000],[5000,0,null,9000],[null,null,0,null],[1000,9000,null,0]]') r
  JOIN fn_delivery_stops(current_date + 5) d ON d.delivery_id = r.delivery_id;

-- One route: only Silom and Bang Na are expected.
SELECT t_err('V55 on a named route the whole-day table is refused',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, %L, %L, %L)', current_date + 5, 'ใต้', :IDS, :ROAD), 'E_INVALID_STATE');
SELECT t_ok('V55 a named route orders only its own stops by road',
  string_agg(d.delivery_no || '=' || r.stop_seq, ',' ORDER BY r.stop_seq) = 'DL-RT-R-BNA=1,DL-RT-R-SLM=2',
  string_agg(d.delivery_no || '=' || r.stop_seq, ',' ORDER BY r.stop_seq))
  FROM fn_route_deliveries_by_road(current_date + 5, ' ใต้ ', ('{' || :'slm' || ',' || :'bna' || '}')::uuid[],
         '[[0,3000,1000],[3000,0,2000],[1000,2000,0]]') r
  JOIN fn_delivery_stops(current_date + 5) d ON d.delivery_id = r.delivery_id;
SELECT t_ok('V55 a day with nothing planned routes nothing',
  NOT EXISTS (SELECT 1 FROM fn_route_deliveries_by_road(current_date + 40, NULL, '{}', '[[0]]')));

SELECT t_as('purchase2');
SELECT t_err('V55 another tenant cannot route these stops',
  format('SELECT * FROM fn_route_deliveries_by_road(%L, NULL, %L, %L)', current_date + 5, :IDS, :ROAD), 'E_');
RESET ROLE;
