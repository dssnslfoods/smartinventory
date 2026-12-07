-- v59 tests (SmartFishFlow v2, R4): bookings in pieces with a delivery plan.
-- Run through run.sh after p18 (which leaves NSL back on flow v1 and SNAPPER
-- with the active classes 1–2 กก. and 2–4 กก.).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v59.sql
\ir ../../migration_v59.sql
RESET client_min_messages;

SELECT t_ok('V59 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_bookings', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_booking_lines', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_schedules', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_booking_lines', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_book(uuid,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_booking_schedules(uuid,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_cancel_booking(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_booking_lines_rows()', 'EXECUTE'));
SELECT t_ok('V59 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_group_held(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_apply_schedules(uuid,uuid,jsonb,integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_lock_own_booking(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_booking_stock_broadcast()', 'EXECUTE'));
SELECT t_ok('V59 clients cannot write bookings directly',
  NOT has_table_privilege('authenticated', 'public.fish_bookings', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_booking_lines', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fish_schedules', 'DELETE'));
SELECT t_ok('V59 the view runs as the caller',
  (SELECT c.reloptions @> ARRAY['security_invoker=on'] FROM pg_class c WHERE c.relname = 'v2_booking_lines'));

SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS c24 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–4 กก.' \gset

-- Customers: one with an SAP code and two sites, one without a code, and one
-- more whose site the first may not use.
INSERT INTO customers (company_id, code, name, sap_code) VALUES (:NSL, 'BK-1', 'ร้านจอง', '400001');
INSERT INTO customers (company_id, code, name) VALUES (:NSL, 'BK-0', 'ร้านไม่มีรหัส');
INSERT INTO customers (company_id, code, name, sap_code) VALUES (:NSL, 'BK-2', 'ร้านอื่น', '400002');
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS k0 FROM customers WHERE code = 'BK-0' \gset
SELECT id AS k2 FROM customers WHERE code = 'BK-2' \gset
INSERT INTO fish_customer_sites (company_id, customer_id, name, is_primary) VALUES (:NSL, :'k1', 'หน้าร้าน', true);
INSERT INTO fish_customer_sites (company_id, customer_id, name) VALUES (:NSL, :'k1', 'โกดัง');
INSERT INTO fish_customer_sites (company_id, customer_id, name, is_active) VALUES (:NSL, :'k1', 'ปิดแล้ว', false);
INSERT INTO fish_customer_sites (company_id, customer_id, name, is_primary) VALUES (:NSL, :'k2', 'ที่อื่น', true);
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS s2 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'โกดัง' \gset
SELECT id AS s3 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'ปิดแล้ว' \gset
SELECT id AS sx FROM fish_customer_sites WHERE customer_id = :'k2' \gset
SELECT (current_date + 1)::TEXT AS d1, (current_date + 2)::TEXT AS d2, (current_date - 1)::TEXT AS d0 \gset
DELETE FROM realtime.messages;

SET ROLE authenticated;

-- ── Fixture: a priced lot of two groups, an unpriced lot, an auctioned lot ──
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');
SELECT t_as('purchase');
CREATE TEMP TABLE bl AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R4', 16, 33, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'kg', 15),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 6, 'kg', 18)));
SELECT id AS b1 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM bl) AND weight_class_id = :'c12' \gset
SELECT id AS b2 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM bl) AND weight_class_id = :'c24' \gset
SELECT fn2_receive_lot((SELECT id FROM bl),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 10, 'kg', 15),
                    jsonb_build_object('lot_group_id', :'b2', 'pcs', 6, 'kg', 18)));
CREATE TEMP TABLE bu AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R4 unpriced', 3, 5, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 3, 'kg', 5)));
SELECT id AS bun FROM fish_lot_groups WHERE lot_id = (SELECT id FROM bu) \gset
SELECT fn2_receive_lot((SELECT id FROM bu),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'bun', 'pcs', 3, 'kg', 5)));
SELECT t_as('executive');
CREATE TEMP TABLE rd1 AS SELECT * FROM fn2_set_group_price(:'b1', 100, NULL);
CREATE TEMP TABLE rd2 AS SELECT * FROM fn2_set_group_price(:'b2', 150, NULL);

