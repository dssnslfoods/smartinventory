-- v45 tests: an SO line takes part of an allocation; the rest stays with the
-- sales user until another SO takes it or the sales user releases it.
-- Run through run.sh after p7_deliveries.sql (reuses its users and C002).
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''

SET ROLE authenticated;

-- ── Setup: lot 100 kg at 80/kg; A = 50 kg for C002's demand, B = 20 kg ──
SELECT t_as('purchase');
CREATE TEMP TABLE vl AS SELECT * FROM fn_create_lot(current_date, :SN, 'p9', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM vl), 100);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM vl), 80, 'p9');
SELECT t_as('sales');
CREATE TEMP TABLE vd AS SELECT * FROM fn_create_demand(:SN, 50, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE va AS SELECT * FROM fn_allocate((SELECT id FROM vl), :SALES, 50, (SELECT id FROM vd));
CREATE TEMP TABLE vb AS SELECT * FROM fn_allocate((SELECT id FROM vl), :SALES, 20);
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM va));
SELECT fn_confirm_allocation((SELECT id FROM vb));

SELECT t_ok('FREE rows: A 50 kg free, customer from its demand',
  free_kg = 50 AND customer_id = (SELECT id FROM customers WHERE code = 'C002'))
  FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va);
SELECT t_ok('FREE rows: B has no customer', customer_id IS NULL AND free_kg = 20)
  FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM vb);

-- ── Partial lines ──
CREATE TEMP TABLE vs1 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
CREATE TEMP TABLE vs2 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 3);
CREATE TEMP TABLE vs3 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 4);
SELECT t_ok('PARTIAL line takes 30 of 50 at the approved price',
  qty_kg = 30 AND price_per_kg = 80 AND line_amount = 2400)
  FROM fn_add_so_line((SELECT id FROM vs1), (SELECT id FROM va), 30);
SELECT t_ok('PARTIAL 20 left free', free_kg = 20) FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va);
SELECT t_err('PARTIAL same allocation twice on one SO', format('SELECT fn_add_so_line(%L, %L, 1)', (SELECT id FROM vs1), (SELECT id FROM va)), 'E_INVALID_STATE');
SELECT t_err('PARTIAL more than free', format('SELECT fn_add_so_line(%L, %L, 25)', (SELECT id FROM vs2), (SELECT id FROM va)), 'E_QTY_INVALID');
SELECT t_err('PARTIAL zero', format('SELECT fn_add_so_line(%L, %L, 0)', (SELECT id FROM vs2), (SELECT id FROM va)), 'E_QTY_INVALID');
SELECT t_err('PARTIAL negative', format('SELECT fn_add_so_line(%L, %L, -1)', (SELECT id FROM vs2), (SELECT id FROM va)), 'E_QTY_INVALID');
SELECT t_err('PARTIAL more than 3 decimals', format('SELECT fn_add_so_line(%L, %L, 1.2345)', (SELECT id FROM vs2), (SELECT id FROM va)), 'E_QTY_INVALID');
CREATE TEMP TABLE vl2 AS SELECT * FROM fn_add_so_line((SELECT id FROM vs2), (SELECT id FROM va), 15);
SELECT t_ok('PARTIAL second SO takes 15, 5 left', free_kg = 5) FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va);
SELECT t_ok('PARTIAL no qty = everything free (5)', qty_kg = 5) FROM fn_add_so_line((SELECT id FROM vs3), (SELECT id FROM va));
SELECT t_ok('PARTIAL nothing free now', free_kg = 0) FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va);
CREATE TEMP TABLE vs5 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 5);
SELECT t_err('PARTIAL nothing free: refused', format('SELECT fn_add_so_line(%L, %L)', (SELECT id FROM vs5), (SELECT id FROM va)), 'E_INVALID_STATE');
SELECT fn_remove_so_line((SELECT id FROM sales_order_lines WHERE so_id = (SELECT id FROM vs3)));
SELECT t_ok('PARTIAL removed line frees its 5', free_kg = 5) FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va);
SELECT t_as('ho_sales');
SELECT t_ok('PARTIAL the lot still holds A and B whole (70)', held_kg = 70, held_kg::text) FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);

