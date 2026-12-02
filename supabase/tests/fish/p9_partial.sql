-- v45/v48 tests: an SO line takes part of an allocation, and from v48 the part
-- it leaves goes straight back to the pool. fn_release_allocation hands back a
-- chosen quantity instead of everything.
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
-- v49: B needs a demand of its own, for the same customer.
CREATE TEMP TABLE vdb AS SELECT * FROM fn_create_demand(:SN, 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE va AS SELECT * FROM fn_allocate((SELECT id FROM vl), :SALES, 50, (SELECT id FROM vd));
CREATE TEMP TABLE vb AS SELECT * FROM fn_allocate((SELECT id FROM vl), :SALES, 20, (SELECT id FROM vdb));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM va));
SELECT fn_confirm_allocation((SELECT id FROM vb));

SELECT t_ok('FREE rows: A 50 kg free, customer from its demand',
  free_kg = 50 AND customer_id = (SELECT id FROM customers WHERE code = 'C002'))
  FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va);
SELECT t_ok('FREE rows: B carries its own demand customer (v49)',
  customer_id = (SELECT id FROM customers WHERE code = 'C002') AND free_kg = 20)
  FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM vb);
SELECT t_as('ho_sales');
SELECT t_ok('POOL both bookings held (70)', held_kg = 70 AND available_kg = 30, held_kg || '/' || available_kg)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);
SELECT t_as('sales');

-- ── v48: a line for less than the booking has free gives the rest back ──
CREATE TEMP TABLE vs1 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT t_ok('PARTIAL line takes 30 of 50 at the approved price',
  qty_kg = 30 AND price_per_kg = 80 AND line_amount = 2400)
  FROM fn_add_so_line((SELECT id FROM vs1), (SELECT id FROM va), 30);
SELECT t_ok('V48 A shrinks to what the order takes, nothing free',
  (SELECT qty_kg = 30 AND status = 'CONFIRMED' FROM allocations WHERE id = (SELECT id FROM va))
  AND (SELECT free_kg = 0 FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va)));
SELECT t_ok('V48 the demand it covered is OPEN again', status = 'OPEN') FROM fish_demands WHERE id = (SELECT id FROM vd);
SELECT t_as('ho_sales');
SELECT t_ok('V48 the 20 kg it did not sell is sellable again (held 50)',
  held_kg = 50 AND available_kg = 50, held_kg || '/' || available_kg)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);
SELECT t_as('sales');
CREATE TEMP TABLE vs2 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 3);
SELECT t_err('V48 A has nothing free for a second SO',
  format('SELECT fn_add_so_line(%L, %L, 1)', (SELECT id FROM vs2), (SELECT id FROM va)), 'E_INVALID_STATE');

