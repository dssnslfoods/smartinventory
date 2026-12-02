-- P6 (Module 5.0) tests: FR-5.1–5.4, BR-09, A-08, RLS per SRS 3.1.
-- Run through run.sh after p5_orders.sql (reuses its users and customer C002).
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''

SET ROLE authenticated;

-- ── Setup: lot 100 kg at 80/kg; SO of 40 + 30 kg confirmed → PO ──
SELECT t_as('purchase');
CREATE TEMP TABLE ql AS SELECT * FROM fn_create_lot(current_date, :SN, 'p6', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM ql), 100);
CREATE TEMP TABLE qc AS SELECT * FROM fn_create_lot(current_date, :SN, 'p6-concurrency', 50, 50, 0);
SELECT fn_receive_lot((SELECT id FROM qc), 50);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM ql), 80, 'p6');
SELECT fn_set_lot_price((SELECT id FROM qc), 80, 'p6');
-- v49: an allocation needs a demand, and the demand needs a customer. A
-- roomy one per sales user, so the tests below can keep allocating against it.
SELECT t_as('sales');
CREATE TEMP TABLE yd AS SELECT * FROM fn_create_demand(:SN, 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE y1 AS SELECT * FROM fn_allocate((SELECT id FROM ql), :SALES, 40, (SELECT id FROM yd));
CREATE TEMP TABLE y2 AS SELECT * FROM fn_allocate((SELECT id FROM ql), :SALES, 30, (SELECT id FROM yd));
CREATE TEMP TABLE yc AS SELECT * FROM fn_allocate((SELECT id FROM qc), :SALES, 40, (SELECT id FROM yd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM y1));
SELECT fn_confirm_allocation((SELECT id FROM y2));
SELECT fn_confirm_allocation((SELECT id FROM yc));
CREATE TEMP TABLE qso AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM qso), (SELECT id FROM y1));
SELECT fn_add_so_line((SELECT id FROM qso), (SELECT id FROM y2));
SELECT t_cover((SELECT id FROM qso));
SELECT fn_confirm_so((SELECT id FROM qso));
CREATE TEMP TABLE qsc AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM qsc), (SELECT id FROM yc));
SELECT t_cover((SELECT id FROM qsc));
SELECT fn_confirm_so((SELECT id FROM qsc));
RESET ROLE;
CREATE TEMP TABLE qpo AS SELECT * FROM production_orders WHERE so_id = (SELECT id FROM qso);
CREATE TEMP TABLE qp1 AS SELECT * FROM production_order_lines WHERE allocation_id = (SELECT id FROM y1);
CREATE TEMP TABLE qp2 AS SELECT * FROM production_order_lines WHERE allocation_id = (SELECT id FROM y2);
GRANT SELECT ON qpo, qp1, qp2 TO authenticated;
SET ROLE authenticated;

-- ── v_so_for_production (SRS 6.3) ──
SELECT t_as('production');
SELECT t_ok('VIEW production sees both lines with lot, customer, plan',
  (SELECT count(*) = 2 AND bool_and(lot_no IS NOT NULL AND customer_name = 'ร้านมีที่อยู่' AND po_status = 'PLANNED')
     FROM v_so_for_production WHERE so_id = (SELECT id FROM qso)));
