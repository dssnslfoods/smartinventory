-- P7 (Module 6.0) tests: FR-6.1–6.4, BR-10, proof-photo storage, RLS per SRS
-- 3.1. Run through run.sh after p6_production.sql: uses the SO that P6 left
-- READY_TO_SHIP (40 + 30 kg ordered, 36 + 33 kg output).
\set ON_ERROR_STOP 1

CREATE TEMP TABLE zs AS SELECT * FROM sales_orders WHERE status = 'READY_TO_SHIP';
CREATE TEMP TABLE zl AS SELECT pol.* FROM production_order_lines pol JOIN auction_lots l ON l.id = pol.lot_id WHERE l.source_name = 'p6-concurrency';
CREATE TEMP TABLE zdraft AS SELECT id FROM sales_orders WHERE status = 'IN_PRODUCTION' LIMIT 1;
CREATE TEMP TABLE path (p TEXT);
GRANT SELECT ON zs, zl, zdraft, path TO authenticated, anon;
GRANT INSERT ON path TO authenticated;
SELECT t_ok('SETUP one READY_TO_SHIP SO from P6', (SELECT count(*) = 1 FROM zs));

SET ROLE authenticated;

-- ── v_so_for_delivery ──
SELECT t_as('logistics');
SELECT t_ok('VIEW logistics: ordered 40 + 30, output 36 + 33 (decision 1)',
  (SELECT count(*) = 2 AND sum(ordered_qty_kg) = 70 AND sum(output_qty_kg) = 69 AND bool_and(customer_name = 'ร้านมีที่อยู่')
     FROM v_so_for_delivery WHERE so_id = (SELECT id FROM zs)));
SELECT t_ok('VIEW no price or cost column',
  NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'v_so_for_delivery' AND column_name ~ 'price|cost|amount'));
SELECT t_ok('VIEW is security_invoker', (SELECT 'security_invoker=on' = ANY (reloptions) FROM pg_class WHERE relname = 'v_so_for_delivery'));
SELECT t_ok('VIEW logistics cannot read sales_orders / lots', (SELECT count(*) = 0 FROM sales_orders) AND (SELECT count(*) = 0 FROM auction_lots));
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','sales2','ho_sales','executive','admin','purchase','production','purchase2','inactive'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM v_so_for_delivery;
    PERFORM t_ok('RLS v_so_for_delivery ' || r || ' = ' || n,
      CASE WHEN r IN ('sales','ho_sales','executive','admin') THEN n = 2 ELSE n = 0 END);
  END LOOP;
END $$;

-- ── FR-6.1 plan ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','ho_sales','purchase','production','executive'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('FR-6.1 ' || r || ' cannot plan', format('SELECT fn_plan_delivery(%L, current_date)', (SELECT id FROM zs)), 'E_FORBIDDEN');
  END LOOP;
END $$;
SELECT t_as('logistics');
SELECT t_err('FR-6.1 SO not READY_TO_SHIP', format('SELECT fn_plan_delivery(%L, current_date)', (SELECT id FROM zdraft)), 'E_INVALID_STATE');
SELECT t_err('FR-6.1 date required', format('SELECT fn_plan_delivery(%L, null)', (SELECT id FROM zs)), 'E_INVALID_STATE');
SELECT t_err('FR-6.1 stop_seq > 0', format('SELECT fn_plan_delivery(%L, current_date, null, null, null, 0)', (SELECT id FROM zs)), 'E_QTY_INVALID');
CREATE TEMP TABLE dl1 AS SELECT * FROM fn_plan_delivery((SELECT id FROM zs), current_date, 'สายเหนือ', 'กข 1234', 'สมชาย', 2);
SELECT t_ok('FR-6.2 DL-YYYYMMDD-001, PLANNED',
  delivery_no = 'DL-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-001' AND status = 'PLANNED', delivery_no) FROM dl1;
