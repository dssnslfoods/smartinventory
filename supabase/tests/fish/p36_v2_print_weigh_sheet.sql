-- v76 tests (SmartFishFlow v2, R22): printing the weigh sheet closes the
-- production order at the average weight. Run through run.sh after p35.
-- Works in a weight class of its own (SNAPPER 40–50 กก.): 10 pieces received
-- as 450 kg (45 kg each) at 100 baht/kg, no other costs, sold at 125 baht/kg plus the
-- adjustment of the options.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET ROLE authenticated;
SELECT t_as('executive');
CREATE TEMP TABLE m0 AS SELECT * FROM rpt2_margin(NULL, NULL, 'species');
CREATE TEMP TABLE f0 AS SELECT * FROM rpt2_fulfilment();
CREATE TEMP TABLE p0 AS SELECT * FROM v2_pool_balance;
CREATE TEMP TABLE s0 AS SELECT * FROM v2_sellable_groups;
CREATE TEMP TABLE o0 AS SELECT * FROM v2_production_orders;
RESET ROLE;

SET client_min_messages = warning;
\ir ../../migration_v76.sql
\ir ../../migration_v76.sql
RESET client_min_messages;

SELECT t_ok('V76 who may call what',
  has_function_privilege('authenticated', 'public.fn2_print_weigh_sheets(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_print_weigh_sheets(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_pool_balance_rows()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_sellable_groups_rows()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_margin(date,date,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_fulfilment(date,date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn2_group_held(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_fish_open_work(uuid,text)', 'EXECUTE')
  AND NOT has_table_privilege('anon', 'public.v2_production_orders', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.v2_production_orders', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fish_production_orders', 'UPDATE'));
SELECT t_ok('V76 every function pins its search_path', bool_and(prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp']))
  FROM pg_proc WHERE proname IN ('fn2_print_weigh_sheets', 'fn2_group_held', 'fn2_pool_balance_rows',
    'fn2_sellable_groups_rows', 'rpt2_margin', 'rpt2_fulfilment', 'fn_fish_open_work');
SELECT t_ok('V76 the view runs as the caller', 'security_invoker=on' = ANY (reloptions))
  FROM pg_class WHERE relname = 'v2_production_orders';

SET ROLE authenticated;
SELECT t_as('executive');
SELECT t_ok('V76 nothing moves until a sheet is printed',
  NOT EXISTS (SELECT * FROM m0 EXCEPT SELECT * FROM rpt2_margin(NULL, NULL, 'species'))
  AND NOT EXISTS (SELECT * FROM f0 EXCEPT SELECT * FROM rpt2_fulfilment())
  AND NOT EXISTS (SELECT * FROM p0 EXCEPT SELECT * FROM v2_pool_balance)
  AND NOT EXISTS (SELECT * FROM s0 EXCEPT SELECT * FROM v2_sellable_groups)
  AND NOT EXISTS (SELECT * FROM o0 EXCEPT SELECT (to_jsonb_row).* FROM (SELECT r AS to_jsonb_row FROM fn2_production_orders_rows() r) q)
  AND (SELECT count(*) FROM o0) = (SELECT count(*) FROM v2_production_orders)
  AND (SELECT count(*) FROM p0) > 0 AND (SELECT count(*) FROM o0) > 0);
RESET ROLE;

-- ── Fixture ──
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg) VALUES (:NSL, :SNAPPER, '40–50 กก.', 40, 50);
SELECT id AS cls FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '40–50 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT (current_date + 1)::TEXT AS d1, (current_date + 2)::TEXT AS d2 \gset
SELECT jsonb_build_array(
  jsonb_build_object('tier', 'TIER1_CUT', 'option_id', (SELECT id FROM fish_cut_options WHERE company_id = :NSL AND tier = 'TIER1_CUT' AND is_active AND NOT requires_detail ORDER BY id LIMIT 1)),
  jsonb_build_object('tier', 'PACKING',   'option_id', (SELECT id FROM fish_cut_options WHERE company_id = :NSL AND tier = 'PACKING'   AND is_active AND NOT requires_detail ORDER BY id LIMIT 1)))::TEXT AS opts \gset
CREATE FUNCTION pg_temp.plan(p_site UUID, VARIADIC p TEXT[]) RETURNS JSONB LANGUAGE sql AS
$$ SELECT jsonb_agg(jsonb_build_object('delivery_date', split_part(x, ':', 1), 'site_id', p_site, 'pcs', split_part(x, ':', 2)::INT)) FROM unnest(p) x $$;
CREATE FUNCTION pg_temp.sell(p_cust UUID, p_cls UUID, p_pcs INT, p_plan JSONB, p_opts JSONB) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_bk UUID; v_so UUID; v_bl UUID;
BEGIN
  SELECT id INTO v_bk FROM fn2_book_species(p_cust, jsonb_build_array(jsonb_build_object(
    'weight_class_id', p_cls, 'pcs', p_pcs, 'schedules', p_plan, 'sale_price_per_kg', '125')));
  SELECT id INTO v_bl FROM fish_booking_lines WHERE booking_id = v_bk;
  SELECT id INTO v_so FROM fn2_create_so(v_bk);
  PERFORM fn2_set_so_line_priced(v_so, v_bl, p_pcs, p_opts, p_plan, 125);
  PERFORM fn2_confirm_so(v_so);
  RETURN v_so;
END $$;

SET ROLE authenticated;
SELECT t_as('purchase');
CREATE TEMP TABLE pl AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R22', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 10, 'price_per_kg', 100)));
SELECT fn2_receive_lot((SELECT id FROM pl), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 10, 'kg', 450)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pl)));
SELECT fn2_set_species_price(:'cls', 120);
SELECT id AS g FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pl) \gset
SELECT t_as('sales');
-- a: 2 + 3 pieces on two days; b: 3 pieces; 2 stay free.
SELECT pg_temp.sell(:'k1', :'cls', 5, pg_temp.plan(:'s1', :'d1' || ':2', :'d2' || ':3'), :'opts') AS soa \gset
SELECT pg_temp.sell(:'k1', :'cls', 3, pg_temp.plan(:'s1', :'d1' || ':3'), :'opts') AS sob \gset
SELECT po_id AS a1, po_no AS a1no FROM v2_production_orders WHERE so_id = :'soa' AND pcs = 2 \gset
SELECT po_id AS a2 FROM v2_production_orders WHERE so_id = :'soa' AND pcs = 3 \gset
SELECT po_id AS b1, po_no AS b1no FROM v2_production_orders WHERE so_id = :'sob' \gset
SELECT price_per_kg AS price FROM v2_so_lines WHERE so_id = :'soa' \gset

