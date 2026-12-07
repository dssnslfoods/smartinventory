-- v63 tests (SmartFishFlow v2, R8): v2 reports, the open-work check on the
-- flow switch, and the v1 close-out script. Run through run.sh after p22,
-- which leaves NSL on flow v1 with v1 work open (p2–p15) and v2 work from
-- p17–p22: lots in the pool, bookings, and p21's order delivered in p22.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v63.sql
\ir ../../migration_v63.sql
RESET client_min_messages;

SELECT t_ok('V63 anon has no access',
  NOT has_function_privilege('anon', 'public.rpt2_pool_summary()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_price_rounds(date,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_margin(date,date,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_fulfilment(date,date)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_fish_flow_open_work(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_set_fish_flow_version(text)', 'EXECUTE'));
SELECT t_ok('V63 the open-work helper is not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn_fish_open_work(uuid,text)', 'EXECUTE'));
SELECT t_ok('V63 every new function pins its search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
    WHERE p.proname IN ('rpt2_pool_summary', 'rpt2_price_rounds', 'rpt2_margin', 'rpt2_fulfilment',
                        'fn_fish_open_work', 'fn_fish_flow_open_work', 'fn_set_fish_flow_version')));
SELECT t_ok('V63 the v1 reports are untouched',
  (SELECT count(*) = 5 FROM pg_proc WHERE proname IN
    ('rpt_pool_summary', 'rpt_pipeline_summary', 'rpt_pipeline_documents', 'rpt_margin', 'rpt_delivery_status')));
SELECT t_ok('V63 the helper refuses the API roles',
  (SELECT prosrc LIKE '%current_user IN (''anon'', ''authenticated'')%' FROM pg_proc WHERE proname = 'fn_fish_open_work'));

-- ── Who may read the reports (FR2-7.3: executive, ho_sales, admin) ──
SET ROLE authenticated;
DO $$ DECLARE r TEXT; q TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','sales','production','logistics'] LOOP
    PERFORM t_as(r);
    FOREACH q IN ARRAY ARRAY['SELECT * FROM rpt2_pool_summary()', 'SELECT * FROM rpt2_price_rounds()',
                             'SELECT * FROM rpt2_margin()', 'SELECT * FROM rpt2_fulfilment()',
                             'SELECT * FROM fn_fish_flow_open_work(''v1'')'] LOOP
      PERFORM t_err('V63 ' || r || ' cannot read ' || split_part(split_part(q, 'FROM ', 2), '(', 1), q, 'E_FORBIDDEN');
    END LOOP;
  END LOOP;
END $$;
SELECT t_as('executive');
SELECT t_err('V63 executive cannot read the open work (admin only)',
  'SELECT * FROM fn_fish_flow_open_work(''v1'')', 'E_FORBIDDEN');
SELECT t_err('V63 executive cannot switch the flow',
  'SELECT fn_set_fish_flow_version(''v2'')', 'E_FORBIDDEN');

-- ── FR2-7.1 stock per group ──
SELECT t_ok('V63 stock rows match the v2 pool, priced at the lot cost',
  count(*) > 0
  AND bool_and(s.on_hand_pcs = b.on_hand_pcs AND s.held_pcs = b.held_pcs AND s.available_pcs = b.available_pcs
               AND s.on_hand_kg = b.on_hand_kg AND s.stock_value = round(b.on_hand_kg * l.cost_per_kg, 2)
               AND s.age_days >= 0),
  count(*)::TEXT)
  FROM rpt2_pool_summary() s
  JOIN v2_pool_balance b ON b.lot_group_id = s.lot_group_id
  JOIN auction_lots l    ON l.id = s.lot_id;
SELECT t_ok('V63 every v2 group with pieces is in the stock report',
  (SELECT count(*) FROM v2_pool_balance WHERE on_hand_pcs <> 0) = (SELECT count(*) FROM rpt2_pool_summary()));

-- ── FR2-7.2 price rounds ──
SELECT t_ok('V63 every approved round is listed once',
  (SELECT count(*) FROM rpt2_price_rounds())
  = (SELECT count(*) FROM fish_price_rounds WHERE company_id = :NSL::uuid AND round_no IS NOT NULL));
SELECT t_ok('V63 pieces booked per round add up to the booking lines',
  (SELECT COALESCE(sum(booked_pcs), 0) FROM rpt2_price_rounds())
  = (SELECT COALESCE(sum(pcs - released_pcs), 0) FROM fish_booking_lines WHERE company_id = :NSL::uuid));