-- ── Refused quantities, on B ──
SELECT t_err('PARTIAL more than free', format('SELECT fn_add_so_line(%L, %L, 25)', (SELECT id FROM vs2), (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_err('PARTIAL zero', format('SELECT fn_add_so_line(%L, %L, 0)', (SELECT id FROM vs2), (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_err('PARTIAL negative', format('SELECT fn_add_so_line(%L, %L, -1)', (SELECT id FROM vs2), (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_err('PARTIAL more than 3 decimals', format('SELECT fn_add_so_line(%L, %L, 1.2345)', (SELECT id FROM vs2), (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_ok('PARTIAL no qty = everything free (20), nothing given back',
  qty_kg = 20) FROM fn_add_so_line((SELECT id FROM vs2), (SELECT id FROM vb));
SELECT t_ok('PARTIAL B keeps its 20 on the open SO',
  (SELECT qty_kg = 20 FROM allocations WHERE id = (SELECT id FROM vb))
  AND (SELECT free_kg = 0 FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM vb)));
SELECT t_err('PARTIAL same allocation twice on one SO', format('SELECT fn_add_so_line(%L, %L, 1)', (SELECT id FROM vs2), (SELECT id FROM vb)), 'E_INVALID_STATE');
SELECT fn_remove_so_line((SELECT id FROM sales_order_lines WHERE so_id = (SELECT id FROM vs2)));
SELECT t_ok('PARTIAL removing the line frees its 20 again', free_kg = 20)
  FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM vb);

-- ── v48: release a chosen quantity ──
SELECT t_as('sales2');
SELECT t_err('RELEASE another sales user''s allocation', format('SELECT fn_release_allocation(%L)', (SELECT id FROM vb)), 'E_NOT_OWNER');
SELECT t_as('production');
SELECT t_err('RELEASE production may not', format('SELECT fn_release_allocation(%L)', (SELECT id FROM vb)), 'E_FORBIDDEN');
SELECT t_as('sales');
SELECT t_err('RELEASE zero', format('SELECT fn_release_allocation(%L, null, 0)', (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_err('RELEASE negative', format('SELECT fn_release_allocation(%L, null, -1)', (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_err('RELEASE more than free', format('SELECT fn_release_allocation(%L, null, 21)', (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_err('RELEASE more than 3 decimals', format('SELECT fn_release_allocation(%L, null, 1.2345)', (SELECT id FROM vb)), 'E_QTY_INVALID');
SELECT t_ok('RELEASE 5 of 20 keeps 15, still CONFIRMED',
  qty_kg = 15 AND status = 'CONFIRMED' AND cancel_reason = 'ลดจำนวนที่จอง')
  FROM fn_release_allocation((SELECT id FROM vb), 'ลดจำนวนที่จอง', 5);
SELECT t_as('ho_sales');
SELECT t_ok('RELEASE the 5 kg is sellable again (held 45)', held_kg = 45, held_kg::text)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);
SELECT t_as('sales');
SELECT t_ok('RELEASE the whole free part cancels B',
  status = 'CANCELLED') FROM fn_release_allocation((SELECT id FROM vb));
SELECT t_err('RELEASE a CANCELLED allocation', format('SELECT fn_release_allocation(%L)', (SELECT id FROM vb)), 'E_INVALID_STATE');
SELECT t_as('ho_sales');
SELECT t_ok('RELEASE only A is held now (30)', held_kg = 30 AND available_kg = 70, held_kg || '/' || available_kg)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);

-- ── Cancelling the SO hands the line's quantity back to the booking ──
SELECT t_as('sales');
SELECT fn_cancel_so((SELECT id FROM vs1), 'ลูกค้าเลื่อน');
SELECT t_ok('CANCEL A stays CONFIRMED, its 30 free again',
  (SELECT status = 'CONFIRMED' AND qty_kg = 30 FROM allocations WHERE id = (SELECT id FROM va))
  AND (SELECT free_kg = 30 FROM fn_allocation_free_rows() WHERE allocation_id = (SELECT id FROM va)));

-- ── Production: 28 of 30 issued, close; the unissued 2 kg go back ──
CREATE TEMP TABLE vs4 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 4);
SELECT fn_add_so_line((SELECT id FROM vs4), (SELECT id FROM va));
SELECT t_cover((SELECT id FROM vs4));
SELECT fn_confirm_so((SELECT id FROM vs4));
RESET ROLE;
CREATE TEMP TABLE vp4 AS SELECT pol.* FROM production_order_lines pol JOIN production_orders po ON po.id = pol.po_id WHERE po.so_id = (SELECT id FROM vs4);
GRANT SELECT ON vp4 TO authenticated;
SET ROLE authenticated;
SELECT t_ok('PROD PO line planned 30', planned_qty_kg = 30) FROM vp4;
SELECT t_as('production');
SELECT fn_issue_fish((SELECT id FROM vp4), 28);
SELECT fn_record_output((SELECT id FROM vp4), 25, null);
SELECT t_ok('PROD close', (fn_complete_production((SELECT po_id FROM vp4))).status = 'COMPLETED');
RESET ROLE;
SELECT t_ok('PROD A CONSUMED, 28 issued', (SELECT status = 'CONSUMED' AND issued_kg = 28 FROM allocations WHERE id = (SELECT id FROM va)));
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('PROD nothing held, 72 kg left on hand', on_hand_kg = 72 AND held_kg = 0,
  on_hand_kg || '/' || held_kg) FROM v_pool_balance WHERE lot_id = (SELECT id FROM vl);
SELECT t_as('sales');
SELECT t_err('RELEASE a CONSUMED allocation', format('SELECT fn_release_allocation(%L)', (SELECT id FROM va)), 'E_INVALID_STATE');

-- ── A partial line reopens the demand it had covered ──
CREATE TEMP TABLE vd2 AS SELECT * FROM fn_create_demand(:SN, 30, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE vc AS SELECT * FROM fn_allocate((SELECT id FROM vl), :SALES, 30, (SELECT id FROM vd2));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM vc));
SELECT t_ok('DEMAND FULFILLED by the 30 kg allocation', status = 'FULFILLED') FROM fish_demands WHERE id = (SELECT id FROM vd2);
CREATE TEMP TABLE vs6 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM vs6), (SELECT id FROM vc), 20);
SELECT t_ok('DEMAND back to OPEN: the booking now covers 20 of 30',
  (SELECT qty_kg = 20 AND status = 'CONFIRMED' FROM allocations WHERE id = (SELECT id FROM vc))
  AND (SELECT status = 'OPEN' FROM fish_demands WHERE id = (SELECT id FROM vd2)));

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
SELECT t_ok('OLD two-argument fn_release_allocation is gone',
  NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_release_allocation' AND pronargs = 2));
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON fn_release_allocation', $$SELECT fn_release_allocation(null)$$, 'permission denied');
SELECT t_err('ANON fn_allocation_free_rows', $$SELECT * FROM fn_allocation_free_rows()$$, 'permission denied');
RESET ROLE;
