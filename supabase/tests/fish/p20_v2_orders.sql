-- v60 tests (SmartFishFlow v2, R5): sales orders from bookings, cut spec,
-- production orders per delivery schedule. Run through run.sh after p19
-- (which leaves NSL on flow v1 and the BK-1 / BK-2 customers with sites).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v60.sql
\ir ../../migration_v60.sql
RESET client_min_messages;

SELECT t_ok('V60 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_so_lines', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_so_line_options', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_production_orders', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_so_lines', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_booking_lines', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_create_so(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_so_line(uuid,uuid,integer,jsonb,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_remove_so_line(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_confirm_so(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_cancel_so(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_so_lines_rows()', 'EXECUTE'));
SELECT t_ok('V60 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_booking_line_in_so(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_check_schedules(uuid,jsonb,integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_take_booking_schedules(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_give_back_schedules(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_refresh_booking_status(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_lock_own_so(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_v2_so_guard()', 'EXECUTE'));
SELECT t_ok('V60 clients cannot write orders directly',
  NOT has_table_privilege('authenticated', 'public.fish_so_lines', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_so_line_options', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fish_production_orders', 'DELETE'));
SELECT t_ok('V60 the views run as the caller',
  (SELECT bool_and(c.reloptions @> ARRAY['security_invoker=on']) FROM pg_class c
    WHERE c.relname IN ('v2_so_lines', 'v2_booking_lines')));
SELECT t_ok('V60 every new function pins its search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
    WHERE p.proname IN ('fn2_create_so', 'fn2_set_so_line', 'fn2_remove_so_line', 'fn2_confirm_so', 'fn2_cancel_so',
                        'fn2_so_lines_rows', 'fn2_booking_line_in_so', 'fn2_check_schedules',
                        'fn2_take_booking_schedules', 'fn2_give_back_schedules', 'fn2_refresh_booking_status',
                        'fn2_lock_own_so', 'fn_trg_v2_so_guard')));

-- ── Fixture ──
SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS k2 FROM customers WHERE code = 'BK-2' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS s2 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'โกดัง' \gset
SELECT id AS sx FROM fish_customer_sites WHERE customer_id = :'k2' \gset
SELECT (current_date + 1)::TEXT AS d1, (current_date + 2)::TEXT AS d2, (current_date - 1)::TEXT AS d0 \gset

-- Options with known adjustments: Tier 1 +3, packing +2, Tier 2 none.
INSERT INTO fish_cut_options (company_id, tier, name, price_adj_per_kg, sort_order) VALUES
  (:NSL, 'TIER1_CUT',     'R5 แล่',      3,    900),
  (:NSL, 'PACKING',       'R5 ลัง',      2,    900),
  (:NSL, 'TIER2_PORTION', 'R5 แบ่ง',     NULL, 900),
  (:NSL, 'TIER3_BYPRODUCT', 'R5 ปิด',    1,    900);
UPDATE fish_cut_options SET is_active = false WHERE company_id = :NSL AND name = 'R5 ปิด';
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ลัง' \gset
SELECT id AS ot2 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แบ่ง' \gset
SELECT id AS ooff FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ปิด' \gset
SELECT id AS ooth FROM fish_cut_options WHERE company_id <> :NSL AND tier = 'PACKING' LIMIT 1 \gset
DELETE FROM notifications;

SET ROLE authenticated;
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');
SELECT t_as('purchase');
CREATE TEMP TABLE ol AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R5', 10, 15, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'kg', 15)));
SELECT id AS g1 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM ol) \gset
SELECT fn2_receive_lot((SELECT id FROM ol),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g1', 'pcs', 10, 'kg', 15)));
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g1', 100, NULL);

-- sales books 6 pieces: 4 to the shop tomorrow, 2 to the store the day after.
SELECT t_as('sales');
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g1', 'pcs', 6, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 4),
    jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 2)))), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk) \gset
-- And one for another customer.
CREATE TEMP TABLE bkx AS SELECT * FROM fn2_book(:'k2',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g1', 'pcs', 1, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'sx', 'pcs', 1)))), NULL);
SELECT id AS blx FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bkx) \gset