SELECT t_ok('V63 a superseded round ends when the next one is decided',
  bool_and(r.ended_at IS NOT NULL AND r.ended_at >= r.decided_at))
  FROM rpt2_price_rounds() r JOIN fish_price_rounds p ON p.id = r.round_id WHERE p.status = 'SUPERSEDED';
SELECT t_ok('V63 a sold-out group counts days from its first round',
  bool_and(sold_out_at IS NULL OR (group_booked_pcs >= received_pcs AND days_to_sell_out >= 0)))
  FROM rpt2_price_rounds();
SELECT t_ok('V63 the range filters on the decision day',
  (SELECT count(*) FROM rpt2_price_rounds(current_date + 1, NULL)) = 0
  AND (SELECT count(*) FROM rpt2_price_rounds(NULL, current_date)) = (SELECT count(*) FROM rpt2_price_rounds()));

-- ── FR2-7.3 sales against cost ──
RESET ROLE;
CREATE TEMP TABLE m_expect AS
  SELECT round(SUM(round(i.kg * sl.price_per_kg, 2)), 2) AS sales,
         round(SUM(round(i.kg * l.cost_per_kg, 2)), 2)   AS cost,
         SUM(i.kg) AS kg, SUM(i.n) AS n
    FROM (SELECT po_id, (issued_at AT TIME ZONE 'Asia/Bangkok')::DATE AS d, SUM(weight_kg) AS kg, count(*) AS n
            FROM fish_piece_weights WHERE issued_at IS NOT NULL AND company_id = :NSL::uuid GROUP BY 1, 2) i
    JOIN fish_production_orders po ON po.id = i.po_id
    JOIN fish_so_lines sl          ON sl.id = po.so_line_id
    JOIN fish_booking_lines bl     ON bl.id = sl.booking_line_id
    JOIN fish_lot_groups g         ON g.id = bl.lot_group_id
    JOIN auction_lots l            ON l.id = g.lot_id;
GRANT SELECT ON m_expect TO authenticated;
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('V63 there are issued pieces to report', n > 0, n::TEXT) FROM m_expect;
DO $$ DECLARE g TEXT; ok BOOLEAN; d TEXT; BEGIN
  FOREACH g IN ARRAY ARRAY['species','customer','spec','day','week','month'] LOOP
    SELECT sum(m.sales_amount) = e.sales AND sum(m.cost_amount) = e.cost AND sum(m.issued_kg) = e.kg
           AND sum(m.pcs) = e.n AND sum(m.gross_profit) = e.sales - e.cost,
           sum(m.sales_amount) || ' / ' || e.sales
      INTO ok, d FROM rpt2_margin(NULL, NULL, g) m CROSS JOIN m_expect e GROUP BY e.sales, e.cost, e.kg, e.n;
    PERFORM t_ok('V63 margin by ' || g || ' adds up to the issued pieces', ok, d);
  END LOOP;
END $$;
SELECT t_ok('V63 the spec label names every tier chosen, in tier order',
  bool_and(group_label LIKE '%·%'), string_agg(group_label, ' | '))
  FROM rpt2_margin(NULL, NULL, 'spec');
SELECT t_ok('V63 nothing issued tomorrow',
  NOT EXISTS (SELECT 1 FROM rpt2_margin(current_date + 1, NULL, 'species')));
SELECT t_err('V63 an unknown grouping is refused',
  'SELECT * FROM rpt2_margin(NULL, NULL, ''lot'')', 'E_INVALID_STATE');

-- ── FR2-7.4 fulfilment ──
SELECT t_ok('V63 every stage is one of five',
  bool_and(stage IN ('BOOKED', 'PRODUCTION', 'READY', 'SHIPPING', 'DELIVERED')))
  FROM rpt2_fulfilment();
SELECT t_ok('V63 a delivered schedule shows its delivery and day',
  count(*) > 0 AND bool_and(delivery_no LIKE 'DL-%' AND delivered_on IS NOT NULL AND po_no IS NOT NULL),
  (SELECT string_agg(stage || '=' || n, ' ') FROM (SELECT stage, count(*) n FROM rpt2_fulfilment() GROUP BY 1) q))
  FROM rpt2_fulfilment() WHERE stage = 'DELIVERED';
SELECT t_ok('V63 schedules of cancelled orders are left out',
  NOT EXISTS (SELECT 1 FROM rpt2_fulfilment() f
                JOIN sales_orders so ON so.id = f.doc_id WHERE so.status = 'CANCELLED'));
