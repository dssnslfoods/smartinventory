-- v57 tests (SmartFishFlow v2, R2): lots split into weight-class groups,
-- receiving pieces and kg per group, and the pool counted in pieces.
-- Run through run.sh after p16 (which leaves SNAPPER with the active classes
-- 1–2 กก. and 2–4 กก., and the inactive 2–3 กก.).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v57.sql
\ir ../../migration_v57.sql
RESET client_min_messages;

SELECT t_ok('V57 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_lot_groups', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_pool_balance', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_create_lot(date,uuid,text,integer,numeric,numeric,numeric,text,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_receive_lot(uuid,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_pool_balance_rows()', 'EXECUTE'));
SELECT t_ok('V57 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_require_v2(app_role[])', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_lock_lot(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_apply_lot_groups(auction_lots,jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_pool_ledger_v2()', 'EXECUTE'));
SELECT t_ok('V57 clients cannot write groups directly',
  NOT has_table_privilege('authenticated', 'public.fish_lot_groups', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_lot_groups', 'UPDATE'));

-- Fixture as postgres: a second species with a class, for the wrong-species test.
INSERT INTO fish_species (id, company_id, code, name_th)
VALUES ('20000000-0000-0000-0000-000000000009', :NSL, 'V57GROUPER', 'ปลาเก๋า v57');
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg)
VALUES (:NSL, '20000000-0000-0000-0000-000000000009', 'เก๋า 1–3', 1, 3);
SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS c24 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–4 กก.' \gset
SELECT id AS c23 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–3 กก.' \gset
SELECT id AS cgr FROM fish_weight_classes WHERE name = 'เก๋า 1–3' \gset
SELECT id AS v1lot FROM auction_lots WHERE source_name = 'มหาชัย' \gset

SET ROLE authenticated;

-- ── Flow gate ──
SELECT t_as('purchase');
SELECT t_err('V57 a v1 company cannot create a v2 lot',
  format('SELECT fn2_create_lot(current_date, %L, %L, 10, 15, 100)', :SNAPPER, 'x'), 'E_FLOW_VERSION');
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');
SELECT t_as('sales');
SELECT t_err('V57 sales cannot create lots',
  format('SELECT fn2_create_lot(current_date, %L, %L, 10, 15, 100)', :SNAPPER, 'x'), 'E_FORBIDDEN');
SELECT t_as('purchase2');
SELECT t_err('V57 the other tenant is still v1',
  $$SELECT fn2_create_lot(current_date, '20000000-0000-0000-0000-000000000002', 'x', 10, 15, 100)$$, 'E_FLOW_VERSION');

-- ── Create with groups (FR2-1.1, FR2-1.2) ──
SELECT t_as('purchase');
CREATE TEMP TABLE l1 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'ท่าฉลอม', 30, 45, 100, 500, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 20, 'kg', 25),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 10, 'kg', 20)));
SELECT t_ok('V57 a v2 lot is AUCTIONED with its pieces and cost',
  status = 'AUCTIONED' AND total_pcs = 30 AND auctioned_qty_kg = 45 AND total_cost = 5000 AND lot_no LIKE 'LOT-%')
  FROM l1;
SELECT t_ok('V57 the lot has its two groups',
  count(*) = 2 AND sum(auctioned_pcs) = 30) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l1);

SELECT t_err('V57 group pieces must add up to the lot',
  format('SELECT fn2_create_lot(current_date, %L, %L, 30, 45, 100, 0, NULL, %L)', :SNAPPER, 'x',
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 20, 'kg', 25))), 'E_QTY_INVALID');
SELECT t_err('V57 a weight class appears once per lot',
  format('SELECT fn2_create_lot(current_date, %L, %L, 30, 45, 100, 0, NULL, %L)', :SNAPPER, 'x',
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 20, 'kg', 25),
                      jsonb_build_object('weight_class_id', :'c12', 'pcs', 10, 'kg', 20))), 'E_QTY_INVALID');
SELECT t_err('V57 a class of another species is refused',
  format('SELECT fn2_create_lot(current_date, %L, %L, 10, 15, 100, 0, NULL, %L)', :SNAPPER, 'x',
    jsonb_build_array(jsonb_build_object('weight_class_id', :'cgr', 'pcs', 10, 'kg', 15))), 'E_NOT_FOUND');