-- ── Who may open an order (FR2-4.1) ──
SELECT set_config('t.bk', (SELECT id::text FROM bk), false);
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','production','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V60 ' || r || ' cannot open a v2 order',
      format('SELECT fn2_create_so(%L)', current_setting('t.bk')), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('sales2');
SELECT t_err('V60 another sales user cannot order from the booking',
  format('SELECT fn2_create_so(%L)', (SELECT id FROM bk)), 'E_FORBIDDEN');

SELECT t_as('sales');
CREATE TEMP TABLE so1 AS SELECT * FROM fn2_create_so((SELECT id FROM bk));
SELECT t_ok('V60 a new order is a DRAFT v2 order for the booking''s customer',
  status = 'DRAFT' AND flow_version = 'v2' AND customer_id = :'k1' AND sales_user_id = :SALES
  AND order_date = current_date AND so_no LIKE 'SO%') FROM so1;

-- ── Setting a line: validation (FR2-4.2–4.4) ──
SELECT set_config('t.so1', (SELECT id::text FROM so1), false);
CREATE TEMP TABLE j (k TEXT PRIMARY KEY, v JSONB);
INSERT INTO j VALUES
  ('opts',   jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                               jsonb_build_object('tier', 'PACKING', 'option_id', :'opk'),
                               jsonb_build_object('tier', 'TIER2_PORTION', 'option_id', :'ot2'))),
  ('t1only', jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'))),
  ('d1s1_3', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3))),
  ('five',   jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 2),
                               jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)));

SELECT id AS so1 FROM so1 \gset
SELECT t_err('V60 no more pieces than the booking has free',
  format('SELECT fn2_set_so_line(%L, %L, 7, %L, %L)', :'so1', :'bl', (SELECT v FROM j WHERE k = 'opts'),
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 7))), 'E_QTY_INVALID');
SELECT t_err('V60 one option per tier',
  format('SELECT fn2_set_so_line(%L, %L, 3, %L, %L)', :'so1', :'bl',
    jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                      jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1')),
    (SELECT v FROM j WHERE k = 'd1s1_3')), 'E_QTY_INVALID');
SELECT t_err('V60 an option sits in its own tier',
  format('SELECT fn2_set_so_line(%L, %L, 3, %L, %L)', :'so1', :'bl',
    jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'opk')),
    (SELECT v FROM j WHERE k = 'd1s1_3')), 'E_QTY_INVALID');
SELECT t_err('V60 an inactive option cannot be chosen',
  format('SELECT fn2_set_so_line(%L, %L, 3, %L, %L)', :'so1', :'bl',
    jsonb_build_array(jsonb_build_object('tier', 'TIER3_BYPRODUCT', 'option_id', :'ooff')),
    (SELECT v FROM j WHERE k = 'd1s1_3')), 'E_NOT_FOUND');
SELECT t_err('V60 another company''s option cannot be chosen',
  format('SELECT fn2_set_so_line(%L, %L, 3, %L, %L)', :'so1', :'bl',
    jsonb_build_array(jsonb_build_object('tier', 'PACKING', 'option_id', :'ooth')),
    (SELECT v FROM j WHERE k = 'd1s1_3')), 'E_NOT_FOUND');
SELECT t_err('V60 the plan adds up to the line',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so1', :'bl', (SELECT v FROM j WHERE k = 'opts'),
    (SELECT v FROM j WHERE k = 'd1s1_3')), 'E_QTY_INVALID');
SELECT t_err('V60 no delivery in the past',
  format('SELECT fn2_set_so_line(%L, %L, 1, %L, %L)', :'so1', :'bl', (SELECT v FROM j WHERE k = 'opts'),
    jsonb_build_array(jsonb_build_object('delivery_date', :'d0', 'site_id', :'s1', 'pcs', 1))), 'E_INVALID_DATE');
SELECT t_err('V60 the site belongs to the customer',
  format('SELECT fn2_set_so_line(%L, %L, 1, %L, %L)', :'so1', :'bl', (SELECT v FROM j WHERE k = 'opts'),
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'sx', 'pcs', 1))), 'E_NOT_FOUND');
SELECT t_err('V60 BR2-07 a booking of another customer cannot be taken',
  format('SELECT fn2_set_so_line(%L, %L, 1, %L, %L)', :'so1', :'blx', (SELECT v FROM j WHERE k = 'opts'),
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1))), 'E_NOT_FOUND');
SELECT t_as('sales2');
SELECT t_err('V60 another sales user cannot change the order',
  format('SELECT fn2_set_so_line(%L, %L, 3, %L, %L)', :'so1', :'bl', (SELECT v FROM j WHERE k = 'opts'),
    (SELECT v FROM j WHERE k = 'd1s1_3')), 'E_FORBIDDEN');
