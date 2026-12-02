-- v54 tests: depots, customer points, and routing one day's deliveries
-- nearest stop first. Run through run.sh after p13.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set OTHER '''00000000-0000-0000-0000-000000000002'''
\set SALES '''10000000-0000-0000-0000-000000000003'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v54.sql
\ir ../../migration_v54.sql
RESET client_min_messages;

SELECT t_ok('V54 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_depots', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn_route_deliveries(date,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_delivery_stops(date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_geo_km(numeric,numeric,numeric,numeric)', 'EXECUTE'));
SELECT t_ok('V54 one degree of latitude is about 111.2 km',
  public.fn_geo_km(0, 0, 1, 0) BETWEEN 111.1 AND 111.3, public.fn_geo_km(0, 0, 1, 0)::text);

-- ── Fixture, written as postgres: four READY_TO_SHIP orders for one day ──
-- Depot at Bang Sue. Ari is nearest, then Silom (from Ari), then Bang Na.
-- R4 has no point on the map.
INSERT INTO customers (company_id, code, name, address, lat, lng) VALUES
  (:NSL, 'R-ARI',  'อารีย์',  'อารีย์ กรุงเทพฯ', 13.779700, 100.544600),
  (:NSL, 'R-SLM',  'สีลม',    'สีลม กรุงเทพฯ',   13.728600, 100.534000),
  (:NSL, 'R-BNA',  'บางนา',   'บางนา กรุงเทพฯ',  13.668000, 100.605000),
  (:NSL, 'R-NONE', 'ไม่มีพิกัด', 'ไม่ทราบ',      NULL, NULL);
INSERT INTO sales_orders (company_id, so_no, customer_id, sales_user_id, order_date, delivery_date, status, confirmed_at)
SELECT :NSL, 'SO-RT-' || code, id, :SALES, current_date, current_date + 5, 'READY_TO_SHIP', now()
  FROM customers WHERE company_id = :NSL AND code LIKE 'R-%';
CREATE TEMP TABLE rso AS
SELECT c.code, so.id FROM sales_orders so JOIN customers c ON c.id = so.customer_id WHERE so.so_no LIKE 'SO-RT-R-%';
-- Inserted in the "wrong" order on purpose: Bang Na first, Ari last.
INSERT INTO deliveries (company_id, delivery_no, so_id, planned_date, status)
SELECT :NSL, 'DL-RT-' || code, id, current_date + 5, 'PLANNED' FROM rso
 ORDER BY CASE code WHEN 'R-BNA' THEN 1 WHEN 'R-NONE' THEN 2 WHEN 'R-SLM' THEN 3 ELSE 4 END;
-- Not routed: another day, and a delivery already on its way.
INSERT INTO sales_orders (company_id, so_no, customer_id, sales_user_id, order_date, delivery_date, status, confirmed_at)
SELECT :NSL, 'SO-RT-X' || n, (SELECT id FROM customers WHERE code = 'R-ARI'), :SALES, current_date, current_date + 5, 'READY_TO_SHIP', now()
  FROM generate_series(1, 2) n;
INSERT INTO deliveries (company_id, delivery_no, so_id, planned_date, status, stop_seq)
SELECT :NSL, 'DL-RT-X1', id, current_date + 6, 'PLANNED', 7 FROM sales_orders WHERE so_no = 'SO-RT-X1';
INSERT INTO deliveries (company_id, delivery_no, so_id, planned_date, status, stop_seq, dispatched_at)
SELECT :NSL, 'DL-RT-X2', id, current_date + 5, 'DISPATCHED', 9, now() FROM sales_orders WHERE so_no = 'SO-RT-X2';

SET ROLE authenticated;

-- ── Customer points ──
SELECT t_as('sales');
SELECT t_err('V54 a customer point needs both lat and lng',
  $$UPDATE customers SET lat = 13.7, lng = NULL WHERE code = 'R-NONE'$$, 'customers_geo_check');
SELECT t_err('V54 a latitude past 90 is refused',
  $$UPDATE customers SET lat = 91, lng = 100 WHERE code = 'R-NONE'$$, 'customers_geo_check');

-- ── Depots ──
SELECT t_as('logistics');
SELECT t_err('V54 routing needs a default depot',
  format('SELECT * FROM fn_route_deliveries(%L)', current_date + 5), 'E_NOT_FOUND');
SELECT t_err('V54 logistics cannot write a depot',
  $$INSERT INTO fish_depots (code, name, lat, lng, is_default) VALUES ('X', 'x', 13.8, 100.5, true)$$, 'row-level security');
SELECT t_as('admin');
INSERT INTO fish_depots (code, name, address, lat, lng, is_default)
VALUES ('BSUE', 'คลังบางซื่อ', 'บางซื่อ กรุงเทพฯ', 13.803000, 100.537000, true);
SELECT t_err('V54 a second default depot is refused',
  $$INSERT INTO fish_depots (code, name, lat, lng, is_default) VALUES ('B2', 'b2', 13.7, 100.5, true)$$, 'fish_depots_one_default');
SELECT t_err('V54 a switched-off depot cannot be the default',
  $$UPDATE fish_depots SET is_active = false WHERE code = 'BSUE'$$, 'check constraint');
SELECT t_as('logistics');
SELECT t_ok('V54 logistics reads the depot', count(*) = 1) FROM fish_depots;
SELECT t_as('purchase2');
SELECT t_ok('V54 another tenant reads no depot', NOT EXISTS (SELECT 1 FROM fish_depots));

-- ── Who may route ──
SELECT t_as('sales');
SELECT t_err('V54 sales cannot route', format('SELECT * FROM fn_route_deliveries(%L)', current_date + 5), 'E_FORBIDDEN');
SELECT t_err('V54 sales cannot read the stops', format('SELECT * FROM fn_delivery_stops(%L)', current_date + 5), 'E_FORBIDDEN');
SELECT t_as('production');
SELECT t_err('V54 production cannot route', format('SELECT * FROM fn_route_deliveries(%L)', current_date + 5), 'E_FORBIDDEN');

-- ── Routing ──
SELECT t_as('logistics');
CREATE TEMP TABLE routed AS SELECT * FROM fn_route_deliveries(current_date + 5);
SELECT t_ok('V54 four planned stops are routed', count(*) = 4) FROM routed;
SELECT t_ok('V54 nearest first: Ari, Silom, Bang Na, then the stop with no point',
  string_agg(d.delivery_no, ',' ORDER BY r.stop_seq) = 'DL-RT-R-ARI,DL-RT-R-SLM,DL-RT-R-BNA,DL-RT-R-NONE',
  string_agg(d.delivery_no, ',' ORDER BY r.stop_seq))
  FROM routed r JOIN fn_delivery_stops(current_date + 5) d ON d.delivery_id = r.delivery_id;
SELECT t_ok('V54 legs are in km from the stop before; none for the stop with no point',
  bool_and(CASE WHEN r.stop_seq = 1 THEN r.leg_km BETWEEN 2 AND 4
                WHEN r.stop_seq = 2 THEN r.leg_km BETWEEN 5 AND 7
                WHEN r.stop_seq = 3 THEN r.leg_km BETWEEN 9 AND 13
                ELSE r.leg_km IS NULL END),
  string_agg(r.stop_seq || '=' || COALESCE(r.leg_km::text, 'null'), ' ' ORDER BY r.stop_seq))
  FROM routed r;
SELECT t_ok('V54 the order is saved on the deliveries',
  string_agg(stop_seq::text, ',' ORDER BY delivery_no) = '1,3,4,2', string_agg(stop_seq::text, ',' ORDER BY delivery_no))
  FROM fn_delivery_stops(current_date + 5) WHERE delivery_no LIKE 'DL-RT-R-%';
SELECT t_ok('V54 a dispatched delivery keeps its stop',
  stop_seq = 9) FROM fn_delivery_stops(current_date + 5) WHERE delivery_no = 'DL-RT-X2';
SELECT t_ok('V54 another day is untouched',
  stop_seq = 7) FROM fn_delivery_stops(current_date + 6) WHERE delivery_no = 'DL-RT-X1';
SELECT t_ok('V54 the stops carry the customer point',
  count(*) FILTER (WHERE lat IS NOT NULL) = 4 AND count(*) = 5) FROM fn_delivery_stops(current_date + 5);
SELECT t_ok('V54 routing twice gives the same order',
  string_agg(delivery_id::text, ',' ORDER BY stop_seq) = (SELECT string_agg(delivery_id::text, ',' ORDER BY stop_seq) FROM routed))
  FROM fn_route_deliveries(current_date + 5);

-- ── One route only ──
SELECT fn_update_delivery_plan(delivery_id, current_date + 5, 'ใต้', NULL, NULL, NULL)
  FROM fn_delivery_stops(current_date + 5) WHERE delivery_no IN ('DL-RT-R-BNA', 'DL-RT-R-SLM');
SELECT t_ok('V54 a named route orders only its own stops',
  string_agg(d.delivery_no || '=' || r.stop_seq, ',' ORDER BY r.stop_seq) = 'DL-RT-R-SLM=1,DL-RT-R-BNA=2',
  string_agg(d.delivery_no || '=' || r.stop_seq, ',' ORDER BY r.stop_seq))
  FROM fn_route_deliveries(current_date + 5, ' ใต้ ') r
  JOIN fn_delivery_stops(current_date + 5) d ON d.delivery_id = r.delivery_id;
SELECT t_ok('V54 ... and leaves the others as they were',
  string_agg(delivery_no || '=' || stop_seq, ',' ORDER BY delivery_no) = 'DL-RT-R-ARI=1,DL-RT-R-NONE=4',
  string_agg(delivery_no || '=' || stop_seq, ',' ORDER BY delivery_no))
  FROM fn_delivery_stops(current_date + 5) WHERE route_name IS NULL AND delivery_no LIKE 'DL-RT-R-%';
SELECT t_ok('V54 a day with nothing planned routes nothing',
  NOT EXISTS (SELECT 1 FROM fn_route_deliveries(current_date + 40)));
SELECT t_err('V54 a date is required', 'SELECT * FROM fn_route_deliveries(NULL)', 'E_INVALID_STATE');
RESET ROLE;
