-- ============================================================================
-- SmartFishFlow — close out a company's flow v1 test data before it switches
-- to flow v2 (SRS v2 section 10, PLAN v2 section 5; needs v63 applied).
--
-- Run once in the Supabase SQL Editor (as postgres). Set the company slug
-- below. Every step goes through the v1 RPCs the app uses, signed in as a
-- Fish admin of that company, so each one checks its own rules and writes the
-- audit log. Nothing is deleted: the stock ledger and the audit log are
-- append-only, so the v1 lots, orders and deliveries stay as history that
-- the v1 pages can still show.
--
-- What it does, in this order (all or nothing — any error rolls back all):
--   1. pending price requests  → rejected
--   2. draft / confirmed SOs   → cancelled (their planned production too)
--   3. ready-to-ship / in-delivery SOs → delivered: a delivery is planned for
--      today when there is none, then dispatched, in transit and confirmed
--      with the receiver below
--   4. allocations             → allocated ones cancelled, confirmed ones
--      give back what is free
--   5. open demands            → cancelled (after step 4: giving fish back
--      reopens a demand)
--   6. auctioned lots          → cancelled
--   7. stock left in v1 lots   → an ADJUST that takes each lot to zero
-- It stops before changing anything if production has started on an SO that
-- is not yet ready to ship (IN_PRODUCTION, or CONFIRMED with fish issued):
-- that must be finished or settled by hand first.
--
-- Afterwards fn_fish_open_work(company, 'v1') must be empty; the script
-- checks it. Then an admin switches the company to v2 on the Fish settings
-- page, which runs the same check.
--
-- Side effects to expect: sales users get the usual "delivered" notifications
-- for step 4, and the audit log records every step under the admin's name.
-- ============================================================================

DO $closeout$
DECLARE
  -- ↓ the company to close out, and (optional) the Fish admin it runs as.
  --   Left NULL, the first active Fish admin of the company (by id) is used.
  v_slug     TEXT := 'nsl-food-service';
  v_admin    UUID := NULL;
  v_reason   TEXT := 'ปิดงานทดสอบ v1 ก่อนสลับเป็น SmartFishFlow v2';
  v_receiver TEXT := 'ปิดงานทดสอบ (สลับเป็น v2)';

  v_company  UUID;
  v_row      RECORD;
  v_dl       UUID;
  v_kg       NUMERIC;
  v_step     TEXT;
  v_doc      TEXT;
  v_left     TEXT;
  v_detail   TEXT;
  c_price INT := 0; c_demand INT := 0; c_so_cancel INT := 0; c_so_deliver INT := 0;
  c_alloc INT := 0; c_lot_cancel INT := 0; c_adjust INT := 0;