-- ── Release the free part while SOs still use the rest ──
SELECT t_as('sales2');
SELECT t_err('RELEASE another sales user''s allocation', format('SELECT fn_release_allocation(%L)', (SELECT id FROM va)), 'E_NOT_OWNER');
SELECT t_as('production');
SELECT t_err('RELEASE production may not', format('SELECT fn_release_allocation(%L)', (SELECT id FROM va)), 'E_FORBIDDEN');
SELECT t_as('sales');
SELECT t_ok('RELEASE keeps what the SOs need (45), still CONFIRMED',
  qty_kg = 45 AND status = 'CONFIRMED') FROM fn_release_allocation((SELECT id FROM va), 'ไม่ขายส่วนที่เหลือ');
SELECT t_err('RELEASE nothing free', format('SELECT fn_release_allocation(%L)', (SELECT id FROM va)), 'E_INVALID_STATE');
SELECT t_as('ho_sales');
SELECT t_ok('RELEASE 5 kg back to the pool (held 65)', held_kg = 65, held_kg::text) FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);

-- ── Cancelling an SO gives its quantity back to the allocation ──
SELECT t_as('sales');
SELECT fn_cancel_so((SELECT id FROM vs2), 'ลูกค้าเลื่อน');
SELECT t_ok('CANCEL A stays CONFIRMED, its 15 free again',
  (SELECT status = 'CONFIRMED' FROM allocations WHERE id = (SELECT id FROM va))
  AND (SELECT free_kg = 15 FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va)));

-- ── Production on SO1: 28 of 30 issued, close; A keeps 15 for the sales user ──
SELECT fn_confirm_so((SELECT id FROM vs1));
RESET ROLE;
CREATE TEMP TABLE vp1 AS SELECT pol.* FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM vs1);
GRANT SELECT ON vp1 TO authenticated;
SET ROLE authenticated;
SELECT t_ok('PROD PO line planned 30', planned_qty_kg = 30) FROM vp1;
SELECT t_as('production');
SELECT fn_issue_fish((SELECT id FROM vp1), 28);
SELECT fn_record_output((SELECT id FROM vp1), 25, null);
SELECT t_ok('PROD close', (fn_complete_production((SELECT po_id FROM vp1))).status = 'COMPLETED');
RESET ROLE;
SELECT t_ok('PROD A keeps its free 15: qty 43, issued 28, CONFIRMED',
  (SELECT qty_kg = 43 AND issued_kg = 28 AND status = 'CONFIRMED' FROM allocations WHERE id = (SELECT id FROM va)));
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('PROD unissued 2 kg back: on hand 72, held 15 + 20', on_hand_kg = 72 AND held_kg = 35,
  on_hand_kg || '/' || held_kg) FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);

-- ── The rest on a third SO; closing it consumes A ──
SELECT t_as('sales');
SELECT t_ok('PROD rest goes on SO3 (15)', qty_kg = 15) FROM fn_add_so_line((SELECT id FROM vs3), (SELECT id FROM va));
SELECT fn_confirm_so((SELECT id FROM vs3));
RESET ROLE;
CREATE TEMP TABLE vp3 AS SELECT pol.* FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM vs3);
GRANT SELECT ON vp3 TO authenticated;
SET ROLE authenticated;
SELECT t_as('production');
SELECT fn_issue_fish((SELECT id FROM vp3), 15);
SELECT fn_record_output((SELECT id FROM vp3), 14, null);
SELECT fn_complete_production((SELECT po_id FROM vp3));
RESET ROLE;
SELECT t_ok('PROD A CONSUMED once nothing is left', (SELECT status = 'CONSUMED' AND qty_kg = 43 AND issued_kg = 43 FROM allocations WHERE id = (SELECT id FROM va)));
SET ROLE authenticated;