-- ── Who may print ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales', 'logistics', 'purchase', 'ho_sales', 'executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V76 ' || r || ' cannot print', 'SELECT fn2_print_weigh_sheets(ARRAY[gen_random_uuid()])', 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('production');
SELECT t_err('V76 an empty list',      'SELECT fn2_print_weigh_sheets(ARRAY[]::uuid[])', 'E_QTY_INVALID');
SELECT t_err('V76 no list',            'SELECT fn2_print_weigh_sheets(NULL)', 'E_QTY_INVALID');
SELECT t_err('V76 more than 200',      'SELECT fn2_print_weigh_sheets(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 201)))', 'E_QTY_INVALID');
SELECT t_err('V76 an unknown order',   format('SELECT fn2_print_weigh_sheets(ARRAY[%L, gen_random_uuid()]::uuid[])', :'a1'), 'E_NOT_FOUND');
SELECT t_ok('V76 a refused list prints nothing', printed_at IS NULL AND status = 'PLANNED') FROM v2_production_orders WHERE po_id = :'a1';

-- ── First print ──
SELECT t_ok('V76 one sheet is printed for the first time', fn2_print_weigh_sheets(ARRAY[:'a1', :'a1']::uuid[]) = 1);
SELECT t_ok('V76 the order is closed and says who printed it',
  status = 'COMPLETED' AND printed_at IS NOT NULL AND printed_by_name IS NOT NULL AND completed_at IS NOT NULL AND output_kg IS NULL
  AND weighed_pcs = 0 AND so_status = 'IN_PRODUCTION', format('%s %s %s', status, printed_by_name, so_status))
  FROM v2_production_orders WHERE po_id = :'a1';
SELECT t_ok('V76 the pieces left the pool and the held count; free pieces stay free',
  on_hand_pcs = 8 AND held_pcs = 6 AND available_pcs = 2 AND on_hand_kg = 360, format('%s %s %s %s', on_hand_pcs, held_pcs, available_pcs, on_hand_kg))
  FROM v2_pool_balance WHERE lot_group_id = :'g';
SELECT t_ok('V76 a reprint cuts nothing', fn2_print_weigh_sheets(ARRAY[:'a1']::uuid[]) = 0);
SELECT t_err('V76 a printed order is not weighed in the system', format('SELECT fn2_weigh(%L, 45)', :'a1'), 'E_INVALID_STATE');
RESET ROLE;
SELECT t_ok('V76 one ledger row per printed order', count(*) = 1 AND SUM(qty_pcs) = -2 AND SUM(qty_kg) = -90)
  FROM pool_ledger WHERE ref_id = :'a1';