SELECT t_err('BR-10 second live delivery', format('SELECT fn_plan_delivery(%L, current_date)', (SELECT id FROM zs)), 'E_INVALID_STATE');
SELECT t_ok('FR-6.1 SO stays READY_TO_SHIP until dispatch', (SELECT bool_and(so_status = 'READY_TO_SHIP') FROM v_so_for_delivery WHERE so_id = (SELECT id FROM zs)));

-- ── decision 2: edit while PLANNED ──
SELECT t_ok('D2 edit plan', (fn_update_delivery_plan((SELECT id FROM dl1), current_date + 1, 'สายใต้', 'ขค 99', 'สมหญิง', 1)).driver_name = 'สมหญิง');
SELECT t_as('sales');
SELECT t_err('D2 sales cannot edit', format('SELECT fn_update_delivery_plan(%L, current_date, null, null, null, null)', (SELECT id FROM dl1)), 'E_FORBIDDEN');

-- ── FR-6.3 tracking ──
SELECT t_as('logistics');
SELECT t_err('FR-6.3 cannot skip to IN_TRANSIT', format($$SELECT fn_update_delivery_status(%L, 'IN_TRANSIT')$$, (SELECT id FROM dl1)), 'E_INVALID_STATE');
SELECT t_err('FR-6.3 DELIVERED needs its own RPC', format($$SELECT fn_update_delivery_status(%L, 'DELIVERED')$$, (SELECT id FROM dl1)), 'E_INVALID_STATE');
SELECT t_err('FR-6.4 PLANNED cannot fail', format($$SELECT fn_fail_delivery(%L, 'x')$$, (SELECT id FROM dl1)), 'E_INVALID_STATE');
SELECT t_ok('FR-6.3 dispatch', (fn_update_delivery_status((SELECT id FROM dl1), 'DISPATCHED', 'ออกรถ')).dispatched_at IS NOT NULL);
SELECT t_ok('FR-6.3 SO IN_DELIVERY', (SELECT bool_and(so_status = 'IN_DELIVERY') FROM v_so_for_delivery WHERE so_id = (SELECT id FROM zs)));
SELECT t_err('FR-6.3 dispatch twice', format($$SELECT fn_update_delivery_status(%L, 'DISPATCHED')$$, (SELECT id FROM dl1)), 'E_ALREADY_PROCESSED');
SELECT t_err('D2 no edit after dispatch', format('SELECT fn_update_delivery_plan(%L, current_date, null, null, null, null)', (SELECT id FROM dl1)), 'E_INVALID_STATE');
SELECT t_err('FR-6.4 confirm before IN_TRANSIT', format($$SELECT fn_confirm_delivery(%L, 'ผู้รับ')$$, (SELECT id FROM dl1)), 'E_INVALID_STATE');

-- ── FR-6.4 fail, then a new delivery (BR-10) ──
SELECT t_err('FR-6.4 fail needs reason', format($$SELECT fn_fail_delivery(%L, ' ')$$, (SELECT id FROM dl1)), 'E_INVALID_STATE');
SELECT t_ok('FR-6.4 fail', (fn_fail_delivery((SELECT id FROM dl1), 'ลูกค้าปิดร้าน')).status = 'FAILED');
SELECT t_ok('FR-6.4 SO back to READY_TO_SHIP', (SELECT bool_and(so_status = 'READY_TO_SHIP') FROM v_so_for_delivery WHERE so_id = (SELECT id FROM zs)));
SELECT t_err('FR-6.4 fail twice', format($$SELECT fn_fail_delivery(%L, 'x')$$, (SELECT id FROM dl1)), 'E_ALREADY_PROCESSED');
CREATE TEMP TABLE dl2 AS SELECT * FROM fn_plan_delivery((SELECT id FROM zs), current_date + 1);
SELECT t_ok('BR-10 new delivery after FAILED', delivery_no LIKE '%-002') FROM dl2;
SELECT fn_update_delivery_status((SELECT id FROM dl2), 'DISPATCHED');
INSERT INTO path SELECT company_id || '/' || id || '/photo.jpg' FROM dl2;
SELECT t_err('STORAGE no upload before IN_TRANSIT', format($$INSERT INTO storage.objects (bucket_id, name) VALUES ('delivery-proof', %L)$$, (SELECT p FROM path)), 'row-level security');
SELECT fn_update_delivery_status((SELECT id FROM dl2), 'IN_TRANSIT');

