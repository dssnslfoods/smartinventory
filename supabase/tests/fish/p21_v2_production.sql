-- v61 tests (SmartFishFlow v2, R6): weighing piece by piece, issue, output,
-- close-out. Run through run.sh after p20 (which leaves NSL on flow v1, the
-- BK-1 customer with sites and the R5 cut options).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v61.sql
\ir ../../migration_v61.sql
RESET client_min_messages;

SELECT t_ok('V61 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_piece_weights', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_production_orders', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_weigh(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_update_weight(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_issue(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_record_output(uuid,numeric,numeric,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_complete_production(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_production_orders_rows()', 'EXECUTE'));
SELECT t_ok('V61 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_refresh_so_amount(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_lock_po(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_check_kg(numeric,boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_group_held(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_po_cancel_amount()', 'EXECUTE'));
SELECT t_ok('V61 clients cannot write weights directly',
  NOT has_table_privilege('authenticated', 'public.fish_piece_weights', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_piece_weights', 'UPDATE'));
SELECT t_ok('V61 the views run as the caller',
  (SELECT bool_and(c.reloptions @> ARRAY['security_invoker=on']) FROM pg_class c
    WHERE c.relname IN ('v2_production_orders', 'v2_so_lines')));
SELECT t_ok('V61 production orders carry no price',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'v2_production_orders'
               AND (column_name LIKE '%price%' OR column_name LIKE '%amount%' OR column_name LIKE '%cost%')));
SELECT t_ok('V61 every new function pins its search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
    WHERE p.proname IN ('fn2_weigh', 'fn2_update_weight', 'fn2_issue', 'fn2_record_output',
                        'fn2_complete_production', 'fn2_production_orders_rows', 'fn2_refresh_so_amount',
                        'fn2_lock_po', 'fn2_check_kg', 'fn_trg_po_cancel_amount')));

-- ── Fixture: 10 pieces, 15 kg, 100 baht; 4 booked and confirmed at 105 ──
SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS s2 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'โกดัง' \gset
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ลัง' \gset
SELECT (current_date + 1)::TEXT AS d1, (current_date + 2)::TEXT AS d2 \gset
DELETE FROM notifications;

SET ROLE authenticated;
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');
SELECT t_as('purchase');
CREATE TEMP TABLE pl AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R6', 10, 15, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'kg', 15)));
SELECT id AS g FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pl) \gset
SELECT fn2_receive_lot((SELECT id FROM pl),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 10, 'kg', 15)));
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g', 100, NULL);

SELECT t_as('sales');
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 4, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2),
    jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 2)))), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk) \gset
CREATE TEMP TABLE so AS SELECT * FROM fn2_create_so((SELECT id FROM bk));
SELECT id AS so FROM so \gset
SELECT fn2_set_so_line(:'so', :'bl', 4,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2),
                    jsonb_build_object('delivery_date', :'d2', 'site_id', :'s2', 'pcs', 2)));
SELECT fn2_confirm_so(:'so');
SELECT p.id AS po1 FROM fish_production_orders p JOIN fish_schedules s ON s.id = p.schedule_id
 WHERE p.so_id = :'so' AND s.delivery_date = :'d1'::date \gset
SELECT p.id AS po2 FROM fish_production_orders p JOIN fish_schedules s ON s.id = p.schedule_id
 WHERE p.so_id = :'so' AND s.delivery_date = :'d2'::date \gset

-- ── Who may weigh ──
SELECT set_config('t.po1', :'po1', false);
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','sales','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V61 ' || r || ' cannot weigh',
      format('SELECT fn2_weigh(%L, 1.5)', current_setting('t.po1')), 'E_FORBIDDEN');
    PERFORM t_err('V61 ' || r || ' cannot issue',
      format('SELECT fn2_issue(%L)', current_setting('t.po1')), 'E_FORBIDDEN');
  END LOOP;
END $$;