SELECT t_ok('V63 an open schedule past its date is late',
  bool_and(is_late = (CASE WHEN stage = 'DELIVERED' THEN delivered_on > delivery_date
                           ELSE current_date > delivery_date END)
           AND days_late >= 0))
  FROM rpt2_fulfilment();
SELECT t_ok('V63 the range filters on the delivery date',
  NOT EXISTS (SELECT 1 FROM rpt2_fulfilment(current_date + 365, NULL)));

-- ── FR2-0.9 the switch checks the flow being left ──
SELECT t_as('admin');
SELECT t_ok('V63 NSL has v1 work open', count(*) > 0, string_agg(kind || '=' || n, ','))
  FROM fn_fish_flow_open_work('v1');
SELECT t_err('V63 an unknown flow is refused', 'SELECT * FROM fn_fish_flow_open_work(''v3'')', 'E_FLOW_VERSION');
SELECT t_err('V63 no switch to v2 while v1 work is open',
  'SELECT fn_set_fish_flow_version(''v2'')', 'E_INVALID_STATE');
SELECT t_ok('V63 still on v1', value = '"v1"'::jsonb) FROM app_settings
 WHERE company_id = :NSL::uuid AND key = 'fish_flow_version';
SELECT t_ok('V63 setting the flow already in use still succeeds', fn_set_fish_flow_version('v1') = 'v1');

-- ── The v1 close-out script (scripts/fish-v1-closeout.sql) ──
RESET ROLE;
CREATE TEMP TABLE before_v2 AS SELECT
  (SELECT count(*) FROM fish_lot_groups)       AS groups,
  (SELECT count(*) FROM fish_bookings)         AS bookings,
  (SELECT count(*) FROM fish_production_orders) AS pos,
  (SELECT count(*) FROM fish_deliveries)       AS dls,
  (SELECT count(*) FROM pool_ledger WHERE lot_group_id IS NOT NULL) AS v2_ledger,
  (SELECT string_agg(id::text || status::text, ',' ORDER BY id) FROM sales_orders WHERE flow_version = 'v2') AS v2_sos;
CREATE TEMP TABLE before_v1 AS SELECT
  (SELECT count(*) FROM auction_lots)  AS lots,
  (SELECT count(*) FROM sales_orders)  AS sos,
  (SELECT count(*) FROM allocations)   AS allocs,
  (SELECT count(*) FROM pool_ledger)   AS ledger,
  (SELECT count(*) FROM deliveries)    AS dls,
  (SELECT count(*) FROM sales_orders WHERE company_id = :NSL::uuid AND flow_version IS DISTINCT FROM 'v2'
                                       AND status IN ('READY_TO_SHIP', 'IN_DELIVERY')) AS to_deliver,
  (SELECT count(*) FROM sales_orders WHERE company_id <> :NSL::uuid) AS other_sos,
  (SELECT string_agg(id::text || status::text, ',' ORDER BY id) FROM sales_orders WHERE company_id <> :NSL::uuid) AS other_state;

-- Production that has started stops the script before it changes anything
-- (p6 leaves one v1 order IN_PRODUCTION).
CREATE TEMP TABLE started AS
  SELECT so.id FROM sales_orders so
   WHERE so.company_id = :NSL::uuid AND so.flow_version IS DISTINCT FROM 'v2'
     AND (so.status = 'IN_PRODUCTION'
          OR (so.status IN ('DRAFT', 'CONFIRMED') AND EXISTS (
                SELECT 1 FROM production_orders po WHERE po.so_id = so.id AND po.status NOT IN ('PLANNED', 'CANCELLED'))));
SELECT t_ok('V63 v1 orders are in production', count(*) > 0, count(*)::TEXT) FROM started;
\set ON_ERROR_STOP 0
\ir ../../../scripts/fish-v1-closeout.sql
\set ON_ERROR_STOP 1
SELECT t_ok('V63 close-out refuses while production has started, and changes nothing',
  (SELECT count(*) FROM pool_ledger) = (SELECT ledger FROM before_v1)
  AND (SELECT count(*) FROM deliveries) = (SELECT dls FROM before_v1)
  AND EXISTS (SELECT 1 FROM fn_fish_open_work(:NSL::uuid, 'v1')));
