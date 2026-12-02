-- P5 (Module 4.0) tests: FR-4.1–4.5, BR-07, BR-08, BR-11, A-06, A-13, RLS
-- per SRS 3.1. Run through run.sh after p4_allocations.sql (reuses its users).
-- Runs with v45 applied: cancelling an SO leaves its allocations CONFIRMED
-- (deviation 5). Partial lines are tested in p9_partial.sql.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''
\set SALES2 '''10000000-0000-0000-0000-000000000010'''

SET ROLE authenticated;

-- ── Setup: one priced lot, one unpriced lot, confirmed allocations ──
SELECT t_as('purchase');
CREATE TEMP TABLE pl AS SELECT * FROM fn_create_lot(current_date, :SN, 'p5', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM pl), 100);
CREATE TEMP TABLE pn AS SELECT * FROM fn_create_lot(current_date, :SN, 'p5-noprice', 20, 50, 0);
SELECT fn_receive_lot((SELECT id FROM pn), 20);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM pl), 80, 'p5');
SELECT t_as('admin');
INSERT INTO customers (company_id, code, name, address) VALUES (:NSL, 'C002', 'ร้านมีที่อยู่', '99 ถนนทดสอบ');
-- v49: an allocation needs a demand, and the demand needs a customer. A
-- roomy one per sales user, so the tests below can keep allocating against it.
SELECT t_as('sales');
CREATE TEMP TABLE xd AS SELECT * FROM fn_create_demand(:SN, 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('sales2');
CREATE TEMP TABLE xd2 AS SELECT * FROM fn_create_demand(:SN, 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE x1 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES, 40, (SELECT id FROM xd));
CREATE TEMP TABLE x2 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES, 30, (SELECT id FROM xd));
CREATE TEMP TABLE xb AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES2, 10, (SELECT id FROM xd2));
CREATE TEMP TABLE x3 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES, 5, (SELECT id FROM xd));       -- left unconfirmed
CREATE TEMP TABLE xn AS SELECT * FROM fn_allocate((SELECT id FROM pn), :SALES, 10, (SELECT id FROM xd));      -- lot has no price
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM x1));
SELECT fn_confirm_allocation((SELECT id FROM x2));
SELECT fn_confirm_allocation((SELECT id FROM xn));
SELECT t_as('sales2');
SELECT fn_confirm_allocation((SELECT id FROM xb));

-- ── FR-4.1 create ──
SELECT t_as('sales');
CREATE TEMP TABLE so1 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT t_ok('FR-4.1 SO-YYYYMM-NNNN, DRAFT, owner, creator',
  so_no ~ ('^SO-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMM') || '-0001$')
  AND status = 'DRAFT' AND sales_user_id = auth.uid() AND created_by = auth.uid(), so_no) FROM so1;
SELECT t_ok('FR-4.1 address defaults to the customer''s', delivery_address = '99 ถนนทดสอบ') FROM so1;
SELECT t_ok('FR-4.1 order_date = today (Bangkok)', order_date = (now() AT TIME ZONE 'Asia/Bangkok')::date) FROM so1;
SELECT t_err('FR-4.1 sales cannot create for another sales user',
  format('SELECT fn_create_so(%L, current_date + 1, null, null, null, %L)', (SELECT id FROM customers WHERE code = 'C002'), '10000000-0000-0000-0000-000000000010'), 'E_FORBIDDEN');
SELECT t_err('FR-4.1 delivery before order date',
  format('SELECT fn_create_so(%L, current_date - 1)', (SELECT id FROM customers WHERE code = 'C002')), 'E_INVALID_STATE');
SELECT t_err('FR-4.1 unknown customer', $$SELECT fn_create_so('20000000-0000-0000-0000-000000000099', current_date)$$, 'E_NOT_FOUND');
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','executive','production','logistics'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-4.1 ' || r || ' cannot create SO',
      format('SELECT fn_create_so(%L, current_date)', (SELECT id FROM customers WHERE code = 'C002')), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('admin');