-- ── Weighing (FR2-5.2, BR2-11) ──
SELECT t_as('production');
SELECT t_err('V61 a weight is above zero', format('SELECT fn2_weigh(%L, 0)', :'po1'), 'E_QTY_INVALID');
SELECT t_err('V61 a weight is not negative', format('SELECT fn2_weigh(%L, -1)', :'po1'), 'E_QTY_INVALID');
SELECT t_err('V61 a weight has at most 3 decimals', format('SELECT fn2_weigh(%L, 1.2345)', :'po1'), 'E_QTY_INVALID');
SELECT t_err('V61 an unknown order cannot be weighed', format('SELECT fn2_weigh(%L, 1)', gen_random_uuid()), 'E_NOT_FOUND');
SELECT fn2_weigh(:'po1', 1.6);
CREATE TEMP TABLE w2 AS SELECT * FROM fn2_weigh(:'po1', 1.4);
SELECT t_ok('V61 pieces are numbered in order', seq = 2 AND weight_kg = 1.4) FROM w2;
SELECT t_err('V61 no more pieces than the order', format('SELECT fn2_weigh(%L, 1.5)', :'po1'), 'E_QTY_INVALID');
SELECT t_as('ho_sales');
SELECT t_ok('V61 the order''s amount is weighed kg × price', total_amount = 315.00) FROM sales_orders WHERE id = :'so';
SELECT t_as('production');
SELECT fn2_update_weight((SELECT id FROM w2), 1.5);
SELECT t_as('ho_sales');
SELECT t_ok('V61 a corrected weight updates the amount', total_amount = 325.50) FROM sales_orders WHERE id = :'so';
SELECT t_as('sales');
SELECT t_ok('V61 sales are not told before every piece is weighed', NOT EXISTS (SELECT 1 FROM notifications WHERE title = 'ชั่งครบแล้ว'));

-- ── Issue (FR2-5.3, BR2-12, BR2-15) ──
SELECT t_as('production');
SELECT t_err('V61 nothing weighed, nothing to issue', format('SELECT fn2_issue(%L)', :'po2'), 'E_NOT_WEIGHED');
SELECT t_err('V61 output waits for the issue',
  format('SELECT fn2_record_output(%L, 1)', :'po1'), 'E_INVALID_STATE');
SELECT fn2_issue(:'po1');
SELECT t_ok('V61 the order is IN_PROGRESS once issued',
  status = 'IN_PROGRESS' AND issued_pcs = 2 AND issued_kg = 3.1 AND started_at IS NOT NULL)
  FROM v2_production_orders WHERE po_id = :'po1';
SELECT t_err('V61 nothing left to issue', format('SELECT fn2_issue(%L)', :'po1'), 'E_NOT_WEIGHED');
SELECT t_ok('V61 the pool loses the issued pieces and kg, still holding the rest',
  on_hand_pcs = 8 AND held_pcs = 2 AND available_pcs = 6 AND on_hand_kg = 11.9)
  FROM v2_pool_balance WHERE lot_group_id = :'g';
SELECT t_as('ho_sales');
SELECT t_ok('V61 the sales order is IN_PRODUCTION', status = 'IN_PRODUCTION') FROM sales_orders WHERE id = :'so';
RESET ROLE;
SELECT t_ok('V61 one CONSUME row for the issue',
  count(*) = 1 AND sum(qty_pcs) = -2 AND sum(qty_kg) = -3.1)
  FROM pool_ledger WHERE lot_group_id = :'g' AND movement = 'CONSUME';
SET ROLE authenticated;

