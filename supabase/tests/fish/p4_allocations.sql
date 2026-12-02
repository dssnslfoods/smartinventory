-- P4 (Module 3.0) tests: FR-3.1–3.6, BR-02–BR-06, RLS per SRS 3.1, lazy
-- expiry. Run through run.sh after p3_pricing.sql (reuses its users).
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set TUNA '''20000000-0000-0000-0000-000000000002'''
\set SALES '''10000000-0000-0000-0000-000000000003'''
\set SALES2 '''10000000-0000-0000-0000-000000000010'''
\set PURCHASE '''10000000-0000-0000-0000-000000000001'''

SET ROLE authenticated;

-- ── Setup ──
SELECT t_as('admin');
INSERT INTO fish_species (id, company_id, code, name_th) VALUES ('20000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'GROUPER', 'ปลาเก๋า');
SELECT t_as('purchase');
CREATE TEMP TABLE la AS SELECT * FROM fn_create_lot(current_date, :SN, 'p4-a', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM la), 100);
CREATE TEMP TABLE lg AS SELECT * FROM fn_create_lot(current_date, '20000000-0000-0000-0000-000000000003', 'p4-grouper', 40, 80, 0);
SELECT fn_receive_lot((SELECT id FROM lg), 40);
CREATE TEMP TABLE lx AS SELECT * FROM fn_create_lot(current_date, :SN, 'p4-auctioned', 10, 10, 0);
CREATE TEMP TABLE lc AS SELECT * FROM fn_create_lot(current_date, :SN, 'p4-concurrency', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM lc), 100);
SELECT t_as('executive');
SELECT fn_set_lot_price((SELECT id FROM la), 70, 'p4');

-- ── FR-3.1 demands ──
SELECT t_as('sales');
INSERT INTO customers (company_id, code, name) VALUES ('00000000-0000-0000-0000-000000000001', 'C001', 'ร้านทดสอบ');
CREATE TEMP TABLE d1 AS SELECT * FROM fn_create_demand(:SN, 60, current_date + 3, (SELECT id FROM customers WHERE code = 'C001'), 'ลูกค้าประจำ');
SELECT t_ok('FR-3.1 DMD no + OPEN + owner',
  demand_no ~ ('^DMD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-001$')
  AND status = 'OPEN' AND sales_user_id = auth.uid(), demand_no) FROM d1;
SELECT t_err('FR-3.1 qty 0',            $$SELECT fn_create_demand('20000000-0000-0000-0000-000000000001', 0, current_date)$$, 'E_QTY_INVALID');
SELECT t_err('FR-3.1 needed_date null', $$SELECT fn_create_demand('20000000-0000-0000-0000-000000000001', 1, null)$$, 'E_INVALID_STATE');
SELECT t_err('FR-3.1 other tenant species', $$SELECT fn_create_demand('20000000-0000-0000-0000-000000000002', 1, current_date)$$, 'E_NOT_FOUND');
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','executive','admin','production','logistics'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-3.1 ' || r || ' cannot create demand',
      $q$SELECT fn_create_demand('20000000-0000-0000-0000-000000000001', 1, current_date)$q$, 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('sales');
-- v48: every demand names its customer.
SELECT t_err('v48 demand without a customer',
  $$SELECT fn_create_demand('20000000-0000-0000-0000-000000000001', 1, current_date)$$, 'E_CUSTOMER_REQUIRED');
SELECT t_err('v48 demand with another tenant''s customer',
  $$SELECT fn_create_demand('20000000-0000-0000-0000-000000000001', 1, current_date, '00000000-0000-0000-0000-0000000000ff')$$, 'E_NOT_FOUND');
CREATE TEMP TABLE d2 AS SELECT * FROM fn_create_demand(:SN, 20, current_date + 1, (SELECT id FROM customers WHERE code = 'C001'));
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','sales2','purchase','ho_sales','executive','admin','production','logistics','purchase2'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM fish_demands;
    PERFORM t_ok('RLS demands ' || r || ' = ' || n,
      CASE WHEN r IN ('sales','purchase','ho_sales','executive','admin') THEN n = 2 ELSE n = 0 END);
  END LOOP;
END $$;