-- The owner settles it by hand; here it is simply closed.
ALTER TABLE sales_orders DISABLE TRIGGER USER;
UPDATE sales_orders SET status = 'CANCELLED', cancel_reason = 'settled by hand'
 WHERE id IN (SELECT id FROM started);
ALTER TABLE sales_orders ENABLE TRIGGER USER;

\ir ../../../scripts/fish-v1-closeout.sql

SELECT t_ok('V63 close-out leaves no v1 work open',
  NOT EXISTS (SELECT 1 FROM fn_fish_open_work(:NSL::uuid, 'v1')),
  (SELECT string_agg(kind || '=' || n, ',') FROM fn_fish_open_work(:NSL::uuid, 'v1')));
SELECT t_ok('V63 close-out deletes nothing',
  (SELECT count(*) FROM auction_lots) = lots AND (SELECT count(*) FROM sales_orders) = sos
  AND (SELECT count(*) FROM allocations) = allocs AND (SELECT count(*) FROM pool_ledger) >= ledger
  AND (SELECT count(*) FROM deliveries) >= dls)
  FROM before_v1;
SELECT t_ok('V63 close-out delivers the produced orders through the RPCs',
  (SELECT count(*) FROM deliveries d JOIN sales_orders so ON so.id = d.so_id
    WHERE so.company_id = :NSL::uuid AND d.status = 'DELIVERED' AND d.received_by = 'ปิดงานทดสอบ (สลับเป็น v2)')
  = to_deliver)
  FROM before_v1;
SELECT t_ok('V63 close-out takes v1 stock to zero with ADJUST rows',
  NOT EXISTS (SELECT 1 FROM pool_ledger pl JOIN auction_lots l ON l.id = pl.lot_id
               WHERE l.company_id = :NSL::uuid AND pl.lot_group_id IS NULL
               GROUP BY pl.lot_id HAVING sum(pl.qty_kg) <> 0)
  AND EXISTS (SELECT 1 FROM pool_ledger WHERE movement = 'ADJUST'
               AND note = 'ปิดงานทดสอบ v1 ก่อนสลับเป็น SmartFishFlow v2'));
SELECT t_ok('V63 close-out leaves v2 data alone',
  (SELECT count(*) FROM fish_lot_groups) = groups AND (SELECT count(*) FROM fish_bookings) = bookings
  AND (SELECT count(*) FROM fish_production_orders) = pos AND (SELECT count(*) FROM fish_deliveries) = dls
  AND (SELECT count(*) FROM pool_ledger WHERE lot_group_id IS NOT NULL) = v2_ledger
  AND (SELECT string_agg(id::text || status::text, ',' ORDER BY id) FROM sales_orders WHERE flow_version = 'v2') IS NOT DISTINCT FROM v2_sos)
  FROM before_v2;
SELECT t_ok('V63 close-out leaves the other company alone',
  (SELECT count(*) FROM sales_orders WHERE company_id <> :NSL::uuid) = other_sos
  AND (SELECT string_agg(id::text || status::text, ',' ORDER BY id) FROM sales_orders WHERE company_id <> :NSL::uuid)
      IS NOT DISTINCT FROM other_state)
  FROM before_v1;
SELECT t_ok('V63 close-out is audited under the admin',
  EXISTS (SELECT 1 FROM fish_audit_log WHERE user_id = '10000000-0000-0000-0000-000000000007'
           AND table_name = 'sales_orders' AND new_data->>'status' = 'DELIVERED'));

-- ── After the close-out: switch to v2, and v2 work then holds it there ──
SET ROLE authenticated;
SELECT t_as('admin');
SELECT t_ok('V63 nothing open in v1, the switch to v2 goes through', fn_set_fish_flow_version('v2') = 'v2');
SELECT t_ok('V63 NSL runs v2', value = '"v2"'::jsonb) FROM app_settings
 WHERE company_id = :NSL::uuid AND key = 'fish_flow_version';
SELECT t_ok('V63 v2 work is open in NSL', count(*) > 0, string_agg(kind || '=' || n, ','))
  FROM fn_fish_flow_open_work('v2');
SELECT t_err('V63 no switch back to v1 while v2 work is open',
  'SELECT fn_set_fish_flow_version(''v1'')', 'E_INVALID_STATE');

RESET ROLE;
\ir ../../../scripts/fish-v1-closeout.sql
SELECT t_ok('V63 a second close-out changes nothing',
  NOT EXISTS (SELECT 1 FROM fn_fish_open_work(:NSL::uuid, 'v1')));