SELECT t_err('V57 an inactive class is refused',
  format('SELECT fn2_create_lot(current_date, %L, %L, 10, 15, 100, 0, NULL, %L)', :SNAPPER, 'x',
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c23', 'pcs', 10, 'kg', 15))), 'E_NOT_FOUND');
SELECT t_err('V57 pieces are whole',
  format('SELECT fn2_create_lot(current_date, %L, %L, 10, 15, 100, 0, NULL, %L)', :SNAPPER, 'x',
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 9.5, 'kg', 15),
                      jsonb_build_object('weight_class_id', :'c24', 'pcs', 0.5, 'kg', 1))), 'E_QTY_INVALID');
SELECT t_err('V57 total pieces must be positive',
  format('SELECT fn2_create_lot(current_date, %L, %L, 0, 15, 100)', :SNAPPER, 'x'), 'E_QTY_INVALID');
SELECT t_ok('V57 refused creates left nothing behind',
  (SELECT count(*) FROM auction_lots WHERE source_name = 'x') = 0);

-- ── Groups set later; header edits (FR2-1.2) ──
CREATE TEMP TABLE l2 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'สมุทรสาคร', 12, 20, 90);
SELECT t_err('V57 a lot with no groups cannot be received',
  format('SELECT fn2_receive_lot(%L, %L)', (SELECT id FROM l2), '[]'), 'E_QTY_INVALID');
SELECT fn2_set_lot_groups((SELECT id FROM l2),
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 12, 'kg', 20)));
SELECT t_err('V57 changing the total alone must still match the groups',
  format('SELECT fn2_update_lot(%L, current_date, %L, 14, 20, 90, 0, NULL)', (SELECT id FROM l2), 'x'), 'E_QTY_INVALID');
SELECT fn2_update_lot((SELECT id FROM l2), current_date, 'สมุทรสาคร', 14, 22, 90, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 8, 'kg', 10),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 6, 'kg', 12)));
SELECT t_ok('V57 a header edit with new groups replaces them',
  (SELECT total_pcs = 14 AND auctioned_qty_kg = 22 FROM auction_lots WHERE id = (SELECT id FROM l2))
  AND (SELECT string_agg(auctioned_pcs::text, ',' ORDER BY auctioned_pcs) = '6,8' FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l2)));
SELECT fn2_set_lot_groups((SELECT id FROM l2),
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c24', 'pcs', 14, 'kg', 22)));
SELECT t_ok('V57 setting groups drops the classes no longer listed',
  string_agg(auctioned_pcs::text, ',') = '14') FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l2);

-- ── Receive (FR2-1.3, FR2-1.4) ──
SELECT id AS g12 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l1) AND weight_class_id = :'c12' \gset
SELECT id AS g24 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l1) AND weight_class_id = :'c24' \gset
SELECT t_err('V57 every group must be received',
  format('SELECT fn2_receive_lot(%L, %L)', (SELECT id FROM l1),
    jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 19, 'kg', 24))), 'E_QTY_INVALID');
SELECT t_err('V57 pieces without kg are refused',
  format('SELECT fn2_receive_lot(%L, %L)', (SELECT id FROM l1),
    jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 0, 'kg', 1),
                      jsonb_build_object('lot_group_id', :'g24', 'pcs', 10, 'kg', 20))), 'E_QTY_INVALID');
SELECT t_err('V57 a group of another lot is refused',
  format('SELECT fn2_receive_lot(%L, %L)', (SELECT id FROM l2),
    jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 14, 'kg', 22))), 'E_QTY_INVALID');
SELECT t_as('production');
SELECT t_err('V57 production cannot receive',
  format('SELECT fn2_receive_lot(%L, %L)', (SELECT id FROM l1), '[]'), 'E_FORBIDDEN');
SELECT t_as('purchase');
SELECT fn2_receive_lot((SELECT id FROM l1),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 19, 'kg', 24),
                    jsonb_build_object('lot_group_id', :'g24', 'pcs', 10, 'kg', 20.5)));
SELECT t_ok('V57 received: IN_POOL, kg summed, one cost per kg (BR2-02)',
  status = 'IN_POOL' AND received_qty_kg = 44.5 AND cost_per_kg = round(5000 / 44.5, 4), cost_per_kg::text)
  FROM auction_lots WHERE id = (SELECT id FROM l1);
