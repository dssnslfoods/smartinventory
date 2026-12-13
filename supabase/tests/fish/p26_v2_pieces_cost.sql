-- v66 tests (SmartFishFlow v2, R10): lots bought by the piece at a price per
-- piece per weight class, receiving in pieces only, cost per piece, the
-- ledger's estimated kg, and the dashboard at cost per piece. Run through
-- run.sh after p25 (NSL on flow v2, BK-1 with its sites, the R5 options; the
-- snapper classes 1–2 กก. (middle 1.5) and 2–4 กก. (middle 3)).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v66.sql
\ir ../../migration_v66.sql
RESET client_min_messages;

SELECT t_ok('V66 the v57 lot RPCs are gone and the new ones are for signed-in users only',
  to_regprocedure('public.fn2_create_lot(date,uuid,text,integer,numeric,numeric,numeric,text,jsonb)') IS NULL
  AND to_regprocedure('public.fn2_update_lot(uuid,date,text,integer,numeric,numeric,numeric,text,jsonb)') IS NULL
  AND has_function_privilege('authenticated', 'public.fn2_create_lot(date,uuid,text,numeric,text,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_create_lot(date,uuid,text,numeric,text,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_update_lot(uuid,date,text,numeric,text,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_pool_summary()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.rpt2_pool_summary()', 'EXECUTE'));
SELECT t_ok('V66 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_set_lot_cost(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_groups_pcs(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_class_mid_kg(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_price_round_cost()', 'EXECUTE'));
SELECT t_ok('V66 every new or replaced function pins its search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
    WHERE p.proname IN ('fn2_create_lot', 'fn2_update_lot', 'fn2_set_lot_groups', 'fn2_receive_lot',
                        'fn2_apply_lot_groups', 'fn2_set_lot_cost', 'fn2_groups_pcs', 'fn2_class_mid_kg',
                        'fn2_issue', 'fn2_update_weight', 'fn_trg_price_round_cost',
                        'rpt2_pool_summary', 'rpt2_margin')));

SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS c24 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–4 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ลัง' \gset
SELECT (current_date + 1)::TEXT AS d1 \gset

SET ROLE authenticated;
SELECT t_as('purchase');

-- ── Create: pieces and baht per piece per group ──
SELECT t_err('V66 a lot needs its groups',
  format('SELECT fn2_create_lot(current_date, %L, NULL, 0, NULL, NULL)', :SNAPPER), 'E_QTY_INVALID');
SELECT t_err('V66 a group needs its price per piece',
  format('SELECT fn2_create_lot(current_date, %L, NULL, 0, NULL, %L)', :SNAPPER,
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 5))), 'E_QTY_INVALID');
SELECT t_err('V66 a price per piece is not negative',
  format('SELECT fn2_create_lot(current_date, %L, NULL, 0, NULL, %L)', :SNAPPER,
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 5, 'price_per_pcs', -1))), 'E_QTY_INVALID');
SELECT t_err('V66 pieces are whole',
  format('SELECT fn2_create_lot(current_date, %L, NULL, 0, NULL, %L)', :SNAPPER,
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 2.5, 'price_per_pcs', 1))), 'E_QTY_INVALID');
SELECT t_err('V66 other costs are not negative',
  format('SELECT fn2_create_lot(current_date, %L, NULL, -1, NULL, %L)', :SNAPPER,
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 5, 'price_per_pcs', 1))), 'E_QTY_INVALID');

CREATE TEMP TABLE p1 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R10', 280, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'price_per_pcs', 200),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 4,  'price_per_pcs', 500)));
SELECT id AS lot1 FROM p1 \gset
SELECT t_ok('V66 the lot''s pieces and cost come from its groups',
  total_pcs = 14 AND purchase_cost = 4000 AND unit_price = 0 AND other_cost = 4280 AND total_cost = 4280
  AND auctioned_qty_kg = 27, format('%s %s %s %s %s', total_pcs, purchase_cost, other_cost, total_cost, auctioned_qty_kg))
  FROM auction_lots WHERE id = :'lot1';
SELECT t_ok('V66 each group keeps its price and an estimated kg',
  string_agg(w.name || '=' || g.auctioned_pcs || '/' || g.price_per_pcs || '/' || g.auctioned_kg, ',' ORDER BY w.name)
    = '1–2 กก.=10/200.00/15.000,2–4 กก.=4/500.00/12.000',
  string_agg(w.name || '=' || g.auctioned_pcs || '/' || g.price_per_pcs || '/' || g.auctioned_kg, ',' ORDER BY w.name))
  FROM fish_lot_groups g JOIN fish_weight_classes w ON w.id = g.weight_class_id WHERE g.lot_id = :'lot1';

