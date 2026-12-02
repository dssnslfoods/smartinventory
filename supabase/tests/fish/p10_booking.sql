-- v46 tests: sales books lots for a demand in one call (fn_book_lots), takes
-- what is there now when someone got there first, and every change to a lot's
-- stock is broadcast. Run through run.sh after p9_partial.sql.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set GR '''20000000-0000-0000-0000-000000000003'''

SET ROLE authenticated;

-- ── Setup: three priced SN lots, one unpriced, one GROUPER ──
SELECT t_as('purchase');
CREATE TEMP TABLE b1 AS SELECT * FROM fn_create_lot(current_date, :SN, 'p10-400', 100, 50, 0);
CREATE TEMP TABLE b2 AS SELECT * FROM fn_create_lot(current_date, :SN, 'p10-380', 250, 50, 0);
CREATE TEMP TABLE b3 AS SELECT * FROM fn_create_lot(current_date, :SN, 'p10-395', 150, 50, 0);
CREATE TEMP TABLE b4 AS SELECT * FROM fn_create_lot(current_date, :SN, 'p10-noprice', 30, 50, 0);
CREATE TEMP TABLE bg AS SELECT * FROM fn_create_lot(current_date, :GR, 'p10-grouper', 30, 50, 0);
SELECT fn_receive_lot((SELECT id FROM b1), 100);
SELECT fn_receive_lot((SELECT id FROM b2), 250);
SELECT fn_receive_lot((SELECT id FROM b3), 150);
SELECT fn_receive_lot((SELECT id FROM b4), 30);
SELECT fn_receive_lot((SELECT id FROM bg), 30);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM b1), 400, 'p10');
SELECT fn_set_lot_price((SELECT id FROM b2), 380, 'p10');
SELECT fn_set_lot_price((SELECT id FROM b3), 395, 'p10');
SELECT fn_set_lot_price((SELECT id FROM bg), 300, 'p10');

-- ── A new demand, booked in one call ──
SELECT t_as('sales');
RESET ROLE;
DELETE FROM realtime.messages;
SET ROLE authenticated;
SELECT t_as('sales');
CREATE TEMP TABLE r1 AS SELECT fn_book_lots(
  jsonb_build_array(jsonb_build_object('lot_id', (SELECT id FROM b2), 'qty_kg', 250),
                    jsonb_build_object('lot_id', (SELECT id FROM b3), 'qty_kg', 150)),
  NULL, :SN, 400, current_date + 1, (SELECT id FROM customers WHERE code = 'C002'), 'p10') AS r;
SELECT t_ok('BOOK 400 of 400, nothing short',
  (r->>'booked_kg')::NUMERIC = 400 AND (r->>'short_kg')::NUMERIC = 0 AND r->>'demand_status' = 'FULFILLED'
  AND jsonb_array_length(r->'lines') = 2, r::TEXT) FROM r1;
SELECT t_ok('BOOK demand is the caller''s, for the customer',
  sales_user_id = auth.uid() AND qty_kg = 400 AND customer_id = (SELECT id FROM customers WHERE code = 'C002')
  AND demand_no ~ '^DMD-')
  FROM fish_demands WHERE id = (SELECT (r->>'demand_id')::UUID FROM r1);
SELECT t_ok('BOOK allocations are CONFIRMED, by and for the sales user',
  count(*) = 2 AND bool_and(status = 'CONFIRMED' AND confirmed_at IS NOT NULL
                            AND allocated_by = auth.uid() AND sales_user_id = auth.uid()))
  FROM allocations WHERE demand_id = (SELECT (r->>'demand_id')::UUID FROM r1);
SELECT t_ok('BOOK lots 380 and 395 have nothing left to sell',
  NOT EXISTS (SELECT 1 FROM v_sellable_lots WHERE lot_id IN ((SELECT id FROM b2), (SELECT id FROM b3))));
RESET ROLE;
SELECT t_ok('BROADCAST stock_changed for both lots on the company topic',
  (SELECT count(DISTINCT payload->>'lot_id') = 2 AND bool_and(topic = 'fish:prices:00000000-0000-0000-0000-000000000001' AND private)
     FROM realtime.messages WHERE event = 'stock_changed'));
SET ROLE authenticated;