-- v49: an allocation needs a demand, and the demand needs a customer. A
-- roomy one per sales user, so the tests below can keep allocating against it.
SELECT t_as('sales');
CREATE TEMP TABLE db AS SELECT * FROM fn_create_demand(:SN, 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C001'));
SELECT t_as('sales2');
CREATE TEMP TABLE dbg AS SELECT * FROM fn_create_demand('20000000-0000-0000-0000-000000000003', 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C001'));

-- ── FR-3.2 allocate ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','production','logistics','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-3.2 ' || r || ' is not an allocator',
      format('SELECT fn_allocate(%L, %L, 1)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003'), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('ho_sales');
CREATE TEMP TABLE a1 AS SELECT * FROM fn_allocate((SELECT id FROM la), :SALES, 50, (SELECT id FROM d1));
SELECT t_ok('FR-3.2 ALC no + ALLOCATED + allocated_by + no expiry by default',
  allocation_no ~ '^ALC-\d{8}-001$' AND status = 'ALLOCATED' AND allocated_by = auth.uid() AND expires_at IS NULL, allocation_no) FROM a1;
SELECT t_ok('BR-02/04 held at once: on_hand 100, held 50, available 50',
  on_hand_kg = 100 AND held_kg = 50 AND available_kg = 50, on_hand_kg || '/' || held_kg || '/' || available_kg)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM la);
SELECT t_err('BR-03 over available', format('SELECT fn_allocate(%L, %L, 50.001, %L)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003', (SELECT id FROM db)), 'E_INSUFFICIENT_STOCK');
SELECT t_err('FR-3.2 qty 0', format('SELECT fn_allocate(%L, %L, 0)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003'), 'E_QTY_INVALID');
SELECT t_err('FR-3.2 AUCTIONED lot', format('SELECT fn_allocate(%L, %L, 1)', (SELECT id FROM lx), '10000000-0000-0000-0000-000000000003'), 'E_INVALID_STATE');
SELECT t_err('FR-3.2 receiver must be sales', format('SELECT fn_allocate(%L, %L, 1)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000001'), 'E_NOT_FOUND');
SELECT t_err('D2 demand of another sales user', format('SELECT fn_allocate(%L, %L, 1, %L)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000010', (SELECT id FROM d1)), 'E_INVALID_STATE');
SELECT t_err('D2 demand of another species', format('SELECT fn_allocate(%L, %L, 1, %L)', (SELECT id FROM lg), '10000000-0000-0000-0000-000000000003', (SELECT id FROM d1)), 'E_INVALID_STATE');
SELECT t_as('purchase');
CREATE TEMP TABLE a2 AS SELECT * FROM fn_allocate((SELECT id FROM la), :SALES, 10, (SELECT id FROM d1));
SELECT t_ok('D1 demand FULFILLED at 60/60', status = 'FULFILLED') FROM fish_demands WHERE id = (SELECT id FROM d1);
SELECT t_err('D2 FULFILLED demand refuses more', format('SELECT fn_allocate(%L, %L, 1, %L)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003', (SELECT id FROM d1)), 'E_INVALID_STATE');
-- v49: no demand, no customer, no allocation.
SELECT t_as('ho_sales');
SELECT t_err('v49 allocate with no demand',
  format('SELECT fn_allocate(%L, %L, 1)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003'), 'E_CUSTOMER_REQUIRED');
RESET ROLE;
UPDATE fish_demands SET customer_id = NULL WHERE id = (SELECT id FROM db);
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_err('v49 allocate against a demand with no customer',
  format('SELECT fn_allocate(%L, %L, 1, %L)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003', (SELECT id FROM db)), 'E_CUSTOMER_REQUIRED');
RESET ROLE;
UPDATE fish_demands SET customer_id = (SELECT id FROM customers WHERE code = 'C001') WHERE id = (SELECT id FROM db);
SET ROLE authenticated;

SELECT t_as('purchase2');
SELECT t_err('TENANT purchase2 cannot allocate NSL lot', format('SELECT fn_allocate(%L, %L, 1)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003'), 'E_NOT_FOUND');
RESET ROLE;
SELECT t_ok('5.8 sales notified of both allocations',
  (SELECT count(*) = 2 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000003' AND title = 'ได้รับสิทธิการจองปลา'));
SET ROLE authenticated;

-- ── FR-3.3 confirm / reject ──
SELECT t_as('sales2');
SELECT t_err('BR-05 sales B confirms sales A', format('SELECT fn_confirm_allocation(%L)', (SELECT id FROM a1)), 'E_NOT_OWNER');
SELECT t_err('BR-05 sales B rejects sales A', format($$SELECT fn_reject_allocation(%L, 'x')$$, (SELECT id FROM a1)), 'E_NOT_OWNER');
SELECT t_as('ho_sales');
SELECT t_err('FR-3.3 ho_sales cannot confirm', format('SELECT fn_confirm_allocation(%L)', (SELECT id FROM a1)), 'E_FORBIDDEN');
SELECT t_as('sales');
SELECT t_ok('FR-3.3 owner confirms', (fn_confirm_allocation((SELECT id FROM a1))).status = 'CONFIRMED');
SELECT t_ok('FR-3.3 confirmed_at set', confirmed_at IS NOT NULL) FROM allocations WHERE id = (SELECT id FROM a1);
SELECT t_err('FR-3.3 confirm twice', format('SELECT fn_confirm_allocation(%L)', (SELECT id FROM a1)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-3.3 reject a confirmed one', format($$SELECT fn_reject_allocation(%L, 'x')$$, (SELECT id FROM a1)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-3.3 reject needs reason', format($$SELECT fn_reject_allocation(%L, ' ')$$, (SELECT id FROM a2)), 'E_INVALID_STATE');
SELECT t_ok('FR-3.3 owner rejects', (fn_reject_allocation((SELECT id FROM a2), 'ลูกค้ายกเลิก')).status = 'CANCELLED');
SELECT t_ok('D1 back to OPEN at 50/60', status = 'OPEN') FROM fish_demands WHERE id = (SELECT id FROM d1);
RESET ROLE;
SELECT t_ok('5.8 confirm notifies allocator (ho_sales)',
  (SELECT count(*) = 1 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000002' AND title = 'ฝ่ายขายยืนยันรับสิทธิแล้ว'));
SELECT t_ok('5.8 reject notifies allocator (purchase)',
  (SELECT count(*) = 1 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000001' AND title = 'ฝ่ายขายปฏิเสธสิทธิ'));
SET ROLE authenticated;

-- ── FR-3.4 balances ──
SELECT t_as('ho_sales');
SELECT t_ok('FR-3.4 after reject: held 50 (confirmed), available 50',
  held_kg = 50 AND available_kg = 50, held_kg || '/' || available_kg) FROM v_pool_balance WHERE lot_id = (SELECT id FROM la);
SELECT t_as('sales');
SELECT t_ok('FR-3.4 v_sellable_lots shows available 50',
  (SELECT available_kg = 50 FROM v_sellable_lots WHERE lot_id = (SELECT id FROM la)));
SELECT t_as('admin');
SELECT t_err('BR-04 adjust cannot take held stock', format($$SELECT fn_adjust_pool(%L, -50.001, 'x')$$, (SELECT id FROM la)), 'E_INSUFFICIENT_STOCK');

-- ── v_allocations / v_user_directory ──
SELECT t_as('sales');
SELECT t_ok('VIEW sales sees own allocations with lot_no and price',
  (SELECT count(*) = 2 AND bool_and(lot_no IS NOT NULL AND species IS NOT NULL AND approved_price_per_kg = 70) FROM v_allocations));
SELECT t_ok('VIEW sales reads allocations table: own only', (SELECT count(*) = 2 FROM allocations));
SELECT t_ok('VIEW sales sees no directory', (SELECT count(*) = 0 FROM v_user_directory));
SELECT t_as('sales2');
SELECT t_ok('VIEW sales2 sees none of sales A', (SELECT count(*) = 0 FROM v_allocations) AND (SELECT count(*) = 0 FROM allocations));
SELECT t_as('ho_sales');
SELECT t_ok('VIEW ho_sales sees all + names', (SELECT count(*) = 2 AND bool_and(sales_name = 'sales' AND allocated_by_name IS NOT NULL) FROM v_allocations));
SELECT t_ok('VIEW directory lists both sales users', (SELECT count(*) = 2 FROM v_user_directory WHERE role = 'sales'));
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['production','logistics','purchase2','inactive'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM v_allocations;
    PERFORM t_ok('RLS v_allocations ' || r || ' = 0', n = 0, n::text);
    SELECT count(*) INTO n FROM allocations;
    PERFORM t_ok('RLS allocations ' || r || ' = 0', n = 0, n::text);
  END LOOP;
END $$;
SELECT t_ok('VIEW v_allocations has no cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'v_allocations' AND column_name ~ 'cost'));
SELECT t_ok('VIEW P4 views are security_invoker',
  (SELECT bool_and('security_invoker=on' = ANY (reloptions)) FROM pg_class WHERE relname IN ('v_allocations', 'v_user_directory')));

-- ── FR-3.5 cancel (admin) ──
SELECT t_as('ho_sales');
SELECT t_err('FR-3.5 ho_sales cannot cancel', format($$SELECT fn_cancel_allocation(%L, 'x')$$, (SELECT id FROM a1)), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_err('FR-3.5 reason required', format($$SELECT fn_cancel_allocation(%L, '')$$, (SELECT id FROM a1)), 'E_INVALID_STATE');
SELECT t_ok('FR-3.5 admin cancels a CONFIRMED one', (fn_cancel_allocation((SELECT id FROM a1), 'ทดสอบ')).status = 'CANCELLED');
SELECT t_err('FR-3.5 cancel twice', format($$SELECT fn_cancel_allocation(%L, 'x')$$, (SELECT id FROM a1)), 'E_ALREADY_PROCESSED');
SELECT t_ok('FR-3.5 stock back: available 100', available_kg = 100) FROM v_pool_balance WHERE lot_id = (SELECT id FROM la);

-- ── BR-06 lazy expiry ──
SELECT t_as('admin');
INSERT INTO app_settings (company_id, key, value) VALUES ('00000000-0000-0000-0000-000000000001', 'allocation_hold_hours', '1'::jsonb);
SELECT t_as('ho_sales');
CREATE TEMP TABLE a3 AS SELECT * FROM fn_allocate((SELECT id FROM la), :SALES, 20, (SELECT id FROM d2));
SELECT t_ok('BR-06 expires_at ~ now + 1h', expires_at BETWEEN now() + interval '59 minutes' AND now() + interval '61 minutes') FROM a3;
SELECT t_ok('D1 d2 FULFILLED at 20/20', status = 'FULFILLED') FROM fish_demands WHERE id = (SELECT id FROM d2);
-- Simulate the clock passing expires_at.
RESET ROLE;
UPDATE allocations SET expires_at = now() - interval '1 minute' WHERE id = (SELECT id FROM a3);
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT t_ok('BR-06 past expiry stops holding at once', held_kg = 0 AND available_kg = 100) FROM v_pool_balance WHERE lot_id = (SELECT id FROM la);
SELECT t_ok('BR-06 v_allocations flags it', (SELECT is_expired AND status = 'ALLOCATED' FROM v_allocations WHERE id = (SELECT id FROM a3)));
SELECT t_as('sales');
SELECT t_err('BR-05 confirm expired', format('SELECT fn_confirm_allocation(%L)', (SELECT id FROM a3)), 'E_EXPIRED');
SELECT t_err('BR-05 reject expired', format($$SELECT fn_reject_allocation(%L, 'x')$$, (SELECT id FROM a3)), 'E_EXPIRED');
SELECT t_as('ho_sales');
SELECT t_err('FR-3.5 expire is admin only', 'SELECT fn_expire_allocations()', 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_ok('FR-3.5 admin expire marks 1', fn_expire_allocations() = 1);
SELECT t_ok('FR-3.5 now EXPIRED', status = 'EXPIRED') FROM allocations WHERE id = (SELECT id FROM a3);
SELECT t_ok('D1 d2 back to OPEN after expiry', status = 'OPEN') FROM fish_demands WHERE id = (SELECT id FROM d2);
SELECT t_as('sales');
SELECT t_err('BR-05 confirm marked EXPIRED', format('SELECT fn_confirm_allocation(%L)', (SELECT id FROM a3)), 'E_EXPIRED');
-- Lazy: fn_allocate marks stale rows itself.
SELECT t_as('ho_sales');
CREATE TEMP TABLE a4 AS SELECT * FROM fn_allocate((SELECT id FROM lg), :SALES2, 5, (SELECT id FROM dbg));
RESET ROLE;
UPDATE allocations SET expires_at = now() - interval '1 minute' WHERE id = (SELECT id FROM a4);
SET ROLE authenticated;
SELECT t_as('ho_sales');
SELECT fn_allocate((SELECT id FROM lg), :SALES2, 1, (SELECT id FROM dbg));
SELECT t_ok('BR-06 fn_allocate expired the stale row', status = 'EXPIRED') FROM allocations WHERE id = (SELECT id FROM a4);
-- Scheduler path: no JWT, every company.
RESET ROLE;
SELECT t_as('');
UPDATE allocations SET expires_at = now() - interval '1 minute'
 WHERE status = 'ALLOCATED' AND lot_id = (SELECT id FROM lg);
SELECT t_ok('FR-3.5 scheduler path (no JWT) expires', fn_expire_allocations() = 1);
SET ROLE authenticated;
SELECT t_as('admin');
DELETE FROM app_settings WHERE key = 'allocation_hold_hours';

-- ── A-01 allocator_roles setting ──
INSERT INTO app_settings (company_id, key, value) VALUES ('00000000-0000-0000-0000-000000000001', 'allocator_roles', '["ho_sales"]'::jsonb);
SELECT t_as('purchase');
SELECT t_err('A-01 purchase removed from allocator_roles', format('SELECT fn_allocate(%L, %L, 1)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003'), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_ok('A-01 admin always allocates', (fn_allocate((SELECT id FROM la), :SALES, 1, (SELECT id FROM db))).status = 'ALLOCATED');
DELETE FROM app_settings WHERE key = 'allocator_roles';

-- ── fn_cancel_demand (decision 1) ──
SELECT t_as('sales2');
SELECT t_err('DEMAND sales B cancels A', format($$SELECT fn_cancel_demand(%L, 'x')$$, (SELECT id FROM d1)), 'E_NOT_OWNER');
SELECT t_as('ho_sales');
SELECT t_err('DEMAND ho_sales cannot cancel', format($$SELECT fn_cancel_demand(%L, 'x')$$, (SELECT id FROM d1)), 'E_FORBIDDEN');
SELECT t_as('sales');
SELECT t_err('DEMAND reason required', format($$SELECT fn_cancel_demand(%L, '')$$, (SELECT id FROM d1)), 'E_INVALID_STATE');
SELECT t_ok('DEMAND owner cancels OPEN', (fn_cancel_demand((SELECT id FROM d1), 'ลูกค้าเปลี่ยนใจ')).status = 'CANCELLED');
SELECT t_err('DEMAND cancel twice', format($$SELECT fn_cancel_demand(%L, 'x')$$, (SELECT id FROM d1)), 'E_ALREADY_PROCESSED');
SELECT t_as('ho_sales');
SELECT t_err('DEMAND cancelled refuses allocation', format('SELECT fn_allocate(%L, %L, 1, %L)', (SELECT id FROM la), '10000000-0000-0000-0000-000000000003', (SELECT id FROM d1)), 'E_INVALID_STATE');

-- ── Direct writes and internal helpers refused ──
SELECT t_as('admin');
SELECT t_err('WRITE insert allocations', format($$INSERT INTO allocations (allocation_no, lot_id, sales_user_id, qty_kg) VALUES ('X', %L, '10000000-0000-0000-0000-000000000003', 1)$$, (SELECT id FROM la)), 'permission denied');
SELECT t_err('WRITE update allocations', $$UPDATE allocations SET status = 'CONFIRMED'$$, 'permission denied');
SELECT t_err('WRITE insert fish_demands', $$INSERT INTO fish_demands (demand_no, sales_user_id, species_id, qty_kg, needed_date) VALUES ('X', '10000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 1, current_date)$$, 'permission denied');
SELECT t_err('WRITE fn_refresh_demand internal', $$SELECT fn_refresh_demand(null)$$, 'permission denied');
SELECT t_err('WRITE fn_expire_allocations_for internal', $$SELECT fn_expire_allocations_for(null)$$, 'permission denied');
SELECT t_err('WRITE fn_alloc_held_by_lot internal', $$SELECT * FROM fn_alloc_held_by_lot()$$, 'permission denied');
SELECT t_err('WRITE fn_is_allocator internal', $$SELECT fn_is_allocator(null, 'admin')$$, 'permission denied');

-- ── anon ──
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON v_allocations', $$SELECT * FROM v_allocations$$, 'permission denied');
SELECT t_err('ANON v_user_directory', $$SELECT * FROM v_user_directory$$, 'permission denied');
SELECT t_err('ANON fish_demands', $$SELECT * FROM fish_demands$$, 'permission denied');
SELECT t_err('ANON fn_allocate', $$SELECT fn_allocate(null, null, 1)$$, 'permission denied');
SELECT t_err('ANON fn_expire_allocations', $$SELECT fn_expire_allocations()$$, 'permission denied');
RESET ROLE;

-- ── Audit (BR-12) ──
SELECT t_ok('AUDIT allocations and fish_demands recorded',
  (SELECT count(DISTINCT table_name) = 2 FROM fish_audit_log WHERE table_name IN ('allocations', 'fish_demands')));