SELECT t_ok('V60 another sales user cannot read the order',
  NOT EXISTS (SELECT 1 FROM sales_orders WHERE id = :'so1'));

-- ── Setting a line takes its plan out of the booking's ──
SELECT t_as('sales');
CREATE TEMP TABLE ln AS SELECT * FROM fn2_set_so_line(:'so1', :'bl', 3, (SELECT v FROM j WHERE k = 'opts'),
  (SELECT v FROM j WHERE k = 'd1s1_3'));
SELECT t_ok('V60 the line takes the booked price', pcs = 3 AND base_price_per_kg = 100 AND price_per_kg IS NULL) FROM ln;
SELECT t_ok('V60 the booking''s plan keeps covering its free pieces',
  (SELECT string_agg(delivery_date::text || '/' || pcs, ',' ORDER BY delivery_date)
     FROM fish_schedules WHERE booking_line_id = :'bl') = :'d1' || '/1,' || :'d2' || '/2');
SELECT t_ok('V60 v2_booking_lines shows the pieces in the order',
  in_so_pcs = 3 AND free_pcs = 3 AND open_pcs = 6) FROM v2_booking_lines WHERE line_id = :'bl';
SELECT t_ok('V60 v2_so_lines adds up the spec and the estimate',
  adj_per_kg = 5 AND price_per_kg = 105 AND avg_kg = 1.5 AND est_amount = 472.50 AND booking_id = (SELECT id FROM bk))
  FROM v2_so_lines WHERE so_line_id = (SELECT id FROM ln);

-- Replacing the line: the old plan goes back first, the new one comes out.
SELECT fn2_set_so_line(:'so1', :'bl', 5, (SELECT v FROM j WHERE k = 'opts'), (SELECT v FROM j WHERE k = 'five'));
SELECT t_ok('V60 one line per booking line',
  count(*) = 1 AND sum(pcs) = 5) FROM fish_so_lines WHERE so_id = :'so1';
SELECT t_ok('V60 the booking keeps the one free piece in its plan',
  (SELECT string_agg(delivery_date::text || '/' || site_id || '/' || pcs, ',') FROM fish_schedules
    WHERE booking_line_id = :'bl') = :'d1' || '/' || :'s1' || '/1');
SELECT t_ok('V60 the order''s delivery date is its first schedule',
  delivery_date = :'d1'::date) FROM sales_orders WHERE id = :'so1';

-- Re-planning or cancelling the booking touches only its free pieces.
SELECT t_err('V60 re-planning cannot reach pieces in an order',
  format('SELECT fn2_set_booking_schedules(%L, %L)', :'bl',
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2))), 'E_QTY_INVALID');

-- ── Confirm (FR2-4.5, BR2-08, BR2-10) ──
SELECT fn2_set_so_line(:'so1', :'bl', 5, (SELECT v FROM j WHERE k = 't1only'), (SELECT v FROM j WHERE k = 'five'));
SELECT t_err('V60 a line needs Tier 1 and packing to confirm',
  format('SELECT fn2_confirm_so(%L)', :'so1'), 'E_INVALID_STATE');
SELECT t_ok('V60 a refused confirm leaves the order DRAFT',
  status = 'DRAFT') FROM sales_orders WHERE id = :'so1';
SELECT fn2_set_so_line(:'so1', :'bl', 5, (SELECT v FROM j WHERE k = 'opts'), (SELECT v FROM j WHERE k = 'five'));

-- v1 functions and direct writes keep off a v2 order.
RESET ROLE;
SELECT t_err('V60 a v2 order cannot be changed outside the v2 RPCs',
  format($q$UPDATE sales_orders SET note = 'x' WHERE id = %L$q$, :'so1'), 'E_FLOW_VERSION');
