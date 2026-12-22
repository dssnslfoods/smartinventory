-- v74 tests (SmartFishFlow v2, R18): sales set the customer's price at
-- booking; purchase price <= booking price <= sales order price. Run through
-- run.sh after p33. Works in a weight class of its own (SNAPPER 30–40 กก.).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg)
VALUES (:NSL, :SNAPPER, '30–40 กก.', 30, 40);
SELECT id AS cls FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '30–40 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT (current_date + 1)::TEXT AS d1 \gset
SELECT jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1)) AS plan1 \gset
SELECT jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)) AS plan3 \gset

SET ROLE authenticated;
SELECT t_as('purchase');
-- Two lots, so a booking of 3 runs over both.
CREATE TEMP TABLE a AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R18 หนึ่ง', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 2, 'price_per_kg', 100)));
SELECT fn2_receive_lot((SELECT id FROM a), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 2, 'kg', 70)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM a)));
CREATE TEMP TABLE b AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R18 สอง', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 8, 'price_per_kg', 100)));
SELECT fn2_receive_lot((SELECT id FROM b), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 8, 'kg', 280)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM b)));
SELECT fn2_set_species_price(:'cls', 306);

-- A booking made before v74: no sale price of its own.
SELECT t_as('sales');
CREATE TEMP TABLE obk AS SELECT * FROM fn2_book_species(:'k1',
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 1, 'schedules', :'plan1'::jsonb)));
RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v74.sql
\ir ../../migration_v74.sql
RESET client_min_messages;

SELECT t_ok('V74 who may call what',
  has_function_privilege('authenticated', 'public.fn2_book_species(uuid,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_book_species(uuid,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_book(uuid,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_sale_price(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_confirm_so(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_booking_lines_rows()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_so_lines_rows()', 'EXECUTE')
  AND NOT has_table_privilege('anon', 'public.v2_booking_lines', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_so_lines', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.fish_booking_lines', 'UPDATE'));
SELECT t_ok('V74 both views run as the caller', count(*) = 2) FROM pg_class
 WHERE relname IN ('v2_booking_lines', 'v2_so_lines') AND 'security_invoker=on' = ANY (reloptions);

-- One booking line with the price given as JSON text.
CREATE FUNCTION pg_temp.ln(p_cls UUID, p_pcs INT, p_plan JSONB, p_sale TEXT) RETURNS JSONB LANGUAGE sql AS
$$ SELECT jsonb_build_array(jsonb_build_object('weight_class_id', p_cls, 'pcs', p_pcs, 'schedules', p_plan, 'sale_price_per_kg', p_sale)) $$;

SET ROLE authenticated;
SELECT t_as('sales');
SELECT count(*) AS before FROM fish_bookings \gset
SELECT t_err('V74 a booking needs a sale price', format('SELECT fn2_book_species(%L, %L)', :'k1', pg_temp.ln(:'cls', 1, :'plan1', NULL)), 'E_SALE_PRICE_INVALID');
SELECT t_err('V74 below the purchase price',     format('SELECT fn2_book_species(%L, %L)', :'k1', pg_temp.ln(:'cls', 1, :'plan1', '305.99')), 'E_SALE_PRICE_INVALID');
SELECT t_err('V74 a fraction of a satang',       format('SELECT fn2_book_species(%L, %L)', :'k1', pg_temp.ln(:'cls', 1, :'plan1', '306.001')), 'E_SALE_PRICE_INVALID');
SELECT t_err('V74 NaN',                          format('SELECT fn2_book_species(%L, %L)', :'k1', pg_temp.ln(:'cls', 1, :'plan1', 'NaN')), 'E_SALE_PRICE_INVALID');
SELECT t_err('V74 not a number',                 format('SELECT fn2_book_species(%L, %L)', :'k1', pg_temp.ln(:'cls', 1, :'plan1', 'x')), 'E_QTY_INVALID');
SELECT t_ok('V74 a refused booking leaves nothing', count(*) = :before) FROM fish_bookings;

