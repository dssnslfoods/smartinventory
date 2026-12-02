-- v51 tests: processing methods (master) and the method on an SO line.
-- Run through run.sh after p11_direct_price.sql.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set OTHER '''00000000-0000-0000-0000-000000000002'''

-- run.sh applies the migrations before the seed, so the starting list is
-- seeded here, the way production gets it for companies that exist already.
RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v51.sql
\ir ../../migration_v51.sql
RESET client_min_messages;
SELECT t_ok('V51 six starting methods per Fish company, re-run safe',
  (SELECT count(*) = 6 FROM fish_processing_methods WHERE company_id = :NSL)
  AND (SELECT count(*) = 6 FROM fish_processing_methods WHERE company_id = :OTHER));
SELECT t_ok('V51 anon has no access to the master or the view',
  NOT has_table_privilege('anon', 'public.fish_processing_methods', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v_production_processing', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn_set_so_line_processing(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_add_so_line_processed(uuid,uuid,numeric,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_production_processing_rows()', 'EXECUTE'));

-- Read as postgres: under RLS another tenant's id is invisible, which would
-- turn the cross-tenant check into a plain clear.
SELECT id AS other_cube FROM fish_processing_methods WHERE company_id = :OTHER AND code = 'CUBE' \gset

SET ROLE authenticated;

-- ── Master: everyone reads their own company's, only admin writes ──
SELECT t_as('sales');
SELECT t_ok('V51 sales reads its company list only', count(*) = 6 AND bool_and(company_id = :NSL)) FROM fish_processing_methods;
SELECT t_err('V51 sales cannot add a method',
  $$INSERT INTO fish_processing_methods (code, name_th) VALUES ('X', 'x')$$, 'row-level security');
SELECT t_as('admin');
INSERT INTO fish_processing_methods (code, name_th, sort_order) VALUES ('SLICE', 'หั่นชิ้นบาง', 70);
SELECT t_ok('V51 admin adds one, company from the default',
  company_id = :NSL) FROM fish_processing_methods WHERE code = 'SLICE';
UPDATE fish_processing_methods SET is_active = false WHERE code = 'SLICE' AND company_id = :NSL;
SELECT t_ok('V51 admin switches one off', NOT is_active) FROM fish_processing_methods WHERE code = 'SLICE';

-- ── Setup: a DRAFT SO with one line for the sales user ──
SELECT t_as('purchase');
CREATE TEMP TABLE kl AS SELECT * FROM fn_create_lot(current_date, :SN, 'p12', 50, 50, 0);
SELECT fn_receive_lot((SELECT id FROM kl), 50);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM kl), 90, 'p12');
SELECT t_as('sales');
CREATE TEMP TABLE kd AS SELECT * FROM fn_create_demand(:SN, 20, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE ka AS SELECT * FROM fn_allocate((SELECT id FROM kl), :SALES, 20, (SELECT id FROM kd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM ka));
CREATE TEMP TABLE ks AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'C002'), current_date + 2);
CREATE TEMP TABLE kline AS SELECT * FROM fn_add_so_line((SELECT id FROM ks), (SELECT id FROM ka), 20);
SELECT t_ok('V51 a new line has no method', processing_method_id IS NULL) FROM kline;

-- ── Adding a line with its method in one call ──
SELECT t_as('sales');
CREATE TEMP TABLE kd2 AS SELECT * FROM fn_create_demand(:SN, 10, current_date + 2, (SELECT id FROM customers WHERE code = 'C002'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE ka2 AS SELECT * FROM fn_allocate((SELECT id FROM kl), :SALES, 10, (SELECT id FROM kd2));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM ka2));
SELECT t_err('V51 a switched-off method adds no line',
  format('SELECT fn_add_so_line_processed(%L, %L, 4, %L)', (SELECT id FROM ks), (SELECT id FROM ka2),
         (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'SLICE')), 'E_NOT_FOUND');
SELECT t_ok('V51 ... and leaves the booking whole (10 kg, nothing returned)',
  (SELECT qty_kg = 10 FROM allocations WHERE id = (SELECT id FROM ka2))
  AND NOT EXISTS (SELECT 1 FROM sales_order_lines WHERE allocation_id = (SELECT id FROM ka2)));
