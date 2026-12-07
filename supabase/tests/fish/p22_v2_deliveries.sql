-- v62 tests (SmartFishFlow v2, R7): deliveries per schedule, routing, box
-- labels, tracking. Run through run.sh after p21, which leaves NSL on flow v1
-- with one v2 sales order (BK-1, ร้านจอง) READY_TO_SHIP: two closed
-- production orders, d1 at หน้าร้าน and d2 at โกดัง.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v62.sql
\ir ../../migration_v62.sql
RESET client_min_messages;

SELECT t_ok('V62 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_deliveries', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_delivery_events', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_ship_schedules', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_deliveries', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_plan_delivery(uuid,date,integer,text,text,text,integer)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_update_delivery_plan(uuid,date,integer,text,text,text,integer)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_update_delivery_status(uuid,delivery_status,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_confirm_delivery(uuid,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_fail_delivery(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_delivery_stops(date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_route_deliveries(date,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_route_deliveries_by_road(date,text,uuid[],jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_label_rows(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_ship_schedules_rows()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_deliveries_rows()', 'EXECUTE'));
SELECT t_ok('V62 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_lock_delivery(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_refresh_so_delivery(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_check_plan(date,integer,integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_lock_day(uuid,date,text)', 'EXECUTE'));
SELECT t_ok('V62 clients cannot write deliveries directly',
  NOT has_table_privilege('authenticated', 'public.fish_deliveries', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_deliveries', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fish_delivery_events', 'INSERT'));
SELECT t_ok('V62 the views run as the caller',
  (SELECT bool_and(c.reloptions @> ARRAY['security_invoker=on']) FROM pg_class c
    WHERE c.relname IN ('v2_ship_schedules', 'v2_deliveries')));
SELECT t_ok('V62 deliveries carry no price',
  NOT EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name IN ('v2_ship_schedules', 'v2_deliveries', 'fish_deliveries')
                 AND (column_name LIKE '%price%' OR column_name LIKE '%amount%' OR column_name LIKE '%cost%')));
SELECT t_ok('V62 every new function pins its search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
    WHERE p.proname IN ('fn2_plan_delivery', 'fn2_update_delivery_plan', 'fn2_update_delivery_status',
                        'fn2_confirm_delivery', 'fn2_fail_delivery', 'fn2_delivery_stops',
                        'fn2_route_deliveries', 'fn2_route_deliveries_by_road', 'fn2_label_rows',
                        'fn2_ship_schedules_rows', 'fn2_deliveries_rows', 'fn2_lock_delivery',
                        'fn2_refresh_so_delivery', 'fn2_check_plan', 'fn2_lock_day')));
SELECT t_ok('V62 v1 deliveries are untouched',
  EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'deliveries_one_live_per_so'
           AND indexdef LIKE '%(so_id) WHERE (status <> ''FAILED''::delivery_status)'));

-- ── Fixture: p21's order ──
SELECT so_id AS so FROM fish_production_orders WHERE status = 'COMPLETED'
 GROUP BY so_id HAVING count(*) = 2 \gset
SELECT (current_date + 1)::TEXT AS d1, (current_date + 2)::TEXT AS d2 \gset
SELECT p.id AS po1 FROM fish_production_orders p JOIN fish_schedules s ON s.id = p.schedule_id
 WHERE p.so_id = :'so' AND s.delivery_date = :'d1'::date \gset
SELECT p.id AS po2 FROM fish_production_orders p JOIN fish_schedules s ON s.id = p.schedule_id
 WHERE p.so_id = :'so' AND s.delivery_date = :'d2'::date \gset
SELECT p.id AS pox FROM fish_production_orders p WHERE p.status = 'CANCELLED' LIMIT 1 \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
-- Depot BSUE (p14) at 13.803, 100.537. The shop is far, the store is near.
UPDATE fish_customer_sites SET lat = 13.700000, lng = 100.500000 WHERE customer_id = :'k1' AND name = 'หน้าร้าน';
UPDATE fish_customer_sites SET lat = 13.790000, lng = 100.530000 WHERE customer_id = :'k1' AND name = 'โกดัง';
DELETE FROM notifications;