SELECT t_ok('V76 the held helper agrees', fn2_group_held(:'g') = 6);

SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_ok('V76 sales see the same free pieces', available_pcs = 2) FROM v2_sellable_groups WHERE lot_group_id = :'g';
SELECT t_ok('V76 sales read the print mark of their order', printed_at IS NOT NULL) FROM v2_production_orders WHERE po_id = :'a1';
SELECT t_err('V76 a printed order cannot be cancelled', format('SELECT fn2_cancel_so(%L, ''x'')', :'soa'), 'E_INVALID_STATE');
SELECT t_as('sales2');
SELECT t_ok('V76 another sales user reads nothing', count(*) = 0) FROM v2_production_orders WHERE po_id = :'a1';

-- ── An order partly weighed in the system, and a list of old and new ──
SELECT t_as('production');
SELECT fn2_weigh(:'b1', 44);
SELECT fn2_issue(:'b1');
SELECT fn2_weigh(:'b1', 47);
SELECT t_ok('V76 a list of printed and new orders prints the new ones', fn2_print_weigh_sheets(ARRAY[:'a1', :'a2', :'b1']::uuid[]) = 2);
RESET ROLE;
SELECT t_ok('V76 weighed pieces keep their weight, the rest go at the average', avg_issued_pcs = 1 AND pcs = 3) FROM fish_production_orders WHERE id = :'b1';
SELECT t_ok('V76 the ledger took each piece once', SUM(qty_pcs) = -3 AND SUM(qty_kg) = -135) FROM pool_ledger WHERE ref_id = :'b1';
SELECT t_ok('V76 no weight is invented', count(*) = 2 AND bool_and(issued_at IS NOT NULL)) FROM fish_piece_weights WHERE po_id = :'b1';
SELECT t_ok('V76 the sales order is done with its last sheet', count(*) = 2 AND bool_and(status = 'READY_TO_SHIP')) FROM sales_orders WHERE id IN (:'soa', :'sob');
SELECT t_ok('V76 only the free pieces are left', fn2_group_held(:'g') = 0 AND SUM(qty_pcs) = 2 AND SUM(qty_kg) = 90) FROM pool_ledger WHERE lot_group_id = :'g';

-- ── The dashboard: 8 pieces cost 8 × 45 × 100; sales are 6 × 45 kg at the
--    average plus the 91 kg production weighed ──
SET ROLE authenticated;
SELECT t_as('executive');
CREATE TEMP TABLE m1 AS SELECT * FROM rpt2_margin(NULL, NULL, 'species');
SELECT t_ok('V76 cost at the average weight', (SELECT SUM(cost_amount) FROM m1) - (SELECT SUM(cost_amount) FROM m0) = 36000,
  ((SELECT SUM(cost_amount) FROM m1) - (SELECT SUM(cost_amount) FROM m0))::TEXT);
SELECT t_ok('V76 sales estimated at the average weight',
  (SELECT SUM(sales_amount) FROM m1) - (SELECT SUM(sales_amount) FROM m0) = (6 * 45 + 91) * :price
  AND (SELECT SUM(pcs) FROM m1) - (SELECT SUM(pcs) FROM m0) = 8
  AND (SELECT SUM(issued_kg) FROM m1) - (SELECT SUM(issued_kg) FROM m0) = 361);
SELECT t_ok('V76 every grouping totals the same',
  (SELECT count(DISTINCT t) = 1 FROM (
     SELECT (SELECT SUM(gross_profit) FROM rpt2_margin(NULL, NULL, k)) AS t
       FROM unnest(ARRAY['species', 'customer', 'spec', 'day', 'week', 'month']) k) x));
SELECT t_ok('V76 a printed schedule is ready, not late', count(*) = 3 AND bool_and(stage = 'READY' AND NOT is_late AND days_late = 0))
  FROM rpt2_fulfilment() WHERE doc_id IN (:'soa', :'sob');
RESET ROLE;
-- Printed on time and looked at later: still not late. Printed late: late.
UPDATE fish_schedules SET delivery_date = current_date - 5 WHERE id = (SELECT schedule_id FROM fish_production_orders WHERE id = :'a1');
UPDATE fish_production_orders SET printed_at = printed_at - INTERVAL '6 days' WHERE id = :'a1';
UPDATE fish_schedules SET delivery_date = (now() AT TIME ZONE 'Asia/Bangkok')::DATE - 2 WHERE id = (SELECT schedule_id FROM fish_production_orders WHERE id = :'a2');
SET ROLE authenticated;
SELECT t_as('executive');
SELECT t_ok('V76 lateness stops at the print',
  (SELECT NOT is_late FROM rpt2_fulfilment() WHERE po_no = :'a1no')
  AND (SELECT count(*) = 1 FROM rpt2_fulfilment() WHERE doc_id = :'soa' AND is_late AND days_late = 2));
