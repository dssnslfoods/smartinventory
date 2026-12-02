-- P8 (Module 7.0 + close-out) tests: the SRS section 10 golden path on a clean
-- database, FR-7.1–7.5, and the "no policy opens direct writes" audit.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set SALES '''10000000-0000-0000-0000-000000000003'''

SET ROLE authenticated;

-- ── Golden path (SRS 10) ──
SELECT t_as('admin');
INSERT INTO customers (company_id, code, name) VALUES ('00000000-0000-0000-0000-000000000001', 'G1', 'ลูกค้า Golden');
SELECT t_as('purchase');
CREATE TEMP TABLE g AS SELECT * FROM fn_create_lot(current_date, :SN, 'golden', 100, 50, 200);
SELECT fn_receive_lot((SELECT id FROM g), 98);
SELECT t_ok('GOLDEN 1 cost_per_kg = 5200 / 98', cost_per_kg = round(5200 / 98.0, 4), cost_per_kg::text) FROM auction_lots WHERE id = (SELECT id FROM g);
CREATE TEMP TABLE gr AS SELECT * FROM fn_request_price((SELECT id FROM g));
SELECT t_as('ho_sales');
SELECT t_ok('GOLDEN 2 ho_sales approves 80', (fn_decide_price((SELECT id FROM gr), true, 80, null)).status = 'APPROVED');
-- v49: an allocation needs a demand, and the demand needs a customer. A
-- roomy one per sales user, so the tests below can keep allocating against it.
SELECT t_as('sales');
-- Exactly what ga takes, so it is FULFILLED and the pipeline below counts
-- one document of each kind, with no demand of its own.
CREATE TEMP TABLE gdm AS SELECT * FROM fn_create_demand(:SN, 50, current_date + 30, (SELECT id FROM customers WHERE code = 'G1'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE ga AS SELECT * FROM fn_allocate((SELECT id FROM g), :SALES, 50, (SELECT id FROM gdm));
SELECT t_ok('GOLDEN 3 available 48 at once', available_kg = 48) FROM v_pool_balance WHERE lot_id = (SELECT id FROM g);
SELECT t_as('sales');
SELECT t_ok('GOLDEN 4 sales confirms', (fn_confirm_allocation((SELECT id FROM ga))).status = 'CONFIRMED');
CREATE TEMP TABLE gs AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'G1'), current_date);
SELECT fn_add_so_line((SELECT id FROM gs), (SELECT id FROM ga));
SELECT t_cover((SELECT id FROM gs));
SELECT t_ok('GOLDEN 5 SO confirmed', (fn_confirm_so((SELECT id FROM gs))).total_amount = 4000);
SELECT t_as('production');
SELECT t_ok('GOLDEN 5 PO created', (SELECT count(*) = 1 FROM v_so_for_production WHERE so_id = (SELECT id FROM gs)));
SELECT fn_issue_fish((SELECT po_line_id FROM v_so_for_production), 50);
SELECT fn_record_output((SELECT po_line_id FROM v_so_for_production), 45, null);
SELECT fn_complete_production((SELECT po_id FROM v_so_for_production));
SELECT t_as('executive');
SELECT t_ok('D1 nothing sold before delivery', (SELECT count(*) = 0 FROM rpt_margin()));
SELECT t_as('logistics');
CREATE TEMP TABLE gd AS SELECT * FROM fn_plan_delivery((SELECT id FROM gs), current_date);
SELECT fn_update_delivery_status((SELECT id FROM gd), 'DISPATCHED');
SELECT fn_update_delivery_status((SELECT id FROM gd), 'IN_TRANSIT');
SELECT t_ok('GOLDEN 7 delivered', (fn_confirm_delivery((SELECT id FROM gd), 'ผู้รับ')).status = 'DELIVERED');

SELECT t_as('executive');
SELECT t_ok('GOLDEN 8 stock 48 kg at cost',
  (SELECT count(*) = 1 AND sum(on_hand_kg) = 48 AND sum(held_kg) = 0 AND sum(available_kg) = 48
          AND sum(stock_value) = round(48 * round(5200 / 98.0, 4), 2) AND max(age_days) = 0 FROM rpt_pool_summary()),
  (SELECT string_agg(on_hand_kg || '/' || stock_value, ',') FROM rpt_pool_summary()));
SELECT t_ok('FR-7.1 matches v_pool_balance',
  (SELECT sum(on_hand_kg) FROM rpt_pool_summary()) = (SELECT sum(on_hand_kg) FROM v_pool_balance));
SELECT t_ok('GOLDEN 8 margin 4000 − 2653.06 = 1346.94',
  (SELECT count(*) = 1 AND bool_and(sales_amount = 4000 AND cost_amount = 2653.06 AND gross_profit = 1346.94
          AND sold_kg = 50 AND issued_kg = 50 AND so_count = 1) FROM rpt_margin(null, null, 'species')),
  (SELECT string_agg(sales_amount || '-' || cost_amount, ',') FROM rpt_margin()));