SELECT t_ok('VIEW v_so_for_production has no price or cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'v_so_for_production' AND column_name ~ 'price|cost|amount'));
SELECT t_ok('VIEW v_so_for_production is security_invoker',
  (SELECT 'security_invoker=on' = ANY (reloptions) FROM pg_class WHERE relname = 'v_so_for_production'));
SELECT t_ok('VIEW production still cannot read sales_orders', (SELECT count(*) = 0 FROM sales_orders));
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['ho_sales','executive','admin','sales','purchase','logistics','purchase2','inactive'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM v_so_for_production;
    PERFORM t_ok('RLS v_so_for_production ' || r || ' = ' || n,
      CASE WHEN r IN ('ho_sales','executive','admin') THEN n > 0 ELSE n = 0 END);
  END LOOP;
END $$;

-- ── FR-5.2 issue (BR-09) ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','ho_sales','purchase','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-5.2 ' || r || ' cannot issue', format('SELECT fn_issue_fish(%L, 1)', (SELECT id FROM qp1)), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('production');
SELECT t_err('FR-5.2 qty 0',           format('SELECT fn_issue_fish(%L, 0)', (SELECT id FROM qp1)), 'E_QTY_INVALID');
SELECT t_err('FR-5.2 above allocation', format('SELECT fn_issue_fish(%L, 40.001)', (SELECT id FROM qp1)), 'E_QTY_INVALID');
SELECT t_err('FR-5.3 output before issue', format($$SELECT fn_record_output(%L, 1, null)$$, (SELECT id FROM qp1)), 'E_INVALID_STATE');
SELECT t_ok('FR-5.2 issue 20', (fn_issue_fish((SELECT id FROM qp1), 20)).issued_qty_kg = 20);
RESET ROLE;
SELECT t_ok('FR-5.2 PO IN_PROGRESS with started_at', (SELECT status = 'IN_PROGRESS' AND started_at IS NOT NULL FROM production_orders WHERE id = (SELECT id FROM qpo)));
SELECT t_ok('FR-5.2 SO IN_PRODUCTION', (SELECT status = 'IN_PRODUCTION' FROM sales_orders WHERE id = (SELECT id FROM qso)));
SELECT t_ok('FR-5.2 CONSUME −20 in ledger with ref',
  (SELECT count(*) = 1 AND sum(qty_kg) = -20 AND bool_and(ref_type = 'production_order_lines' AND ref_id = (SELECT id FROM qp1))
     FROM pool_ledger WHERE lot_id = (SELECT id FROM ql) AND movement = 'CONSUME'));
SELECT t_ok('FR-5.2 allocation issued_kg 20', (SELECT issued_kg = 20 FROM allocations WHERE id = (SELECT id FROM y1)));
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('BR-02 on_hand 80, held 50, available 30 (unchanged by issue)',
  on_hand_kg = 80 AND held_kg = 50 AND available_kg = 30, on_hand_kg || '/' || held_kg || '/' || available_kg)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM ql);
SELECT t_as('production');
SELECT t_ok('FR-5.2 second issue 18 → 38', (fn_issue_fish((SELECT id FROM qp1), 18)).issued_qty_kg = 38);
SELECT t_err('FR-5.2 above remaining (2 left)', format('SELECT fn_issue_fish(%L, 2.001)', (SELECT id FROM qp1)), 'E_QTY_INVALID');
SELECT t_ok('FR-5.2 issue line 2 in full', (fn_issue_fish((SELECT id FROM qp2), 30)).issued_qty_kg = 30);

-- ── FR-5.3 output ──
SELECT t_err('FR-5.3 negative output', format($$SELECT fn_record_output(%L, -1, null)$$, (SELECT id FROM qp1)), 'E_QTY_INVALID');
SELECT t_ok('FR-5.3 output 35 with note', (fn_record_output((SELECT id FROM qp1), 35, 'แล่เนื้อ')).output_qty_kg = 35);
SELECT t_err('FR-5.4 cannot close with an output missing', format('SELECT fn_complete_production(%L)', (SELECT id FROM qpo)), 'E_INVALID_STATE');
SELECT t_ok('D3 output above issued allowed (33 on 30)', (fn_record_output((SELECT id FROM qp2), 33, 'หมักซอส')).output_qty_kg = 33);
SELECT t_ok('FR-5.3 output can be corrected before close', (fn_record_output((SELECT id FROM qp1), 36, 'แก้')).output_qty_kg = 36);
SELECT t_as('ho_sales');
SELECT t_err('FR-5.3 ho_sales cannot record output', format($$SELECT fn_record_output(%L, 1, null)$$, (SELECT id FROM qp1)), 'E_FORBIDDEN');
SELECT t_err('FR-5.4 ho_sales cannot close', format('SELECT fn_complete_production(%L)', (SELECT id FROM qpo)), 'E_FORBIDDEN');

-- ── FR-5.4 close (BR-09, decisions 1–2) ──
SELECT t_as('production');
SELECT t_ok('FR-5.4 close', (fn_complete_production((SELECT id FROM qpo))).status = 'COMPLETED');
RESET ROLE;
SELECT t_ok('FR-5.4 completed_at / completed_by set',
  (SELECT completed_at IS NOT NULL AND completed_by = '10000000-0000-0000-0000-000000000004' FROM production_orders WHERE id = (SELECT id FROM qpo)));
SELECT t_ok('FR-5.4 both allocations CONSUMED',
  (SELECT count(*) = 2 AND bool_and(status = 'CONSUMED') FROM allocations WHERE id IN ((SELECT id FROM y1), (SELECT id FROM y2))));
SELECT t_ok('FR-5.4 SO READY_TO_SHIP', (SELECT status = 'READY_TO_SHIP' FROM sales_orders WHERE id = (SELECT id FROM qso)));
SELECT t_ok('D2 SO amount unchanged (40 + 30) x 80 = 5600',
  (SELECT total_amount = 5600 FROM sales_orders WHERE id = (SELECT id FROM qso)));
SELECT t_ok('5.8 close notifies logistics',
  (SELECT count(*) = 1 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000005' AND title = 'ใบสั่งขายพร้อมจัดส่ง'));
SELECT t_ok('BR-09 ledger: 100 − 38 − 30 = 32 on hand', (SELECT sum(qty_kg) = 32 FROM pool_ledger WHERE lot_id = (SELECT id FROM ql)));
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('BR-09 unissued 2 kg back: held 0, available 32',
  held_kg = 0 AND available_kg = 32, held_kg || '/' || available_kg) FROM v_pool_balance WHERE lot_id = (SELECT id FROM ql);
SELECT t_as('production');
SELECT t_err('FR-5.4 close twice', format('SELECT fn_complete_production(%L)', (SELECT id FROM qpo)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-5.2 no issue after close', format('SELECT fn_issue_fish(%L, 1)', (SELECT id FROM qp1)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-5.3 no output after close', format($$SELECT fn_record_output(%L, 1, null)$$, (SELECT id FROM qp1)), 'E_ALREADY_PROCESSED');
SELECT t_ok('VIEW reflects completion', (SELECT bool_and(po_status = 'COMPLETED' AND so_status = 'READY_TO_SHIP') FROM v_so_for_production WHERE po_id = (SELECT id FROM qpo)));

-- ── PLANNED order cannot close; cancelled order cannot issue ──
SELECT t_as('ho_sales');
CREATE TEMP TABLE y3 AS SELECT * FROM fn_allocate((SELECT id FROM ql), :SALES, 10, (SELECT id FROM yd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM y3));
CREATE TEMP TABLE qs3 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM qs3), (SELECT id FROM y3));
SELECT t_cover((SELECT id FROM qs3));
SELECT fn_confirm_so((SELECT id FROM qs3));
RESET ROLE;
CREATE TEMP TABLE qp3 AS SELECT pol.*, po.id AS the_po FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM qs3);
GRANT SELECT ON qp3 TO authenticated;
SET ROLE authenticated;
SELECT t_as('production');
SELECT t_err('FR-5.4 PLANNED order cannot close', format('SELECT fn_complete_production(%L)', (SELECT the_po FROM qp3)), 'E_INVALID_STATE');
SELECT t_as('sales');
SELECT fn_cancel_so((SELECT id FROM qs3), 'ยกเลิก');
SELECT t_as('production');
SELECT t_err('FR-5.2 cancelled order cannot issue', format('SELECT fn_issue_fish(%L, 1)', (SELECT id FROM qp3)), 'E_INVALID_STATE');
SELECT t_ok('VIEW hides cancelled SOs', (SELECT count(*) = 0 FROM v_so_for_production WHERE so_id = (SELECT id FROM qs3)));

-- ── SO cannot be cancelled once issued (BR-11) ──
SELECT t_as('ho_sales');
CREATE TEMP TABLE y4 AS SELECT * FROM fn_allocate((SELECT id FROM ql), :SALES, 10, (SELECT id FROM yd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM y4));
CREATE TEMP TABLE qs4 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM qs4), (SELECT id FROM y4));
SELECT t_cover((SELECT id FROM qs4));
SELECT fn_confirm_so((SELECT id FROM qs4));
RESET ROLE;
CREATE TEMP TABLE qp4 AS SELECT pol.* FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM qs4);
GRANT SELECT ON qp4 TO authenticated;
SET ROLE authenticated;
SELECT t_as('production');
SELECT fn_issue_fish((SELECT id FROM qp4), 4);
SELECT t_as('sales');
SELECT t_err('BR-11 issued SO cannot be cancelled', format($$SELECT fn_cancel_so(%L, 'x')$$, (SELECT id FROM qs4)), 'E_INVALID_STATE');