-- ── Someone got there first: take what is there, leave the rest open ──
SELECT t_as('sales2');
CREATE TEMP TABLE r2 AS SELECT fn_book_lots(
  jsonb_build_array(jsonb_build_object('lot_id', (SELECT id FROM b2), 'qty_kg', 50),
                    jsonb_build_object('lot_id', (SELECT id FROM b1), 'qty_kg', 100)),
  NULL, :SN, 200, current_date + 1, (SELECT id FROM customers WHERE code = 'C002')) AS r;
SELECT t_ok('SHORT booked 100 of 150 asked, 50 short, demand OPEN',
  (r->>'booked_kg')::NUMERIC = 100 AND (r->>'short_kg')::NUMERIC = 50 AND r->>'demand_status' = 'OPEN', r::TEXT) FROM r2;
SELECT t_ok('SHORT the taken lot shows 0 booked, no allocation',
  (SELECT (l->>'booked_kg')::NUMERIC = 0 AND l->>'allocation_id' IS NULL
     FROM jsonb_array_elements((SELECT r->'lines' FROM r2)) l WHERE (l->>'lot_id')::UUID = (SELECT id FROM b2)));
RESET ROLE;
SELECT t_ok('SHORT ho_sales and purchase are told',
  (SELECT count(*) >= 2 FROM notifications WHERE title = 'ปลาไม่พอสำหรับความต้องการ'));
SET ROLE authenticated;

-- More for the same demand later (lot 1 has nothing left now).
SELECT t_as('sales2');
SELECT t_ok('MORE on an existing demand: nothing there, books 0',
  (fn_book_lots(jsonb_build_array(jsonb_build_object('lot_id', (SELECT id FROM b1), 'qty_kg', 10)),
                (SELECT (r->>'demand_id')::UUID FROM r2))->>'booked_kg')::NUMERIC = 0);