-- ── Proof photo (decision 3) ──
DO $$ DECLARE r TEXT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales','ho_sales','executive','production','purchase','purchase2'] LOOP
    PERFORM t_as(r);
    PERFORM t_err('STORAGE ' || r || ' cannot upload',
      format($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('delivery-proof', %L)$q$, (SELECT p FROM path)), 'row-level security');
  END LOOP;
END $$;
SELECT t_as('logistics');
SELECT t_err('FR-6.4 proof not uploaded', format($$SELECT fn_confirm_delivery(%L, 'ผู้รับ', %L)$$, (SELECT id FROM dl2), (SELECT p FROM path)), 'E_NOT_FOUND');
SELECT t_err('STORAGE wrong delivery folder', format($$INSERT INTO storage.objects (bucket_id, name) VALUES ('delivery-proof', '00000000-0000-0000-0000-000000000001/%s/x.jpg')$$, gen_random_uuid()), 'row-level security');
INSERT INTO storage.objects (bucket_id, name) SELECT 'delivery-proof', p FROM path;
SELECT t_ok('STORAGE logistics uploads while IN_TRANSIT', (SELECT count(*) = 1 FROM storage.objects));
SELECT t_err('FR-6.4 another delivery''s proof', format($$SELECT fn_confirm_delivery(%L, 'ผู้รับ', '00000000-0000-0000-0000-000000000001/%s/photo.jpg')$$, (SELECT id FROM dl2), (SELECT id FROM dl1)), 'E_NOT_FOUND');
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['logistics','sales','ho_sales','executive','admin','sales2','purchase','production','purchase2','inactive'] LOOP
    PERFORM t_as(r); SELECT count(*) INTO n FROM storage.objects;
    PERFORM t_ok('STORAGE ' || r || ' sees ' || n || ' photo',
      CASE WHEN r IN ('logistics','sales','ho_sales','executive','admin') THEN n = 1 ELSE n = 0 END);
  END LOOP;
END $$;
SELECT t_as('admin');
DO $$ DECLARE n INT; m INT; BEGIN
  UPDATE storage.objects SET name = 'x'; GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM storage.objects; GET DIAGNOSTICS m = ROW_COUNT;
  PERFORM t_ok('STORAGE nobody replaces or deletes a photo', n = 0 AND m = 0, n || '/' || m);
END $$;