DO $$ DECLARE k TEXT; BEGIN
  FOREACH k IN ARRAY ARRAY['species','customer','day','week','month'] LOOP
    PERFORM t_ok('FR-7.3 group by ' || k || ' keeps the total', (SELECT sum(gross_profit) = 1346.94 FROM rpt_margin(null, null, k)));
  END LOOP;
END $$;
SELECT t_ok('FR-7.3 range excludes other dates', (SELECT count(*) = 0 FROM rpt_margin(current_date + 2, null, 'day')));
SELECT t_err('FR-7.3 unknown group', $$SELECT * FROM rpt_margin(null, null, 'secret')$$, 'E_INVALID_STATE');
SELECT t_ok('GOLDEN 8 delivery status, not late',
  (SELECT count(*) = 1 AND bool_and(delivery_status = 'DELIVERED' AND is_current AND NOT is_late AND days_late = 0) FROM rpt_delivery_status()));
-- v49: the demand is part of every pipeline now — an allocation cannot be
-- made without one — so it is the fifth document here.
SELECT t_ok('FR-7.2 pipeline: one document of each kind in its final status',
  (SELECT count(*) = 5 AND sum(doc_count) = 5
     AND bool_and((kind, status) IN (('demand','FULFILLED'),('allocation','CONSUMED'),('sales_order','DELIVERED'),('production_order','COMPLETED'),('delivery','DELIVERED')))
     FROM rpt_pipeline_summary()));
SELECT t_ok('FR-7.2 amount and kg on the SO', (SELECT qty_kg = 50 AND amount = 4000 FROM rpt_pipeline_summary() WHERE kind = 'sales_order'));
SELECT t_ok('FR-7.2 range filters by creation date', (SELECT count(*) = 0 FROM rpt_pipeline_summary(current_date + 2, null)));

-- ── More documents: an open demand, a waiting and an expired allocation, a late SO ──
SELECT t_as('sales');
SELECT fn_create_demand(:SN, 7, current_date + 1, (SELECT id FROM customers WHERE code = 'G1'));
-- 13 = what is left once the 6 kg one has expired, so this demand stays
-- FULFILLED and the only OPEN demand is the 7 kg one above.
CREATE TEMP TABLE gdm2 AS SELECT * FROM fn_create_demand(:SN, 13, current_date + 30, (SELECT id FROM customers WHERE code = 'G1'));
SELECT t_as('ho_sales');
CREATE TEMP TABLE g2 AS SELECT * FROM fn_allocate((SELECT id FROM g), :SALES, 5, (SELECT id FROM gdm2));
CREATE TEMP TABLE g3 AS SELECT * FROM fn_allocate((SELECT id FROM g), :SALES, 6, (SELECT id FROM gdm2));
CREATE TEMP TABLE g4 AS SELECT * FROM fn_allocate((SELECT id FROM g), :SALES, 8, (SELECT id FROM gdm2));
RESET ROLE;
UPDATE allocations SET expires_at = now() - interval '1 hour' WHERE id = (SELECT id FROM g3);
SET ROLE authenticated;
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM g4));
CREATE TEMP TABLE gs2 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'G1'), current_date);
SELECT fn_add_so_line((SELECT id FROM gs2), (SELECT id FROM g4));
SELECT t_cover((SELECT id FROM gs2));
SELECT fn_confirm_so((SELECT id FROM gs2));
RESET ROLE;
UPDATE sales_orders SET order_date = current_date - 10, delivery_date = current_date - 5 WHERE id = (SELECT id FROM gs2);
SET ROLE authenticated;
SELECT t_as('executive');
SELECT t_ok('FR-7.2 open demand counted (FR-3.6)', (SELECT doc_count = 1 AND qty_kg = 7 FROM rpt_pipeline_summary() WHERE kind = 'demand' AND status = 'OPEN'));
SELECT t_ok('FR-7.2 waiting and expired allocations separate',
  (SELECT doc_count = 1 AND qty_kg = 5 FROM rpt_pipeline_summary() WHERE kind = 'allocation' AND status = 'ALLOCATED')
  AND (SELECT doc_count = 1 AND qty_kg = 6 FROM rpt_pipeline_summary() WHERE kind = 'allocation' AND status = 'EXPIRED'));
SELECT t_ok('D2 every figure opens exactly its documents',
  (SELECT bool_and(s.doc_count = (SELECT count(*) FROM rpt_pipeline_documents(null, null, s.kind, s.status))) FROM rpt_pipeline_summary() s));
SELECT t_ok('FR-7.4 undelivered past due is late (allow 1 day of time-zone skew)',
  (SELECT count(*) = 1 AND bool_and(is_late AND days_late BETWEEN 5 AND 6 AND delivery_id IS NULL) FROM rpt_delivery_status() WHERE so_id = (SELECT id FROM gs2)));
SELECT t_ok('FR-7.4 range on delivery_date', (SELECT count(*) = 1 FROM rpt_delivery_status(null, current_date - 4)));
SELECT t_ok('FR-7.1 held 13 (5 waiting + 8 confirmed), expired not held', (SELECT sum(held_kg) = 13 FROM rpt_pool_summary()));