SELECT t_ok('V57 one RECEIVE row per group, with pieces',
  count(*) = 2 AND sum(qty_pcs) = 29 AND sum(qty_kg) = 44.5 AND bool_and(movement = 'RECEIVE'))
  FROM pool_ledger WHERE lot_id = (SELECT id FROM l1);
SELECT t_ok('V57 the groups keep what arrived',
  string_agg(received_pcs || '/' || received_kg, ',' ORDER BY received_pcs) = '10/20.500,19/24.000',
  string_agg(received_pcs || '/' || received_kg, ',' ORDER BY received_pcs))
  FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l1);
SELECT t_err('V57 receiving twice is refused',
  format('SELECT fn2_receive_lot(%L, %L)', (SELECT id FROM l1), '[]'), 'E_ALREADY_PROCESSED');
SELECT t_err('V57 groups are fixed once received',
  format('SELECT fn2_set_lot_groups(%L, %L)', (SELECT id FROM l1),
    jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 30, 'kg', 45))), 'E_INVALID_STATE');
SELECT t_err('V57 a lot in the pool cannot be cancelled',
  format('SELECT fn2_cancel_lot(%L, %L)', (SELECT id FROM l1), 'x'), 'E_INVALID_STATE');

-- A group that arrives empty books nothing.
SELECT id AS g2 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l2) \gset
CREATE TEMP TABLE l3 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'ว่าง', 5, 8, 90, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 3, 'kg', 4),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 2, 'kg', 4)));
SELECT fn2_receive_lot((SELECT id FROM l3),
  (SELECT jsonb_agg(jsonb_build_object('lot_group_id', g.id, 'pcs', CASE WHEN g.weight_class_id = :'c12' THEN 3 ELSE 0 END,
                                        'kg', CASE WHEN g.weight_class_id = :'c12' THEN 4.2 ELSE 0 END))
     FROM fish_lot_groups g WHERE g.lot_id = (SELECT id FROM l3)));
SELECT t_ok('V57 an empty group gets no ledger row',
  count(*) = 1 AND sum(qty_pcs) = 3) FROM pool_ledger WHERE lot_id = (SELECT id FROM l3);

-- ── Cancel ──
SELECT t_err('V57 a cancel needs a reason',
  format('SELECT fn2_cancel_lot(%L, %L)', (SELECT id FROM l2), ' '), 'E_INVALID_STATE');
SELECT fn2_cancel_lot((SELECT id FROM l2), 'ประมูลไม่ได้');
SELECT t_ok('V57 an AUCTIONED lot is cancelled with its groups kept',
  (SELECT status = 'CANCELLED' FROM auction_lots WHERE id = (SELECT id FROM l2))
  AND EXISTS (SELECT 1 FROM fish_lot_groups WHERE lot_id = (SELECT id FROM l2)));

-- ── v1 and v2 stay apart ──
SELECT t_err('V57 a v2 RPC refuses a v1 lot',
  format('SELECT fn2_cancel_lot(%L, %L)', :'v1lot', 'x'), 'E_FLOW_VERSION');
CREATE TEMP TABLE l4 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'v1 rpc', 4, 6, 90, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 4, 'kg', 6)));
SELECT t_err('V57 the v1 receive cannot book a v2 lot',
  format('SELECT fn_receive_lot(%L, 6)', (SELECT id FROM l4)), 'E_FLOW_VERSION');
SELECT t_ok('V57 and the v2 lot is untouched',
  status = 'AUCTIONED' AND received_qty_kg IS NULL) FROM auction_lots WHERE id = (SELECT id FROM l4);
SELECT t_err('V57 the v1 update cannot move a v2 lot to another species',
  format('SELECT fn_update_lot(%L, current_date, %L, %L, 6, 90, 0, NULL)', (SELECT id FROM l4),
         '20000000-0000-0000-0000-000000000009', 'v1 rpc'), 'E_FLOW_VERSION');
SELECT fn_update_lot((SELECT id FROM l4), current_date, :SNAPPER, 'v1 rpc edited', 6, 90, 0, NULL);
SELECT t_ok('V57 a v1 update that keeps the species leaves the lot v2',
  species_id = :SNAPPER AND total_pcs = 4 AND source_name = 'v1 rpc edited') FROM auction_lots WHERE id = (SELECT id FROM l4);