SELECT t_err('V60 a v1 order cannot be turned into a v2 one',
  $q$UPDATE sales_orders SET flow_version = 'v2' WHERE id = (SELECT id FROM sales_orders WHERE flow_version IS NULL LIMIT 1)$q$,
  'E_FLOW_VERSION');
SELECT t_ok('V60 v1 orders still change as before',
  (SELECT count(*) FROM sales_orders WHERE flow_version IS NULL) > 0);
UPDATE sales_orders SET note = note WHERE id = (SELECT id FROM sales_orders WHERE flow_version IS NULL LIMIT 1);
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_err('V60 the v1 cancel refuses a v2 order',
  format('SELECT fn_cancel_so(%L, %L)', :'so1', 'v1'), 'E_');
SELECT t_ok('V60 ... and leaves it DRAFT', status = 'DRAFT') FROM sales_orders WHERE id = :'so1';

CREATE TEMP TABLE c1 AS SELECT * FROM fn2_confirm_so(:'so1');
SELECT t_ok('V60 the order is CONFIRMED', status = 'CONFIRMED' AND confirmed_at IS NOT NULL
  AND delivery_date = :'d1'::date AND total_amount = 0) FROM c1;
SELECT t_ok('V60 the price per kg is fixed as booked + spec',
  price_per_kg = 105) FROM fish_so_lines WHERE so_id = :'so1';
SELECT t_ok('V60 one production order per schedule',
  count(*) = 2 AND sum(pcs) = 5 AND bool_and(status = 'PLANNED') AND count(DISTINCT po_no) = 2
  AND bool_and(po_no LIKE 'PO%'))
  FROM fish_production_orders WHERE so_id = :'so1';
SELECT t_ok('V60 the booking stays OPEN while a piece is free',
  status = 'OPEN') FROM fish_bookings WHERE id = (SELECT id FROM bk);
SELECT t_err('V60 a confirmed order cannot be confirmed again',
  format('SELECT fn2_confirm_so(%L)', :'so1'), 'E_ALREADY_PROCESSED');
SELECT t_err('V60 a confirmed order takes no new line',
  format('SELECT fn2_set_so_line(%L, %L, 1, %L, %L)', :'so1', :'bl', (SELECT v FROM j WHERE k = 'opts'),
    jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1))), 'E_INVALID_STATE');
SELECT t_err('V60 a confirmed order''s line cannot be removed',
  format('SELECT fn2_remove_so_line(%L)', (SELECT id FROM fish_so_lines WHERE so_id = :'so1')), 'E_INVALID_STATE');
SELECT t_as('production');
SELECT t_ok('V60 production is told',
  count(*) = 1) FROM notifications WHERE title = 'ใบสั่งผลิตใหม่';

-- ── Who reads what (D5 / D6) ──
SELECT t_ok('V60 production reads the production orders and their schedules',
  (SELECT count(*) FROM fish_production_orders WHERE so_id = :'so1') = 2
  AND (SELECT count(*) FROM fish_schedules s JOIN fish_production_orders p ON p.schedule_id = s.id
        WHERE p.so_id = :'so1') = 2);
SELECT t_ok('V60 production reads no order line or price',
  NOT EXISTS (SELECT 1 FROM fish_so_lines) AND NOT EXISTS (SELECT 1 FROM v2_so_lines)
  AND NOT EXISTS (SELECT 1 FROM fish_so_line_options));
SELECT t_as('logistics');
SELECT t_ok('V60 logistics reads no production order yet',
  NOT EXISTS (SELECT 1 FROM fish_production_orders));
SELECT t_as('ho_sales');
SELECT t_ok('V60 ho_sales reads every line',
  count(*) = 1) FROM v2_so_lines WHERE so_id = :'so1';
SELECT t_as('sales2');
SELECT t_ok('V60 another sales user reads none of it',
  NOT EXISTS (SELECT 1 FROM fish_so_lines) AND NOT EXISTS (SELECT 1 FROM v2_so_lines)
  AND NOT EXISTS (SELECT 1 FROM fish_production_orders WHERE so_id = :'so1'));