-- One schedule list builder for the cases below.
CREATE TEMP TABLE sch (k TEXT PRIMARY KEY, v JSONB);
GRANT ALL ON sch TO authenticated;
INSERT INTO sch VALUES
  ('b1ok', jsonb_build_array(
     jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 4),
     jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 2))),
  ('b2ok', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)));

-- ── Who may book (FR2-3.1) ──
SELECT set_config('t.b1', :'b1', false), set_config('t.k1', :'k1', false);
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','production','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V59 ' || r || ' cannot book',
      format('SELECT fn2_book(%L, %L)', current_setting('t.k1'),
        jsonb_build_array(jsonb_build_object('lot_group_id', current_setting('t.b1'), 'pcs', 1))), 'E_FORBIDDEN');
  END LOOP;
END $$;

-- ── Validation, all or nothing (FR2-3.2–3.4) ──
SELECT t_as('sales');
SELECT t_err('V59 a customer without an SAP code cannot book',
  format('SELECT fn2_book(%L, %L)', :'k0',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1, 'schedules', '[]'::jsonb))), 'E_CUSTOMER_REQUIRED');
SELECT t_err('V59 an unknown customer cannot book',
  format('SELECT fn2_book(%L, %L)', gen_random_uuid(),
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1))), 'E_CUSTOMER_REQUIRED');
SELECT t_err('V59 a booking needs a line',
  format('SELECT fn2_book(%L, %L)', :'k1', '[]'), 'E_QTY_INVALID');
SELECT t_err('V59 pieces are whole',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1.5))), 'E_QTY_INVALID');
SELECT t_err('V59 a group appears once per booking',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1),
                      jsonb_build_object('lot_group_id', :'b1', 'pcs', 1))), 'E_QTY_INVALID');
SELECT t_err('V59 a group without an approved price cannot be booked',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'bun', 'pcs', 1, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1))))), 'E_NO_APPROVED_PRICE');
SELECT t_err('V59 no more pieces than available',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 11, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 11))))), 'E_INSUFFICIENT_STOCK');
SELECT t_err('V59 a line needs a schedule',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 2))), 'E_QTY_INVALID');
SELECT t_err('V59 the schedule adds up to the line',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 2, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1))))), 'E_QTY_INVALID');
SELECT t_err('V59 no delivery in the past',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d0', 'site_id', :'s1', 'pcs', 1))))), 'E_INVALID_DATE');
SELECT t_err('V59 the site belongs to the customer',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'sx', 'pcs', 1))))), 'E_NOT_FOUND');
SELECT t_err('V59 a closed site takes no delivery',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s3', 'pcs', 1))))), 'E_NOT_FOUND');
SELECT t_err('V59 one bad line refuses the whole booking',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 6, 'schedules', (SELECT v FROM sch WHERE k = 'b1ok')),
                      jsonb_build_object('lot_group_id', :'b2', 'pcs', 7, 'schedules',
                        jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 7))))),
  'E_INSUFFICIENT_STOCK');
SELECT t_ok('V59 so nothing was booked', NOT EXISTS (SELECT 1 FROM fish_bookings));

-- ── A booking (FR2-3.1–3.4, BR2-04) ──
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 6, 'schedules', (SELECT v FROM sch WHERE k = 'b1ok')),
                    jsonb_build_object('lot_group_id', :'b2', 'pcs', 2, 'schedules', (SELECT v FROM sch WHERE k = 'b2ok'))),
  '  ส่งเช้า ');
SELECT t_ok('V59 the booking is OPEN, numbered, owned by the caller',
  status = 'OPEN' AND booking_no LIKE 'BKG-%' AND customer_id = :'k1' AND note = 'ส่งเช้า'
  AND sales_user_id = '10000000-0000-0000-0000-000000000003') FROM bk;
SELECT t_ok('V59 each line locks the price of the round in force',
  (SELECT price_per_kg = 100 AND price_round_id = (SELECT id FROM rd1) AND pcs = 6 AND released_pcs = 0
     FROM fish_booking_lines WHERE lot_group_id = :'b1')
  AND (SELECT price_per_kg = 150 AND price_round_id = (SELECT id FROM rd2)
     FROM fish_booking_lines WHERE lot_group_id = :'b2'));
SELECT t_ok('V59 the schedule is saved per date and site',
  (SELECT count(*) = 3 AND sum(pcs) = 8 FROM fish_schedules));