SET ROLE authenticated;
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');

-- ── Who may plan (FR2-6.3) ──
SELECT set_config('t.po1', :'po1', false);
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','sales','production','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V62 ' || r || ' cannot plan a delivery',
      format('SELECT fn2_plan_delivery(%L, current_date + 1, 1)', current_setting('t.po1')), 'E_FORBIDDEN');
  END LOOP;
END $$;

-- ── Ready to ship (FR2-6.1) ──
SELECT t_as('logistics');
SELECT t_ok('V62 logistics see both closed schedules ready, with site and boxes to plan',
  count(*) = 2 AND bool_and(ship_state = 'READY' AND delivery_id IS NULL AND customer_name = 'ร้านจอง'
                             AND packing = 'R5 ลัง' AND output_kg IS NOT NULL))
  FROM v2_ship_schedules WHERE so_id = :'so';

-- ── Plan (FR2-6.3, BR2-14) ──
SELECT t_err('V62 at least one box',
  format('SELECT fn2_plan_delivery(%L, %L, 0)', :'po1', :'d1'), 'E_QTY_INVALID');
SELECT t_err('V62 a date is needed',
  format('SELECT fn2_plan_delivery(%L, NULL, 1)', :'po1'), 'E_INVALID_STATE');
SELECT t_err('V62 a stop number is above zero',
  format('SELECT fn2_plan_delivery(%L, %L, 1, NULL, NULL, NULL, 0)', :'po1', :'d1'), 'E_QTY_INVALID');
SELECT t_err('V62 a production order not closed cannot ship',
  format('SELECT fn2_plan_delivery(%L, %L, 1)', :'pox', :'d1'), 'E_INVALID_STATE');
SELECT t_err('V62 an unknown production order',
  format('SELECT fn2_plan_delivery(%L, %L, 1)', gen_random_uuid(), :'d1'), 'E_NOT_FOUND');
CREATE TEMP TABLE dl1 AS SELECT * FROM fn2_plan_delivery(:'po1', :'d1', 2, ' A ', 'กข 1234', 'สมชาย');
SELECT id AS dl1 FROM dl1 \gset
SELECT t_ok('V62 a delivery note for the schedule',
  delivery_no LIKE 'DL-%' AND status = 'PLANNED' AND route_name = 'A' AND box_count = 2
  AND po_id = :'po1' AND so_id = :'so')
  FROM fish_deliveries WHERE id = :'dl1';
SELECT t_err('V62 one live delivery per schedule',
  format('SELECT fn2_plan_delivery(%L, %L, 1)', :'po1', :'d1'), 'E_ALREADY_PROCESSED');
SELECT t_ok('V62 the schedule shows its delivery',
  ship_state = 'PLANNED' AND delivery_id = :'dl1') FROM v2_ship_schedules WHERE po_id = :'po1';
SELECT fn2_update_delivery_plan(:'dl1', :'d1', 3, 'A', 'กข 1234', 'สมชาย', NULL);
SELECT t_ok('V62 a planned delivery can be corrected', box_count = 3) FROM fish_deliveries WHERE id = :'dl1';
SELECT t_err('V62 a correction keeps at least one box',
  format('SELECT fn2_update_delivery_plan(%L, %L, 0, NULL, NULL, NULL, NULL)', :'dl1', :'d1'), 'E_QTY_INVALID');
SELECT t_ok('V62 the plan is in the events', count(*) = 1 AND bool_and(status = 'PLANNED'))
  FROM fish_delivery_events WHERE delivery_id = :'dl1';

-- ── Labels (FR2-6.4, FR2-0.7, FR2-0.8) ──
SELECT t_err('V62 no label without an origin code',
  format('SELECT * FROM fn2_label_rows(%L)', :'dl1'), 'E_NOT_FOUND');