SELECT t_err('D3 admin must name a sales user', format('SELECT fn_create_so(%L, current_date)', (SELECT id FROM customers WHERE code = 'C002')), 'E_INVALID_STATE');
SELECT t_err('D3 admin names a non-sales user',
  format('SELECT fn_create_so(%L, current_date, null, null, null, %L)', (SELECT id FROM customers WHERE code = 'C002'), '10000000-0000-0000-0000-000000000001'), 'E_NOT_FOUND');
CREATE TEMP TABLE sob AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 1, 'ส่งหน้าร้าน', null, null, :SALES2);
SELECT t_ok('D3 admin-created SO is owned by the named sales user',
  sales_user_id = '10000000-0000-0000-0000-000000000010' AND created_by = auth.uid() AND delivery_address = 'ส่งหน้าร้าน') FROM sob;

-- ── FR-4.2 lines (BR-07) ──
SELECT t_as('sales');
CREATE TEMP TABLE ln1 AS SELECT * FROM fn_add_so_line((SELECT id FROM so1), (SELECT id FROM x1));
SELECT t_ok('BR-07 qty = allocation, price = approved, amount', line_no = 1 AND qty_kg = 40 AND price_per_kg = 80 AND line_amount = 3200) FROM ln1;
SELECT t_ok('FR-4.2 total follows lines', total_amount = 3200) FROM sales_orders WHERE id = (SELECT id FROM so1);
SELECT t_err('BR-07 another sales user''s allocation', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so1), (SELECT id FROM xb)), 'E_NOT_OWNER');
SELECT t_err('BR-07 unconfirmed allocation', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so1), (SELECT id FROM x3)), 'E_INVALID_STATE');
SELECT t_err('BR-07 lot without approved price', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so1), (SELECT id FROM xn)), 'E_NO_APPROVED_PRICE');
SELECT t_err('BR-07 same allocation twice', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so1), (SELECT id FROM x1)), 'E_INVALID_STATE');
CREATE TEMP TABLE so2 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 3);
SELECT t_err('v45 allocation fully on another SO: nothing free', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so2), (SELECT id FROM x1)), 'E_INVALID_STATE');
CREATE TEMP TABLE ln2 AS SELECT * FROM fn_add_so_line((SELECT id FROM so1), (SELECT id FROM x2));
SELECT t_ok('FR-4.2 second line, total 5600', (SELECT total_amount = 5600 FROM sales_orders WHERE id = (SELECT id FROM so1)));
SELECT t_ok('FR-4.2 remove line in DRAFT', (fn_remove_so_line((SELECT id FROM ln2))).total_amount = 3200);
SELECT t_ok('FR-4.2 removed allocation stays CONFIRMED', status = 'CONFIRMED') FROM allocations WHERE id = (SELECT id FROM x2);
-- line_no is max + 1, so the removed number is reused.
SELECT t_ok('FR-4.2 re-add takes line 2 again', (fn_add_so_line((SELECT id FROM so1), (SELECT id FROM x2))).line_no = 2);
SELECT t_as('sales2');
SELECT t_err('FR-4.2 sales B edits sales A''s SO', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so1), (SELECT id FROM xb)), 'E_NOT_OWNER');
SELECT t_as('ho_sales');
SELECT t_err('FR-4.2 ho_sales cannot edit SO', format('SELECT fn_remove_so_line(%L)', (SELECT id FROM ln1)), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_err('P5 admin cannot cancel an allocation an SO holds', format($$SELECT fn_cancel_allocation(%L, 'x')$$, (SELECT id FROM x1)), 'E_INVALID_STATE');

-- ── FR-4.3 confirm (BR-08, decision 2) ──
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM pl), 85, 'ราคาใหม่');
SELECT t_as('sales');
SELECT t_ok('D2 line keeps add-time price until confirm', (SELECT bool_and(price_per_kg = 80) FROM sales_order_lines WHERE so_id = (SELECT id FROM so1)));
SELECT t_err('FR-4.3 SO with no lines', format('SELECT fn_confirm_so(%L)', (SELECT id FROM so2)), 'E_INVALID_STATE');
SELECT t_cover((SELECT id FROM so1));
SELECT t_ok('FR-4.3 confirm', (fn_confirm_so((SELECT id FROM so1))).status = 'CONFIRMED');
SELECT t_ok('D2 confirm re-prices lines at 85, total 70 x 85',
  (SELECT bool_and(price_per_kg = 85) FROM sales_order_lines WHERE so_id = (SELECT id FROM so1))
  AND (SELECT total_amount = 5950 AND confirmed_at IS NOT NULL FROM sales_orders WHERE id = (SELECT id FROM so1)));