-- ── Edit: header and groups; set_lot_groups keeps the other costs ──
SELECT fn2_update_lot(:'lot1', current_date, 'R10 แก้', 300, 'โน้ต',
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 8, 'price_per_pcs', 250),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 4, 'price_per_pcs', 500)));
SELECT t_ok('V66 editing the lot recomputes its cost',
  total_pcs = 12 AND purchase_cost = 4000 AND total_cost = 4300 AND source_name = 'R10 แก้')
  FROM auction_lots WHERE id = :'lot1';
SELECT fn2_set_lot_groups(:'lot1',
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'price_per_pcs', 200),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 4,  'price_per_pcs', 500)));
SELECT t_ok('V66 setting the groups keeps the other costs',
  total_pcs = 14 AND purchase_cost = 4000 AND total_cost = 4300, format('%s %s %s', total_pcs, purchase_cost, total_cost))
  FROM auction_lots WHERE id = :'lot1';
SELECT fn2_update_lot(:'lot1', current_date, 'R10', 280, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'price_per_pcs', 200),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 4,  'price_per_pcs', 500)));

SELECT t_as('sales');
SELECT t_ok('V66 sales cannot read a group''s price or cost',
  NOT EXISTS (SELECT 1 FROM fish_lot_groups WHERE lot_id = :'lot1'));

-- ── Receive: pieces only; cost per piece ──
SELECT t_as('purchase');
SELECT id AS g12 FROM fish_lot_groups WHERE lot_id = :'lot1' AND weight_class_id = :'c12' \gset
SELECT id AS g24 FROM fish_lot_groups WHERE lot_id = :'lot1' AND weight_class_id = :'c24' \gset
SELECT t_err('V66 nothing received is refused',
  format('SELECT fn2_receive_lot(%L, %L)', :'lot1',
    jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 0),
                      jsonb_build_object('lot_group_id', :'g24', 'pcs', 0))), 'E_QTY_INVALID');
SELECT fn2_receive_lot(:'lot1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 8),
                    jsonb_build_object('lot_group_id', :'g24', 'pcs', 4)));
SELECT t_ok('V66 cost per piece: own purchase over pieces received + other costs spread evenly',
  string_agg(g.received_pcs || '/' || g.received_kg || '/' || g.cost_per_pcs, ',' ORDER BY g.auctioned_pcs DESC)
    = '8/12.000/273.3333,4/12.000/523.3333',
  string_agg(g.received_pcs || '/' || g.received_kg || '/' || g.cost_per_pcs, ',' ORDER BY g.auctioned_pcs DESC))
  FROM fish_lot_groups g WHERE g.lot_id = :'lot1';
SELECT t_ok('V66 the pieces received carry the whole cost',
  abs((SELECT SUM(received_pcs * cost_per_pcs) FROM fish_lot_groups WHERE lot_id = :'lot1') - 4280) < 0.01);
SELECT t_ok('V66 the lot is in the pool with the estimated kg',
  status = 'IN_POOL' AND received_qty_kg = 24 AND cost_per_kg = 178.3333, format('%s %s %s', status, received_qty_kg, cost_per_kg))
  FROM auction_lots WHERE id = :'lot1';
SELECT t_ok('V66 the pool counts pieces per group',
  string_agg(on_hand_pcs || '/' || on_hand_kg, ',' ORDER BY weight_class) = '8/12.000,4/12.000')
  FROM v2_pool_balance WHERE lot_id = :'lot1';

-- A group that arrived empty passes its purchase to the pieces that did.
CREATE TEMP TABLE p2 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R10 ว่าง', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 5, 'price_per_pcs', 100),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 2, 'price_per_pcs', 400)));
SELECT id AS lot2 FROM p2 \gset
SELECT fn2_receive_lot(:'lot2', (SELECT jsonb_agg(jsonb_build_object('lot_group_id', g.id,
  'pcs', CASE WHEN g.weight_class_id = :'c12' THEN 5 ELSE 0 END)) FROM fish_lot_groups g WHERE g.lot_id = :'lot2'));
SELECT t_ok('V66 an empty group''s purchase is spread over the pieces received',
  string_agg(COALESCE(g.cost_per_pcs::TEXT, '-'), ',' ORDER BY g.auctioned_pcs DESC) = '260.0000,-',
  string_agg(COALESCE(g.cost_per_pcs::TEXT, '-'), ',' ORDER BY g.auctioned_pcs DESC))
  FROM fish_lot_groups g WHERE g.lot_id = :'lot2';

-- ── Price round: the group's cost per piece and estimated cost/kg ──
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g12', 300, NULL);
SELECT t_ok('V66 the round snapshots the group''s cost',
  cost_per_pcs_snapshot = 273.3333 AND cost_per_kg_snapshot = 182.2222,
  format('%s %s', cost_per_pcs_snapshot, cost_per_kg_snapshot))
  FROM fish_price_rounds WHERE lot_group_id = :'g12' AND status = 'APPROVED';

