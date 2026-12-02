-- v52/v53 tests: a sales order's processing split (several methods, each kg,
-- together no more than the order sells). Run through run.sh after p12.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set OTHER '''00000000-0000-0000-0000-000000000002'''

-- ── Carry-over of v51 per-line methods (p12 left a confirmed SO with STEAK) ──
RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v52.sql
\ir ../../migration_v52.sql
\ir ../../migration_v53.sql
RESET client_min_messages;
SELECT t_ok('V52 a v51 line method becomes the order''s split, once',
  (SELECT count(*) = 1 FROM sales_order_processing p
     JOIN fish_processing_methods m ON m.id = p.method_id AND m.code = 'STEAK'
     JOIN sales_order_lines l ON l.so_id = p.so_id AND l.processing_method_id = m.id
    WHERE p.qty_kg = l.qty_kg));
SELECT t_ok('V52 anon has no access',
  NOT has_table_privilege('anon', 'public.sales_order_processing', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v_production_order_processing', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn_set_so_processing(uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_production_order_processing_rows()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_so_processing_fits()', 'EXECUTE'));
SELECT t_ok('V52 authenticated may only read the table',
  has_table_privilege('authenticated', 'public.sales_order_processing', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.sales_order_processing', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.sales_order_processing', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.sales_order_processing', 'DELETE'));

-- Read as postgres: RLS hides another tenant's id from the test roles.
SELECT id AS other_cube FROM fish_processing_methods WHERE company_id = :OTHER AND code = 'CUBE' \gset
SELECT id AS m_fillet FROM fish_processing_methods WHERE company_id = :NSL AND code = 'FILLET' \gset
SELECT id AS m_cube   FROM fish_processing_methods WHERE company_id = :NSL AND code = 'CUBE' \gset
SELECT id AS m_whole  FROM fish_processing_methods WHERE company_id = :NSL AND code = 'WHOLE' \gset
SELECT id AS m_slice  FROM fish_processing_methods WHERE company_id = :NSL AND code = 'SLICE' \gset

SET ROLE authenticated;

-- ── Setup: a DRAFT SO selling 20 + 10 = 30 kg from two bookings ──
SELECT t_as('purchase');
CREATE TEMP TABLE sl AS SELECT * FROM fn_create_lot(current_date, :SN, 'p13', 60, 50, 0);
SELECT fn_receive_lot((SELECT id FROM sl), 60);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM sl), 95, NULL);
SELECT t_as('sales');
CREATE TEMP TABLE sd1 AS SELECT * FROM fn_create_demand(:SN, 20, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
CREATE TEMP TABLE sd2 AS SELECT * FROM fn_create_demand(:SN, 10, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE sa1 AS SELECT * FROM fn_allocate((SELECT id FROM sl), :SALES, 20, (SELECT id FROM sd1));
CREATE TEMP TABLE sa2 AS SELECT * FROM fn_allocate((SELECT id FROM sl), :SALES, 10, (SELECT id FROM sd2));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM sa1));
SELECT fn_confirm_allocation((SELECT id FROM sa2));
CREATE TEMP TABLE ss AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
SELECT fn_add_so_line((SELECT id FROM ss), (SELECT id FROM sa1), 20);
CREATE TEMP TABLE sline2 AS SELECT * FROM fn_add_so_line((SELECT id FROM ss), (SELECT id FROM sa2), 10);

-- ── Setting the split ──
SELECT t_ok('V52 two methods, 12 + 10 of 30 kg',
  count(*) = 2 AND sum(qty_kg) = 22)
  FROM fn_set_so_processing((SELECT id FROM ss),
       jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 12),
                         jsonb_build_object('method_id', :'m_cube',   'qty_kg', 10)));
SELECT t_err('V52 31 kg over a 30 kg order is refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 20),
                           jsonb_build_object('method_id', :'m_cube',   'qty_kg', 11))), 'E_QTY_INVALID');
SELECT t_ok('V52 ... and leaves the saved split as it was',
  count(*) = 2 AND sum(qty_kg) = 22) FROM sales_order_processing WHERE so_id = (SELECT id FROM ss);
SELECT t_ok('V52 the whole order, across lots, may be split (30 of 30)',
  sum(qty_kg) = 30)
  FROM fn_set_so_processing((SELECT id FROM ss),
       jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 12.5),
                         jsonb_build_object('method_id', :'m_cube',   'qty_kg', 10.25),
                         jsonb_build_object('method_id', :'m_whole',  'qty_kg', 7.25)));
SELECT t_err('V52 the same method twice is refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'m_cube', 'qty_kg', 1),
                           jsonb_build_object('method_id', :'m_cube', 'qty_kg', 2))), 'E_QTY_INVALID');
