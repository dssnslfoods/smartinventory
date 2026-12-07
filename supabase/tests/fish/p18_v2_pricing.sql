-- v58 tests (SmartFishFlow v2, R3): price rounds per weight-class group.
-- Run through run.sh after p17 (which leaves SNAPPER with the active classes
-- 1–2 กก. and 2–4 กก., and NSL back on flow v1).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v58.sql
\ir ../../migration_v58.sql
RESET client_min_messages;

SELECT t_ok('V58 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_price_rounds', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_sellable_groups', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.v2_group_current_price', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_request_price(uuid,numeric)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_decide_price(uuid,boolean,numeric,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_set_group_price(uuid,numeric,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_sellable_groups_rows()', 'EXECUTE'));
SELECT t_ok('V58 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_lock_priced_group(uuid,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_next_round(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_notify_new_price(uuid,text,numeric,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_price_round_broadcast()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_price_requests_v2_guard()', 'EXECUTE'));
SELECT t_ok('V58 clients cannot write rounds directly',
  NOT has_table_privilege('authenticated', 'public.fish_price_rounds', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_price_rounds', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fish_price_rounds', 'DELETE'));
SELECT t_ok('V58 the views run as the caller',
  (SELECT bool_and(c.reloptions @> ARRAY['security_invoker=on']) FROM pg_class c
    WHERE c.relname IN ('v2_sellable_groups', 'v2_group_current_price')));

SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
SELECT id AS c24 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '2–4 กก.' \gset
DELETE FROM notifications;

SET ROLE authenticated;

-- ── Fixture: one lot in the pool, one empty group, one lot still AUCTIONED ──
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');
SELECT t_as('purchase');
CREATE TEMP TABLE pl AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R3', 20, 100, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 12, 'kg', 40),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 8, 'kg', 60)));
SELECT id AS gs FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pl) AND weight_class_id = :'c12' \gset
SELECT id AS gl FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pl) AND weight_class_id = :'c24' \gset
SELECT fn2_receive_lot((SELECT id FROM pl),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'gs', 'pcs', 12, 'kg', 40),
                    jsonb_build_object('lot_group_id', :'gl', 'pcs', 8, 'kg', 60)));
CREATE TEMP TABLE pe AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R3 empty', 5, 10, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 3, 'kg', 5),
                    jsonb_build_object('weight_class_id', :'c24', 'pcs', 2, 'kg', 5)));
SELECT id AS ge FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pe) AND weight_class_id = :'c24' \gset
SELECT fn2_receive_lot((SELECT id FROM pe),
  (SELECT jsonb_agg(jsonb_build_object('lot_group_id', g.id, 'pcs', CASE WHEN g.id = :'ge' THEN 0 ELSE 3 END,
                                        'kg', CASE WHEN g.id = :'ge' THEN 0 ELSE 5 END))
     FROM fish_lot_groups g WHERE g.lot_id = (SELECT id FROM pe)));
CREATE TEMP TABLE pa AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R3 auctioned', 4, 6, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 4, 'kg', 6)));
SELECT id AS ga FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pa) \gset

-- ── Request (FR2-2.2) ──
SELECT t_as('purchase2');
SELECT t_err('V58 a v1 company cannot ask for a v2 price',
  format('SELECT fn2_request_price(%L, 100)', :'gs'), 'E_FLOW_VERSION');