SELECT t_as('admin');
UPDATE fish_depots SET origin_code = 'NSL-SUE' WHERE code = 'BSUE';
UPDATE fish_label_formats SET width_mm = 80, height_mm = 50 WHERE is_default;
SELECT t_as('logistics');
SELECT t_ok('V62 one label per box: origin code, customer, date, size',
  count(*) = 3 AND min(box_no) = 1 AND max(box_no) = 3
  AND bool_and(box_count = 3 AND origin_code = 'NSL-SUE' AND customer_name = 'ร้านจอง'
               AND site_name = 'หน้าร้าน' AND delivery_date = :'d1'::date
               AND width_mm = 80 AND height_mm = 50))
  FROM fn2_label_rows(:'dl1');
SELECT t_as('admin');
UPDATE fish_label_formats SET is_default = false WHERE is_default;
SELECT t_ok('V62 without a default size, 100 × 75 mm',
  bool_and(width_mm = 100 AND height_mm = 75)) FROM fn2_label_rows(:'dl1');
UPDATE fish_label_formats SET is_default = true WHERE width_mm = 80;
SELECT t_as('sales');
SELECT t_err('V62 sales do not print labels',
  format('SELECT * FROM fn2_label_rows(%L)', :'dl1'), 'E_FORBIDDEN');

-- ── Routing (FR2-6.2) ──
SELECT t_as('logistics');
CREATE TEMP TABLE dl2 AS SELECT * FROM fn2_plan_delivery(:'po2', :'d1', 1, 'A');
SELECT id AS dl2 FROM dl2 \gset
SELECT t_ok('V62 a day''s stops with the sites'' points',
  count(*) = 2 AND bool_and(lat IS NOT NULL AND customer_name LIKE 'ร้านจอง · %'))
  FROM fn2_delivery_stops(:'d1'::date);
SELECT t_ok('V62 nearest site first',
  (SELECT array_agg(delivery_id ORDER BY stop_seq) FROM fn2_route_deliveries(:'d1'::date, 'A'))
  = ARRAY[:'dl2', :'dl1']::uuid[]);
SELECT t_ok('V62 the order is stored',
  (SELECT stop_seq FROM fish_deliveries WHERE id = :'dl2') = 1
  AND (SELECT stop_seq FROM fish_deliveries WHERE id = :'dl1') = 2);
SELECT t_err('V62 by road refuses a stale list of stops',
  format('SELECT * FROM fn2_route_deliveries_by_road(%L, %L, ARRAY[%L]::uuid[], %L)',
         :'d1', 'A', :'dl1', '[[0,1],[1,0]]'), 'E_INVALID_STATE');
-- Rows/columns: 0 depot, 1 dl1, 2 dl2. By road the shop is nearer.
SELECT t_ok('V62 by road, the road decides',
  (SELECT array_agg(delivery_id ORDER BY stop_seq)
     FROM fn2_route_deliveries_by_road(:'d1'::date, 'A', ARRAY[:'dl1', :'dl2']::uuid[],
       '[[0, 1000, 5000], [1000, 0, 800], [5000, 800, 0]]'::jsonb))
  = ARRAY[:'dl1', :'dl2']::uuid[]);
SELECT t_ok('V62 v1 routing does not see v2 deliveries',
  NOT EXISTS (SELECT 1 FROM fn_delivery_stops(:'d1'::date) WHERE delivery_id IN (:'dl1', :'dl2')));
SELECT t_as('sales');
SELECT t_err('V62 sales do not route', format('SELECT * FROM fn2_route_deliveries(%L)', :'d1'), 'E_FORBIDDEN');

-- ── Tracking (FR2-6.5, BR2-14, BR2-15) ──
SELECT t_as('logistics');
SELECT t_err('V62 deliver only from in transit',
  format('SELECT fn2_confirm_delivery(%L, %L)', :'dl1', 'คุณเอ'), 'E_INVALID_STATE');
SELECT t_err('V62 no skipping to in transit',
  format('SELECT fn2_update_delivery_status(%L, %L)', :'dl1', 'IN_TRANSIT'), 'E_INVALID_STATE');