-- ── FR-6.4 confirm ──
SELECT t_as('logistics');
SELECT t_err('FR-6.4 receiver required', format($$SELECT fn_confirm_delivery(%L, ' ')$$, (SELECT id FROM dl2)), 'E_INVALID_STATE');
SELECT t_ok('FR-6.4 confirm with proof', (fn_confirm_delivery((SELECT id FROM dl2), 'คุณสมศรี', (SELECT p FROM path))).status = 'DELIVERED');
SELECT t_ok('FR-6.4 delivered_at, receiver, proof', delivered_at IS NOT NULL AND received_by = 'คุณสมศรี' AND proof_path = (SELECT p FROM path)) FROM deliveries WHERE id = (SELECT id FROM dl2);
SELECT t_ok('FR-6.4 SO DELIVERED', (SELECT bool_and(so_status = 'DELIVERED') FROM v_so_for_delivery WHERE so_id = (SELECT id FROM zs)));
SELECT t_err('FR-6.4 confirm twice', format($$SELECT fn_confirm_delivery(%L, 'x')$$, (SELECT id FROM dl2)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-6.4 cannot fail once delivered', format($$SELECT fn_fail_delivery(%L, 'x')$$, (SELECT id FROM dl2)), 'E_ALREADY_PROCESSED');
SELECT t_err('FR-6.1 delivered SO cannot be planned again', format('SELECT fn_plan_delivery(%L, current_date)', (SELECT id FROM zs)), 'E_INVALID_STATE');
SELECT t_ok('FR-6.3 events: PLANNED, DISPATCHED, IN_TRANSIT, DELIVERED',
  (SELECT count(*) = 4 AND count(DISTINCT status) = 4 FROM delivery_events WHERE delivery_id = (SELECT id FROM dl2)));
SELECT t_ok('FR-6.3 events of the failed one: PLANNED, DISPATCHED, FAILED',
  (SELECT count(*) = 3 FROM delivery_events WHERE delivery_id = (SELECT id FROM dl1)));
RESET ROLE;
SELECT t_ok('5.8 sales notified of failure and success',
  (SELECT count(*) = 2 FROM notifications WHERE user_id = '10000000-0000-0000-0000-000000000003' AND title IN ('ส่งมอบสำเร็จ', 'ส่งไม่สำเร็จ')));
SELECT t_ok('FR-6.3 deliveries is in supabase_realtime',
  EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename = 'deliveries'));
SELECT t_ok('STORAGE bucket is private, 5 MB, images only',
  (SELECT NOT public AND file_size_limit = 5242880 AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'] FROM storage.buckets WHERE id = 'delivery-proof'));
SET ROLE authenticated;

-- ── SRS 3.1 visibility ──
DO $$ DECLARE r TEXT; n INT; m INT; BEGIN
  FOREACH r IN ARRAY ARRAY['logistics','sales','ho_sales','executive','admin','sales2','purchase','production','purchase2','inactive'] LOOP
    PERFORM t_as(r);
    SELECT count(*) INTO n FROM deliveries; SELECT count(*) INTO m FROM delivery_events;
    PERFORM t_ok('RLS ' || r || ' deliveries/events = ' || n || '/' || m,
      CASE WHEN r IN ('logistics','sales','ho_sales','executive','admin') THEN n = 2 AND m = 7 ELSE n = 0 AND m = 0 END);
  END LOOP;
END $$;

-- ── Direct writes, internal helper, anon ──
SELECT t_as('admin');
SELECT t_err('WRITE update deliveries', $$UPDATE deliveries SET status = 'DELIVERED'$$, 'permission denied');
SELECT t_err('WRITE insert delivery_events', format($$INSERT INTO delivery_events (delivery_id, status) VALUES (%L, 'DELIVERED')$$, (SELECT id FROM dl1)), 'permission denied');
SELECT t_err('WRITE fn_delivery_for_write internal', $$SELECT fn_delivery_for_write(null)$$, 'permission denied');
RESET ROLE;
SET ROLE anon;
SELECT t_as('');
SELECT t_err('ANON deliveries', $$SELECT * FROM deliveries$$, 'permission denied');
SELECT t_err('ANON v_so_for_delivery', $$SELECT * FROM v_so_for_delivery$$, 'permission denied');
SELECT t_err('ANON fn_plan_delivery', $$SELECT fn_plan_delivery(null, null)$$, 'permission denied');
SELECT t_ok('ANON sees no photo', (SELECT count(*) = 0 FROM storage.objects));
RESET ROLE;
SELECT t_ok('AUDIT deliveries and events recorded',
  (SELECT count(DISTINCT table_name) = 2 FROM fish_audit_log WHERE table_name IN ('deliveries', 'delivery_events')));

-- ── Leave one more SO READY_TO_SHIP for the planning race in run.sh ──
SET ROLE authenticated;
SELECT t_as('production');
SELECT fn_record_output((SELECT id FROM zl), 24, null);
SELECT fn_complete_production((SELECT po_id FROM zl));
RESET ROLE;