SELECT t_ok('V59 the line view gives the class and the estimated amount',
  open_pcs = 6 AND avg_kg = 1.5 AND est_amount = 900 AND weight_class = '1–2 กก.' AND round_no = 1)
  FROM v2_booking_lines WHERE lot_group_id = :'b1';
SELECT t_ok('V59 sellable pieces drop by the booking at once (BR2-05)',
  (SELECT available_pcs FROM v2_sellable_groups WHERE lot_group_id = :'b1') = 4
  AND (SELECT available_pcs FROM v2_sellable_groups WHERE lot_group_id = :'b2') = 4);
RESET ROLE;
SELECT t_ok('V59 a booking broadcasts stock_changed for each group',
  (SELECT count(*) = 2 AND count(DISTINCT payload->>'lot_group_id') = 2 AND bool_and(topic = 'fish:prices:' || :NSL)
     FROM realtime.messages WHERE event = 'stock_changed' AND payload ? 'lot_group_id'));
SET ROLE authenticated;
SELECT t_as('purchase');
SELECT t_ok('V59 the pool shows the held pieces',
  on_hand_pcs = 10 AND held_pcs = 6 AND available_pcs = 4) FROM v2_pool_balance WHERE lot_group_id = :'b1';
SELECT t_ok('V59 purchase reads every booking', (SELECT count(*) = 1 FROM fish_bookings));

-- A later price changes nothing already booked (BR2-04).
SELECT t_as('executive');
SELECT fn2_set_group_price(:'b1', 120, NULL);
SELECT t_ok('V59 a new round leaves the booked price alone',
  price_per_kg = 100 AND est_amount = 900) FROM v2_booking_lines WHERE lot_group_id = :'b1';

-- Nobody books past what is left.
SELECT t_as('sales2');
SELECT t_err('V59 the next booking sees the held pieces',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 5, 'schedules',
      jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 5))))), 'E_INSUFFICIENT_STOCK');
SELECT t_ok('V59 another sales user sees none of it',
  NOT EXISTS (SELECT 1 FROM fish_bookings) AND NOT EXISTS (SELECT 1 FROM fish_booking_lines)
  AND NOT EXISTS (SELECT 1 FROM fish_schedules) AND NOT EXISTS (SELECT 1 FROM v2_booking_lines));
SELECT t_err('V59 another sales user cannot cancel it',
  format('SELECT fn2_cancel_booking(%L, %L)', (SELECT id FROM bk), 'x'), 'E_FORBIDDEN');
SELECT t_as('production');
SELECT t_ok('V59 production reads no booking',
  NOT EXISTS (SELECT 1 FROM fish_bookings) AND NOT EXISTS (SELECT 1 FROM v2_booking_lines));
SELECT t_as('purchase2');
SELECT t_ok('V59 another tenant reads no booking', NOT EXISTS (SELECT 1 FROM v2_booking_lines));

-- ── Re-plan and give back (FR2-3.5, BR2-06, BR2-16) ──
SELECT t_as('sales');
SELECT id AS l1 FROM fish_booking_lines WHERE lot_group_id = :'b1' \gset
SELECT id AS l2 FROM fish_booking_lines WHERE lot_group_id = :'b2' \gset
SELECT fn2_set_booking_schedules(:'l1',
  jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 6)), NULL);
SELECT t_ok('V59 a re-plan replaces the schedule',
  (SELECT count(*) = 1 AND sum(pcs) = 6 FROM fish_schedules WHERE booking_line_id = :'l1'));
SELECT t_err('V59 a schedule cannot grow past the line',
  format('SELECT fn2_set_booking_schedules(%L, %L, NULL)', :'l1',
    jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 7))), 'E_QTY_INVALID');
SELECT t_err('V59 giving pieces back needs a reason',
  format('SELECT fn2_set_booking_schedules(%L, %L, NULL)', :'l1',
    jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 4))), 'E_INVALID_STATE');
SELECT fn2_set_booking_schedules(:'l1',
  jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 4)), 'ลูกค้าลด');
SELECT t_ok('V59 the pieces not planned go back to the pool',
  released_pcs = 2 AND open_pcs = 4 AND est_amount = 600) FROM v2_booking_lines WHERE line_id = :'l1';
