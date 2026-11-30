-- P2 (Module 1.0) tests: FR-1.1–1.5, BR-02, BR-13, RLS per SRS 3.1, ADJUST.
-- Run through run.sh, which stubs Supabase and seeds the users this expects.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''
\set TUNA '''20000000-0000-0000-0000-000000000002'''

SET ROLE authenticated;

-- ── FR-1.1 create ──
SELECT t_as('purchase');
CREATE TEMP TABLE IF NOT EXISTS tl AS SELECT * FROM fn_create_lot(DATE '2026-11-28', :SN, 'ท่าเรือมหาชัย', 100, 50, 200, 'ทดสอบ');
SELECT t_ok('FR-1.1 lot_no format', lot_no ~ ('^LOT-' || to_char(now() AT TIME ZONE 'Asia/Bangkok','YYYYMMDD') || '-001$'), lot_no) FROM tl;
SELECT t_ok('FR-1.1 status AUCTIONED', status = 'AUCTIONED') FROM tl;
SELECT t_ok('FR-1.2 total_cost = qty*price+other', total_cost = 5200.00, total_cost::text) FROM tl;
SELECT t_ok('FR-1.1 created_by is caller', created_by = auth.uid()) FROM tl;
SELECT t_err('FR-1.1 qty 0 refused',      $$SELECT fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'x', 0, 10)$$, 'E_QTY_INVALID');
SELECT t_err('FR-1.1 qty <0 refused',     $$SELECT fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'x', -1, 10)$$, 'E_QTY_INVALID');
SELECT t_err('FR-1.1 price <0 refused',   $$SELECT fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'x', 5, -1)$$, 'E_QTY_INVALID');
SELECT t_err('FR-1.1 other species tenant', $$SELECT fn_create_lot(current_date, '20000000-0000-0000-0000-000000000002', 'x', 5, 1)$$, 'E_NOT_FOUND');
SELECT t_ok('FR-1.1 price 0 allowed', (fn_create_lot(current_date, :SN, 'free', 5, 0)).unit_price = 0);

DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['ho_sales','sales','production','logistics','executive','inactive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-1.1 ' || r || ' cannot create',
      $q$SELECT fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'x', 5, 1)$q$, 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('admin');
SELECT t_ok('FR-1.1 admin can create', (fn_create_lot(current_date, :SN, 'admin', 10, 10)).status = 'AUCTIONED');

-- ── FR-1.2 update before receipt ──
SELECT t_as('purchase');
SELECT t_ok('FR-1.2 purchase edits AUCTIONED',
  (fn_update_lot((SELECT id FROM tl), DATE '2026-11-28', :SN, 'มหาชัย', 100, 52, 200, null)).total_cost = 5400.00);

-- ── FR-1.3 receive ──
SELECT t_err('FR-1.3 received 0 refused', format('SELECT fn_receive_lot(%L, 0)', (SELECT id FROM tl)), 'E_QTY_INVALID');
SELECT t_ok('FR-1.3 receive 98 -> IN_POOL', (fn_receive_lot((SELECT id FROM tl), 98)).status = 'IN_POOL');
SELECT t_ok('BR-13 cost_per_kg = total/received', cost_per_kg = round(5400/98.0, 4), cost_per_kg::text)
  FROM auction_lots WHERE id = (SELECT id FROM tl);
SELECT t_ok('FR-1.3 received_at set', received_at IS NOT NULL) FROM auction_lots WHERE id = (SELECT id FROM tl);
SELECT t_ok('FR-1.3 one RECEIVE ledger row +98',
  (SELECT count(*) = 1 AND sum(qty_kg) = 98 FROM pool_ledger WHERE lot_id = (SELECT id FROM tl) AND movement = 'RECEIVE'));
SELECT t_ok('BR-02 v_pool_balance on_hand/available 98', on_hand_kg = 98 AND held_kg = 0 AND available_kg = 98)
  FROM v_pool_balance WHERE lot_id = (SELECT id FROM tl);
SELECT t_err('FR-1.3 receive twice', format('SELECT fn_receive_lot(%L, 98)', (SELECT id FROM tl)), 'E_ALREADY_PROCESSED');
SELECT t_ok('FR-1.3 receive above auctioned allowed (decision 2)',
  (fn_receive_lot((SELECT id FROM auction_lots WHERE source_name='free'), 6)).received_qty_kg = 6);