-- An issued weight: production may no longer change it, admin may (ADJUST).
SELECT t_as('production');
SELECT t_err('V61 an issued weight is admin only',
  format('SELECT fn2_update_weight(%L, 1.7)', (SELECT id FROM w2)), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT fn2_update_weight((SELECT id FROM w2), 1.7);
SELECT t_ok('V61 the pool''s kg follows the corrected weight',
  on_hand_pcs = 8 AND on_hand_kg = 11.7) FROM v2_pool_balance WHERE lot_group_id = :'g';
SELECT t_ok('V61 ... and so does the amount', total_amount = 346.50) FROM sales_orders WHERE id = :'so';
SELECT t_as('sales');
SELECT t_err('V61 an order in production cannot be cancelled',
  format('SELECT fn2_cancel_so(%L, %L)', :'so', 'x'), 'E_INVALID_STATE');

-- ── Output and close (FR2-5.4, FR2-5.5, BR2-13) ──
SELECT t_as('production');
SELECT t_err('V61 closing needs the output',
  format('SELECT fn2_complete_production(%L)', :'po1'), 'E_INVALID_STATE');
SELECT t_err('V61 output is above zero',
  format('SELECT fn2_record_output(%L, 0)', :'po1'), 'E_QTY_INVALID');
SELECT t_err('V61 by-product is not negative',
  format('SELECT fn2_record_output(%L, 2, -1)', :'po1'), 'E_QTY_INVALID');
SELECT fn2_record_output(:'po1', 2.5, 0.6, 'หัวหางแยก');
SELECT t_ok('V61 yield = output ÷ issued kg',
  output_kg = 2.5 AND byproduct_kg = 0.6 AND yield_pct = 75.76 AND output_note = 'หัวหางแยก')
  FROM v2_production_orders WHERE po_id = :'po1';
SELECT fn2_complete_production(:'po1');
SELECT t_ok('V61 the order is COMPLETED',
  status = 'COMPLETED' AND completed_at IS NOT NULL) FROM v2_production_orders WHERE po_id = :'po1';
SELECT t_err('V61 a completed order cannot be closed again',
  format('SELECT fn2_complete_production(%L)', :'po1'), 'E_ALREADY_PROCESSED');
SELECT t_err('V61 a completed order takes no weight',
  format('SELECT fn2_weigh(%L, 1)', :'po1'), 'E_INVALID_STATE');
SELECT t_as('logistics');
SELECT t_ok('V61 logistics are told', count(*) = 1) FROM notifications WHERE title = 'พร้อมจัดส่ง';
SELECT t_as('ho_sales');
SELECT t_ok('V61 one closed order makes the sales order READY_TO_SHIP',
  status = 'READY_TO_SHIP') FROM sales_orders WHERE id = :'so';

-- The second order: closing needs every piece issued.
SELECT t_as('production');
SELECT fn2_weigh(:'po2', 1.5);
SELECT fn2_issue(:'po2');
SELECT fn2_record_output(:'po2', 1.0);
SELECT t_err('V61 closing needs every piece issued',
  format('SELECT fn2_complete_production(%L)', :'po2'), 'E_NOT_WEIGHED');
SELECT fn2_weigh(:'po2', 1.5);
SELECT t_as('sales');
SELECT t_ok('V61 sales are told once every piece is weighed, with the real amount',
  count(*) = 1 AND bool_and(body LIKE '%661.50%')) FROM notifications WHERE title = 'ชั่งครบแล้ว';
SELECT t_as('production');
SELECT fn2_issue(:'po2');
SELECT fn2_complete_production(:'po2');
SELECT t_as('ho_sales');
SELECT t_ok('V61 v2_so_lines shows the weighed pieces and the real amount',
  weighed_pcs = 4 AND weighed_kg = 6.3 AND amount = 661.50 AND price_per_kg = 105)
  FROM v2_so_lines WHERE so_id = :'so';
SELECT t_ok('V61 the stored total is the sum of the line amounts shown',
  (SELECT total_amount FROM sales_orders WHERE id = :'so') = (SELECT SUM(amount) FROM v2_so_lines WHERE so_id = :'so'));
SELECT t_ok('V61 the sales order total is the real amount',
  total_amount = 661.50 AND status = 'READY_TO_SHIP') FROM sales_orders WHERE id = :'so';
SELECT t_as('production');
SELECT t_ok('V61 the pool keeps nothing held for the closed orders',
  on_hand_pcs = 6 AND held_pcs = 0 AND available_pcs = 6) FROM v2_pool_balance WHERE lot_group_id = :'g';

-- ── Who reads what (D6) ──
SELECT t_ok('V61 production reads the orders with customer, site and spec',
  count(*) = 2 AND bool_and(customer_name = 'ร้านจอง' AND tier1 = 'R5 แล่' AND packing = 'R5 ลัง'
                             AND tier2 IS NULL AND lot_no IS NOT NULL))
  FROM v2_production_orders WHERE so_id = :'so';
SELECT t_ok('V61 production reads the weights', count(*) = 4)
  FROM fish_piece_weights WHERE po_id IN (:'po1', :'po2');
SELECT t_ok('V61 production still reads no price', NOT EXISTS (SELECT 1 FROM v2_so_lines));
SELECT t_as('sales');
SELECT t_ok('V61 sales read the weights of their own order', count(*) = 4)
  FROM fish_piece_weights WHERE po_id IN (:'po1', :'po2');
SELECT t_ok('V61 sales read their own production orders', count(*) = 2)
  FROM v2_production_orders WHERE so_id = :'so';
SELECT t_as('sales2');
SELECT t_ok('V61 another sales user reads none of it',
  NOT EXISTS (SELECT 1 FROM fish_piece_weights WHERE po_id IN (:'po1', :'po2'))
  AND NOT EXISTS (SELECT 1 FROM v2_production_orders WHERE so_id = :'so'));
SELECT t_as('logistics');
SELECT t_ok('V61 logistics read no weights or production orders',
  NOT EXISTS (SELECT 1 FROM fish_piece_weights) AND NOT EXISTS (SELECT 1 FROM v2_production_orders));

-- ── A cancelled order's weights no longer count (BR2-16) ──
SELECT t_as('sales');
CREATE TEMP TABLE bk2 AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 1, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1)))), NULL);
SELECT id AS bl2 FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk2) \gset
CREATE TEMP TABLE so2 AS SELECT * FROM fn2_create_so((SELECT id FROM bk2));
SELECT id AS so2 FROM so2 \gset
SELECT fn2_set_so_line(:'so2', :'bl2', 1,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1)));
SELECT fn2_confirm_so(:'so2');
SELECT t_as('production');
SELECT fn2_weigh((SELECT id FROM fish_production_orders WHERE so_id = :'so2'), 1.5);
SELECT t_as('sales');
SELECT t_ok('V61 a weighed piece prices the order', total_amount = 157.50) FROM sales_orders WHERE id = :'so2';
SELECT fn2_cancel_so(:'so2', 'ลูกค้ายกเลิก');
SELECT t_ok('V61 cancelling before the issue drops the weighed amount',
  total_amount = 0 AND status = 'CANCELLED') FROM sales_orders WHERE id = :'so2';