BEGIN
  SELECT id INTO v_company FROM public.companies WHERE slug = v_slug;
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'no company with slug %', v_slug;
  END IF;

  IF v_admin IS NULL THEN
    SELECT umr.user_id INTO v_admin
      FROM public.user_module_roles umr JOIN public.user_profiles up ON up.id = umr.user_id
     WHERE umr.company_id = v_company AND umr.module_key = 'fish_mrp' AND umr.module_role = 'admin'
       AND up.role <> 'super_admin' AND up.is_active
     ORDER BY up.id LIMIT 1;
  END IF;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'company % has no active Fish admin to run as', v_slug;
  END IF;

  SELECT string_agg(so.so_no, ', ' ORDER BY so.so_no) INTO v_left
    FROM public.sales_orders so
   WHERE so.company_id = v_company AND so.flow_version IS DISTINCT FROM 'v2'
     AND (so.status = 'IN_PRODUCTION'
          OR (so.status IN ('DRAFT', 'CONFIRMED') AND EXISTS (
                SELECT 1 FROM public.production_orders po
                 WHERE po.so_id = so.id
                   AND (po.status NOT IN ('PLANNED', 'CANCELLED')
                        OR EXISTS (SELECT 1 FROM public.production_order_lines pl
                                    WHERE pl.po_id = po.id AND pl.issued_qty_kg > 0)))));
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'production has started on: % — finish or settle these by hand, then run again', v_left;
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::TEXT, true);
  PERFORM set_config('request.jwt.claim.sub', v_admin::TEXT, true);

  BEGIN
    -- 1. Pending price requests.
    v_step := 'reject price request';
    FOR v_row IN SELECT pr.id, l.lot_no AS doc FROM public.price_requests pr JOIN public.auction_lots l ON l.id = pr.lot_id
                  WHERE pr.company_id = v_company AND pr.status = 'PENDING' ORDER BY pr.created_at LOOP
      v_doc := v_row.doc;
      PERFORM public.fn_decide_price(v_row.id, false, NULL, v_reason);
      c_price := c_price + 1;
    END LOOP;

    -- 2. Orders that have not reached production.
    v_step := 'cancel sales order';
    FOR v_row IN SELECT so.id, so.so_no AS doc FROM public.sales_orders so
                  WHERE so.company_id = v_company AND so.flow_version IS DISTINCT FROM 'v2'
                    AND so.status IN ('DRAFT', 'CONFIRMED') ORDER BY so.created_at LOOP
      v_doc := v_row.doc;
      PERFORM public.fn_cancel_so(v_row.id, v_reason);
      c_so_cancel := c_so_cancel + 1;
    END LOOP;

    -- 3. Orders that are produced: deliver them.
    FOR v_row IN SELECT so.id, so.so_no AS doc FROM public.sales_orders so
                  WHERE so.company_id = v_company AND so.flow_version IS DISTINCT FROM 'v2'
                    AND so.status IN ('READY_TO_SHIP', 'IN_DELIVERY') ORDER BY so.created_at LOOP
      v_doc := v_row.doc;
      SELECT d.id INTO v_dl FROM public.deliveries d
       WHERE d.so_id = v_row.id AND d.status <> 'FAILED' ORDER BY d.created_at DESC LIMIT 1;
      IF v_dl IS NULL THEN
        v_step := 'plan delivery';
        SELECT (public.fn_plan_delivery(v_row.id, (now() AT TIME ZONE 'Asia/Bangkok')::DATE)).id INTO v_dl;
      END IF;
      IF (SELECT status FROM public.deliveries WHERE id = v_dl) = 'PLANNED' THEN
        v_step := 'dispatch delivery';
        PERFORM public.fn_update_delivery_status(v_dl, 'DISPATCHED', v_reason);
      END IF;
      IF (SELECT status FROM public.deliveries WHERE id = v_dl) = 'DISPATCHED' THEN
        v_step := 'delivery in transit';
        PERFORM public.fn_update_delivery_status(v_dl, 'IN_TRANSIT', v_reason);
      END IF;
      IF (SELECT status FROM public.deliveries WHERE id = v_dl) = 'IN_TRANSIT' THEN
        v_step := 'confirm delivery';
        PERFORM public.fn_confirm_delivery(v_dl, v_receiver, NULL);
      END IF;
      c_so_deliver := c_so_deliver + 1;
    END LOOP;

    -- 4. Allocations still holding fish.
    FOR v_row IN SELECT a.id, a.allocation_no AS doc, a.status FROM public.allocations a
                  WHERE a.company_id = v_company AND a.status IN ('ALLOCATED', 'CONFIRMED') ORDER BY a.created_at LOOP
      v_doc := v_row.doc;
      IF v_row.status = 'ALLOCATED' THEN
        v_step := 'cancel allocation';
        PERFORM public.fn_cancel_allocation(v_row.id, v_reason);
      ELSE
        v_step := 'release allocation';
        -- Two arguments: v48 adds an optional p_qty_kg, but a database where
        -- v45 was re-run after v48 has only the (id, reason) form.
        PERFORM public.fn_release_allocation(v_row.id, v_reason);
      END IF;
      c_alloc := c_alloc + 1;
    END LOOP;

    -- 5. Open demands (after the allocations: giving fish back reopens a demand).
    v_step := 'cancel demand';
    FOR v_row IN SELECT d.id, d.demand_no AS doc FROM public.fish_demands d
                  WHERE d.company_id = v_company AND d.status = 'OPEN' ORDER BY d.created_at LOOP
      v_doc := v_row.doc;
      PERFORM public.fn_cancel_demand(v_row.id, v_reason);
      c_demand := c_demand + 1;
    END LOOP;

    -- 6. Lots bought but never received.
    v_step := 'cancel lot';
    FOR v_row IN SELECT l.id, l.lot_no AS doc FROM public.auction_lots l
                  WHERE l.company_id = v_company AND l.status = 'AUCTIONED'
                    AND NOT EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.lot_id = l.id)
                  ORDER BY l.created_at LOOP
      v_doc := v_row.doc;
      PERFORM public.fn_cancel_lot(v_row.id, v_reason);
      c_lot_cancel := c_lot_cancel + 1;
    END LOOP;

    -- 7. Stock left in v1 lots: one ADJUST each, down to zero.
    v_step := 'adjust pool';
    FOR v_row IN SELECT l.id, l.lot_no AS doc,
                        (SELECT SUM(pl.qty_kg) FROM public.pool_ledger pl
                          WHERE pl.lot_id = l.id AND pl.lot_group_id IS NULL) AS kg
                   FROM public.auction_lots l
                  WHERE l.company_id = v_company AND l.status = 'IN_POOL'
                    AND NOT EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.lot_id = l.id)
                  ORDER BY l.created_at LOOP
      v_doc := v_row.doc;
      v_kg := COALESCE(v_row.kg, 0);
      IF v_kg <> 0 THEN
        PERFORM public.fn_adjust_pool(v_row.id, -v_kg, v_reason);
        c_adjust := c_adjust + 1;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
    RAISE EXCEPTION 'close-out stopped at "%" on % — nothing was changed: % (%)',
      v_step, v_doc, SQLERRM, COALESCE(NULLIF(v_detail, ''), '-');
  END;

  SELECT string_agg(w.kind || '=' || w.n, ', ' ORDER BY w.kind) INTO v_left
    FROM public.fn_fish_open_work(v_company, 'v1') w;
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'v1 work is still open after the close-out (%), nothing was changed', v_left;
  END IF;

  RAISE NOTICE 'closed out % (%): % price request(s) rejected, % demand(s) cancelled, % SO(s) cancelled, % SO(s) delivered, % allocation(s) settled, % lot(s) cancelled, % lot(s) adjusted to zero. Switch the company to v2 on the Fish settings page.',
    v_slug, v_company, c_price, c_demand, c_so_cancel, c_so_deliver, c_alloc, c_lot_cancel, c_adjust;
END
$closeout$;
