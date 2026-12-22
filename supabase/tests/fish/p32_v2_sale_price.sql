-- v72 tests (SmartFishFlow v2, R16): sales set the sale price per kg above the
-- purchase side's. Run through run.sh after the invoice tests (p28). Its own
-- lot "R16": 4 pieces of 1–2 กก. at 300 baht/kg; the R5 options add 5 baht/kg.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
-- An order fixed before v72 keeps its price and has no sale price.
CREATE TEMP TABLE old_lines AS SELECT id, price_per_kg FROM fish_so_lines;
SET client_min_messages = warning;
\ir ../../migration_v72.sql
\ir ../../migration_v72.sql
RESET client_min_messages;

SELECT t_ok('V72 the RPCs are for signed-in users only, the helper for none, and all pin their search_path',
  has_function_privilege('authenticated', 'public.fn2_set_sale_price(uuid,numeric)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_set_so_line_priced(uuid,uuid,integer,jsonb,jsonb,numeric)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_confirm_so(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_sale_price(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_so_line_priced(uuid,uuid,integer,jsonb,jsonb,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_confirm_so(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_so_lines_rows()', 'EXECUTE')
  AND NOT has_table_privilege('anon', 'public.v2_so_lines', 'SELECT')
  AND NOT has_function_privilege('authenticated', 'public.fn2_so_line_invoiced(uuid)', 'EXECUTE')
  AND (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
        WHERE p.proname IN ('fn2_set_sale_price', 'fn2_set_so_line_priced', 'fn2_so_line_invoiced',
                            'fn2_confirm_so', 'fn2_so_lines_rows')));
SELECT t_ok('V72 orders confirmed before keep their price', count(*) > 0 AND bool_and(
    o.price_per_kg IS NOT DISTINCT FROM l.price_per_kg AND l.sale_price_per_kg IS NULL))
  FROM old_lines o JOIN fish_so_lines l USING (id);

SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ลัง' \gset
SELECT (current_date + 2)::TEXT AS d1 \gset
SELECT jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                         jsonb_build_object('tier', 'PACKING', 'option_id', :'opk'))::TEXT AS opts \gset
SELECT jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2))::TEXT AS plan \gset

SET ROLE authenticated;
SELECT t_as('purchase');
CREATE TEMP TABLE plot AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R16', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 4, 'price_per_pcs', 200)));
SELECT id AS lot FROM plot \gset
SELECT id AS g FROM fish_lot_groups WHERE lot_id = :'lot' \gset
SELECT fn2_receive_lot(:'lot', jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 4)));
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g', 300, NULL);

SELECT t_as('sales');
CREATE TEMP TABLE pbk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 2, 'schedules', :'plan'::jsonb)), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM pbk) \gset
CREATE TEMP TABLE pso AS SELECT * FROM fn2_create_so((SELECT id FROM pbk));
SELECT id AS so FROM pso \gset

-- ── The line and its price are saved together or not at all ──
SELECT t_err('V72 the purchase price itself is refused', format('SELECT fn2_set_so_line_priced(%L, %L, 2, %L, %L, 300)',
  :'so', :'bl', :'opts', :'plan'), 'E_SALE_PRICE_INVALID');
SELECT t_ok('V72 and no line is left behind', count(*) = 0) FROM fish_so_lines WHERE so_id = :'so';

-- A client without the price field can still save the line, not confirm it.
SELECT fn2_set_so_line(:'so', :'bl', 2, :'opts', :'plan');
SELECT id AS ln FROM fish_so_lines WHERE so_id = :'so' \gset
SELECT t_err('V72 an order is not confirmed without a sale price', format('SELECT fn2_confirm_so(%L)', :'so'), 'E_SALE_PRICE_INVALID');

SELECT fn2_set_so_line_priced(:'so', :'bl', 2, :'opts', :'plan', 300.01);
SELECT t_ok('V72 one satang above is enough; sales see both prices',
  base_price_per_kg = 300 AND sale_price_per_kg = 300.01 AND adj_per_kg = 5 AND price_per_kg = 305.01 AND NOT invoiced,
  format('%s %s %s %s', base_price_per_kg, sale_price_per_kg, adj_per_kg, price_per_kg))
  FROM v2_so_lines WHERE so_line_id = :'ln';