-- ── FR-1.2 update after receipt ──
SELECT t_err('FR-1.2 purchase cannot edit IN_POOL',
  format($$SELECT fn_update_lot(%L, current_date, '20000000-0000-0000-0000-000000000001', 'x', 100, 60, 0, null)$$, (SELECT id FROM tl)), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_ok('FR-1.2 admin edit IN_POOL recomputes cost_per_kg',
  (fn_update_lot((SELECT id FROM tl), DATE '2026-11-28', :SN, 'มหาชัย', 100, 60, 0, 'แก้โดย admin')).cost_per_kg = round(6000/98.0, 4));

-- ── FR-1.4 cancel ──
SELECT t_as('purchase');
SELECT t_err('FR-1.4 cannot cancel IN_POOL', format($$SELECT fn_cancel_lot(%L, 'x')$$, (SELECT id FROM tl)), 'E_INVALID_STATE');
CREATE TEMP TABLE IF NOT EXISTS tc AS SELECT * FROM fn_create_lot(current_date, :SN, 'cancel me', 10, 10);
SELECT t_err('FR-1.4 reason required', format($$SELECT fn_cancel_lot(%L, '  ')$$, (SELECT id FROM tc)), 'E_INVALID_STATE');
SELECT t_ok('FR-1.4 cancel AUCTIONED', (fn_cancel_lot((SELECT id FROM tc), 'ประมูลซ้ำ')).status = 'CANCELLED');
SELECT t_err('FR-1.4 cancel twice', format($$SELECT fn_cancel_lot(%L, 'x')$$, (SELECT id FROM tc)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-1.4 receive cancelled', format($$SELECT fn_receive_lot(%L, 5)$$, (SELECT id FROM tc)), 'E_INVALID_STATE');
SELECT t_err('FR-1.4 edit cancelled', format($$SELECT fn_update_lot(%L, current_date, '20000000-0000-0000-0000-000000000001', 'x', 1, 1, 0, null)$$, (SELECT id FROM tc)), 'E_INVALID_STATE');
SELECT t_as('sales');
SELECT t_err('FR-1.4 sales cannot cancel', format($$SELECT fn_cancel_lot(%L, 'x')$$, (SELECT id FROM tl)), 'E_FORBIDDEN');

-- ── ADJUST (decision 1) ──
SELECT t_as('purchase');
SELECT t_err('ADJ purchase forbidden', format($$SELECT fn_adjust_pool(%L, -1, 'x')$$, (SELECT id FROM tl)), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_err('ADJ qty 0', format($$SELECT fn_adjust_pool(%L, 0, 'x')$$, (SELECT id FROM tl)), 'E_QTY_INVALID');
SELECT t_err('ADJ reason required', format($$SELECT fn_adjust_pool(%L, -1, '')$$, (SELECT id FROM tl)), 'E_INVALID_STATE');
SELECT t_err('ADJ AUCTIONED lot', format($$SELECT fn_adjust_pool(%L, 1, 'x')$$, (SELECT id FROM auction_lots WHERE source_name='admin')), 'E_INVALID_STATE');
SELECT t_ok('ADJ -10 ok', (fn_adjust_pool((SELECT id FROM tl), -10, 'ชั่งซ้ำ')).movement = 'ADJUST');
SELECT t_ok('ADJ balance 88', available_kg = 88) FROM v_pool_balance WHERE lot_id = (SELECT id FROM tl);
SELECT t_err('ADJ below zero refused', format($$SELECT fn_adjust_pool(%L, -88.001, 'x')$$, (SELECT id FROM tl)), 'E_INSUFFICIENT_STOCK');
SELECT t_ok('ADJ +2 ok', (fn_adjust_pool((SELECT id FROM tl), 2, 'พบเพิ่ม')).qty_kg = 2);

-- ── RLS visibility (SRS 3.1) ──
DO $$ DECLARE r TEXT; n_l INT; n_g INT; n_b INT; BEGIN
  FOREACH r IN ARRAY ARRAY['purchase','ho_sales','executive','admin','production','sales','logistics','purchase2','inactive'] LOOP
    PERFORM t_as(r);
    SELECT count(*) INTO n_l FROM auction_lots;
    SELECT count(*) INTO n_g FROM pool_ledger;
    SELECT count(*) INTO n_b FROM v_pool_balance;
    PERFORM t_ok('RLS ' || r || ' lots/ledger/balance = ' || n_l || '/' || n_g || '/' || n_b,
      CASE
        WHEN r IN ('purchase','ho_sales','executive','admin') THEN n_l > 0 AND n_g > 0 AND n_b > 0
        WHEN r = 'production' THEN n_l = 0 AND n_g = 0 AND n_b > 0
        ELSE n_l = 0 AND n_g = 0 AND n_b = 0
      END);
  END LOOP;
END $$;

-- ── Direct writes refused ──
SELECT t_as('admin');
SELECT t_err('WRITE insert auction_lots', $$INSERT INTO auction_lots (lot_no, auction_date, species_id, auctioned_qty_kg, unit_price) VALUES ('X', current_date, '20000000-0000-0000-0000-000000000001', 1, 1)$$, 'permission denied');
SELECT t_err('WRITE update auction_lots status', $$UPDATE auction_lots SET status = 'CANCELLED'$$, 'permission denied');
SELECT t_err('WRITE delete auction_lots', $$DELETE FROM auction_lots$$, 'permission denied');
SELECT t_err('WRITE insert pool_ledger', format($$INSERT INTO pool_ledger (lot_id, movement, qty_kg) VALUES (%L, 'ADJUST', 1000)$$, (SELECT id FROM tl)), 'permission denied');
SELECT t_err('WRITE internal helper not callable', $$SELECT fn_fish_require_role(ARRAY['admin']::app_role[])$$, 'permission denied');

RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON select auction_lots', $$SELECT * FROM auction_lots$$, 'permission denied');
SELECT t_err('ANON select v_pool_balance', $$SELECT * FROM v_pool_balance$$, 'permission denied');
SELECT t_err('ANON call fn_create_lot', $$SELECT fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'x', 1, 1)$$, 'permission denied');
SELECT t_err('ANON call fn_pool_balance_rows', $$SELECT * FROM fn_pool_balance_rows()$$, 'permission denied');
RESET ROLE;

-- ── Ledger is append-only and non-negative even for the owner ──
SELECT t_err('IMMUTABLE update', $$UPDATE pool_ledger SET qty_kg = 1$$, 'E_FORBIDDEN');
SELECT t_err('IMMUTABLE delete', $$DELETE FROM pool_ledger$$, 'E_FORBIDDEN');
SELECT t_err('IMMUTABLE truncate', $$TRUNCATE pool_ledger$$, 'E_FORBIDDEN');
SELECT t_err('NONNEG direct insert', format($$INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg) VALUES ('00000000-0000-0000-0000-000000000001', %L, 'CONSUME', -1000)$$, (SELECT id FROM tl)), 'E_INSUFFICIENT_STOCK');
SELECT t_err('LEDGER company must match lot', format($$INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg) VALUES ('00000000-0000-0000-0000-000000000002', %L, 'ADJUST', 1)$$, (SELECT id FROM tl)), 'E_INVALID_STATE');
SELECT t_err('LEDGER sign RECEIVE must be +', format($$INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg) VALUES ('00000000-0000-0000-0000-000000000001', %L, 'RECEIVE', -1)$$, (SELECT id FROM tl)), 'pool_ledger_sign_ck');

