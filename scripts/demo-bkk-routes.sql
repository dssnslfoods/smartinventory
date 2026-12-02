-- ============================================================================
-- DEMO — eight Bangkok customers, a depot, and eight deliveries planned for
-- tomorrow, to show routing nearest stop first (v54). Needs v54 applied.
--
-- Run once in the Supabase SQL Editor (as postgres). Set the company below.
-- Every step goes through the same RPCs the app uses, signed in as a Fish
-- admin and a Fish sales user of that company (looked up below), so stock,
-- bookings, orders and production follow every rule. Everything it creates
-- says DEMO: customers DEMO-01..08, the depot DEMO-DC, the lot's source.
--
-- What stays afterwards: the stock ledger and the audit log are append-only,
-- so the demo lot (80 kg received, 80 kg issued — the pool nets to zero) and
-- the eight orders remain as history. Switch the DEMO customers off in
-- master data when the demo is over.
-- ============================================================================

DO $demo$
DECLARE
  -- ↓ the company to put the demo in, and (optional) who the demo runs as:
  --   a Fish admin and a Fish sales user of that company. Left NULL, the
  --   first active one of each (by id) is used. Their names go in the audit log.
  v_company UUID := '00000000-0000-0000-0000-000000000001';
  v_admin   UUID := NULL;
  v_sales   UUID := NULL;
  v_species UUID;
  v_whole   UUID;
  v_lot     UUID;
  v_ship    DATE := current_date + 1;
  v_cust    RECORD;
  v_res     JSONB;
  v_alloc   UUID;
  v_so      UUID;
  v_po      UUID;
  v_line    UUID;
  v_ids     UUID[] := '{}';
  v_seq     INT := 0;
  i         INT;