SELECT t_err('V52 zero kg is refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'m_cube', 'qty_kg', 0))), 'E_QTY_INVALID');
SELECT t_err('V52 four decimals are refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'m_cube', 'qty_kg', 1.0001))), 'E_QTY_INVALID');
SELECT t_err('V52 a malformed method id is refused with a code',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         '[{"method_id": "not-a-uuid", "qty_kg": 1}]'), 'E_QTY_INVALID');
SELECT t_err('V52 not an array is refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss), '{"x": 1}'), 'E_QTY_INVALID');
SELECT t_err('V52 a switched-off method is refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'m_slice', 'qty_kg', 1))), 'E_NOT_FOUND');
SELECT t_err('V52 another company''s method is refused',
  format('SELECT fn_set_so_processing(%L, %L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'other_cube', 'qty_kg', 1))), 'E_NOT_FOUND');
SELECT t_err('V52 unknown order', format('SELECT fn_set_so_processing(%L, NULL)', gen_random_uuid()), 'E_NOT_FOUND');
SELECT t_err('V52 no direct insert',
  format($$INSERT INTO sales_order_processing (so_id, method_id, qty_kg) VALUES (%L, %L, 1)$$,
         (SELECT id FROM ss), :'m_cube'), 'permission denied');

-- A method switched off after it was saved may stay on that order.
SELECT t_as('admin');
UPDATE fish_processing_methods SET is_active = false WHERE id = :'m_whole';
SELECT t_as('sales');
SELECT t_ok('V52 a method switched off since stays on the order that has it', sum(qty_kg) = 30)
  FROM fn_set_so_processing((SELECT id FROM ss),
       jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 12.5),
                         jsonb_build_object('method_id', :'m_cube',   'qty_kg', 10.25),
                         jsonb_build_object('method_id', :'m_whole',  'qty_kg', 7.25)));
SELECT t_as('admin');
UPDATE fish_processing_methods SET is_active = true WHERE id = :'m_whole';

-- ── Who may write and read ──
SELECT t_as('sales2');
SELECT t_err('V52 another sales user cannot set it',
  format('SELECT fn_set_so_processing(%L, NULL)', (SELECT id FROM ss)), 'E_NOT_OWNER');
SELECT t_ok('V52 ... nor read it', NOT EXISTS (SELECT 1 FROM sales_order_processing WHERE so_id = (SELECT id FROM ss)));
SELECT t_as('production');
SELECT t_err('V52 production cannot set it',
  format('SELECT fn_set_so_processing(%L, NULL)', (SELECT id FROM ss)), 'E_FORBIDDEN');
SELECT t_ok('V52 production sees nothing while the SO is DRAFT',
  NOT EXISTS (SELECT 1 FROM v_production_order_processing p
                JOIN production_orders po ON po.id = p.po_id WHERE po.so_id = (SELECT id FROM ss)));
SELECT t_as('ho_sales');
SELECT t_ok('V52 ho_sales reads the split', count(*) = 3) FROM sales_order_processing WHERE so_id = (SELECT id FROM ss);
SELECT t_as('purchase2');
SELECT t_ok('V52 another tenant reads none', NOT EXISTS (SELECT 1 FROM sales_order_processing));

-- ── Removing a line after the split: confirm refuses until it fits ──
SELECT t_as('sales');
SELECT fn_remove_so_line((SELECT id FROM sline2));
SELECT t_err('V52 a split bigger than the order (30 of 20) blocks confirm',
  format('SELECT fn_confirm_so(%L)', (SELECT id FROM ss)), 'E_QTY_INVALID');
SELECT t_ok('V52 ... and the order stays DRAFT', status = 'DRAFT') FROM sales_orders WHERE id = (SELECT id FROM ss);
SELECT t_ok('V52 clearing with [] removes every row', NOT EXISTS (
  SELECT 1 FROM fn_set_so_processing((SELECT id FROM ss), '[]'::jsonb)));
SELECT t_err('V53 no split at all blocks confirm',
  format('SELECT fn_confirm_so(%L)', (SELECT id FROM ss)), 'E_QTY_INVALID');
SELECT t_ok('V53 a split smaller than the order may still be saved while DRAFT', sum(qty_kg) = 15)
  FROM fn_set_so_processing((SELECT id FROM ss),
       jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 12),
                         jsonb_build_object('method_id', :'m_cube',   'qty_kg', 3)));
SELECT t_err('V53 15 of 20 kg split blocks confirm',
  format('SELECT fn_confirm_so(%L)', (SELECT id FROM ss)), 'E_QTY_INVALID');
SELECT t_ok('V53 ... and the order stays DRAFT', status = 'DRAFT') FROM sales_orders WHERE id = (SELECT id FROM ss);
SELECT t_err('V53 19.999 of 20 kg split blocks confirm',
  format('SELECT fn_set_so_processing(%L, %L); SELECT fn_confirm_so(%L)', (SELECT id FROM ss),
         jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 12),
                           jsonb_build_object('method_id', :'m_cube',   'qty_kg', 7.999)), (SELECT id FROM ss)),
  'E_QTY_INVALID');
SELECT fn_set_so_processing((SELECT id FROM ss),
       jsonb_build_array(jsonb_build_object('method_id', :'m_fillet', 'qty_kg', 12),
                         jsonb_build_object('method_id', :'m_cube',   'qty_kg', 8)));
SELECT fn_confirm_so((SELECT id FROM ss));
SELECT t_ok('V53 with exactly 20 of 20 kg split the order confirms',
  status = 'CONFIRMED') FROM sales_orders WHERE id = (SELECT id FROM ss);
SELECT t_err('V52 a confirmed order cannot change its split',
  format('SELECT fn_set_so_processing(%L, NULL)', (SELECT id FROM ss)), 'E_INVALID_STATE');

-- ── Production sees the split ──
SELECT t_ok('V52 sales gets nothing from the production view',
  NOT EXISTS (SELECT 1 FROM v_production_order_processing));
SELECT t_as('production');
SELECT t_ok('V52 production sees FILLET 12 and CUBE 8 on the production order',
  count(*) = 2
  AND sum(qty_kg) FILTER (WHERE processing_code = 'FILLET') = 12
  AND sum(qty_kg) FILTER (WHERE processing_code = 'CUBE') = 8)
  FROM v_production_order_processing p
  JOIN production_orders po ON po.id = p.po_id
 WHERE po.so_id = (SELECT id FROM ss);
SELECT t_as('purchase2');
SELECT t_ok('V52 another tenant sees no production split', NOT EXISTS (SELECT 1 FROM v_production_order_processing));

SELECT t_as('admin');
SELECT t_err('V52 a method an order uses cannot be deleted',
  format('DELETE FROM fish_processing_methods WHERE id = %L', :'m_cube'), 'foreign key');
RESET ROLE;