-- ── B: half sold and produced, the other half released ──
SELECT t_as('sales');
CREATE TEMP TABLE vs4 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM vs4), (SELECT id FROM vb), 10);
SELECT fn_confirm_so((SELECT id FROM vs4));
RESET ROLE;
CREATE TEMP TABLE vp4 AS SELECT pol.* FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM vs4);
GRANT SELECT ON vp4 TO authenticated;
SET ROLE authenticated;
SELECT t_as('production');
SELECT fn_issue_fish((SELECT id FROM vp4), 10);
SELECT fn_record_output((SELECT id FROM vp4), 9, null);
SELECT fn_complete_production((SELECT po_id FROM vp4));
RESET ROLE;
SELECT t_ok('PROD B fully issued line, 10 still free: CONFIRMED, qty 20',
  (SELECT status = 'CONFIRMED' AND qty_kg = 20 AND issued_kg = 10 FROM allocations WHERE id = (SELECT id FROM vb)));
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_ok('RELEASE after production: B CONSUMED at what was issued',
  status = 'CONSUMED' AND qty_kg = 10) FROM fn_release_allocation((SELECT id FROM vb));
SELECT t_err('RELEASE a CONSUMED allocation', format('SELECT fn_release_allocation(%L)', (SELECT id FROM vb)), 'E_INVALID_STATE');
SELECT t_as('ho_sales');
SELECT t_ok('POOL nothing held on the lot any more', held_kg = 0 AND available_kg = on_hand_kg,
  held_kg || '/' || available_kg) FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);

-- ── Production remainder reopens the demand the allocation covered ──
SELECT t_as('sales');
CREATE TEMP TABLE vd2 AS SELECT * FROM fn_create_demand(:SN, 30, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE vc AS SELECT * FROM fn_allocate((SELECT id FROM vl), :SALES, 30, (SELECT id FROM vd2));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM vc));
SELECT t_ok('DEMAND FULFILLED by the 30 kg allocation', status = 'FULFILLED') FROM fish_demands WHERE id = (SELECT id FROM vd2);
CREATE TEMP TABLE vs6 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM vs6), (SELECT id FROM vc), 20);
SELECT fn_confirm_so((SELECT id FROM vs6));
RESET ROLE;
CREATE TEMP TABLE vp6 AS SELECT pol.* FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM vs6);
GRANT SELECT ON vp6 TO authenticated;
SET ROLE authenticated;
SELECT t_as('production');
SELECT fn_issue_fish((SELECT id FROM vp6), 18);
SELECT fn_record_output((SELECT id FROM vp6), 17, null);
SELECT fn_complete_production((SELECT po_id FROM vp6));
RESET ROLE;
SELECT t_ok('DEMAND back to OPEN: the allocation now covers 28 of 30',
  (SELECT qty_kg = 28 AND status = 'CONFIRMED' FROM allocations WHERE id = (SELECT id FROM vc))
  AND (SELECT status = 'OPEN' FROM fish_demands WHERE id = (SELECT id FROM vd2)));
SET ROLE authenticated;

-- ── Visibility and internals ──
SELECT t_as('sales2');
SELECT t_ok('FREE rows: sales2 sees none of sales''s', count(*) = 0)
  FROM fn_allocation_free_rows() WHERE allocation_id IN ((SELECT id FROM va), (SELECT id FROM vb));
SELECT t_as('production');
SELECT t_ok('FREE rows: production sees nothing', count(*) = 0) FROM fn_allocation_free_rows();
SELECT t_as('admin');
SELECT t_err('INTERNAL fn_alloc_open_kg', format('SELECT fn_alloc_open_kg(%L)', (SELECT id FROM va)), 'permission denied');
SELECT t_ok('OLD two-argument fn_add_so_line is gone',
  NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_add_so_line' AND pronargs = 2));
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON fn_release_allocation', $$SELECT fn_release_allocation(null)$$, 'permission denied');
SELECT t_err('ANON fn_allocation_free_rows', $$SELECT * FROM fn_allocation_free_rows()$$, 'permission denied');
RESET ROLE;
