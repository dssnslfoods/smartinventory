-- v73 tests (SmartFishFlow v2, R17): one price per species and size, booked
-- oldest lot first. Run through run.sh after p31 (lots bought by the kg, v71). Works in a weight class of
-- its own (SNAPPER 20–30 กก.).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v73.sql
\ir ../../migration_v73.sql
RESET client_min_messages;

SELECT t_ok('V73 the start-up prices were seeded once per class',
  NOT EXISTS (SELECT 1 FROM fish_species_prices GROUP BY company_id, weight_class_id HAVING count(*) <> 1));
SELECT t_ok('V73 the per-group price RPCs are closed to clients',
  NOT has_function_privilege('authenticated', 'public.fn2_request_price(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_decide_price(uuid,boolean,numeric,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_set_group_price(uuid,numeric,text)', 'EXECUTE'));
SELECT t_ok('V73 anon has no access, helpers are internal, the table is read only',
  NOT has_table_privilege('anon', 'public.fish_species_prices', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.fish_species_prices', 'INSERT')
  AND NOT has_function_privilege('anon', 'public.fn2_set_species_price(uuid,numeric,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_book_species(uuid,jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_booking_plan(uuid[],jsonb,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_apply_species_price(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_split_schedules(jsonb,integer[])', 'EXECUTE'));

INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg)
VALUES (:NSL, :SNAPPER, '20–30 กก.', 20, 30);
SELECT id AS cls FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '20–30 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT (current_date + 1)::TEXT AS d1, (current_date + 2)::TEXT AS d2 \gset

SET ROLE authenticated;

-- ── Two lots of one size, bought at different prices ──
SELECT t_as('purchase');
CREATE TEMP TABLE a AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R17 เก่า', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 3, 'price_per_kg', 40)));
SELECT fn2_receive_lot((SELECT id FROM a), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 3, 'kg', 75)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM a)));
CREATE TEMP TABLE b AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R17 ใหม่', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 5, 'price_per_kg', 80)));
SELECT fn2_receive_lot((SELECT id FROM b), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 5, 'kg', 125)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM b)));
SELECT id AS ga FROM fish_lot_groups WHERE lot_id = (SELECT id FROM a) \gset
SELECT id AS gb FROM fish_lot_groups WHERE lot_id = (SELECT id FROM b) \gset

SELECT t_as('sales');
SELECT t_err('V73 an unpriced size cannot be booked',
  format('SELECT fn2_book_species(%L, %L)', :'k1', jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 1,
    'schedules', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1))))), 'E_NO_APPROVED_PRICE');
SELECT t_err('V73 sales cannot set a price', format('SELECT fn2_set_species_price(%L, 100)', :'cls'), 'E_FORBIDDEN');
SELECT t_as('executive');
SELECT t_err('V73 the executive cannot set a price', format('SELECT fn2_set_species_price(%L, 100)', :'cls'), 'E_FORBIDDEN');

SELECT t_as('purchase');
SELECT t_err('V73 a negative price is refused', format('SELECT fn2_set_species_price(%L, -1)', :'cls'), 'E_QTY_INVALID');
SELECT fn2_set_species_price(:'cls', 300);
SELECT fn2_set_species_price(:'cls', 320, 'ตลาดขึ้น');
SELECT t_ok('V73 every lot of the size has the one current price, whatever it cost',
  count(*) = 2 AND min(approved_price_per_kg) = 320 AND max(approved_price_per_kg) = 320, count(*)::text)
  FROM fish_price_rounds WHERE lot_group_id IN (:'ga', :'gb') AND status = 'APPROVED';
SELECT t_ok('V73 the rounds of the size are kept', count(*) = 2 AND count(*) FILTER (WHERE superseded_at IS NULL) = 1)
  FROM fish_species_prices WHERE weight_class_id = :'cls';

CREATE TEMP TABLE c AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R17 มาทีหลัง', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 2, 'price_per_kg', 120)));
SELECT fn2_receive_lot((SELECT id FROM c), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 2, 'kg', 50)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM c)));
SELECT id AS gc FROM fish_lot_groups WHERE lot_id = (SELECT id FROM c) \gset
SELECT t_ok('V73 a lot received later takes the price at once', approved_price_per_kg = 320)
  FROM fish_price_rounds WHERE lot_group_id = :'gc' AND status = 'APPROVED';