SELECT t_ok('V59 and are sellable again', available_pcs = 6) FROM v2_sellable_groups WHERE lot_group_id = :'b1';
SELECT t_ok('V59 the booking stays OPEN while a line holds pieces', status = 'OPEN') FROM fish_bookings;

-- ── Cancel (FR2-3.5, BR2-16) ──
SELECT t_err('V59 a cancel needs a reason',
  format('SELECT fn2_cancel_booking(%L, %L)', (SELECT id FROM bk), ' '), 'E_INVALID_STATE');
SELECT fn2_cancel_booking((SELECT id FROM bk), 'ลูกค้ายกเลิก');
SELECT t_ok('V59 a cancel releases every piece and clears the plan',
  (SELECT status = 'CANCELLED' AND cancel_reason = 'ลูกค้ายกเลิก' FROM fish_bookings)
  AND (SELECT bool_and(released_pcs = pcs) FROM fish_booking_lines)
  AND NOT EXISTS (SELECT 1 FROM fish_schedules));
SELECT t_ok('V59 the pool has every piece back',
  (SELECT available_pcs FROM v2_sellable_groups WHERE lot_group_id = :'b1') = 10
  AND (SELECT available_pcs FROM v2_sellable_groups WHERE lot_group_id = :'b2') = 6);
SELECT t_err('V59 a cancelled booking cannot be cancelled again',
  format('SELECT fn2_cancel_booking(%L, %L)', (SELECT id FROM bk), 'x'), 'E_ALREADY_PROCESSED');
SELECT t_err('V59 a cancelled booking cannot be re-planned',
  format('SELECT fn2_set_booking_schedules(%L, %L, %L)', :'l2', '[]', 'x'), 'E_INVALID_STATE');

-- Giving back every line through re-planning ends the booking too.
CREATE TEMP TABLE bk2 AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'b2', 'pcs', 3, 'schedules',
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)))), NULL);
SELECT t_ok('V59 the new booking takes the current round',
  price_per_kg = 150) FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk2);
SELECT fn2_set_booking_schedules((SELECT id FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk2)), '[]', 'ไม่เอาแล้ว');
SELECT t_ok('V59 a booking with nothing left open is CANCELLED',
  status = 'CANCELLED' AND cancel_reason = 'ไม่เอาแล้ว') FROM fish_bookings WHERE id = (SELECT id FROM bk2);

-- admin may change any booking.
CREATE TEMP TABLE bk3 AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1, 'schedules',
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1)))), NULL);
SELECT t_as('admin');
SELECT fn2_cancel_booking((SELECT id FROM bk3), 'admin ยกเลิก');
SELECT t_ok('V59 admin can cancel a sales booking', status = 'CANCELLED') FROM fish_bookings WHERE id = (SELECT id FROM bk3);

-- ── Table rules, as the owner ──
RESET ROLE;
SELECT t_err('V59 a line cannot release more than it holds',
  format('UPDATE fish_booking_lines SET released_pcs = pcs + 1 WHERE id = %L', :'l1'), 'fish_booking_lines_released_ck');
SELECT t_err('V59 a schedule belongs to a line',
  format('INSERT INTO fish_schedules (company_id, delivery_date, site_id, pcs) VALUES (%L, current_date, %L, 1)', :NSL, :'s1'),
  'fish_schedules_parent_ck');
SELECT t_err('V59 a cancelled booking names its reason',
  format($q$UPDATE fish_bookings SET status = 'CANCELLED', cancel_reason = NULL WHERE id = %L$q$, (SELECT id FROM bk)),
  'fish_bookings_cancel_ck');
SELECT t_ok('V59 a booked site cannot be deleted (RESTRICT)',
  confdeltype = 'r') FROM pg_constraint WHERE conname = 'fish_schedules_site_id_fkey';
SELECT t_ok('V59 bookings are audited',
  (SELECT count(*) > 0 FROM fish_audit_log WHERE table_name = 'fish_bookings'));
SET ROLE authenticated;

-- Back to v1 for whatever runs next.
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
SELECT t_as('sales');
SELECT t_err('V59 a company back on v1 cannot book',
  format('SELECT fn2_book(%L, %L)', :'k1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'b1', 'pcs', 1))), 'E_FLOW_VERSION');
RESET ROLE;