SELECT t_err('MORE than the demand still needs (100 left)',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":101}]', %L)$$, (SELECT id FROM b1), (SELECT (r->>'demand_id')::UUID FROM r2)), 'E_QTY_INVALID');
SELECT t_as('sales');
SELECT t_err('MORE on another sales user''s demand',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":1}]', %L)$$, (SELECT id FROM b1), (SELECT (r->>'demand_id')::UUID FROM r2)), 'E_NOT_OWNER');
SELECT t_err('MORE on a FULFILLED demand',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":1}]', %L)$$, (SELECT id FROM b1), (SELECT (r->>'demand_id')::UUID FROM r1)), 'E_INVALID_STATE');

-- ── Refused input ──
SELECT t_err('BAD lot twice',
  format($$SELECT fn_book_lots('[{"lot_id":"%1$s","qty_kg":1},{"lot_id":"%1$s","qty_kg":1}]', NULL, %2$L, 5, current_date)$$, (SELECT id FROM b1), '20000000-0000-0000-0000-000000000001'), 'E_QTY_INVALID');
SELECT t_err('BAD more than 3 decimals',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":1.2345}]', NULL, %L, 5, current_date)$$, (SELECT id FROM b1), '20000000-0000-0000-0000-000000000001'), 'E_QTY_INVALID');
SELECT t_err('BAD zero',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":0}]', NULL, %L, 5, current_date)$$, (SELECT id FROM b1), '20000000-0000-0000-0000-000000000001'), 'E_QTY_INVALID');
SELECT t_err('BAD lines above the demand',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":6}]', NULL, %L, 5, current_date, %L)$$, (SELECT id FROM b1), '20000000-0000-0000-0000-000000000001', (SELECT id FROM customers WHERE code = 'C002')), 'E_QTY_INVALID');
SELECT t_err('v48 no customer on a new demand',
  $$SELECT fn_book_lots('[]', NULL, '20000000-0000-0000-0000-000000000001', 5, current_date)$$, 'E_CUSTOMER_REQUIRED');
SELECT t_err('v48 customer of another tenant',
  $$SELECT fn_book_lots('[]', NULL, '20000000-0000-0000-0000-000000000001', 5, current_date, '00000000-0000-0000-0000-0000000000ff')$$, 'E_NOT_FOUND');
SELECT t_err('BAD not an array', $$SELECT fn_book_lots('{}', NULL, '20000000-0000-0000-0000-000000000001', 5, current_date)$$, 'E_QTY_INVALID');
SELECT t_err('BAD unpriced lot',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":1}]', NULL, %L, 5, current_date, %L)$$, (SELECT id FROM b4), '20000000-0000-0000-0000-000000000001', (SELECT id FROM customers WHERE code = 'C002')), 'E_NO_APPROVED_PRICE');
SELECT t_err('BAD lot of another species',
  format($$SELECT fn_book_lots('[{"lot_id":"%s","qty_kg":1}]', NULL, %L, 5, current_date, %L)$$, (SELECT id FROM bg), '20000000-0000-0000-0000-000000000001', (SELECT id FROM customers WHERE code = 'C002')), 'E_INVALID_STATE');
SELECT t_err('BAD unknown lot',
  format($$SELECT fn_book_lots('[{"lot_id":"20000000-0000-0000-0000-000000000099","qty_kg":1}]', NULL, '20000000-0000-0000-0000-000000000001', 5, current_date, %L)$$, (SELECT id FROM customers WHERE code = 'C002')), 'E_NOT_FOUND');
SELECT t_err('BAD other tenant species', $$SELECT fn_book_lots('[]', NULL, '20000000-0000-0000-0000-000000000002', 5, current_date)$$, 'E_NOT_FOUND');
SELECT t_ok('BAD a refused call books nothing',
  NOT EXISTS (SELECT 1 FROM allocations WHERE lot_id IN ((SELECT id FROM b4), (SELECT id FROM bg))));
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','executive','admin','production','logistics'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('ROLE ' || r || ' cannot book for itself',
      $q$SELECT fn_book_lots('[]', NULL, '20000000-0000-0000-0000-000000000001', 5, current_date)$q$, 'E_FORBIDDEN');
  END LOOP;
END $$;

-- ── v47: every shortfall a booking leaves is reported ──
SELECT t_as('sales');
CREATE TEMP TABLE r3 AS SELECT fn_book_lots(
  jsonb_build_array(jsonb_build_object('lot_id', (SELECT id FROM bg), 'qty_kg', 30)),
  NULL, :GR, 50, current_date + 1, (SELECT id FROM customers WHERE code = 'C002')) AS r;
SELECT t_ok('V47 a plan short from the start books in full, demand OPEN',
  (r->>'booked_kg')::NUMERIC = 30 AND (r->>'short_kg')::NUMERIC = 0 AND r->>'demand_status' = 'OPEN', r::TEXT) FROM r3;
CREATE TEMP TABLE r4 AS SELECT fn_book_lots('[]', NULL, :GR, 5, current_date + 1, (SELECT id FROM customers WHERE code = 'C002')) AS r;
RESET ROLE;
SELECT t_ok('V47 the short plan is reported with what the demand still lacks',
  (SELECT count(*) >= 2 FROM notifications
    WHERE title = 'ปลาไม่พอสำหรับความต้องการ'
      AND body = (SELECT r->>'demand_no' FROM r3) || ' ยังขาด 20.000 จาก 50.000 กก.'));
SELECT t_ok('V47 a demand saved with nothing to book is reported too',
  (SELECT count(*) >= 2 FROM notifications
    WHERE title = 'ปลาไม่พอสำหรับความต้องการ'
      AND body = (SELECT r->>'demand_no' FROM r4) || ' ยังขาด 5.000 จาก 5.000 กก.'));
SELECT t_ok('V47 a fully booked demand is not reported',
  NOT EXISTS (SELECT 1 FROM notifications
    WHERE title = 'ปลาไม่พอสำหรับความต้องการ' AND body LIKE (SELECT r->>'demand_no' FROM r1) || ' %'));
SET ROLE authenticated;

-- ── v49: booking more onto a demand saved before v48 ──
-- v48 only guarded the branch that creates the demand. An older demand may
-- still name no customer, and more fish must not go onto it.
RESET ROLE;
UPDATE fish_demands SET customer_id = NULL WHERE id = (SELECT (r->>'demand_id')::uuid FROM r3);
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_err('V49 booking more onto a demand with no customer',
  format('SELECT fn_book_lots(%L, %L)', '[]'::jsonb, (SELECT r->>'demand_id' FROM r3)), 'E_CUSTOMER_REQUIRED');
RESET ROLE;
UPDATE fish_demands SET customer_id = (SELECT id FROM customers WHERE code = 'C002')
 WHERE id = (SELECT (r->>'demand_id')::uuid FROM r3);
SET ROLE authenticated;

-- ── Internal trigger function and anon ──
SELECT t_as('admin');
SELECT t_err('INTERNAL fn_trg_stock_broadcast', $$SELECT fn_trg_stock_broadcast()$$, 'permission denied');
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON fn_book_lots', $$SELECT fn_book_lots('[]')$$, 'permission denied');
RESET ROLE;