-- ── FR-7.4: a failed then re-planned SO is counted once ──
RESET ROLE;
UPDATE sales_orders SET status = 'READY_TO_SHIP' WHERE id = (SELECT id FROM gs2);
SET ROLE authenticated;
SELECT t_as('logistics');
CREATE TEMP TABLE gf AS SELECT * FROM fn_plan_delivery((SELECT id FROM gs2), current_date);
SELECT fn_update_delivery_status((SELECT id FROM gf), 'DISPATCHED');
SELECT fn_fail_delivery((SELECT id FROM gf), 'x');
SELECT fn_plan_delivery((SELECT id FROM gs2), current_date);
SELECT t_as('ho_sales');
SELECT t_ok('FR-7.4 two deliveries, one current, one late',
  (SELECT count(*) = 2 AND count(*) FILTER (WHERE is_current) = 1 AND count(*) FILTER (WHERE is_late) = 1
          AND bool_and(delivery_status = 'PLANNED') FILTER (WHERE is_current) FROM rpt_delivery_status() WHERE so_id = (SELECT id FROM gs2)));

-- ── FR-7.5 access ──
DO $$ DECLARE r TEXT; q TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['executive','ho_sales','admin'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM rpt_margin();
    PERFORM t_ok('FR-7.5 ' || r || ' reads reports', n = 1);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['purchase','sales','production','logistics','purchase2','inactive'] LOOP
    PERFORM t_as(r);
    FOREACH q IN ARRAY ARRAY['rpt_pool_summary()','rpt_pipeline_summary()','rpt_pipeline_documents(null,null,''demand'',''OPEN'')','rpt_margin()','rpt_delivery_status()'] LOOP
      PERFORM t_err('FR-7.5 ' || r || ' ' || split_part(q, '(', 1), 'SELECT * FROM ' || q, 'E_FORBIDDEN');
    END LOOP;
  END LOOP;
END $$;
SELECT t_as('admin');
SELECT t_err('FR-7.5 fn_pipeline_docs internal', $$SELECT * FROM fn_pipeline_docs(null, null, null)$$, 'permission denied');
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON rpt_margin', 'SELECT * FROM rpt_margin()', 'permission denied');
SELECT t_err('ANON app_visible_companies', 'SELECT * FROM app_visible_companies()', 'permission denied');
RESET ROLE;

-- ── Scope: app_visible_companies is app_in_scope, per company ──
SET ROLE authenticated;
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['admin','sales','purchase2','inactive',''] LOOP
    PERFORM t_as(r);
    PERFORM t_ok('SCOPE same set for ' || COALESCE(NULLIF(r, ''), 'no user'),
      (SELECT count(*) FROM app_visible_companies()) = CASE WHEN r IN ('inactive', '') THEN 0 ELSE 1 END);
  END LOOP;
END $$;
RESET ROLE;

-- ── Close-out audit (P8 DoD, SRS 6.7): transaction tables ──
CREATE TEMP TABLE tx AS SELECT unnest(ARRAY['auction_lots','pool_ledger','price_requests','fish_demands','allocations','sales_orders',
  'sales_order_lines','production_orders','production_order_lines','deliveries','delivery_events','fish_audit_log']) AS t;
SELECT t_ok('AUDIT RLS on for all 12 transaction tables', (SELECT count(*) = 12 AND bool_and(c.relrowsecurity) FROM tx JOIN pg_class c ON c.relname = tx.t AND c.relnamespace = 'public'::regnamespace));
SELECT t_ok('AUDIT no INSERT / UPDATE / DELETE / ALL policy on any of them',
  NOT EXISTS (SELECT 1 FROM pg_policies p JOIN tx ON tx.t = p.tablename WHERE p.schemaname = 'public' AND p.cmd <> 'SELECT'));
SELECT t_ok('AUDIT P2–P7 tables: API roles hold no write privilege',
  NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants g JOIN tx ON tx.t = g.table_name
              WHERE g.grantee IN ('anon', 'authenticated') AND g.privilege_type <> 'SELECT' AND tx.t <> 'fish_audit_log'));
SELECT t_ok('AUDIT every Fish view is security_invoker',
  (SELECT bool_and('security_invoker=on' = ANY (COALESCE(reloptions, '{}'))) FROM pg_class WHERE relkind = 'v' AND relnamespace = 'public'::regnamespace));
SELECT t_ok('AUDIT anon calls no P2–P8 function',
  NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(fn_|rpt_|app_)'
              AND p.proname <> 'fn_trg_audit' AND has_function_privilege('anon', p.oid, 'EXECUTE')));
SELECT t_ok('AUDIT search_path pinned on every Fish function',
  NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(fn_|rpt_|app_)' AND p.proconfig IS NULL));
SELECT t_ok('AUDIT no tenant row without a company', NOT EXISTS (
  SELECT 1 FROM information_schema.columns c JOIN tx ON tx.t = c.table_name
  WHERE c.column_name = 'company_id' AND c.is_nullable = 'YES' AND tx.t <> 'fish_audit_log'));