SELECT t_err('V51 another company''s method adds no line',
  format('SELECT fn_add_so_line_processed(%L, %L, 4, %L)', (SELECT id FROM ks), (SELECT id FROM ka2), :'other_cube'), 'E_NOT_FOUND');
SELECT t_ok('V51 line and method saved together',
  qty_kg = 4 AND processing_method_id = (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'CUBE'))
  FROM fn_add_so_line_processed((SELECT id FROM ks), (SELECT id FROM ka2), 4,
       (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'CUBE'));
SELECT t_as('sales2');
SELECT t_err('V51 another sales user cannot add with a method',
  format('SELECT fn_add_so_line_processed(%L, %L, 1, NULL)', (SELECT id FROM ks), (SELECT id FROM ka2)), 'E_NOT_OWNER');
SELECT t_as('sales');

-- ── Setting the method ──
SELECT t_ok('V51 owner sets FILLET on a DRAFT line',
  processing_method_id = (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'FILLET'))
  FROM fn_set_so_line_processing((SELECT id FROM kline),
       (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'FILLET'));
SELECT t_err('V51 a switched-off method is refused',
  format('SELECT fn_set_so_line_processing(%L, %L)', (SELECT id FROM kline),
         (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'SLICE')), 'E_NOT_FOUND');
SELECT t_err('V51 another company''s method is refused',
  format('SELECT fn_set_so_line_processing(%L, %L)', (SELECT id FROM kline), :'other_cube'), 'E_NOT_FOUND');
SELECT t_err('V51 unknown line', format('SELECT fn_set_so_line_processing(%L, NULL)', gen_random_uuid()), 'E_NOT_FOUND');
SELECT t_ok('V51 the line can be cleared', processing_method_id IS NULL)
  FROM fn_set_so_line_processing((SELECT id FROM kline), NULL);
SELECT fn_set_so_line_processing((SELECT id FROM kline),
       (SELECT id FROM fish_processing_methods WHERE company_id = :NSL AND code = 'STEAK'));

SELECT t_as('sales2');
SELECT t_err('V51 another sales user cannot set it',
  format('SELECT fn_set_so_line_processing(%L, NULL)', (SELECT id FROM kline)), 'E_NOT_OWNER');
SELECT t_as('production');
SELECT t_err('V51 production cannot set it',
  format('SELECT fn_set_so_line_processing(%L, NULL)', (SELECT id FROM kline)), 'E_FORBIDDEN');
SELECT t_ok('V51 production sees nothing while the SO is DRAFT',
  NOT EXISTS (SELECT 1 FROM v_production_processing));

-- ── After confirm: locked for the seller, visible to production ──
SELECT t_as('sales');
SELECT t_cover((SELECT id FROM ks));
SELECT fn_confirm_so((SELECT id FROM ks));
SELECT t_err('V51 a confirmed SO cannot change the method',
  format('SELECT fn_set_so_line_processing(%L, NULL)', (SELECT id FROM kline)), 'E_INVALID_STATE');
SELECT t_ok('V51 sales sees no production view rows', NOT EXISTS (SELECT 1 FROM v_production_processing));
SELECT t_as('production');
SELECT t_ok('V51 production sees STEAK on the production line',
  pp.processing_code = 'STEAK')
  FROM v_production_processing pp
  JOIN production_order_lines pol ON pol.id = pp.po_line_id
 WHERE pol.so_line_id = (SELECT id FROM kline);
SELECT t_as('purchase2');
SELECT t_ok('V51 another tenant sees none of it',
  NOT EXISTS (SELECT 1 FROM v_production_processing)
  AND NOT EXISTS (SELECT 1 FROM fish_processing_methods WHERE company_id = :NSL));

SELECT t_as('admin');
SELECT t_err('V51 a method in use cannot be deleted',
  $$DELETE FROM fish_processing_methods WHERE company_id = '00000000-0000-0000-0000-000000000001' AND code = 'STEAK'$$, 'foreign key');
RESET ROLE;
