-- v71 tests (SmartFishFlow v2, R15): lots bought by the kg per weight class,
-- weighed at receipt, cost per kg. Run through run.sh after p32 (production applies v72 before v71); the lots of
-- p26 (received per piece) stand for the v66 lots already in the pool.
\set ON_ERROR_STOP 1
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
-- A v66 lot not yet received when v71 is applied.
SET ROLE authenticated;
SELECT t_as('purchase');
SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS c24 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–4 กก.' \gset
CREATE TEMP TABLE old AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R15 เก่า', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 2, 'price_per_pcs', 100)));
SELECT id AS old FROM old \gset
RESET ROLE;

SET client_min_messages = warning;
\ir ../../migration_v71.sql
\ir ../../migration_v71.sql
RESET client_min_messages;

SELECT t_ok('V71 the replaced functions keep their grants and pin their search_path',
  has_function_privilege('authenticated', 'public.fn2_receive_lot(uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_receive_lot(uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_adjust_pool(uuid,integer,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_pool_summary()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.rpt2_pool_summary()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_apply_lot_groups(public.auction_lots,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_set_lot_cost(uuid,numeric)', 'EXECUTE')
  AND (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
        WHERE p.proname IN ('fn2_apply_lot_groups', 'fn2_set_lot_cost', 'fn2_receive_lot', 'fn2_adjust_pool',
                            'fn_trg_price_round_cost', 'rpt2_pool_summary', 'rpt2_margin')));

SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = '00000000-0000-0000-0000-000000000001' AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = '00000000-0000-0000-0000-000000000001' AND name = 'R5 ลัง' \gset
SELECT (current_date + 1)::TEXT AS d1 \gset

SET ROLE authenticated;
SELECT t_as('purchase');
SELECT t_err('V71 a v66 lot needs a price per kg before it is received',
  format('SELECT fn2_receive_lot(%L, %L)', :'old',
    (SELECT jsonb_agg(jsonb_build_object('lot_group_id', g.id, 'pcs', 2, 'kg', 3)) FROM fish_lot_groups g WHERE g.lot_id = :'old')),
  'E_QTY_INVALID');
SELECT t_err('V71 a price per piece is no longer taken',
  format('SELECT fn2_create_lot(current_date, %L, NULL, 0, NULL, %L)', :SNAPPER,
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 5, 'price_per_pcs', 1))), 'E_QTY_INVALID');

CREATE TEMP TABLE p1 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R15', 250, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'price_per_kg', 100),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 4,  'price_per_kg', 200)));
SELECT id AS lot1 FROM p1 \gset
SELECT t_ok('V71 before receipt the purchase is estimated from the middle of each class',
  purchase_cost = 3900 AND total_cost = 4150 AND auctioned_qty_kg = 27,
  format('%s %s %s', purchase_cost, total_cost, auctioned_qty_kg))
  FROM auction_lots WHERE id = :'lot1';
SELECT id AS g12 FROM fish_lot_groups WHERE lot_id = :'lot1' AND weight_class_id = :'c12' \gset
SELECT id AS g24 FROM fish_lot_groups WHERE lot_id = :'lot1' AND weight_class_id = :'c24' \gset

SELECT t_err('V71 pieces that arrived are weighed',
  format('SELECT fn2_receive_lot(%L, %L)', :'lot1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 8),
                      jsonb_build_object('lot_group_id', :'g24', 'pcs', 4, 'kg', 13))), 'E_QTY_INVALID');
SELECT t_err('V71 no kg without pieces',
  format('SELECT fn2_receive_lot(%L, %L)', :'lot1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 0, 'kg', 1),
                      jsonb_build_object('lot_group_id', :'g24', 'pcs', 4, 'kg', 13))), 'E_QTY_INVALID');
SELECT fn2_receive_lot(:'lot1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 8, 'kg', 12),
                    jsonb_build_object('lot_group_id', :'g24', 'pcs', 4, 'kg', 13)));
SELECT t_ok('V71 the purchase is what was weighed, the other costs spread over every kg',
  status = 'IN_POOL' AND received_qty_kg = 25 AND purchase_cost = 3800 AND total_cost = 4050 AND cost_per_kg = 162,
  format('%s %s %s %s', received_qty_kg, purchase_cost, total_cost, cost_per_kg))
  FROM auction_lots WHERE id = :'lot1';
SELECT t_ok('V71 each group costs its price plus its share per kg',
  string_agg(g.received_kg || '/' || g.cost_per_kg, ',' ORDER BY g.auctioned_pcs DESC) = '12.000/110.0000,13.000/210.0000',
  string_agg(g.received_kg || '/' || g.cost_per_kg, ',' ORDER BY g.auctioned_pcs DESC))
  FROM fish_lot_groups g WHERE g.lot_id = :'lot1';

SELECT t_as('executive');
SELECT fn2_set_group_price(:'g12', 300, NULL);
SELECT t_ok('V71 the price round snapshots cost per kg',
  cost_per_kg_snapshot = 110 AND cost_per_pcs_snapshot IS NULL)
  FROM fish_price_rounds WHERE lot_group_id = :'g12' AND status = 'APPROVED';

SELECT t_as('sales');
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 2, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)))), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk) \gset
CREATE TEMP TABLE so AS SELECT * FROM fn2_create_so((SELECT id FROM bk));
SELECT id AS so FROM so \gset
SELECT fn2_set_so_line(:'so', :'bl', 2,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)));
SELECT fn2_set_sale_price((SELECT id FROM fish_so_lines WHERE so_id = :'so'), 310);
SELECT fn2_confirm_so(:'so');
SELECT p.id AS po FROM fish_production_orders p WHERE p.so_id = :'so' \gset

SELECT t_as('executive');
SELECT COALESCE(SUM(cost_amount), 0) AS m_cost FROM rpt2_margin(NULL, NULL, 'species') \gset
SELECT t_as('production');
SELECT fn2_weigh(:'po', 1.4);
SELECT fn2_weigh(:'po', 1.8);
SELECT fn2_issue(:'po');
SELECT t_as('executive');
SELECT t_ok('V71 the cost of a sale = weighed kg × cost per kg',
  SUM(cost_amount) - :m_cost = 352.00, (SUM(cost_amount) - :m_cost)::TEXT)
  FROM rpt2_margin(NULL, NULL, 'species');
SELECT t_ok('V71 stock value = kg on hand × cost per kg; a per-piece lot keeps its own',
  (SELECT stock_value = 990 AND cost_per_kg = 110 AND cost_per_pcs IS NULL
     FROM rpt2_pool_summary() WHERE lot_group_id = :'g12')
  AND (SELECT bool_and(cost_per_kg IS NULL AND stock_value = round(on_hand_pcs * cost_per_pcs, 2))
         FROM rpt2_pool_summary() WHERE cost_per_pcs IS NOT NULL));

SELECT t_as('admin');
SELECT fn2_adjust_pool(:'g24', -1, 'ปลาตาย');
SELECT fn2_adjust_pool(:'g24', 1, 'นับผิด');
SELECT t_ok('V71 a given-back piece carries the received average kg',
  on_hand_pcs = 4 AND on_hand_kg = 13, format('%s %s', on_hand_pcs, on_hand_kg))
  FROM v2_pool_balance WHERE lot_group_id = :'g24';
RESET ROLE;