SELECT fn2_update_delivery_status(:'dl1', 'DISPATCHED', 'ออกจากคลัง');
SELECT t_ok('V62 dispatch puts the order in delivery',
  status = 'IN_DELIVERY') FROM sales_orders WHERE id = :'so';
SELECT t_err('V62 a planned delivery is changed only while planned',
  format('SELECT fn2_update_delivery_plan(%L, %L, 1, NULL, NULL, NULL, NULL)', :'dl1', :'d1'), 'E_INVALID_STATE');
SELECT t_err('V62 dispatched twice',
  format('SELECT fn2_update_delivery_status(%L, %L)', :'dl1', 'DISPATCHED'), 'E_ALREADY_PROCESSED');
SELECT fn2_update_delivery_status(:'dl1', 'IN_TRANSIT');
SELECT t_err('V62 a receiver is needed',
  format('SELECT fn2_confirm_delivery(%L, %L)', :'dl1', '  '), 'E_INVALID_STATE');
SELECT t_err('V62 the proof must be this delivery''s photo',
  format('SELECT fn2_confirm_delivery(%L, %L, %L)', :'dl1', 'คุณเอ', 'x/y/z.jpg'), 'E_NOT_FOUND');
-- Proof upload: only for a v2 delivery in transit (storage policy).
WITH x AS (INSERT INTO storage.objects (bucket_id, name)
            VALUES ('delivery-proof', :NSL::text || '/' || :'dl1' || '/p.jpg') RETURNING 1)
SELECT t_ok('V62 logistics upload a proof of a delivery in transit', (SELECT count(*) FROM x) = 1);
SELECT t_err('V62 no proof for a delivery not in transit',
  format('INSERT INTO storage.objects (bucket_id, name) VALUES (%L, %L)',
         'delivery-proof', :NSL || '/' || :'dl2' || '/p.jpg'), 'row-level security');
SELECT fn2_confirm_delivery(:'dl1', ' คุณเอ ', :NSL::text || '/' || :'dl1' || '/p.jpg');
SELECT t_ok('V62 delivered with receiver and proof',
  status = 'DELIVERED' AND received_by = 'คุณเอ' AND proof_path LIKE '%/p.jpg' AND delivered_at IS NOT NULL)
  FROM fish_deliveries WHERE id = :'dl1';
SELECT t_ok('V62 one schedule delivered of two: the order is ready to ship again',
  status = 'READY_TO_SHIP') FROM sales_orders WHERE id = :'so';
SELECT t_ok('V62 the delivered schedule shows so',
  ship_state = 'DELIVERED') FROM v2_ship_schedules WHERE po_id = :'po1';
SELECT t_err('V62 delivered twice',
  format('SELECT fn2_confirm_delivery(%L, %L)', :'dl1', 'คุณเอ'), 'E_ALREADY_PROCESSED');
SELECT t_as('sales');
SELECT t_ok('V62 sales are told of the delivery',
  count(*) = 1 AND bool_and(body LIKE '%หน้าร้าน%คุณเอ%')) FROM notifications WHERE title = 'ส่งมอบสำเร็จ';

-- The second schedule fails, then goes again.
SELECT t_as('logistics');
SELECT t_err('V62 fail only on the road',
  format('SELECT fn2_fail_delivery(%L, %L)', :'dl2', 'ปิดร้าน'), 'E_INVALID_STATE');
SELECT fn2_update_delivery_status(:'dl2', 'DISPATCHED');
SELECT t_err('V62 a failure needs a reason',
  format('SELECT fn2_fail_delivery(%L, %L)', :'dl2', ''), 'E_INVALID_STATE');
SELECT fn2_fail_delivery(:'dl2', 'ลูกค้าปิดร้าน');
SELECT t_ok('V62 a failed delivery leaves the order ready to ship',
  status = 'READY_TO_SHIP') FROM sales_orders WHERE id = :'so';
SELECT t_ok('V62 the failed schedule is ready again',
  ship_state = 'READY' AND delivery_id IS NULL) FROM v2_ship_schedules WHERE po_id = :'po2';