SELECT t_as('production');
SELECT t_err('V61 a cancelled order takes no weight',
  format('SELECT fn2_weigh(%L, 1)', (SELECT id FROM fish_production_orders WHERE so_id = :'so2')), 'E_INVALID_STATE');
SELECT t_err('V61 a cancelled order''s weight cannot be changed',
  format('SELECT fn2_update_weight(%L, 1)', (SELECT w.id FROM fish_piece_weights w
    JOIN fish_production_orders p ON p.id = w.po_id WHERE p.so_id = :'so2')), 'E_INVALID_STATE');

-- ── Table rules, as the owner ──
RESET ROLE;
SELECT t_err('V61 a piece number is used once per order',
  format('INSERT INTO fish_piece_weights (company_id, po_id, seq, weight_kg) VALUES (%L, %L, 1, 1)', :NSL, :'po1'),
  'fish_piece_weights_po_id_seq_key');
SELECT t_err('V61 a completed order has its output',
  format('UPDATE fish_production_orders SET output_kg = NULL WHERE id = %L', :'po1'),
  'fish_production_orders_complete_ck');
SELECT t_ok('V61 weights are audited',
  (SELECT count(*) > 0 FROM fish_audit_log WHERE table_name = 'fish_piece_weights'));
SET ROLE authenticated;

-- Back to v1 for whatever runs next.
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
SELECT t_as('production');
SELECT t_err('V61 a company back on v1 cannot weigh',
  format('SELECT fn2_weigh(%L, 1)', :'po2'), 'E_FLOW_VERSION');
RESET ROLE;