SELECT t_as('admin');
SELECT t_err('V57 the v1 pool adjustment cannot touch a v2 lot',
  format('SELECT fn_adjust_pool(%L, -1, %L)', (SELECT id FROM l1), 'x'), 'E_FLOW_VERSION');

-- ── Ledger rules, as the table owner ──
RESET ROLE;
SELECT t_err('V57 a group row needs its pieces',
  format('INSERT INTO pool_ledger (company_id, lot_id, lot_group_id, movement, qty_kg) VALUES (%L, %L, %L, %L, 1)',
         :NSL, (SELECT id FROM l1), :'g12', 'ADJUST'), 'pool_ledger_pcs_check');
SELECT t_err('V57 a group never goes below zero pieces',
  format('INSERT INTO pool_ledger (company_id, lot_id, lot_group_id, movement, qty_kg, qty_pcs) VALUES (%L, %L, %L, %L, -1, -20)',
         :NSL, (SELECT id FROM l1), :'g12', 'ADJUST'), 'E_INSUFFICIENT_STOCK');
SELECT t_err('V57 a group row must belong to its lot',
  format('INSERT INTO pool_ledger (company_id, lot_id, lot_group_id, movement, qty_kg, qty_pcs) VALUES (%L, %L, %L, %L, 1, 1)',
         :NSL, :'v1lot', :'g12', 'ADJUST'), 'E_INVALID_STATE');
SELECT t_err('V57 a consume takes pieces away',
  format('INSERT INTO pool_ledger (company_id, lot_id, lot_group_id, movement, qty_kg, qty_pcs) VALUES (%L, %L, %L, %L, -1, 1)',
         :NSL, (SELECT id FROM l1), :'g12', 'CONSUME'), 'pool_ledger_pcs_check');
SELECT t_err('V57 a weight class used in a lot cannot be deleted',
  format('DELETE FROM fish_weight_classes WHERE id = %L', :'c12'), 'fish_lot_groups_weight_class_id_fkey');
SET ROLE authenticated;

-- ── v2_pool_balance (FR2-1.5) ──
SELECT t_as('purchase');
SELECT t_ok('V57 the pool shows pieces and kg per group',
  string_agg(weight_class || '=' || on_hand_pcs || '/' || available_pcs || '/' || on_hand_kg || '/' || avg_kg, ',' ORDER BY min_kg)
    = '1–2 กก.=19/19/24.000/1.263,2–4 กก.=10/10/20.500/2.050',
  string_agg(weight_class || '=' || on_hand_pcs || '/' || available_pcs || '/' || on_hand_kg || '/' || avg_kg, ',' ORDER BY min_kg))
  FROM v2_pool_balance WHERE lot_id = (SELECT id FROM l1);
SELECT t_ok('V57 the pool has no cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'v2_pool_balance' AND column_name LIKE '%cost%'));
SELECT t_ok('V57 only received lots are in the pool',
  NOT EXISTS (SELECT 1 FROM v2_pool_balance WHERE lot_id IN ((SELECT id FROM l2), (SELECT id FROM l4))));
SELECT t_as('production');
SELECT t_ok('V57 production reads the pool but not the groups or the lots',
  (SELECT count(*) FROM v2_pool_balance WHERE lot_id = (SELECT id FROM l1)) = 2
  AND NOT EXISTS (SELECT 1 FROM fish_lot_groups) AND NOT EXISTS (SELECT 1 FROM auction_lots));
SELECT t_as('sales');
SELECT t_ok('V57 sales sees no pool until groups are priced (R3)', NOT EXISTS (SELECT 1 FROM v2_pool_balance));
SELECT t_as('logistics');
SELECT t_ok('V57 logistics sees no pool', NOT EXISTS (SELECT 1 FROM v2_pool_balance));
SELECT t_as('purchase2');
SELECT t_ok('V57 another tenant sees none of it',
  NOT EXISTS (SELECT 1 FROM v2_pool_balance) AND NOT EXISTS (SELECT 1 FROM fish_lot_groups));

-- Back to v1 for whatever runs next.
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
RESET ROLE;