-- ── Constraints ──
SELECT t_err('CK IN_POOL needs receipt', format($$UPDATE auction_lots SET status = 'IN_POOL' WHERE id = %L$$, (SELECT id FROM auction_lots WHERE source_name='admin')), 'auction_lots_receipt_ck');
SELECT t_err('CK CANCELLED needs reason', format($$UPDATE auction_lots SET status = 'CANCELLED' WHERE id = %L$$, (SELECT id FROM auction_lots WHERE source_name='admin')), 'auction_lots_cancel_ck');

-- ── Audit (BR-12) ──
SELECT t_ok('AUDIT insert+updates recorded for lot',
  (SELECT count(*) FILTER (WHERE action='INSERT') = 1 AND count(*) FILTER (WHERE action='UPDATE') >= 3
     AND bool_and(user_id IS NOT NULL) FROM fish_audit_log WHERE record_id = (SELECT id FROM tl)));

-- ── Cost-free view ──
SELECT t_ok('VIEW v_pool_balance has no cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='v_pool_balance' AND column_name ~ 'cost|price'));
SELECT t_ok('VIEW v_pool_balance is security_invoker',
  (SELECT 'security_invoker=on' = ANY (reloptions) FROM pg_class WHERE relname='v_pool_balance'));

-- ── Second tenant numbering is independent ──
SET ROLE authenticated;
SELECT t_as('purchase2');
SELECT t_ok('TENANT purchase2 own LOT-...-001', (fn_create_lot(current_date, :TUNA, 'x', 1, 1)).lot_no LIKE '%-001');
SELECT t_err('TENANT purchase2 cannot receive NSL lot', format($$SELECT fn_receive_lot(%L, 1)$$, (SELECT id FROM tl)), 'E_NOT_FOUND');
RESET ROLE;