-- ── Sell 3 pieces; production weighs them ──
SELECT t_as('sales');
CREATE TEMP TABLE bk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 3, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)))), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk) \gset
CREATE TEMP TABLE so AS SELECT * FROM fn2_create_so((SELECT id FROM bk));
SELECT id AS so FROM so \gset
SELECT fn2_set_so_line(:'so', :'bl', 3,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)));
SELECT fn2_confirm_so(:'so');
SELECT p.id AS po FROM fish_production_orders p WHERE p.so_id = :'so' \gset

SELECT t_as('executive');
SELECT COALESCE(SUM(pcs), 0) AS m_pcs, COALESCE(SUM(issued_kg), 0) AS m_kg, COALESCE(SUM(cost_amount), 0) AS m_cost
  FROM rpt2_margin(NULL, NULL, 'species') \gset
SELECT t_as('production');
SELECT fn2_weigh(:'po', 1.4);
SELECT fn2_weigh(:'po', 1.7);
SELECT fn2_weigh(:'po', 1.9);
SELECT fn2_issue(:'po');
SELECT t_ok('V66 issued pieces leave with their share of the estimated kg',
  qty_pcs = -3 AND qty_kg = -4.5, format('%s %s', qty_pcs, qty_kg))
  FROM pool_ledger WHERE lot_group_id = :'g12' AND movement = 'CONSUME';
SELECT t_ok('V66 the pool keeps the rest',
  on_hand_pcs = 5 AND on_hand_kg = 7.5) FROM v2_pool_balance WHERE lot_group_id = :'g12';

SELECT t_as('admin');
SELECT id AS w1 FROM fish_piece_weights WHERE po_id = :'po' AND weight_kg = 1.4 \gset
SELECT fn2_update_weight(:'w1', 2.0);
SELECT t_ok('V66 a corrected weight moves no stock',
  (SELECT count(*) FROM pool_ledger WHERE lot_group_id = :'g12') = 2
  AND (SELECT weight_kg FROM fish_piece_weights WHERE id = :'w1') = 2.0);

-- ── Dashboard at cost per piece ──
SELECT t_as('executive');
SELECT t_ok('V66 margin cost = issued pieces × cost per piece; sales on the weighed kg',
  SUM(pcs) - :m_pcs = 3 AND SUM(issued_kg) - :m_kg = 5.6 AND SUM(cost_amount) - :m_cost = 820.00,
  format('%s %s %s', SUM(pcs) - :m_pcs, SUM(issued_kg) - :m_kg, SUM(cost_amount) - :m_cost))
  FROM rpt2_margin(NULL, NULL, 'species');
SELECT t_ok('V66 stock value = pieces on hand × cost per piece',
  string_agg(on_hand_pcs || '/' || cost_per_pcs || '/' || stock_value, ',' ORDER BY weight_class)
    = '5/273.3333/1366.67,4/523.3333/2093.33',
  string_agg(on_hand_pcs || '/' || cost_per_pcs || '/' || stock_value, ',' ORDER BY weight_class))
  FROM rpt2_pool_summary() WHERE lot_id = :'lot1';

SELECT t_as('sales');
SELECT t_err('V66 sales cannot read the stock value', 'SELECT * FROM rpt2_pool_summary()', 'E_FORBIDDEN');

-- The last pieces take whatever kg the group still holds.
SELECT t_as('purchase');
CREATE TEMP TABLE p3 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R10 หมด', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 3, 'price_per_pcs', 100)));
SELECT id AS g3 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM p3) \gset
SELECT fn2_receive_lot((SELECT id FROM p3), jsonb_build_array(jsonb_build_object('lot_group_id', :'g3', 'pcs', 3)));
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g3', 300, NULL);
SELECT t_as('sales');
CREATE TEMP TABLE bk3 AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g3', 'pcs', 3, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)))), NULL);
SELECT id AS bl3 FROM fish_booking_lines WHERE booking_id = (SELECT id FROM bk3) \gset
CREATE TEMP TABLE so3 AS SELECT * FROM fn2_create_so((SELECT id FROM bk3));
SELECT id AS so3 FROM so3 \gset
SELECT fn2_set_so_line(:'so3', :'bl3', 3,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 3)));
SELECT fn2_confirm_so(:'so3');
SELECT p.id AS po3 FROM fish_production_orders p WHERE p.so_id = :'so3' \gset
SELECT t_as('production');
SELECT fn2_weigh(:'po3', 2.2);
SELECT fn2_issue(:'po3');
SELECT fn2_weigh(:'po3', 2.2);
SELECT fn2_weigh(:'po3', 2.2);
SELECT fn2_issue(:'po3');
SELECT t_ok('V66 the last pieces empty the group''s kg, however much they weighed',
  on_hand_pcs = 0 AND on_hand_kg = 0, format('%s %s', on_hand_pcs, on_hand_kg))
  FROM v2_pool_balance WHERE lot_group_id = :'g3';
RESET ROLE;