RESET ROLE;
-- v71: the lot is costed per kg before it enters the pool, so the round the
-- receipt trigger opens carries the group's cost.
SELECT t_ok('V73 a price round takes the cost per kg of its lot',
  count(*) = 3 AND bool_and(r.cost_per_kg_snapshot = g.cost_per_kg)
    AND array_agg(r.cost_per_kg_snapshot ORDER BY r.cost_per_kg_snapshot) = ARRAY[40, 80, 120]::numeric[],
  string_agg(r.cost_per_kg_snapshot::text, ',' ORDER BY r.cost_per_kg_snapshot))
  FROM fish_price_rounds r JOIN fish_lot_groups g ON g.id = r.lot_group_id
 WHERE r.lot_group_id IN (:'ga', :'gb', :'gc') AND r.status = 'APPROVED';
-- Make the age order plain: all three were received within this run.
UPDATE auction_lots SET received_at = now() - interval '3 days' WHERE id = (SELECT id FROM a);
UPDATE auction_lots SET received_at = now() - interval '2 days' WHERE id = (SELECT id FROM b);
SET ROLE authenticated;

-- ── Booking: 3 from the oldest lot, 1 from the next; the plan is split ──
SELECT t_as('sales');
SELECT t_err('V73 more than all lots hold is refused',
  format('SELECT fn2_book_species(%L, %L)', :'k1', jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 11,
    'schedules', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 11))))), 'E_INSUFFICIENT_STOCK');
SELECT t_err('V73 the plan adds up to the pieces booked',
  format('SELECT fn2_book_species(%L, %L)', :'k1', jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 4,
    'schedules', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3))))), 'E_QTY_INVALID');
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book_species(:'k1', jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 4,
  'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d2', 'site_id', :'s1', 'pcs', 2),
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)))));
SELECT t_ok('V73 the oldest lot is taken first, then the next',
  array_agg(lot_group_id || ':' || pcs || ':' || price_per_kg ORDER BY pcs DESC) = ARRAY[:'ga' || ':3:320.00', :'gb' || ':1:320.00'],
  string_agg(lot_group_id || ':' || pcs, ', '))
  FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk);
SELECT t_ok('V73 the earliest date goes to the oldest lot',
  string_agg(l.pcs || '/' || s.delivery_date || '=' || s.pcs, ',' ORDER BY l.pcs DESC, s.delivery_date)
    = '3/' || :'d1' || '=2,3/' || :'d2' || '=1,1/' || :'d2' || '=1')
  FROM fish_schedules s JOIN fish_booking_lines l ON l.id = s.booking_line_id
 WHERE l.booking_id = (SELECT id FROM bk);

-- ── A later price leaves the booking as it was ──
SELECT t_as('purchase');
SELECT fn2_set_species_price(:'cls', 350);
SELECT t_ok('V73 booked lines keep their price', bool_and(price_per_kg = 320))
  FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk);

-- ── One plan over both lines ──
SELECT t_as('sales');
SELECT array_agg(id)::text AS ids FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk) \gset
SELECT t_err('V73 giving pieces back needs a reason',
  format('SELECT fn2_set_booking_plan(%L, %L)', :'ids', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2))),
  'E_INVALID_STATE');
SELECT t_err('V73 a plan cannot hold more than the booking has',
  format('SELECT fn2_set_booking_plan(%L, %L)', :'ids', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 5))),
  'E_QTY_INVALID');
SELECT t_as('sales2');
SELECT t_err('V73 another seller cannot re-plan it',
  format('SELECT fn2_set_booking_plan(%L, %L, %L)', :'ids', '[]'::jsonb, 'x'), 'E_FORBIDDEN');
SELECT t_as('sales');
SELECT fn2_set_booking_plan(:'ids', jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)), 'ลูกค้าลด');
SELECT t_ok('V73 the newest lot gives back first',
  string_agg(pcs || '-' || released_pcs, ',' ORDER BY pcs DESC) = '3-1,1-1', string_agg(pcs || '-' || released_pcs, ','))
  FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk);
SELECT fn2_set_booking_plan(:'ids', '[]'::jsonb, 'ยกเลิก');
SELECT t_ok('V73 giving everything back cancels the booking', status = 'CANCELLED')
  FROM fish_bookings WHERE id = (SELECT id FROM bk);
RESET ROLE;