SELECT t_err('FR-4.3 confirm twice', format('SELECT fn_confirm_so(%L)', (SELECT id FROM so1)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-4.2 no line changes after confirm', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM so1), (SELECT id FROM xn)), 'E_INVALID_STATE');
SELECT t_err('FR-4.2 no removal after confirm', format('SELECT fn_remove_so_line(%L)', (SELECT id FROM ln1)), 'E_INVALID_STATE');
RESET ROLE;
SELECT t_ok('BR-08 one PLANNED PO with PO-YYYYMM-NNNN',
  (SELECT count(*) = 1 AND bool_and(status = 'PLANNED' AND po_no ~ ('^PO-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMM') || '-0001$'))
     FROM production_orders WHERE so_id = (SELECT id FROM so1)));
SELECT t_ok('BR-08 PO lines mirror SO lines (40 + 30)',
  (SELECT count(*) = 2 AND sum(planned_qty_kg) = 70 AND bool_and(issued_qty_kg = 0)
     FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id
    WHERE po.so_id = (SELECT id FROM so1)));
SELECT t_ok('5.8 SO confirmed notifies production',
  (SELECT count(*) = 1 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000004' AND title = 'มีใบสั่งผลิตใหม่'));
SET ROLE authenticated;

-- ── FR-4.5 / SRS 3.1 visibility ──
DO $$ DECLARE r TEXT; n_so INT; n_ln INT; n_po INT; n_pol INT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','sales2','ho_sales','executive','admin','purchase','production','logistics','purchase2','inactive'] LOOP
    PERFORM t_as(r);
    SELECT count(*) INTO n_so FROM sales_orders;
    SELECT count(*) INTO n_ln FROM sales_order_lines;
    SELECT count(*) INTO n_po FROM production_orders;
    SELECT count(*) INTO n_pol FROM production_order_lines;
    PERFORM t_ok('RLS ' || r || ' so/lines/po/po_lines = ' || n_so || '/' || n_ln || '/' || n_po || '/' || n_pol,
      CASE r
        WHEN 'sales'      THEN n_so = 2 AND n_ln = 2 AND n_po = 0 AND n_pol = 0
        WHEN 'sales2'     THEN n_so = 1 AND n_ln = 0 AND n_po = 0 AND n_pol = 0
        WHEN 'production' THEN n_so = 0 AND n_ln = 0 AND n_po = 1 AND n_pol = 2
        WHEN 'ho_sales'   THEN n_so = 3 AND n_ln = 2 AND n_po = 1 AND n_pol = 2
        WHEN 'executive'  THEN n_so = 3 AND n_ln = 2 AND n_po = 1 AND n_pol = 2
        WHEN 'admin'      THEN n_so = 3 AND n_ln = 2 AND n_po = 1 AND n_pol = 2
        ELSE n_so = 0 AND n_ln = 0 AND n_po = 0 AND n_pol = 0
      END);
  END LOOP;
END $$;

-- ── FR-4.4 cancel (BR-11, A-13) ──
SELECT t_as('ho_sales');
SELECT t_ok('BR-11 before cancel: 70 held for SO1', (SELECT held_kg >= 70 FROM v_pool_balance WHERE lot_id = (SELECT id FROM pl)));
CREATE TEMP TABLE before_cancel AS SELECT available_kg FROM v_pool_balance WHERE lot_id = (SELECT id FROM pl);
SELECT t_as('sales2');
SELECT t_err('FR-4.4 sales B cancels sales A''s SO', format($$SELECT fn_cancel_so(%L, 'x')$$, (SELECT id FROM so1)), 'E_NOT_OWNER');
SELECT t_as('sales');
SELECT t_err('FR-4.4 reason required', format($$SELECT fn_cancel_so(%L, '')$$, (SELECT id FROM so1)), 'E_INVALID_STATE');
SELECT t_ok('FR-4.4 cancel CONFIRMED SO', (fn_cancel_so((SELECT id FROM so1), 'ลูกค้ายกเลิก')).status = 'CANCELLED');
SELECT t_err('FR-4.4 cancel twice', format($$SELECT fn_cancel_so(%L, 'x')$$, (SELECT id FROM so1)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-4.3 confirm a cancelled SO', format('SELECT fn_confirm_so(%L)', (SELECT id FROM so1)), 'E_INVALID_STATE');
RESET ROLE;
SELECT t_ok('FR-4.4 PLANNED PO → CANCELLED', (SELECT status = 'CANCELLED' FROM production_orders WHERE so_id = (SELECT id FROM so1)));
SELECT t_ok('v45 both allocations stay CONFIRMED with the sales user',
  (SELECT count(*) = 2 AND bool_and(status = 'CONFIRMED' AND cancel_reason IS NULL)
     FROM allocations WHERE id IN ((SELECT id FROM x1), (SELECT id FROM x2))));
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('v45 70 kg still held after the cancel',
  (SELECT available_kg = (SELECT available_kg FROM before_cancel) FROM v_pool_balance WHERE lot_id = (SELECT id FROM pl)));
SELECT t_as('sales');
SELECT t_ok('v45 released allocation is CANCELLED', (fn_release_allocation((SELECT id FROM x1), 'ไม่ขายแล้ว')).status = 'CANCELLED');
SELECT fn_release_allocation((SELECT id FROM x2));
SELECT t_as('ho_sales');
SELECT t_ok('v45 released 70 kg back to available',
  (SELECT available_kg = (SELECT available_kg FROM before_cancel) + 70 FROM v_pool_balance WHERE lot_id = (SELECT id FROM pl)));

-- Cancel a DRAFT that has a line.
SELECT t_as('ho_sales');
CREATE TEMP TABLE x4 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES, 10, (SELECT id FROM xd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM x4));
SELECT fn_add_so_line((SELECT id FROM so2), (SELECT id FROM x4));
SELECT t_ok('BR-11 cancel DRAFT SO', (fn_cancel_so((SELECT id FROM so2), 'ร่างผิด')).status = 'CANCELLED');
SELECT t_ok('v45 its allocation stays CONFIRMED', status = 'CONFIRMED') FROM allocations WHERE id = (SELECT id FROM x4);

-- Production started: cannot cancel.
SELECT t_as('ho_sales');
CREATE TEMP TABLE x5 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES, 10, (SELECT id FROM xd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM x5));
CREATE TEMP TABLE so5 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 1);
SELECT fn_add_so_line((SELECT id FROM so5), (SELECT id FROM x5));
SELECT t_cover((SELECT id FROM so5));
SELECT fn_confirm_so((SELECT id FROM so5));
RESET ROLE;
UPDATE production_orders SET status = 'IN_PROGRESS', started_at = now() WHERE so_id = (SELECT id FROM so5);
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_err('BR-11 no cancel once production started', format($$SELECT fn_cancel_so(%L, 'x')$$, (SELECT id FROM so5)), 'E_INVALID_STATE');

-- Demand goes back to OPEN when its SO is cancelled.
SELECT t_as('sales');
CREATE TEMP TABLE dd AS SELECT * FROM fn_create_demand(:SN, 15, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE x6 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES, 15, (SELECT id FROM dd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM x6));
CREATE TEMP TABLE so6 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM so6), (SELECT id FROM x6));
SELECT t_ok('A-13 demand FULFILLED before SO cancel', status = 'FULFILLED') FROM fish_demands WHERE id = (SELECT id FROM dd);
SELECT fn_cancel_so((SELECT id FROM so6), 'x');
SELECT t_ok('v45 demand stays FULFILLED: the allocation is still held', status = 'FULFILLED') FROM fish_demands WHERE id = (SELECT id FROM dd);
SELECT fn_release_allocation((SELECT id FROM x6));
SELECT t_ok('v45 demand back to OPEN once the allocation is released', status = 'OPEN') FROM fish_demands WHERE id = (SELECT id FROM dd);

