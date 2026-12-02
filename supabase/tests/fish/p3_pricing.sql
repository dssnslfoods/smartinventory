-- P3 (Module 2.0) tests: FR-2.1–2.6, BR-14, RLS per SRS 3.1, cost-free
-- Broadcast. Run through run.sh after p2_lots.sql (reuses its users).
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set TUNA '''20000000-0000-0000-0000-000000000002'''
\set NSL '''00000000-0000-0000-0000-000000000001'''

SET ROLE authenticated;

-- ── Setup: a received lot (cost 50/kg) and one still AUCTIONED ──
SELECT t_as('purchase');
CREATE TEMP TABLE p3l AS SELECT * FROM fn_create_lot(current_date, :SN, 'p3', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM p3l), 100);
CREATE TEMP TABLE p3a AS SELECT * FROM fn_create_lot(current_date, :SN, 'p3-auctioned', 10, 10, 0);

-- ── FR-2.2 rules ──
SELECT t_err('RULE purchase cannot write',
  $$INSERT INTO price_rules (name, method, value, valid_from) VALUES ('x', 'markup_pct', 1, current_date)$$,
  'row-level security');
SELECT t_as('ho_sales');
INSERT INTO price_rules (name, species_id, method, value, valid_from) VALUES
  ('all +10%',           NULL, 'markup_pct',    10, current_date - 10),
  ('snapper +5/kg',      :SN,  'margin_per_kg',  5, current_date - 30),
  ('snapper future',     :SN,  'markup_pct',    50, current_date + 5);
INSERT INTO price_rules (name, species_id, method, value, valid_from, is_active) VALUES
  ('snapper inactive',   :SN,  'markup_pct',    99, current_date - 1, false);
SELECT t_ok('RULE ho_sales wrote 4', (SELECT count(*) = 4 FROM price_rules));
SELECT t_err('RULE other tenant species refused',
  $$INSERT INTO price_rules (name, species_id, method, value, valid_from) VALUES ('x', '20000000-0000-0000-0000-000000000002', 'markup_pct', 1, current_date)$$,
  'row-level security');
SELECT t_err('RULE valid_to before valid_from',
  $$INSERT INTO price_rules (name, method, value, valid_from, valid_to) VALUES ('x', 'markup_pct', 1, current_date, current_date - 1)$$,
  'price_rules_dates_ck');
SELECT t_err('RULE negative value', $$INSERT INTO price_rules (name, method, value, valid_from) VALUES ('x', 'markup_pct', -1, current_date)$$, 'check constraint');
SELECT t_as('executive');
DO $$ DECLARE n INT; BEGIN
  UPDATE price_rules SET name = name WHERE name = 'all +10%'; GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM t_ok('RULE executive can update', n = 1, n::text);
END $$;
SELECT t_as('purchase');
SELECT t_ok('RULE purchase reads rules', (SELECT count(*) = 4 FROM price_rules));
DO $$ DECLARE n INT; BEGIN
  UPDATE price_rules SET value = 0; GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM t_ok('RULE purchase update is a no-op', n = 0, n::text);
END $$;
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','production','logistics','purchase2'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM price_rules;
    PERFORM t_ok('RULE ' || r || ' reads 0 rules', n = 0, n::text);
  END LOOP;
END $$;

-- ── FR-2.1 request ──
SELECT t_as('purchase');
CREATE TEMP TABLE r1 AS SELECT * FROM fn_request_price((SELECT id FROM p3l));
SELECT t_ok('FR-2.1 PENDING with snapshot 50', status = 'PENDING' AND cost_per_kg_snapshot = 50) FROM r1;
SELECT t_ok('A-16 specific rule beats newer all-species rule', rule_id = (SELECT id FROM price_rules WHERE name = 'snapper +5/kg')) FROM r1;
SELECT t_ok('FR-2.2 suggested = cost + 5', suggested_price_per_kg = 55.00, suggested_price_per_kg::text) FROM r1;
SELECT t_ok('FR-2.1 requested_by is caller', requested_by = auth.uid() AND source = 'REQUEST') FROM r1;
SELECT t_err('FR-2.1 duplicate open request', format('SELECT fn_request_price(%L)', (SELECT id FROM p3l)), 'E_DUPLICATE_OPEN_REQUEST');
SELECT t_err('FR-2.1 AUCTIONED lot refused', format('SELECT fn_request_price(%L)', (SELECT id FROM p3a)), 'E_INVALID_STATE');
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['ho_sales','sales','production','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-2.1 ' || r || ' cannot request',
      format('SELECT fn_request_price(%L)', (SELECT id FROM auction_lots WHERE source_name = 'free')), 'E_FORBIDDEN');
  END LOOP;