SELECT set_config('t.gs', :'gs', false);
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['ho_sales','sales','production','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V58 ' || r || ' cannot ask for a price',
      format('SELECT fn2_request_price(%L, 100)', current_setting('t.gs')), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('purchase');
SELECT t_err('V58 a group of a lot not yet received cannot be priced',
  format('SELECT fn2_request_price(%L, 100)', :'ga'), 'E_INVALID_STATE');
SELECT t_err('V58 a group that arrived empty cannot be priced',
  format('SELECT fn2_request_price(%L, 100)', :'ge'), 'E_INVALID_STATE');
SELECT t_err('V58 the price may not be negative',
  format('SELECT fn2_request_price(%L, -1)', :'gl'), 'E_QTY_INVALID');
SELECT t_err('V58 an unknown group is not found',
  format('SELECT fn2_request_price(%L, 100)', gen_random_uuid()), 'E_NOT_FOUND');
CREATE TEMP TABLE r1 AS SELECT * FROM fn2_request_price(:'gl', 210);
SELECT t_ok('V58 a request is PENDING with the proposal and the lot cost',
  status = 'PENDING' AND source = 'REQUEST' AND requested_price_per_kg = 210 AND round_no IS NULL
  AND cost_per_kg_snapshot = (SELECT cost_per_kg FROM auction_lots WHERE id = (SELECT id FROM pl)))
  FROM r1;
SELECT t_err('V58 one open request per group',
  format('SELECT fn2_request_price(%L, 220)', :'gl'), 'E_DUPLICATE_OPEN_REQUEST');
CREATE TEMP TABLE r1s AS SELECT * FROM fn2_request_price(:'gs', 150);
SELECT t_ok('V58 another group of the same lot has its own request', status = 'PENDING') FROM r1s;
RESET ROLE;
SELECT t_ok('V58 a request notifies ho_sales and executive (5.8)',
  (SELECT count(*) = 4 AND bool_and(title = 'มีคำขอราคาใหม่') AND bool_and(body LIKE 'ล็อต LOT-% กลุ่ม %')
     FROM notifications
    WHERE user_id IN ('10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000006')));
DELETE FROM notifications;
SET ROLE authenticated;

-- ── Decide (FR2-2.3) ──
SELECT t_as('purchase');
SELECT t_err('V58 purchase cannot decide',
  format('SELECT fn2_decide_price(%L, true, 200, NULL)', (SELECT id FROM r1)), 'E_FORBIDDEN');
SELECT t_as('sales');
SELECT t_err('V58 sales cannot decide',
  format('SELECT fn2_decide_price(%L, true, 200, NULL)', (SELECT id FROM r1)), 'E_FORBIDDEN');
SELECT t_ok('V58 sales reads no round and nothing sellable yet',
  NOT EXISTS (SELECT 1 FROM fish_price_rounds) AND NOT EXISTS (SELECT 1 FROM v2_sellable_groups));
SELECT t_as('ho_sales');
SELECT t_err('V58 a rejection needs a reason',
  format('SELECT fn2_decide_price(%L, false, NULL, %L)', (SELECT id FROM r1s), ' '), 'E_INVALID_STATE');
SELECT t_err('V58 an approval needs a price',
  format('SELECT fn2_decide_price(%L, true, NULL, NULL)', (SELECT id FROM r1s)), 'E_QTY_INVALID');
SELECT fn2_decide_price((SELECT id FROM r1s), false, NULL, 'แพงไป');
SELECT t_ok('V58 a rejected request has no round',
  status = 'REJECTED' AND round_no IS NULL AND reject_reason = 'แพงไป')
  FROM fish_price_rounds WHERE id = (SELECT id FROM r1s);
SELECT t_err('V58 a decided request cannot be decided again',
  format('SELECT fn2_decide_price(%L, true, 1, NULL)', (SELECT id FROM r1s)), 'E_ALREADY_PROCESSED');
SELECT fn2_decide_price((SELECT id FROM r1), true, 200, 'รอบแรก');
SELECT t_ok('V58 the approval is round 1 at the decided price',
  status = 'APPROVED' AND round_no = 1 AND approved_price_per_kg = 200 AND requested_price_per_kg = 210
  AND decided_by = '10000000-0000-0000-0000-000000000002' AND decision_note = 'รอบแรก')
  FROM fish_price_rounds WHERE id = (SELECT id FROM r1);
RESET ROLE;
SELECT t_ok('V58 a rejection tells the requester only',
  (SELECT count(*) = 1 FROM notifications WHERE title = 'คำขอราคาถูกปฏิเสธ'
     AND user_id = '10000000-0000-0000-0000-000000000001' AND body LIKE '%แพงไป'));
SELECT t_ok('V58 a new price tells purchase and both sales users, once each (5.8)',
  (SELECT count(*) = 3 AND count(DISTINCT user_id) = 3 FROM notifications WHERE title = 'ราคาขายรอบใหม่')
  AND (SELECT link = '/fish/sellable' FROM notifications
        WHERE title = 'ราคาขายรอบใหม่' AND user_id = '10000000-0000-0000-0000-000000000003')
  AND NOT EXISTS (SELECT 1 FROM notifications WHERE title = 'ราคาได้รับการอนุมัติ'));
DELETE FROM notifications;
SET ROLE authenticated;

-- ── What sales sees (FR2-2.5, SRS 3.1) ──
SELECT t_as('sales');
SELECT t_ok('V58 sales sees the priced group with its round, and only that one',
  (SELECT count(*) = 1 FROM v2_sellable_groups)
  AND (SELECT lot_group_id = :'gl' AND price_per_kg = 200 AND round_no = 1 AND available_pcs = 8
              AND on_hand_kg = 60 AND avg_kg = 7.5
         FROM v2_sellable_groups));
SELECT t_ok('V58 sales still reads no round and no lot',
  NOT EXISTS (SELECT 1 FROM fish_price_rounds) AND NOT EXISTS (SELECT 1 FROM v2_group_current_price)
  AND NOT EXISTS (SELECT 1 FROM auction_lots));
SELECT t_ok('V58 the sellable view has no cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'v2_sellable_groups' AND column_name LIKE '%cost%'));
SELECT t_as('production');
SELECT t_ok('V58 production sees nothing sellable', NOT EXISTS (SELECT 1 FROM v2_sellable_groups));
SELECT t_as('logistics');
SELECT t_ok('V58 logistics sees nothing sellable', NOT EXISTS (SELECT 1 FROM v2_sellable_groups));
SELECT t_as('purchase2');
SELECT t_ok('V58 another tenant sees none of it',
  NOT EXISTS (SELECT 1 FROM v2_sellable_groups) AND NOT EXISTS (SELECT 1 FROM fish_price_rounds));

-- ── Round 2 replaces round 1 (BR2-03) ──
SELECT t_as('purchase');
CREATE TEMP TABLE r2 AS SELECT * FROM fn2_request_price(:'gl', 180);
SELECT t_as('executive');
SELECT fn2_decide_price((SELECT id FROM r2), true, 180, NULL);
SELECT t_ok('V58 round 2 is current and round 1 is SUPERSEDED with its number kept',
  string_agg(round_no || ':' || status || ':' || approved_price_per_kg, ',' ORDER BY round_no)
    = '1:SUPERSEDED:200.00,2:APPROVED:180.00',
  string_agg(round_no || ':' || status || ':' || approved_price_per_kg, ',' ORDER BY round_no))
  FROM fish_price_rounds WHERE lot_group_id = :'gl' AND round_no IS NOT NULL;
SELECT t_ok('V58 the current price view shows round 2',
  round_no = 2 AND price_per_kg = 180 AND source = 'REQUEST') FROM v2_group_current_price WHERE lot_group_id = :'gl';

-- ── Direct price (FR2-2.4) ──
SELECT t_as('purchase');
CREATE TEMP TABLE r3 AS SELECT * FROM fn2_request_price(:'gl', 170);
SELECT t_as('ho_sales');
SELECT t_err('V58 ho_sales cannot set a price directly',
  format('SELECT fn2_set_group_price(%L, 190, NULL)', :'gl'), 'E_FORBIDDEN');
SELECT t_as('executive');
SELECT t_err('V58 a direct price may not be negative',
  format('SELECT fn2_set_group_price(%L, -5, NULL)', :'gl'), 'E_QTY_INVALID');
SELECT fn2_set_group_price(:'gl', 190, '  ');
SELECT t_ok('V58 a direct price is the next round, effective at once, reason optional',
  source = 'DIRECT' AND status = 'APPROVED' AND round_no = 3 AND approved_price_per_kg = 190
  AND requested_by IS NULL AND decision_note IS NULL)
  FROM fish_price_rounds WHERE lot_group_id = :'gl' AND status = 'APPROVED';
SELECT t_ok('V58 the open request and the old price gave way',
  (SELECT status = 'SUPERSEDED' FROM fish_price_rounds WHERE id = (SELECT id FROM r3))
  AND (SELECT count(*) = 1 FROM fish_price_rounds WHERE lot_group_id = :'gl' AND status IN ('PENDING', 'APPROVED')));
SELECT t_ok('V58 every round is kept as history',
  count(*) = 4 AND count(round_no) = 3) FROM fish_price_rounds WHERE lot_group_id = :'gl';
SELECT t_as('purchase');
SELECT t_ok('V58 purchase reads the whole history with the cost',
  count(*) = 4 AND bool_and(cost_per_kg_snapshot > 0)) FROM fish_price_rounds WHERE lot_group_id = :'gl';
SELECT t_as('sales');
SELECT t_ok('V58 sales sees the direct price at once',
  price_per_kg = 190 AND round_no = 3) FROM v2_sellable_groups WHERE lot_group_id = :'gl';

-- ── v1 and v2 stay apart ──
SELECT t_as('purchase');
SELECT t_err('V58 the v1 request refuses a v2 lot',
  format('SELECT fn_request_price(%L)', (SELECT id FROM pl)), 'E_FLOW_VERSION');
SELECT t_as('executive');
SELECT t_err('V58 the v1 direct price refuses a v2 lot',
  format('SELECT fn_set_lot_price(%L, 100, NULL)', (SELECT id FROM pl)), 'E_FLOW_VERSION');
SELECT t_ok('V58 so a v2 lot never shows on the v1 sellable page',
  NOT EXISTS (SELECT 1 FROM v_sellable_lots WHERE lot_id = (SELECT id FROM pl)));

-- ── Table rules, as the owner ──
RESET ROLE;
SELECT t_err('V58 one current price per group',
  format($q$INSERT INTO fish_price_rounds (company_id, lot_group_id, round_no, source, status, cost_per_kg_snapshot,
            approved_price_per_kg, decided_at) VALUES (%L, %L, 9, 'DIRECT', 'APPROVED', 1, 1, now())$q$, :NSL, :'gl'),
  'fish_price_rounds_one_approved');
SELECT t_err('V58 a round number needs a price',
  format($q$INSERT INTO fish_price_rounds (company_id, lot_group_id, round_no, source, requested_price_per_kg,
            cost_per_kg_snapshot) VALUES (%L, %L, 9, 'REQUEST', 1, 1)$q$, :NSL, :'gs'),
  'fish_price_rounds_round_ck');
SELECT t_err('V58 a request carries its proposed price',
  format($q$INSERT INTO fish_price_rounds (company_id, lot_group_id, source, cost_per_kg_snapshot)
            VALUES (%L, %L, 'REQUEST', 1)$q$, :NSL, :'gs'),
  'fish_price_rounds_source_ck');
SELECT t_ok('V58 a priced group cannot be deleted (RESTRICT)',
  confdeltype = 'r') FROM pg_constraint WHERE conname = 'fish_price_rounds_lot_group_id_fkey';
SET ROLE authenticated;

-- Back to v1 for whatever runs next.
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
SELECT t_as('executive');
SELECT t_err('V58 a company back on v1 cannot decide v2 prices',
  format('SELECT fn2_set_group_price(%L, 1, NULL)', :'gl'), 'E_FLOW_VERSION');
RESET ROLE;