-- ── admin acts on any SO (decision 3) ──
SELECT t_as('ho_sales');
CREATE TEMP TABLE x7 AS SELECT * FROM fn_allocate((SELECT id FROM pl), :SALES2, 5, (SELECT id FROM xd2));
SELECT t_as('sales2');
SELECT fn_confirm_allocation((SELECT id FROM x7));
SELECT t_as('admin');
SELECT t_ok('D3 admin adds a line to sales2''s SO', (fn_add_so_line((SELECT id FROM sob), (SELECT id FROM x7))).qty_kg = 5);
SELECT t_cover((SELECT id FROM sob));
SELECT t_ok('D3 admin confirms it', (fn_confirm_so((SELECT id FROM sob))).status = 'CONFIRMED');

-- ── Direct writes and internal helpers refused ──
SELECT t_as('admin');
SELECT t_err('WRITE insert sales_orders', format($$INSERT INTO sales_orders (so_no, customer_id, sales_user_id, order_date, delivery_date) VALUES ('X', %L, '10000000-0000-0000-0000-000000000003', current_date, current_date)$$, (SELECT id FROM customers WHERE code = 'C002')), 'permission denied');
SELECT t_err('WRITE update sales_orders status', $$UPDATE sales_orders SET status = 'DELIVERED'$$, 'permission denied');
SELECT t_err('WRITE update sales_order_lines price', $$UPDATE sales_order_lines SET price_per_kg = 1$$, 'permission denied');
SELECT t_err('WRITE update production_orders', $$UPDATE production_orders SET status = 'COMPLETED'$$, 'permission denied');
SELECT t_err('WRITE fn_so_for_write internal', $$SELECT fn_so_for_write(null)$$, 'permission denied');
SELECT t_err('WRITE fn_lot_approved_price internal', $$SELECT fn_lot_approved_price(null)$$, 'permission denied');

-- ── anon ──
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON sales_orders', $$SELECT * FROM sales_orders$$, 'permission denied');
SELECT t_err('ANON production_orders', $$SELECT * FROM production_orders$$, 'permission denied');
SELECT t_err('ANON fn_create_so', $$SELECT fn_create_so(null, null)$$, 'permission denied');
SELECT t_err('ANON fn_confirm_so', $$SELECT fn_confirm_so(null)$$, 'permission denied');
RESET ROLE;

-- ── Audit (BR-12) ──
SELECT t_ok('AUDIT SO, lines and PO recorded (incl. line DELETE)',
  (SELECT count(DISTINCT table_name) = 4 FROM fish_audit_log
    WHERE table_name IN ('sales_orders', 'sales_order_lines', 'production_orders', 'production_order_lines'))
  AND (SELECT count(*) >= 1 FROM fish_audit_log WHERE table_name = 'sales_order_lines' AND action = 'DELETE'));
