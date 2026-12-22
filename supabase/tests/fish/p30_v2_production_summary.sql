-- v70 tests (SmartFishFlow v2, R14): the selling price production may read,
-- and issuing many production orders at once. Run through run.sh after p29.
-- Reuses p28's lot "R10": group 1–2 กก. has 3 free pieces at 300 baht/kg, and
-- the R5 options add 5. One sales order for them, 1 piece on d1 and 2 on d2,
-- gives two production orders.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v70.sql
\ir ../../migration_v70.sql
RESET client_min_messages;

SELECT t_ok('V70 the RPCs are for signed-in users only and pin their search_path',
  has_function_privilege('authenticated', 'public.fn2_po_price_rows(uuid[])', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_issue_many(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_po_price_rows(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_issue_many(uuid[])', 'EXECUTE')
  AND (SELECT count(*) = 2 AND bool_and(prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp'])
         FROM pg_proc WHERE proname IN ('fn2_po_price_rows', 'fn2_issue_many')));

SELECT g.id AS g, l.id AS lot FROM fish_lot_groups g JOIN fish_weight_classes w ON w.id = g.weight_class_id
  JOIN auction_lots l ON l.id = g.lot_id
 WHERE l.source_name = 'R10' AND l.total_pcs IS NOT NULL AND w.name = '1–2 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ลัง' \gset
SELECT (current_date + 2)::TEXT AS d1, (current_date + 3)::TEXT AS d2 \gset
SELECT jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 1),
                         jsonb_build_object('delivery_date', :'d2', 'site_id', :'s1', 'pcs', 2))::TEXT AS plan \gset

SET ROLE authenticated;
SELECT t_as('sales');
CREATE TEMP TABLE sbk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 3, 'schedules', :'plan'::jsonb)), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM sbk) \gset
CREATE TEMP TABLE sso AS SELECT * FROM fn2_create_so((SELECT id FROM sbk));
SELECT id AS so FROM sso \gset
SELECT fn2_set_so_line(:'so', :'bl', 3,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')), :'plan'::jsonb);
SELECT fn2_confirm_so(:'so');
SELECT po_id AS po1, po_no AS no1 FROM v2_production_orders WHERE so_id = :'so' AND pcs = 1 \gset
SELECT po_id AS po2, po_no AS no2 FROM v2_production_orders WHERE so_id = :'so' AND pcs = 2 \gset
SELECT set_config('t.pos', format('{%s,%s}', :'po1', :'po2'), false);

-- ── The selling price ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['production', 'ho_sales', 'executive', 'admin', 'sales'] LOOP
    PERFORM t_as(r);
    PERFORM t_ok('V70 ' || r || ' reads the selling price, spec included',
      (SELECT count(*) = 2 AND bool_and(price_per_kg = 305) FROM fn2_po_price_rows(current_setting('t.pos')::uuid[])));
  END LOOP;
  FOREACH r IN ARRAY ARRAY['logistics', 'purchase', 'sales2'] LOOP
    PERFORM t_as(r);
    PERFORM t_ok('V70 ' || r || ' does not read the selling price',
      NOT EXISTS (SELECT 1 FROM fn2_po_price_rows(current_setting('t.pos')::uuid[])));
  END LOOP;
END $$;
SELECT t_as('production');
SELECT t_ok('V70 production still reads no cost and no order amount',
  NOT EXISTS (SELECT 1 FROM v2_so_lines) AND NOT EXISTS (SELECT 1 FROM sales_orders)
  AND NOT EXISTS (SELECT 1 FROM auction_lots));

-- ── Who may issue many ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase', 'ho_sales', 'sales', 'logistics', 'executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('V70 ' || r || ' cannot issue many',
      format('SELECT fn2_issue_many(%L)', current_setting('t.pos')), 'E_FORBIDDEN');
  END LOOP;
END $$;

-- ── All or nothing ──
SELECT t_as('production');
SELECT t_err('V70 an empty list is refused', 'SELECT fn2_issue_many(''{}'')', 'E_QTY_INVALID');
SELECT t_err('V70 no list is refused', 'SELECT fn2_issue_many(NULL)', 'E_QTY_INVALID');
SELECT t_err('V70 more than 200 orders are refused',
  'SELECT fn2_issue_many(ARRAY(SELECT gen_random_uuid() FROM generate_series(1, 201)))', 'E_QTY_INVALID');
SELECT fn2_weigh(:'po1', 1.4);
SELECT t_err('V70 an unknown order refuses the list',
  format('SELECT fn2_issue_many(ARRAY[%L, %L]::uuid[])', :'po1', gen_random_uuid()), 'E_NOT_FOUND');
SELECT t_err('V70 an order with nothing weighed refuses the list',
  format('SELECT fn2_issue_many(ARRAY[%L, %L]::uuid[])', :'po1', :'po2'), 'E_NOT_WEIGHED');
DO $$ DECLARE v_detail TEXT; BEGIN
  PERFORM fn2_issue_many(current_setting('t.pos')::uuid[]);
EXCEPTION WHEN raise_exception THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  PERFORM set_config('t.detail', v_detail, false);
END $$;
SELECT t_ok('V70 the refusal names the order', current_setting('t.detail') = :'no2', current_setting('t.detail'));
SELECT t_ok('V70 a refused list issues nothing',
  bool_and(issued_pcs = 0 AND status = 'PLANNED')) FROM v2_production_orders WHERE so_id = :'so';

RESET ROLE;
SELECT COALESCE(sum(qty_pcs), 0) AS before FROM pool_ledger WHERE lot_group_id = :'g' \gset
SET ROLE authenticated;
SELECT t_as('production');
SELECT fn2_weigh(:'po2', 1.5);
SELECT fn2_weigh(:'po2', 1.6);
-- A repeated id counts once.
SELECT t_ok('V70 the list is issued in one go',
  fn2_issue_many(ARRAY[:'po2', :'po1', :'po1']::uuid[]) = 2);
SELECT t_ok('V70 every weighed piece is issued and the orders are in progress',
  bool_and(issued_pcs = pcs AND status = 'IN_PROGRESS' AND so_status = 'IN_PRODUCTION'))
  FROM v2_production_orders WHERE so_id = :'so';
SELECT t_err('V70 issued twice is refused',
  format('SELECT fn2_issue_many(ARRAY[%L]::uuid[])', :'po1'), 'E_NOT_WEIGHED');
RESET ROLE;
SELECT t_ok('V70 the pool loses exactly those pieces, one CONSUME per order',
  sum(qty_pcs) = :before - 3
  AND count(*) FILTER (WHERE movement = 'CONSUME' AND ref_id IN (:'po1', :'po2')) = 2)
  FROM pool_ledger WHERE lot_group_id = :'g';

-- ── Another company's order ──
UPDATE fish_production_orders SET company_id = '00000000-0000-0000-0000-000000000002' WHERE id = :'po1';
SET ROLE authenticated;
SELECT t_as('production');
SELECT t_err('V70 another company''s order is not found',
  format('SELECT fn2_issue_many(ARRAY[%L]::uuid[])', :'po1'), 'E_NOT_FOUND');
SELECT t_ok('V70 nor is its price read',
  (SELECT count(*) FROM fn2_po_price_rows(ARRAY[:'po1']::uuid[])) = 0);
RESET ROLE;
UPDATE fish_production_orders SET company_id = :NSL WHERE id = :'po1';