-- ── Values and callers ──
SELECT t_err('V72 below the purchase price',  format('SELECT fn2_set_sale_price(%L, 299.99)', :'ln'), 'E_SALE_PRICE_INVALID');
SELECT t_err('V72 no price',                  format('SELECT fn2_set_sale_price(%L, NULL)', :'ln'), 'E_SALE_PRICE_INVALID');
SELECT t_err('V72 a fraction of a satang',    format('SELECT fn2_set_sale_price(%L, 300.001)', :'ln'), 'E_SALE_PRICE_INVALID');
SELECT t_err('V72 NaN',                       format('SELECT fn2_set_sale_price(%L, ''NaN'')', :'ln'), 'E_SALE_PRICE_INVALID');
SELECT t_err('V72 an unknown line',           format('SELECT fn2_set_sale_price(%L, 320)', gen_random_uuid()), 'E_NOT_FOUND');
SELECT t_as('sales2');
SELECT t_err('V72 not another salesperson',   format('SELECT fn2_set_sale_price(%L, 320)', :'ln'), 'E_FORBIDDEN');
SELECT t_as('purchase');
SELECT t_err('V72 not purchase',              format('SELECT fn2_set_sale_price(%L, 320)', :'ln'), 'E_FORBIDDEN');
SELECT t_as('production');
SELECT t_err('V72 not production',            format('SELECT fn2_set_sale_price(%L, 320)', :'ln'), 'E_FORBIDDEN');

-- ── Draft, then confirmed ──
SELECT t_as('sales');
SELECT fn2_set_sale_price(:'ln', 320);
SELECT t_ok('V72 a draft price is not fixed yet', sale_price_per_kg = 320 AND price_per_kg IS NULL)
  FROM fish_so_lines WHERE id = :'ln';
SELECT fn2_confirm_so(:'so');
SELECT t_ok('V72 confirm fixes sale price + spec', price_per_kg = 325) FROM fish_so_lines WHERE id = :'ln';
SELECT id AS po FROM fish_production_orders WHERE so_id = :'so' \gset
RESET ROLE;
UPDATE fish_cut_options SET price_adj_per_kg = price_adj_per_kg + 100 WHERE id = :'opk';
SET ROLE authenticated;
SELECT t_as('sales');
SELECT fn2_set_sale_price(:'ln', 330);
SELECT t_ok('V72 a later price keeps the spec part as fixed', price_per_kg = 335 AND adj_per_kg = 5,
  format('%s %s', price_per_kg, adj_per_kg)) FROM v2_so_lines WHERE so_line_id = :'ln';
RESET ROLE;
UPDATE fish_cut_options SET price_adj_per_kg = price_adj_per_kg - 100 WHERE id = :'opk';
SET ROLE authenticated;

-- ── Weighed: the amount follows ──
SELECT t_as('production');
SELECT fn2_weigh(:'po', 1.2);
SELECT fn2_weigh(:'po', 1.8);
SELECT t_as('sales');
SELECT t_ok('V72 weighed at the sale price', total_amount = 1005, total_amount::TEXT) FROM sales_orders WHERE id = :'so';
SELECT fn2_set_sale_price(:'ln', 345);
SELECT t_ok('V72 a new price moves the order''s amount', total_amount = 1050, total_amount::TEXT) FROM sales_orders WHERE id = :'so';

-- ── Invoiced: locked until the invoice is voided ──
SELECT t_as('production');
SELECT fn2_issue(:'po');
SELECT fn2_record_output(:'po', 2.0, 0.7, NULL);
SELECT fn2_complete_production(:'po');
SELECT t_as('logistics');
CREATE TEMP TABLE pdl AS SELECT * FROM fn2_plan_delivery(:'po', :'d1', 1);
CREATE TEMP TABLE pin AS SELECT * FROM fn2_issue_invoice((SELECT id FROM pdl));
SELECT t_ok('V72 the customer is billed the sale price', price_per_kg = 350 AND subtotal = 1050,
  format('%s %s', price_per_kg, subtotal)) FROM pin;
SELECT t_as('sales');
SELECT t_ok('V72 the line shows as invoiced', invoiced) FROM v2_so_lines WHERE so_line_id = :'ln';
SELECT t_err('V72 an invoiced price is locked', format('SELECT fn2_set_sale_price(%L, 360)', :'ln'), 'E_INVALID_STATE');
SELECT t_as('admin');
SELECT fn2_void_invoice((SELECT id FROM pin), 'แก้ราคา');
SELECT t_as('sales');
SELECT fn2_set_sale_price(:'ln', 355);
SELECT t_ok('V72 after the void it can change', price_per_kg = 360) FROM fish_so_lines WHERE id = :'ln';

-- ── A cancelled order ──
CREATE TEMP TABLE pbk2 AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 2, 'schedules', :'plan'::jsonb)), NULL);
SELECT id AS bl2 FROM fish_booking_lines WHERE booking_id = (SELECT id FROM pbk2) \gset
CREATE TEMP TABLE pso2 AS SELECT * FROM fn2_create_so((SELECT id FROM pbk2));
SELECT id AS so2 FROM pso2 \gset
CREATE TEMP TABLE pln2 AS SELECT * FROM fn2_set_so_line_priced(:'so2', :'bl2', 2, :'opts', :'plan', 310);
SELECT fn2_confirm_so(:'so2');
SELECT fn2_cancel_so(:'so2', 'ทดสอบ');
SELECT t_err('V72 a cancelled order keeps its price',
  format('SELECT fn2_set_sale_price(%L, 320)', (SELECT id FROM pln2)), 'E_INVALID_STATE');
RESET ROLE;