RESET ROLE;

-- ── Refusals name the order, and roll the whole list back ──
SET ROLE authenticated;
SELECT t_as('sales');
SELECT pg_temp.sell(:'k1', :'cls', 1, pg_temp.plan(:'s1', :'d1' || ':1'), :'opts') AS soc \gset
SELECT pg_temp.sell(:'k1', :'cls', 1, pg_temp.plan(:'s1', :'d1' || ':1'), :'opts') AS sod \gset
SELECT fn2_cancel_so(:'sod', 'ทดสอบ');
SELECT po_id AS c1 FROM v2_production_orders WHERE so_id = :'soc' \gset
SELECT po_id AS d1po, po_no AS dno FROM v2_production_orders WHERE so_id = :'sod' \gset
SELECT t_as('admin');
SELECT set_config('t.l', format('{%s,%s}', :'c1', :'d1po'), false), set_config('t.no', :'dno', false);
DO $$ DECLARE v_d TEXT; v_m TEXT; BEGIN
  PERFORM fn2_print_weigh_sheets(current_setting('t.l')::uuid[]);
  PERFORM t_ok('V76 a cancelled order is refused by name', false);
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS v_m = MESSAGE_TEXT, v_d = PG_EXCEPTION_DETAIL;
  PERFORM t_ok('V76 a cancelled order is refused by name', v_m = 'E_INVALID_STATE' AND v_d = current_setting('t.no'), v_m || ' ' || v_d);
END $$;
SELECT t_ok('V76 and the rest of the list stays unprinted', printed_at IS NULL AND status = 'PLANNED') FROM v2_production_orders WHERE po_id = :'c1';
SELECT t_ok('V76 an open order still holds the flow switch', count(*) = 1) FROM fn_fish_flow_open_work('v2') WHERE kind = 'sales_order';
SELECT n AS open0 FROM fn_fish_flow_open_work('v2') WHERE kind = 'sales_order' \gset
SELECT t_ok('V76 admin prints too', fn2_print_weigh_sheets(ARRAY[:'c1']::uuid[]) = 1);
SELECT t_ok('V76 a printed order no longer does', COALESCE((SELECT n FROM fn_fish_flow_open_work('v2') WHERE kind = 'sales_order'), 0) = :open0 - 1);
RESET ROLE;
SELECT t_err('V76 the constraint: no average pieces without a print',
  format('UPDATE fish_production_orders SET printed_at = NULL WHERE id = %L', :'c1'), 'fish_production_orders_');

-- ── Another company's production cannot print it ──
-- Left unprinted: run.sh prints it from two sessions at once.
SET ROLE authenticated;
SELECT t_as('purchase');
CREATE TEMP TABLE pl2 AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R22-2', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 2, 'price_per_kg', 100)));
SELECT fn2_receive_lot((SELECT id FROM pl2), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 2, 'kg', 90)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM pl2)));
SELECT t_as('sales');
SELECT pg_temp.sell(:'k1', :'cls', 1, pg_temp.plan(:'s1', :'d1' || ':1'), :'opts') AS soe \gset
SELECT po_id AS e1 FROM v2_production_orders WHERE so_id = :'soe' \gset
RESET ROLE;
BEGIN;
INSERT INTO app_settings (company_id, key, value) VALUES ('00000000-0000-0000-0000-000000000002', 'fish_flow_version', '"v2"')
  ON CONFLICT (company_id, key) DO UPDATE SET value = EXCLUDED.value;
UPDATE user_module_roles SET module_role = 'production' WHERE user_id = '10000000-0000-0000-0000-000000000008';
SET LOCAL ROLE authenticated;
SELECT t_as('purchase2');
CREATE TEMP TABLE x1 AS SELECT count(*) AS n FROM v2_production_orders;
DO $$ BEGIN PERFORM set_config('t.x', '', false); END $$;
SELECT set_config('t.e1', :'e1', false);
DO $$ BEGIN
  PERFORM fn2_print_weigh_sheets(ARRAY[current_setting('t.e1')::uuid]);
  PERFORM set_config('t.x', 'printed', false);
EXCEPTION WHEN raise_exception THEN PERFORM set_config('t.x', SQLERRM, false);
END $$;
SELECT current_setting('t.x') AS xerr, (SELECT n FROM x1) AS xn \gset
ROLLBACK;
SELECT t_ok('V76 another company cannot print or read the order', :'xerr' LIKE '%E_NOT_FOUND%' AND :xn = 0, :'xerr' || ' ' || :'xn');