-- ── A second order takes the last piece: the booking closes ──
SELECT t_as('sales');
CREATE TEMP TABLE so2 AS SELECT * FROM fn2_create_so((SELECT id FROM bk));
SELECT id AS so2 FROM so2 \gset
SELECT fn2_set_so_line(:'so2', :'bl', 1, (SELECT v FROM j WHERE k = 'opts'),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 1)));
SELECT t_ok('V60 a piece moved to another date leaves the booking''s plan empty',
  NOT EXISTS (SELECT 1 FROM fish_schedules WHERE booking_line_id = :'bl'));
SELECT t_ok('V60 a draft order does not close the booking',
  status = 'OPEN') FROM fish_bookings WHERE id = (SELECT id FROM bk);
SELECT fn2_confirm_so(:'so2');
SELECT t_ok('V60 every piece in confirmed orders closes the booking',
  status = 'CLOSED') FROM fish_bookings WHERE id = (SELECT id FROM bk);
SELECT t_err('V60 a closed booking opens no order',
  format('SELECT fn2_create_so(%L)', (SELECT id FROM bk)), 'E_INVALID_STATE');
SELECT t_err('V60 a closed booking cannot be cancelled',
  format('SELECT fn2_cancel_booking(%L, %L)', (SELECT id FROM bk), 'x'), 'E_INVALID_STATE');

-- ── Cancel (FR2-4.6, BR2-16) ──
SELECT t_err('V60 cancelling names a reason',
  format('SELECT fn2_cancel_so(%L, %L)', :'so2', ' '), 'E_INVALID_STATE');
RESET ROLE;
DELETE FROM notifications;
SET ROLE authenticated;
SELECT t_as('sales');
SELECT fn2_cancel_so(:'so2', 'ลูกค้าเลื่อน');
SELECT t_ok('V60 the cancelled order keeps its reason',
  status = 'CANCELLED' AND cancel_reason = 'ลูกค้าเลื่อน') FROM sales_orders WHERE id = :'so2';
SELECT t_ok('V60 its production orders are cancelled',
  bool_and(status = 'CANCELLED')) FROM fish_production_orders WHERE so_id = :'so2';
SELECT t_ok('V60 the piece and its plan go back to the booking',
  (SELECT string_agg(delivery_date::text || '/' || site_id || '/' || pcs, ',') FROM fish_schedules
    WHERE booking_line_id = :'bl') = :'d2' || '/' || :'s2' || '/1'
  AND (SELECT status FROM fish_bookings WHERE id = (SELECT id FROM bk)) = 'OPEN');
SELECT t_ok('V60 v2_booking_lines counts only live orders',
  in_so_pcs = 5 AND free_pcs = 1) FROM v2_booking_lines WHERE line_id = :'bl';
SELECT t_err('V60 a cancelled order cannot be cancelled again',
  format('SELECT fn2_cancel_so(%L, %L)', :'so2', 'x'), 'E_ALREADY_PROCESSED');
SELECT t_err('V60 a cancelled order cannot be confirmed',
  format('SELECT fn2_confirm_so(%L)', :'so2'), 'E_INVALID_STATE');
SELECT t_as('production');
SELECT t_ok('V60 production is told of the cancel',
  count(*) = 1) FROM notifications WHERE title = 'ใบสั่งผลิตถูกยกเลิก';

-- Once production has started, the order cannot be cancelled.
RESET ROLE;
UPDATE fish_production_orders SET status = 'IN_PROGRESS'
 WHERE id = (SELECT id FROM fish_production_orders WHERE so_id = :'so1' ORDER BY po_no LIMIT 1);
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_err('V60 an order in production cannot be cancelled',
  format('SELECT fn2_cancel_so(%L, %L)', :'so1', 'x'), 'E_INVALID_STATE');
RESET ROLE;
UPDATE fish_production_orders SET status = 'PLANNED' WHERE so_id = :'so1';
SET ROLE authenticated;
SELECT t_as('sales');

-- Cancelling the booking gives back only its free piece; what the confirmed
-- order holds stays, and the booking is CLOSED.
SELECT fn2_cancel_booking((SELECT id FROM bk), 'เหลือไม่ใช้');
SELECT t_ok('V60 cancelling a booking keeps what orders hold',
  released_pcs = 1) FROM fish_booking_lines WHERE id = :'bl';
SELECT t_ok('V60 ... and closes it',
  status = 'CLOSED') FROM fish_bookings WHERE id = (SELECT id FROM bk);