END $$;
RESET ROLE;
SELECT t_ok('5.8 new request notifies ho_sales and executive',
  (SELECT count(*) = 2 AND bool_and(title = 'มีคำขอราคาใหม่') FROM notifications
    WHERE user_id IN ('10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000006')));
SET ROLE authenticated;

-- ── FR-2.3 decide ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','sales','production','logistics'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-2.3 ' || r || ' cannot decide',
      format('SELECT fn_decide_price(%L, true, 60, null)', (SELECT id FROM r1)), 'E_FORBIDDEN');
    PERFORM t_err('FR-2.6 ' || r || ' cannot set price',
      format($q$SELECT fn_set_lot_price(%L, 60, 'x')$q$, (SELECT id FROM p3l)), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('ho_sales');
SELECT t_err('FR-2.6 ho_sales cannot set price directly', format($$SELECT fn_set_lot_price(%L, 60, 'x')$$, (SELECT id FROM p3l)), 'E_FORBIDDEN');
SELECT t_err('FR-2.3 approve negative price', format('SELECT fn_decide_price(%L, true, -1, null)', (SELECT id FROM r1)), 'E_QTY_INVALID');
SELECT t_err('FR-2.3 reject needs reason', format($$SELECT fn_decide_price(%L, false, null, ' ')$$, (SELECT id FROM r1)), 'E_INVALID_STATE');
SELECT t_ok('FR-2.3 ho_sales approves 58',
  (fn_decide_price((SELECT id FROM r1), true, 58, 'ตามตลาด')).status = 'APPROVED');
SELECT t_ok('FR-2.3 decider and time recorded', decided_by = auth.uid() AND decided_at IS NOT NULL AND approved_price_per_kg = 58)
  FROM price_requests WHERE id = (SELECT id FROM r1);
SELECT t_err('FR-2.3 decide twice', format('SELECT fn_decide_price(%L, true, 59, null)', (SELECT id FROM r1)), 'E_ALREADY_PROCESSED');
RESET ROLE;
SELECT t_ok('5.8 approval notifies requester',
  (SELECT count(*) = 1 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000001' AND title = 'ราคาได้รับการอนุมัติ'));
-- realtime.send adds a random "id"; beyond that the payload is the lot id only.
SELECT t_ok('FR-2.4 broadcast sent, lot id only (+ realtime id)',
  (SELECT count(*) = 1
          AND bool_and(payload - 'id' = jsonb_build_object('lot_id', (SELECT id FROM p3l))
                       AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(payload) k) = ARRAY['id', 'lot_id']
                       AND private
                       AND topic = 'fish:prices:00000000-0000-0000-0000-000000000001')
     FROM realtime.messages WHERE event = 'price_changed'));   -- v46 adds 'stock_changed' on the same topic
SET ROLE authenticated;

-- ── FR-2.4 sales sees the price, never the cost ──
SELECT t_as('sales');
SELECT t_ok('FR-2.4 sales sees lot at 58 with 100 kg',
  (SELECT count(*) = 1 AND bool_and(approved_price_per_kg = 58 AND available_kg = 100)
     FROM v_sellable_lots WHERE lot_id = (SELECT id FROM p3l)));
SELECT t_ok('FR-2.4 sales reads no price_requests', (SELECT count(*) = 0 FROM price_requests));
SELECT t_ok('FR-2.4 sales reads no v_lot_current_price', (SELECT count(*) = 0 FROM v_lot_current_price));
SELECT t_ok('VIEW v_sellable_lots has no cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'v_sellable_lots' AND column_name ~ 'cost'));
SELECT t_ok('VIEW both P3 views are security_invoker',
  (SELECT bool_and('security_invoker=on' = ANY (reloptions)) FROM pg_class WHERE relname IN ('v_sellable_lots', 'v_lot_current_price')));
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['production','logistics','purchase2','inactive'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM v_sellable_lots;
    PERFORM t_ok('RLS ' || r || ' sees 0 sellable lots', n = 0, n::text);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','executive','admin'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM v_sellable_lots;
    PERFORM t_ok('RLS ' || r || ' sees sellable lots', n > 0, n::text);
  END LOOP;
END $$;

-- ── BR-14 a newer approval supersedes the old one ──
SELECT t_as('purchase');
CREATE TEMP TABLE r2 AS SELECT * FROM fn_request_price((SELECT id FROM p3l));
SELECT t_as('executive');
SELECT t_ok('BR-14 executive approves 60', (fn_decide_price((SELECT id FROM r2), true, 60, null)).approved_price_per_kg = 60);
SELECT t_ok('BR-14 first approval SUPERSEDED', status = 'SUPERSEDED') FROM price_requests WHERE id = (SELECT id FROM r1);
SELECT t_ok('BR-14 exactly one APPROVED', (SELECT count(*) = 1 FROM price_requests WHERE lot_id = (SELECT id FROM p3l) AND status = 'APPROVED'));

-- ── FR-2.3 reject path ──
SELECT t_as('purchase');
CREATE TEMP TABLE r3 AS SELECT * FROM fn_request_price((SELECT id FROM p3l));
SELECT t_as('ho_sales');
SELECT t_ok('FR-2.3 reject with reason', (fn_decide_price((SELECT id FROM r3), false, null, 'ต่ำเกินไป')).status = 'REJECTED');
SELECT t_ok('FR-2.3 reject keeps current price 60',
  (SELECT approved_price_per_kg = 60 FROM price_requests WHERE lot_id = (SELECT id FROM p3l) AND status = 'APPROVED'));
RESET ROLE;
SELECT t_ok('5.8 rejection notifies requester',
  (SELECT count(*) = 1 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000001' AND title = 'คำขอราคาถูกปฏิเสธ'));
SET ROLE authenticated;

-- ── FR-2.6 direct price ──
SELECT t_as('purchase');
CREATE TEMP TABLE r4 AS SELECT * FROM fn_request_price((SELECT id FROM p3l));
SELECT t_as('executive');
SELECT t_err('FR-2.6 reason required', format($$SELECT fn_set_lot_price(%L, 65, '')$$, (SELECT id FROM p3l)), 'E_INVALID_STATE');
SELECT t_err('FR-2.6 AUCTIONED lot refused', format($$SELECT fn_set_lot_price(%L, 65, 'x')$$, (SELECT id FROM p3a)), 'E_INVALID_STATE');
SELECT t_err('FR-2.6 negative price', format($$SELECT fn_set_lot_price(%L, -1, 'x')$$, (SELECT id FROM p3l)), 'E_QTY_INVALID');
CREATE TEMP TABLE d1 AS SELECT * FROM fn_set_lot_price((SELECT id FROM p3l), 65, 'นโยบายผู้บริหาร');
SELECT t_ok('FR-2.6 DIRECT, APPROVED, no requester, snapshot',
  source = 'DIRECT' AND status = 'APPROVED' AND requested_by IS NULL AND cost_per_kg_snapshot = 50
  AND decision_note = 'นโยบายผู้บริหาร') FROM d1;
SELECT t_ok('FR-2.6 pending request SUPERSEDED', status = 'SUPERSEDED') FROM price_requests WHERE id = (SELECT id FROM r4);
SELECT t_ok('FR-2.6 previous approval SUPERSEDED', status = 'SUPERSEDED') FROM price_requests WHERE id = (SELECT id FROM r2);
SELECT t_ok('FR-2.6 can request again after direct price', (fn_request_price((SELECT id FROM p3l))).status = 'PENDING') FROM (SELECT t_as('purchase')) x;
RESET ROLE;
SELECT t_ok('5.8 direct price notifies purchase and ho_sales',
  (SELECT count(*) = 2 FROM notifications WHERE title = 'ผู้บริหารกำหนดราคาขาย'
     AND user_id IN ('10000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000002')));
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_ok('FR-2.6 sales sees 65 at once', (SELECT approved_price_per_kg = 65 FROM v_sellable_lots WHERE lot_id = (SELECT id FROM p3l)));

-- ── FR-2.5 history ──
SELECT t_as('purchase');
SELECT t_ok('FR-2.5 purchase sees full lot history incl. DIRECT (6 rows)',
  (SELECT count(*) = 6 AND count(*) FILTER (WHERE source = 'DIRECT') = 1 FROM price_requests WHERE lot_id = (SELECT id FROM p3l)));
SELECT t_ok('v_lot_current_price = 65 DIRECT', (SELECT price_per_kg = 65 AND source = 'DIRECT' FROM v_lot_current_price WHERE lot_id = (SELECT id FROM p3l)));
SELECT t_as('purchase2');
SELECT t_ok('TENANT purchase2 sees no NSL price history', (SELECT count(*) = 0 FROM price_requests));
SELECT t_err('TENANT purchase2 cannot request NSL lot', format('SELECT fn_request_price(%L)', (SELECT id FROM p3l)), 'E_NOT_FOUND');

-- ── Direct writes refused ──
SELECT t_as('admin');
SELECT t_err('WRITE insert price_requests', format($$INSERT INTO price_requests (lot_id, cost_per_kg_snapshot) VALUES (%L, 1)$$, (SELECT id FROM p3l)), 'permission denied');
SELECT t_err('WRITE update price_requests', $$UPDATE price_requests SET approved_price_per_kg = 1$$, 'permission denied');
SELECT t_err('WRITE internal suggestion helper', $$SELECT * FROM fn_price_suggestion(null, null, 1)$$, 'permission denied');

-- ── Sold out lots leave v_sellable_lots ──
SELECT fn_adjust_pool((SELECT id FROM p3l), -100, 'ขายหมด');
SELECT t_as('sales');
SELECT t_ok('v_sellable_lots hides lot with 0 kg', (SELECT count(*) = 0 FROM v_sellable_lots WHERE lot_id = (SELECT id FROM p3l)));

-- ── Broadcast channel authorization ──
SELECT set_config('realtime.topic', 'fish:prices:00000000-0000-0000-0000-000000000001', false);
SELECT t_ok('RT sales receives own company topic', (SELECT count(*) > 0 FROM realtime.messages));
SELECT t_err('RT sales cannot send', $$INSERT INTO realtime.messages (topic, extension, payload, event, private) VALUES ('fish:prices:00000000-0000-0000-0000-000000000001', 'broadcast', '{}', 'price_changed', true)$$, 'row-level security');
SELECT t_as('production');
SELECT t_ok('RT production receives nothing', (SELECT count(*) = 0 FROM realtime.messages));
SELECT t_as('purchase2');
SELECT t_ok('RT other tenant cannot join NSL topic', (SELECT count(*) = 0 FROM realtime.messages));
SELECT t_as('sales');
SELECT set_config('realtime.topic', 'fish:prices:00000000-0000-0000-0000-000000000002', false);
SELECT t_ok('RT sales cannot join another company topic', (SELECT count(*) = 0 FROM realtime.messages));
SELECT set_config('realtime.topic', '', false);

-- ── anon ──
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON v_sellable_lots', $$SELECT * FROM v_sellable_lots$$, 'permission denied');
SELECT t_err('ANON price_rules', $$SELECT * FROM price_rules$$, 'permission denied');
SELECT t_err('ANON fn_request_price', $$SELECT fn_request_price(null)$$, 'permission denied');
SELECT t_err('ANON fn_sellable_lots_rows', $$SELECT * FROM fn_sellable_lots_rows()$$, 'permission denied');
RESET ROLE;

-- ── Audit (BR-12) ──
SELECT t_ok('AUDIT price_requests and price_rules recorded',
  (SELECT count(DISTINCT table_name) = 2 FROM fish_audit_log WHERE table_name IN ('price_requests', 'price_rules')));