CREATE TEMP TABLE eq AS SELECT * FROM fn2_book_species(:'k1', pg_temp.ln(:'cls', 1, :'plan1', '306'));
SELECT t_ok('V74 the purchase price itself is allowed', sale_price_per_kg = 306 AND price_per_kg = 306)
  FROM v2_booking_lines WHERE booking_id = (SELECT id FROM eq);
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book_species(:'k1', pg_temp.ln(:'cls', 3, :'plan3', '320'));
SELECT t_ok('V74 a later booking is priced per line, with its estimate',
  count(*) >= 1 AND bool_and(sale_price_per_kg = 320 AND price_per_kg = 306 AND est_amount = open_pcs * 35 * 320),
  string_agg(format('%s %s', sale_price_per_kg, est_amount), ','))
  FROM v2_booking_lines WHERE booking_id = (SELECT id FROM bk);
SELECT t_ok('V74 the booking made before keeps no sale price', sale_price_per_kg IS NULL AND est_amount = 35 * 306)
  FROM v2_booking_lines WHERE booking_id = (SELECT id FROM obk);

-- ── The sales order: not below the booking's price ──
SELECT jsonb_build_array(
  jsonb_build_object('tier', 'TIER1_CUT', 'option_id', (SELECT id FROM fish_cut_options WHERE company_id = :NSL AND tier = 'TIER1_CUT' AND is_active AND NOT requires_detail ORDER BY id LIMIT 1)),
  jsonb_build_object('tier', 'PACKING',   'option_id', (SELECT id FROM fish_cut_options WHERE company_id = :NSL AND tier = 'PACKING'   AND is_active AND NOT requires_detail ORDER BY id LIMIT 1))) AS opts \gset
SELECT id AS bl, pcs AS n FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk) ORDER BY pcs DESC LIMIT 1 \gset
SELECT jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', :n)) AS plann \gset
SELECT id AS so FROM fn2_create_so((SELECT id FROM bk)) \gset
SELECT t_err('V74 an order below the booking''s price', format('SELECT fn2_set_so_line_priced(%L, %L, %s, %L, %L, 319.99)', :'so', :'bl', :n, :'opts', :'plann'), 'E_SALE_PRICE_INVALID');
SELECT id AS ln FROM fn2_set_so_line_priced(:'so', :'bl', :n, :'opts', :'plann', 320) \gset
SELECT t_ok('V74 the booking''s price itself is allowed, and shown as the floor',
  sale_price_per_kg = 320 AND min_sale_price_per_kg = 320 AND base_price_per_kg = 306) FROM v2_so_lines WHERE so_line_id = :'ln';
SELECT fn2_set_sale_price(:'ln', 330);
SELECT fn2_confirm_so(:'so');
SELECT fn2_set_sale_price(:'ln', 325);
SELECT t_ok('V74 it may come down again, to the booking''s price', sale_price_per_kg = 325) FROM fish_so_lines WHERE id = :'ln';
SELECT t_err('V74 but not below it after confirmation', format('SELECT fn2_set_sale_price(%L, 319)', :'ln'), 'E_SALE_PRICE_INVALID');

-- ── A booking made before v74: the purchase price is the floor ──
SELECT id AS obl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM obk) \gset
SELECT id AS oso FROM fn2_create_so((SELECT id FROM obk)) \gset
SELECT fn2_set_so_line(:'oso', :'obl', 1, :'opts', :'plan1');
SELECT t_err('V74 no sale price, no confirmation', format('SELECT fn2_confirm_so(%L)', :'oso'), 'E_SALE_PRICE_INVALID');
SELECT t_err('V74 an old booking: below the purchase price', format('SELECT fn2_set_so_line_priced(%L, %L, 1, %L, %L, 305)', :'oso', :'obl', :'opts', :'plan1'), 'E_SALE_PRICE_INVALID');
SELECT id AS oln FROM fn2_set_so_line_priced(:'oso', :'obl', 1, :'opts', :'plan1', 306) \gset
SELECT fn2_confirm_so(:'oso');
SELECT t_ok('V74 an old booking sells at the purchase price', sale_price_per_kg = 306 AND price_per_kg IS NOT NULL) FROM fish_so_lines WHERE id = :'oln';
RESET ROLE;