SELECT fn2_cancel_so(:'so1', 'ยกเลิกทั้งหมด');
SELECT t_ok('V60 cancelling the order re-opens the booking with its plan',
  (SELECT status FROM fish_bookings WHERE id = (SELECT id FROM bk)) = 'OPEN'
  AND (SELECT sum(pcs) FROM fish_schedules WHERE booking_line_id = :'bl') = 5);
SELECT fn2_cancel_booking((SELECT id FROM bk), 'ไม่เอาแล้ว');
SELECT t_ok('V60 and then the booking can be cancelled',
  status = 'CANCELLED') FROM fish_bookings WHERE id = (SELECT id FROM bk);
SELECT t_err('V60 a cancelled booking opens no order',
  format('SELECT fn2_create_so(%L)', (SELECT id FROM bk)), 'E_INVALID_STATE');

-- ── Remove a line from a draft; admin works for the booking's sales user ──
CREATE TEMP TABLE bk2 AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g1', 'pcs', 2, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)))), NULL);
SELECT id AS bl2 FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk2) \gset
SELECT t_as('admin');
CREATE TEMP TABLE so3 AS SELECT * FROM fn2_create_so((SELECT id FROM bk2));
SELECT id AS so3 FROM so3 \gset
SELECT t_ok('V60 admin opens the order for the booking''s sales user',
  sales_user_id = :SALES) FROM so3;
CREATE TEMP TABLE ln3 AS SELECT * FROM fn2_set_so_line(:'so3', :'bl2', 2, (SELECT v FROM j WHERE k = 'opts'),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 2)));
SELECT t_as('sales');
SELECT fn2_remove_so_line((SELECT id FROM ln3));
SELECT t_ok('V60 a removed line gives its pieces and plan back',
  NOT EXISTS (SELECT 1 FROM fish_so_lines WHERE so_id = :'so3')
  AND (SELECT string_agg(delivery_date::text || '/' || site_id || '/' || pcs, ',') FROM fish_schedules
        WHERE booking_line_id = :'bl2') = :'d2' || '/' || :'s2' || '/2');
SELECT t_err('V60 an order needs a line to confirm',
  format('SELECT fn2_confirm_so(%L)', :'so3'), 'E_QTY_INVALID');
SELECT fn2_cancel_so(:'so3', 'ไม่ใช้');

-- ── Table rules, as the owner ──
RESET ROLE;
SELECT t_err('V60 a schedule belongs to one parent',
  format('UPDATE fish_schedules SET so_line_id = (SELECT id FROM fish_so_lines LIMIT 1) WHERE booking_line_id = %L', :'bl2'),
  'fish_schedules_parent_ck');
SELECT t_err('V60 one option per tier per line',
  format($q$INSERT INTO fish_so_line_options (company_id, so_line_id, option_id, tier)
            SELECT company_id, so_line_id, option_id, tier FROM fish_so_line_options LIMIT 1$q$),
  'fish_so_line_options_so_line_id_tier_key');
SELECT t_err('V60 a schedule has one production order',
  $q$INSERT INTO fish_production_orders (company_id, po_no, so_id, so_line_id, schedule_id, pcs)
     SELECT company_id, po_no || 'x', so_id, so_line_id, schedule_id, pcs FROM fish_production_orders LIMIT 1$q$,
  'fish_production_orders_schedule_id_key');
SELECT t_err('V60 a flow_version is v1 or v2',
  $q$UPDATE sales_orders SET flow_version = 'v3' WHERE id = (SELECT id FROM sales_orders WHERE flow_version IS NULL LIMIT 1)$q$,
  'E_FLOW_VERSION');
SELECT t_ok('V60 orders and production orders are audited',
  (SELECT count(*) > 0 FROM fish_audit_log WHERE table_name = 'fish_so_lines')
  AND (SELECT count(*) > 0 FROM fish_audit_log WHERE table_name = 'fish_production_orders'));
SET ROLE authenticated;

-- Back to v1 for whatever runs next.
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
SELECT t_as('sales');
SELECT t_err('V60 a company back on v1 opens no v2 order',
  format('SELECT fn2_create_so(%L)', (SELECT id FROM bk2)), 'E_FLOW_VERSION');
RESET ROLE;