CREATE TEMP TABLE dl3 AS SELECT * FROM fn2_plan_delivery(:'po2', :'d2', 1);
SELECT id AS dl3 FROM dl3 \gset
SELECT fn2_update_delivery_status(:'dl3', 'DISPATCHED');
SELECT fn2_update_delivery_status(:'dl3', 'IN_TRANSIT');
SELECT fn2_confirm_delivery(:'dl3', 'คุณบี');
SELECT t_ok('V62 every schedule delivered: the order is DELIVERED',
  status = 'DELIVERED') FROM sales_orders WHERE id = :'so';
SELECT t_ok('V62 the events tell the story', count(*) = 4)
  FROM fish_delivery_events WHERE delivery_id = :'dl3';
SELECT t_as('sales');
SELECT t_ok('V62 sales are told of the failure',
  count(*) = 1 AND bool_and(body LIKE '%ลูกค้าปิดร้าน%')) FROM notifications WHERE title = 'ส่งไม่สำเร็จ';

-- ── Who reads what (D7) ──
SELECT t_ok('V62 sales read their own deliveries with what the note prints',
  count(*) = 3 AND bool_and(customer_name = 'ร้านจอง' AND tier1 = 'R5 แล่' AND issued_kg > 0))
  FROM v2_deliveries WHERE so_id = :'so';
SELECT t_ok('V62 sales read the deliveries and their events',
  (SELECT count(*) FROM fish_deliveries WHERE so_id = :'so') = 3
  AND (SELECT count(*) FROM fish_delivery_events WHERE delivery_id = :'dl1') = 4);
SELECT t_as('sales2');
SELECT t_ok('V62 another sales user reads none of it',
  NOT EXISTS (SELECT 1 FROM fish_deliveries WHERE so_id = :'so')
  AND NOT EXISTS (SELECT 1 FROM v2_deliveries WHERE so_id = :'so')
  AND NOT EXISTS (SELECT 1 FROM v2_ship_schedules WHERE so_id = :'so')
  AND NOT EXISTS (SELECT 1 FROM fish_delivery_events WHERE delivery_id = :'dl1'));
SELECT t_as('production');
SELECT t_ok('V62 production read no deliveries',
  NOT EXISTS (SELECT 1 FROM fish_deliveries) AND NOT EXISTS (SELECT 1 FROM v2_deliveries)
  AND NOT EXISTS (SELECT 1 FROM v2_ship_schedules));
SELECT t_as('ho_sales');
SELECT t_ok('V62 ho_sales read the company''s', count(*) = 3) FROM v2_deliveries WHERE so_id = :'so';

-- ── Table rules, as the owner ──
RESET ROLE;
SELECT t_err('V62 a second live delivery for a schedule is refused',
  format($q$INSERT INTO fish_deliveries (company_id, delivery_no, so_id, po_id, schedule_id, box_count, planned_date)
            SELECT company_id, 'DL-X', so_id, po_id, schedule_id, 1, planned_date FROM fish_deliveries WHERE id = %L$q$, :'dl3'),
  'fish_deliveries_one_live_per_schedule');
SELECT t_err('V62 delivered needs a receiver',
  format('UPDATE fish_deliveries SET received_by = NULL WHERE id = %L', :'dl3'), 'fish_deliveries_delivered_ck');
SELECT t_err('V62 boxes are counted',
  format('UPDATE fish_deliveries SET box_count = 0 WHERE id = %L', :'dl1'), 'check');
SELECT t_ok('V62 deliveries are audited',
  (SELECT count(*) > 0 FROM fish_audit_log WHERE table_name = 'fish_deliveries'));
SET ROLE authenticated;

-- Back to v1 for whatever runs next.
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
SELECT t_as('logistics');
SELECT t_err('V62 a company back on v1 cannot plan a v2 delivery',
  format('SELECT fn2_plan_delivery(%L, %L, 1)', :'po1', :'d1'), 'E_FLOW_VERSION');
RESET ROLE;