BEGIN
  IF EXISTS (SELECT 1 FROM public.customers WHERE company_id = v_company AND code LIKE 'DEMO-%') THEN
    RAISE EXCEPTION 'DEMO customers already exist in this company — the demo has been seeded';
  END IF;

  -- A Fish admin (not a super_admin, who spans companies) and a Fish sales user.
  IF v_admin IS NULL THEN
  SELECT umr.user_id INTO v_admin
    FROM public.user_module_roles umr JOIN public.user_profiles up ON up.id = umr.user_id
   WHERE umr.company_id = v_company AND umr.module_key = 'fish_mrp' AND umr.module_role = 'admin'
     AND up.role <> 'super_admin' AND up.is_active
   ORDER BY up.id LIMIT 1;
  END IF;
  IF v_sales IS NULL THEN
  SELECT umr.user_id INTO v_sales
    FROM public.user_module_roles umr JOIN public.user_profiles up ON up.id = umr.user_id
   WHERE umr.company_id = v_company AND umr.module_key = 'fish_mrp' AND umr.module_role = 'sales'
     AND up.is_active
   ORDER BY up.id LIMIT 1;
  END IF;
  SELECT id INTO v_species FROM public.fish_species
   WHERE company_id = v_company AND is_active ORDER BY code LIMIT 1;
  SELECT id INTO v_whole FROM public.fish_processing_methods
   WHERE company_id = v_company AND code = 'WHOLE';
  IF v_admin IS NULL OR v_sales IS NULL OR v_species IS NULL OR v_whole IS NULL THEN
    RAISE EXCEPTION 'need a Fish admin, a Fish sales user, an active species and the WHOLE method (admin %, sales %, species %, whole %)',
      v_admin, v_sales, v_species, v_whole;
  END IF;

  -- ── Master data (written directly: master tables, not transactions) ──
  INSERT INTO public.fish_depots (company_id, code, name, address, lat, lng, is_default)
  VALUES (v_company, 'DEMO-DC', 'คลังสินค้าตัวอย่าง บางซื่อ (DEMO)',
          'ถ.ประชาราษฎร์สาย 2 แขวงบางซื่อ เขตบางซื่อ กรุงเทพฯ 10800', 13.809400, 100.537400,
          NOT EXISTS (SELECT 1 FROM public.fish_depots WHERE company_id = v_company AND is_default));

  INSERT INTO public.customers (company_id, code, name, address, contact_name, phone, lat, lng) VALUES
    (v_company, 'DEMO-01', 'ร้านซีฟู้ดสีลม (DEMO)',     'ถ.สีลม แขวงสุริยวงศ์ เขตบางรัก กรุงเทพฯ 10500',              'คุณเอ', '02-000-0001', 13.726200, 100.527700),
    (v_company, 'DEMO-02', 'ครัวอารีย์ (DEMO)',         'ซ.อารีย์ 1 แขวงสามเสนใน เขตพญาไท กรุงเทพฯ 10400',          'คุณบี', '02-000-0002', 13.779900, 100.544600),
    (v_company, 'DEMO-03', 'ห้องอาหารบางนา (DEMO)',     'ถ.บางนา-ตราด แขวงบางนา เขตบางนา กรุงเทพฯ 10260',           'คุณซี', '02-000-0003', 13.668400, 100.604300),
    (v_company, 'DEMO-04', 'ร้านอาหารลาดพร้าว 71 (DEMO)', 'ถ.ลาดพร้าว แขวงสะพานสอง เขตวังทองหลาง กรุงเทพฯ 10310',   'คุณดี', '02-000-0004', 13.807700, 100.601200),
    (v_company, 'DEMO-05', 'ภัตตาคารมีนบุรี (DEMO)',     'ถ.รามอินทรา แขวงมีนบุรี เขตมีนบุรี กรุงเทพฯ 10510',         'คุณอี', '02-000-0005', 13.813900, 100.730000),
    (v_company, 'DEMO-06', 'ครัวบางแค (DEMO)',          'ถ.เพชรเกษม แขวงบางแค เขตบางแค กรุงเทพฯ 10160',             'คุณเอฟ', '02-000-0006', 13.711600, 100.407400),
    (v_company, 'DEMO-07', 'ร้านปลาวงเวียนใหญ่ (DEMO)',  'ถ.ลาดหญ้า แขวงคลองต้นไทร เขตคลองสาน กรุงเทพฯ 10600',       'คุณจี', '02-000-0007', 13.722800, 100.493600),
    (v_company, 'DEMO-08', 'ซูชิรามคำแหง (DEMO)',        'ถ.รามคำแหง แขวงหัวหมาก เขตบางกะปิ กรุงเทพฯ 10240',          'คุณเอช', '02-000-0008', 13.756300, 100.619500);

  -- ── Stock: one lot of 80 kg, priced (admin) ──
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  SELECT id INTO v_lot FROM public.fn_create_lot(current_date, v_species, 'DEMO ข้อมูลตัวอย่างจัดเส้นทาง', 80, 300, 0, 'DEMO');
  PERFORM public.fn_receive_lot(v_lot, 80);
  PERFORM public.fn_set_lot_price(v_lot, 400, 'DEMO');

  -- ── Sales: book 10 kg per customer, order it whole, confirm ──
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_sales, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_sales::text, true);
  FOR v_cust IN SELECT id, address FROM public.customers
                 WHERE company_id = v_company AND code LIKE 'DEMO-%' ORDER BY code LOOP
    v_res := public.fn_book_lots(jsonb_build_array(jsonb_build_object('lot_id', v_lot, 'qty_kg', 10)),
                                 NULL, v_species, 10, v_ship, v_cust.id, 'DEMO');
    SELECT id INTO v_alloc FROM public.allocations WHERE demand_id = (v_res->>'demand_id')::UUID;
    SELECT id INTO v_so FROM public.fn_create_so(v_cust.id, v_ship, v_cust.address, 'DEMO', current_date, NULL);
    PERFORM public.fn_add_so_line(v_so, v_alloc, 10);
    PERFORM public.fn_set_so_processing(v_so, jsonb_build_array(jsonb_build_object('method_id', v_whole, 'qty_kg', 10)));
    PERFORM public.fn_confirm_so(v_so);
    v_ids := v_ids || v_so;
  END LOOP;

  -- ── Production: issue and record 10 kg, close (admin) ──
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::text, true);
  FOREACH v_so IN ARRAY v_ids LOOP
    SELECT po.id, pol.id INTO v_po, v_line
      FROM public.production_orders po JOIN public.production_order_lines pol ON pol.po_id = po.id
     WHERE po.so_id = v_so;
    PERFORM public.fn_issue_fish(v_line, 10);
    PERFORM public.fn_record_output(v_line, 10, 'DEMO');
    PERFORM public.fn_complete_production(v_po);
  END LOOP;

  -- ── Logistics: plan all eight for tomorrow, in a deliberately poor order ──
  -- (DEMO-01..08 as listed hop across the city; "จัดเส้นทางอัตโนมัติ" fixes it.)
  FOR i IN 1 .. array_length(v_ids, 1) LOOP
    v_seq := v_seq + 1;
    PERFORM public.fn_plan_delivery(v_ids[i], v_ship, NULL, NULL, NULL, v_seq);
  END LOOP;

  RAISE NOTICE 'DEMO: 8 customers, depot DEMO-DC, 8 deliveries planned for %', v_ship;
END
$demo$;