-- ── E_INSUFFICIENT_STOCK when the lot itself has less than the line needs ──
-- The owner writes an ADJUST that leaves on-hand below the remaining 6 kg;
-- that is the only way stock can be short of a confirmed allocation.
RESET ROLE;
INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg, note)
SELECT company_id, id, 'ADJUST',
       -((SELECT sum(qty_kg) FROM pool_ledger WHERE lot_id = (SELECT id FROM ql)) - 3), 'test: shrink'
FROM auction_lots WHERE id = (SELECT id FROM ql);
SET ROLE authenticated;
SELECT t_as('production');
SELECT t_err('BR-09 issue above on-hand', format('SELECT fn_issue_fish(%L, 5)', (SELECT id FROM qp4)), 'E_INSUFFICIENT_STOCK');
SELECT t_ok('BR-09 issue within on-hand still works', (fn_issue_fish((SELECT id FROM qp4), 3)).issued_qty_kg = 7);

-- ── Direct writes and anon ──
SELECT t_as('admin');
SELECT t_err('WRITE update production_order_lines', $$UPDATE production_order_lines SET issued_qty_kg = 0$$, 'permission denied');
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON v_so_for_production', $$SELECT * FROM v_so_for_production$$, 'permission denied');
SELECT t_err('ANON fn_issue_fish', $$SELECT fn_issue_fish(null, 1)$$, 'permission denied');
SELECT t_err('ANON fn_complete_production', $$SELECT fn_complete_production(null)$$, 'permission denied');
SELECT t_err('ANON fn_so_for_production_rows', $$SELECT * FROM fn_so_for_production_rows()$$, 'permission denied');
RESET ROLE;
