-- ============================================================================
-- v62 — SmartFishFlow v2, phase R7: deliveries per schedule, routing, box
-- labels, tracking
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-6.1 to FR2-6.5, BR2-14,
-- BR2-15. Logistics sees each closed production order (one delivery
-- schedule: date × customer site) as ready to ship, plans one delivery note
-- per schedule with route, vehicle, driver and box count, routes a day from
-- the default depot by the sites' points (straight line, or by road when the
-- client brings Google's distances), prints one label per box (origin code,
-- customer, date) at the company's label size, and tracks the delivery to
-- delivered or failed. A delivered schedule is shipped in full; the order is
-- DELIVERED when every schedule is (BR2-14, BR2-15).
--
-- 1. fish_deliveries, fish_delivery_events (D7 for v2)
-- 2. Proof photos of v2 deliveries in the delivery-proof bucket
-- 3. fn2_plan_delivery / fn2_update_delivery_plan / fn2_update_delivery_status
--    / fn2_confirm_delivery / fn2_fail_delivery
-- 4. fn2_delivery_stops / fn2_route_deliveries / fn2_route_deliveries_by_road
-- 5. fn2_label_rows — one row per box
-- 6. v2_ship_schedules (one row per closed production order, with its live
--    delivery) and v2_deliveries (a delivery with what the note prints), no
--    price
--
-- Decision for this phase (SRS v2 appendix B #18, owner 2026-12-07): v1's
-- deliveries table allows one live delivery per sales order (unique index
-- deliveries_one_live_per_so), and a v2 order ships one delivery per
-- schedule. Rather than change a v1 index, v2 deliveries live in the new
-- fish_deliveries / fish_delivery_events with the same columns and states as
-- v1 plus po_id, schedule_id and box_count. v1's tables, functions, storage
-- policies and routing are untouched.
--
-- Lock order: sales order, then production order, then delivery — the order
-- fn2_lock_po (v61) and fn2_cancel_so (v60) use.
--
-- Depends on v13, v32 (delivery_status, the delivery-proof bucket), v54
-- (fish_depots, fn_geo_km), v56 (sites, origin code, label formats), v57,
-- v59–v61. Idempotent. No v1 table or function changed.
-- ============================================================================

BEGIN;

-- ── 1. Tables ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_deliveries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES public.companies(id) ON DELETE CASCADE,
  delivery_no   TEXT NOT NULL,
  so_id         UUID NOT NULL REFERENCES public.sales_orders(id) ON DELETE RESTRICT,
  po_id         UUID NOT NULL REFERENCES public.fish_production_orders(id) ON DELETE RESTRICT,
  schedule_id   UUID NOT NULL REFERENCES public.fish_schedules(id) ON DELETE RESTRICT,
  route_name    TEXT,
  vehicle_plate TEXT,
  driver_name   TEXT,
  stop_seq      INTEGER CHECK (stop_seq > 0),
  box_count     INTEGER NOT NULL CHECK (box_count BETWEEN 1 AND 999),
  planned_date  DATE NOT NULL,
  status        delivery_status NOT NULL DEFAULT 'PLANNED',
  dispatched_at TIMESTAMPTZ,
  delivered_at  TIMESTAMPTZ,
  received_by   TEXT,
  fail_reason   TEXT,
  proof_path    TEXT,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, delivery_no),
  CONSTRAINT fish_deliveries_dispatch_ck CHECK (status = 'PLANNED' OR dispatched_at IS NOT NULL),
  CONSTRAINT fish_deliveries_delivered_ck CHECK (
    status <> 'DELIVERED'
    OR (delivered_at IS NOT NULL AND NULLIF(btrim(received_by), '') IS NOT NULL)),
  CONSTRAINT fish_deliveries_failed_ck CHECK (
    status <> 'FAILED' OR NULLIF(btrim(fail_reason), '') IS NOT NULL)
);
-- BR2-14: one delivery that has not FAILED per schedule.
CREATE UNIQUE INDEX IF NOT EXISTS fish_deliveries_one_live_per_schedule
  ON public.fish_deliveries(schedule_id) WHERE status <> 'FAILED';
CREATE INDEX IF NOT EXISTS fish_deliveries_so_idx           ON public.fish_deliveries(so_id);
CREATE INDEX IF NOT EXISTS fish_deliveries_po_idx           ON public.fish_deliveries(po_id);
CREATE INDEX IF NOT EXISTS fish_deliveries_schedule_idx     ON public.fish_deliveries(schedule_id);
CREATE INDEX IF NOT EXISTS fish_deliveries_company_date_idx ON public.fish_deliveries(company_id, planned_date);
CREATE INDEX IF NOT EXISTS fish_deliveries_created_by_idx   ON public.fish_deliveries(created_by);

CREATE TABLE IF NOT EXISTS public.fish_delivery_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL DEFAULT public.get_my_company_id()
                REFERENCES public.companies(id) ON DELETE CASCADE,
  delivery_id UUID NOT NULL REFERENCES public.fish_deliveries(id) ON DELETE CASCADE,
  status      delivery_status NOT NULL,
  note        TEXT,
  event_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS fish_delivery_events_delivery_idx   ON public.fish_delivery_events(delivery_id, event_at);
CREATE INDEX IF NOT EXISTS fish_delivery_events_company_idx    ON public.fish_delivery_events(company_id);
CREATE INDEX IF NOT EXISTS fish_delivery_events_created_by_idx ON public.fish_delivery_events(created_by);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['fish_deliveries', 'fish_delivery_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit()', t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
  END LOOP;
END $$;

-- D7: logistics, ho_sales, executive, admin read the company's; sales the
-- deliveries of its own orders.
DROP POLICY IF EXISTS fish_deliveries_select ON public.fish_deliveries;
CREATE POLICY fish_deliveries_select ON public.fish_deliveries
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT public.app_visible_companies())
    AND ((SELECT public.app_current_role()) IN ('logistics', 'ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales'
             AND so_id IN (SELECT so.id FROM public.sales_orders so
                            WHERE so.sales_user_id = (SELECT auth.uid()))))
  );

-- An event is visible exactly when its delivery is.
DROP POLICY IF EXISTS fish_delivery_events_select ON public.fish_delivery_events;
CREATE POLICY fish_delivery_events_select ON public.fish_delivery_events
  FOR SELECT TO authenticated
  USING (delivery_id IN (SELECT d.id FROM public.fish_deliveries d));

-- Live status (FR2-6.5): postgres_changes applies the table's RLS per
-- subscriber. The table carries no price or cost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                     WHERE pubname = 'supabase_realtime'
                       AND schemaname = 'public' AND tablename = 'fish_deliveries') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.fish_deliveries;
  END IF;
END $$;

-- ── 2. Proof photos ─────────────────────────────────────────────────────────
-- Same bucket and path as v1 (<company_id>/<delivery_id>/<file>, v32); these
-- two policies sit beside v32's and point at fish_deliveries. Postgres ORs
-- permissive policies, so v1 photos keep exactly the access they had.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'storage') THEN
    EXECUTE 'DROP POLICY IF EXISTS fish2_delivery_proof_select ON storage.objects';
    EXECUTE $p$
      CREATE POLICY fish2_delivery_proof_select ON storage.objects
        FOR SELECT TO authenticated
        USING (
          bucket_id = 'delivery-proof'
          AND EXISTS (
            SELECT 1 FROM public.fish_deliveries d
             WHERE d.company_id::TEXT = (storage.foldername(objects.name))[1]
               AND d.id::TEXT         = (storage.foldername(objects.name))[2]))
    $p$;
    EXECUTE 'DROP POLICY IF EXISTS fish2_delivery_proof_insert ON storage.objects';
    EXECUTE $p$
      CREATE POLICY fish2_delivery_proof_insert ON storage.objects
        FOR INSERT TO authenticated
        WITH CHECK (
          bucket_id = 'delivery-proof'
          AND (SELECT public.app_current_role()) IN ('logistics', 'admin')
          AND EXISTS (
            SELECT 1 FROM public.fish_deliveries d
             WHERE d.company_id       = (SELECT public.get_my_company_id())
               AND d.company_id::TEXT = (storage.foldername(objects.name))[1]
               AND d.id::TEXT         = (storage.foldername(objects.name))[2]
               AND d.status           = 'IN_TRANSIT'))
    $p$;
  END IF;
END $$;

-- ── 3. Internal helpers ─────────────────────────────────────────────────────

-- Lock a v2 delivery of the company for logistics work: its sales order first,
-- then the delivery.
CREATE OR REPLACE FUNCTION public.fn2_lock_delivery(p_company UUID, p_delivery_id UUID)
RETURNS public.fish_deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so UUID;
  v_d  public.fish_deliveries;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT so_id INTO v_so FROM public.fish_deliveries WHERE id = p_delivery_id AND company_id = p_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  PERFORM 1 FROM public.sales_orders WHERE id = v_so FOR UPDATE;
  SELECT * INTO v_d FROM public.fish_deliveries WHERE id = p_delivery_id FOR UPDATE;
  RETURN v_d;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_delivery(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- BR2-15 for an order already past production: DELIVERED when every schedule
-- (production order not cancelled) has a delivered delivery, IN_DELIVERY while
-- a delivery is on the road, READY_TO_SHIP otherwise. An order still
-- CONFIRMED / IN_PRODUCTION is left to v61. The caller holds the order's lock.
CREATE OR REPLACE FUNCTION public.fn2_refresh_so_delivery(p_so_id UUID)
RETURNS so_status
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status so_status;
  v_new    so_status;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT status INTO v_status FROM public.sales_orders WHERE id = p_so_id;
  IF v_status NOT IN ('READY_TO_SHIP', 'IN_DELIVERY', 'DELIVERED') THEN
    RETURN v_status;
  END IF;
  v_new := CASE
    WHEN NOT EXISTS (
           SELECT 1 FROM public.fish_production_orders po
            WHERE po.so_id = p_so_id AND po.status <> 'CANCELLED'
              AND NOT EXISTS (SELECT 1 FROM public.fish_deliveries d
                               WHERE d.schedule_id = po.schedule_id AND d.status = 'DELIVERED'))
      THEN 'DELIVERED'
    WHEN EXISTS (SELECT 1 FROM public.fish_deliveries d
                  WHERE d.so_id = p_so_id AND d.status IN ('DISPATCHED', 'IN_TRANSIT'))
      THEN 'IN_DELIVERY'
    ELSE 'READY_TO_SHIP' END;
  IF v_new IS DISTINCT FROM v_status THEN
    PERFORM set_config('fish.v2_rpc', 'on', true);
    UPDATE public.sales_orders SET status = v_new WHERE id = p_so_id;
  END IF;
  RETURN v_new;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_refresh_so_delivery(UUID) FROM PUBLIC, anon, authenticated;

-- Shared checks of a plan: a date, a box count, a stop number above zero.
CREATE OR REPLACE FUNCTION public.fn2_check_plan(p_date DATE, p_boxes INTEGER, p_stop_seq INTEGER)
RETURNS VOID
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'planned_date is required';
  END IF;
  IF p_boxes IS NULL OR p_boxes < 1 OR p_boxes > 999 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'box_count';
  END IF;
  IF p_stop_seq IS NOT NULL AND p_stop_seq <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'stop_seq';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_check_plan(DATE, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;

-- ── 4. Deliveries (FR2-6.3, FR2-6.5) ────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_plan_delivery(
  p_po_id         UUID,
  p_planned_date  DATE,
  p_box_count     INTEGER,
  p_route_name    TEXT DEFAULT NULL,
  p_vehicle_plate TEXT DEFAULT NULL,
  p_driver_name   TEXT DEFAULT NULL,
  p_stop_seq      INTEGER DEFAULT NULL
)
RETURNS public.fish_deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_po      public.fish_production_orders := public.fn2_lock_po(v_company, p_po_id);
  v_row     public.fish_deliveries;
BEGIN
  IF v_po.status <> 'COMPLETED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'production is not closed';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fish_deliveries
              WHERE schedule_id = v_po.schedule_id AND status <> 'FAILED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  PERFORM public.fn2_check_plan(p_planned_date, p_box_count, p_stop_seq);

  INSERT INTO public.fish_deliveries (company_id, delivery_no, so_id, po_id, schedule_id,
                                      route_name, vehicle_plate, driver_name, stop_seq,
                                      box_count, planned_date, created_by)
  VALUES (v_company, public.fn_next_doc_no('DL'), v_po.so_id, v_po.id, v_po.schedule_id,
          NULLIF(btrim(p_route_name), ''), NULLIF(btrim(p_vehicle_plate), ''),
          NULLIF(btrim(p_driver_name), ''), p_stop_seq, p_box_count, p_planned_date, auth.uid())
  RETURNING * INTO v_row;

  INSERT INTO public.fish_delivery_events (company_id, delivery_id, status, created_by)
  VALUES (v_company, v_row.id, 'PLANNED', auth.uid());
  RETURN v_row;
END;
$$;

-- Correct a delivery while it is still PLANNED.
CREATE OR REPLACE FUNCTION public.fn2_update_delivery_plan(
  p_delivery_id   UUID,
  p_planned_date  DATE,
  p_box_count     INTEGER,
  p_route_name    TEXT,
  p_vehicle_plate TEXT,
  p_driver_name   TEXT,
  p_stop_seq      INTEGER
)
RETURNS public.fish_deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_row     public.fish_deliveries := public.fn2_lock_delivery(v_company, p_delivery_id);
BEGIN
  IF v_row.status <> 'PLANNED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM public.fn2_check_plan(p_planned_date, p_box_count, p_stop_seq);
  UPDATE public.fish_deliveries SET
    planned_date  = p_planned_date,
    box_count     = p_box_count,
    route_name    = NULLIF(btrim(p_route_name), ''),
    vehicle_plate = NULLIF(btrim(p_vehicle_plate), ''),
    driver_name   = NULLIF(btrim(p_driver_name), ''),
    stop_seq      = p_stop_seq
  WHERE id = p_delivery_id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

-- PLANNED → DISPATCHED → IN_TRANSIT. Dispatch puts the order IN_DELIVERY.
CREATE OR REPLACE FUNCTION public.fn2_update_delivery_status(
  p_delivery_id UUID,
  p_status      delivery_status,
  p_note        TEXT DEFAULT NULL
)
RETURNS public.fish_deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_row     public.fish_deliveries := public.fn2_lock_delivery(v_company, p_delivery_id);
BEGIN
  IF v_row.status = p_status THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF p_status IS NULL
     OR NOT ((v_row.status = 'PLANNED' AND p_status = 'DISPATCHED')
             OR (v_row.status = 'DISPATCHED' AND p_status = 'IN_TRANSIT')) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  UPDATE public.fish_deliveries SET
    status        = p_status,
    dispatched_at = CASE WHEN p_status = 'DISPATCHED' THEN NOW() ELSE dispatched_at END
  WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  INSERT INTO public.fish_delivery_events (company_id, delivery_id, status, note, created_by)
  VALUES (v_row.company_id, p_delivery_id, p_status, NULLIF(btrim(p_note), ''), auth.uid());
  PERFORM public.fn2_refresh_so_delivery(v_row.so_id);
  RETURN v_row;
END;
$$;

-- Delivered: the schedule is shipped in full (BR2-14); the order is DELIVERED
-- once every schedule is; sales are told.
CREATE OR REPLACE FUNCTION public.fn2_confirm_delivery(
  p_delivery_id UUID,
  p_received_by TEXT,
  p_proof_path  TEXT DEFAULT NULL
)
RETURNS public.fish_deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_row     public.fish_deliveries := public.fn2_lock_delivery(v_company, p_delivery_id);
  v_proof   TEXT := NULLIF(btrim(p_proof_path), '');
  v_so      public.sales_orders;
  v_site    TEXT;
BEGIN
  IF v_row.status IN ('DELIVERED', 'FAILED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_row.status <> 'IN_TRANSIT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_received_by), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'received_by is required';
  END IF;
  -- The proof must be a photo really uploaded for this delivery.
  IF v_proof IS NOT NULL AND (
       NOT starts_with(v_proof, v_row.company_id::TEXT || '/' || p_delivery_id::TEXT || '/')
       OR NOT EXISTS (SELECT 1 FROM storage.objects o
                       WHERE o.bucket_id = 'delivery-proof' AND o.name = v_proof)) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'proof';
  END IF;

  UPDATE public.fish_deliveries SET
    status       = 'DELIVERED',
    delivered_at = NOW(),
    received_by  = btrim(p_received_by),
    proof_path   = v_proof
  WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  INSERT INTO public.fish_delivery_events (company_id, delivery_id, status, note, created_by)
  VALUES (v_row.company_id, p_delivery_id, 'DELIVERED', btrim(p_received_by), auth.uid());
  PERFORM public.fn2_refresh_so_delivery(v_row.so_id);

  SELECT * INTO v_so FROM public.sales_orders WHERE id = v_row.so_id;
  SELECT cs.name INTO v_site
    FROM public.fish_schedules sc JOIN public.fish_customer_sites cs ON cs.id = sc.site_id
   WHERE sc.id = v_row.schedule_id;
  PERFORM public.fn_notify_user(v_so.sales_user_id, 'ส่งมอบสำเร็จ',
    format('%s (%s) %s ผู้รับ: %s', v_so.so_no, v_row.delivery_no, v_site, v_row.received_by),
    '/fish/deliveries/' || v_row.id::TEXT);
  RETURN v_row;
END;
$$;

-- Failed on the way: the schedule is ready to ship again (a new delivery may
-- be planned for it); sales are told.
CREATE OR REPLACE FUNCTION public.fn2_fail_delivery(p_delivery_id UUID, p_reason TEXT)
RETURNS public.fish_deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_row     public.fish_deliveries := public.fn2_lock_delivery(v_company, p_delivery_id);
  v_so      public.sales_orders;
BEGIN
  IF v_row.status IN ('DELIVERED', 'FAILED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_row.status NOT IN ('DISPATCHED', 'IN_TRANSIT') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  UPDATE public.fish_deliveries SET status = 'FAILED', fail_reason = btrim(p_reason)
   WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  INSERT INTO public.fish_delivery_events (company_id, delivery_id, status, note, created_by)
  VALUES (v_row.company_id, p_delivery_id, 'FAILED', btrim(p_reason), auth.uid());
  PERFORM public.fn2_refresh_so_delivery(v_row.so_id);

  SELECT * INTO v_so FROM public.sales_orders WHERE id = v_row.so_id;
  PERFORM public.fn_notify_user(v_so.sales_user_id, 'ส่งไม่สำเร็จ',
    format('%s (%s) เหตุผล: %s', v_so.so_no, v_row.delivery_no, v_row.fail_reason),
    '/fish/deliveries/' || v_row.id::TEXT);
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_plan_delivery(UUID, DATE, INTEGER, TEXT, TEXT, TEXT, INTEGER)        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_update_delivery_plan(UUID, DATE, INTEGER, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_update_delivery_status(UUID, delivery_status, TEXT)                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_confirm_delivery(UUID, TEXT, TEXT)                                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_fail_delivery(UUID, TEXT)                                            FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_plan_delivery(UUID, DATE, INTEGER, TEXT, TEXT, TEXT, INTEGER)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_update_delivery_plan(UUID, DATE, INTEGER, TEXT, TEXT, TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_update_delivery_status(UUID, delivery_status, TEXT)                  TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_confirm_delivery(UUID, TEXT, TEXT)                                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_fail_delivery(UUID, TEXT)                                            TO authenticated;

-- ── 5. Routing (FR2-6.2): v54 / v55 by the sites' points ────────────────────
-- A stop's point is its site's, else its customer's (v54).

CREATE OR REPLACE FUNCTION public.fn2_delivery_stops(p_date DATE)
RETURNS TABLE (
  delivery_id      UUID,
  delivery_no      TEXT,
  so_no            TEXT,
  status           delivery_status,
  route_name       TEXT,
  stop_seq         INT,
  customer_name    TEXT,
  delivery_address TEXT,
  lat              NUMERIC,
  lng              NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT d.id, d.delivery_no, so.so_no, d.status, d.route_name, d.stop_seq,
         c.name || ' · ' || cs.name,
         COALESCE(NULLIF(btrim(cs.address), ''), c.address),
         COALESCE(cs.lat, c.lat), CASE WHEN cs.lat IS NOT NULL THEN cs.lng ELSE c.lng END
    FROM public.fish_deliveries d
    JOIN public.sales_orders so        ON so.id = d.so_id
    JOIN public.customers c            ON c.id = so.customer_id
    JOIN public.fish_schedules sc      ON sc.id = d.schedule_id
    JOIN public.fish_customer_sites cs ON cs.id = sc.site_id
   WHERE d.company_id = v_company
     AND d.planned_date = p_date
     AND d.status <> 'FAILED'
   ORDER BY d.route_name NULLS FIRST, d.stop_seq NULLS LAST, d.delivery_no;
END;
$$;

-- Internal: lock the day's PLANNED deliveries (on a route, or all) — their
-- sales orders first, in id order, then the deliveries in id order.
CREATE OR REPLACE FUNCTION public.fn2_lock_day(p_company UUID, p_date DATE, p_route TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  PERFORM 1 FROM public.sales_orders so
   WHERE so.id IN (SELECT d.so_id FROM public.fish_deliveries d
                    WHERE d.company_id = p_company AND d.planned_date = p_date
                      AND d.status = 'PLANNED'
                      AND (p_route IS NULL OR d.route_name = p_route))
   ORDER BY so.id FOR UPDATE;
  PERFORM 1 FROM public.fish_deliveries d
   WHERE d.company_id = p_company AND d.planned_date = p_date AND d.status = 'PLANNED'
     AND (p_route IS NULL OR d.route_name = p_route)
   ORDER BY d.id FOR UPDATE;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_day(UUID, DATE, TEXT) FROM PUBLIC, anon, authenticated;

-- Nearest stop first from the default depot by straight line (v54).
CREATE OR REPLACE FUNCTION public.fn2_route_deliveries(p_date DATE, p_route_name TEXT DEFAULT NULL)
RETURNS TABLE (delivery_id UUID, stop_seq INT, leg_km NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_route   TEXT := NULLIF(btrim(p_route_name), '');
  v_dlat    NUMERIC;
  v_dlng    NUMERIC;
  v_ids     UUID[];
  v_lats    NUMERIC[];
  v_lngs    NUMERIC[];
  v_used    BOOLEAN[];
  v_n       INT;
  v_seq     INT := 0;
  v_best    INT;
  v_best_km NUMERIC;
  v_km      NUMERIC;
  i         INT;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'date is required';
  END IF;
  SELECT dp.lat, dp.lng INTO v_dlat, v_dlng
    FROM public.fish_depots dp
   WHERE dp.company_id = v_company AND dp.is_default AND dp.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'no default depot';
  END IF;
  PERFORM public.fn2_lock_day(v_company, p_date, v_route);

  SELECT array_agg(s.delivery_id ORDER BY s.ord),
         array_agg(s.lat ORDER BY s.ord),
         array_agg(s.lng ORDER BY s.ord)
    INTO v_ids, v_lats, v_lngs
    FROM (SELECT d.id AS delivery_id,
                 COALESCE(cs.lat, c.lat) AS lat,
                 CASE WHEN cs.lat IS NOT NULL THEN cs.lng ELSE c.lng END AS lng,
                 row_number() OVER (ORDER BY d.stop_seq NULLS LAST, d.delivery_no) AS ord
            FROM public.fish_deliveries d
            JOIN public.sales_orders so        ON so.id = d.so_id
            JOIN public.customers c            ON c.id = so.customer_id
            JOIN public.fish_schedules sc      ON sc.id = d.schedule_id
            JOIN public.fish_customer_sites cs ON cs.id = sc.site_id
           WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status = 'PLANNED'
             AND (v_route IS NULL OR d.route_name = v_route)) s;

  v_n := COALESCE(array_length(v_ids, 1), 0);
  IF v_n = 0 THEN
    RETURN;
  END IF;
  v_used := array_fill(false, ARRAY[v_n]);

  LOOP
    v_best := NULL;
    FOR i IN 1 .. v_n LOOP
      CONTINUE WHEN v_used[i] OR v_lats[i] IS NULL;
      v_km := public.fn_geo_km(v_dlat, v_dlng, v_lats[i], v_lngs[i]);
      IF v_best IS NULL OR v_km < v_best_km THEN
        v_best := i;
        v_best_km := v_km;
      END IF;
    END LOOP;
    EXIT WHEN v_best IS NULL;
    v_used[v_best] := true;
    v_seq := v_seq + 1;
    UPDATE public.fish_deliveries SET stop_seq = v_seq WHERE id = v_ids[v_best];
    delivery_id := v_ids[v_best]; stop_seq := v_seq; leg_km := round(v_best_km, 2);
    RETURN NEXT;
    v_dlat := v_lats[v_best];
    v_dlng := v_lngs[v_best];
  END LOOP;

  FOR i IN 1 .. v_n LOOP
    CONTINUE WHEN v_used[i];
    v_seq := v_seq + 1;
    UPDATE public.fish_deliveries SET stop_seq = v_seq WHERE id = v_ids[i];
    delivery_id := v_ids[i]; stop_seq := v_seq; leg_km := NULL;
    RETURN NEXT;
  END LOOP;
END;
$$;

-- Nearest by road first, from the client's Google distance table (v55).
CREATE OR REPLACE FUNCTION public.fn2_route_deliveries_by_road(
  p_date       DATE,
  p_route_name TEXT,
  p_ids        UUID[],
  p_meters     JSONB
)
RETURNS TABLE (delivery_id UUID, stop_seq INT, leg_km NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_route   TEXT := NULLIF(btrim(p_route_name), '');
  v_n       INT  := COALESCE(array_length(p_ids, 1), 0);
  v_m       NUMERIC[][];
  v_used    BOOLEAN[];
  v_at      INT := 0;
  v_seq     INT := 0;
  v_best    INT;
  v_best_m  NUMERIC;
  v_cell    JSONB;
  v_row     JSONB;
  v_expect  UUID[];
  v_rest    UUID[];
  i         INT;
  j         INT;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'date is required';
  END IF;
  PERFORM 1 FROM public.fish_depots dp
   WHERE dp.company_id = v_company AND dp.is_default AND dp.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'no default depot';
  END IF;
  PERFORM public.fn2_lock_day(v_company, p_date, v_route);

  SELECT array_agg(s.id ORDER BY s.id) FILTER (WHERE s.lat IS NOT NULL),
         array_agg(s.id ORDER BY s.stop_seq NULLS LAST, s.delivery_no) FILTER (WHERE s.lat IS NULL)
    INTO v_expect, v_rest
    FROM (SELECT d.id, d.stop_seq, d.delivery_no, COALESCE(cs.lat, c.lat) AS lat
            FROM public.fish_deliveries d
            JOIN public.sales_orders so        ON so.id = d.so_id
            JOIN public.customers c            ON c.id = so.customer_id
            JOIN public.fish_schedules sc      ON sc.id = d.schedule_id
            JOIN public.fish_customer_sites cs ON cs.id = sc.site_id
           WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status = 'PLANNED'
             AND (v_route IS NULL OR d.route_name = v_route)) s;

  IF array_position(p_ids, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT x) FROM unnest(p_ids) x) <> v_n
     OR COALESCE((SELECT array_agg(x ORDER BY x) FROM unnest(p_ids) x), '{}')
        IS DISTINCT FROM COALESCE(v_expect, '{}') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'the stops have changed; reload and route again';
  END IF;

  IF v_n > 0 THEN
    IF jsonb_typeof(p_meters) IS DISTINCT FROM 'array' OR jsonb_array_length(p_meters) <> v_n + 1 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'distance table has the wrong size';
    END IF;
    v_m := array_fill(NULL::NUMERIC, ARRAY[v_n + 1, v_n + 1]);
    FOR i IN 0 .. v_n LOOP
      v_row := p_meters -> i;
      IF jsonb_typeof(v_row) IS DISTINCT FROM 'array' OR jsonb_array_length(v_row) <> v_n + 1 THEN
        RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'distance table has the wrong size';
      END IF;
      FOR j IN 0 .. v_n LOOP
        v_cell := v_row -> j;
        CONTINUE WHEN jsonb_typeof(v_cell) = 'null';
        IF jsonb_typeof(v_cell) <> 'number' OR (v_cell #>> '{}')::NUMERIC < 0 THEN
          RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'distance table holds a bad value';
        END IF;
        v_m[i + 1][j + 1] := (v_cell #>> '{}')::NUMERIC;
      END LOOP;
    END LOOP;
  END IF;

  v_used := array_fill(false, ARRAY[GREATEST(v_n, 1)]);
  LOOP
    v_best := NULL;
    FOR i IN 1 .. v_n LOOP
      CONTINUE WHEN v_used[i] OR v_m[v_at + 1][i + 1] IS NULL;
      IF v_best IS NULL OR v_m[v_at + 1][i + 1] < v_best_m THEN
        v_best := i;
        v_best_m := v_m[v_at + 1][i + 1];
      END IF;
    END LOOP;
    EXIT WHEN v_best IS NULL;
    v_used[v_best] := true;
    v_seq := v_seq + 1;
    UPDATE public.fish_deliveries SET stop_seq = v_seq WHERE id = p_ids[v_best];
    delivery_id := p_ids[v_best]; stop_seq := v_seq; leg_km := round(v_best_m / 1000, 2);
    RETURN NEXT;
    v_at := v_best;
  END LOOP;

  -- No road from where the van ended: next, in the order given.
  FOR i IN 1 .. v_n LOOP
    CONTINUE WHEN v_used[i];
    v_seq := v_seq + 1;
    UPDATE public.fish_deliveries SET stop_seq = v_seq WHERE id = p_ids[i];
    delivery_id := p_ids[i]; stop_seq := v_seq; leg_km := NULL;
    RETURN NEXT;
  END LOOP;
  -- No point on the map: last, in the order they had.
  FOR i IN 1 .. COALESCE(array_length(v_rest, 1), 0) LOOP
    v_seq := v_seq + 1;
    UPDATE public.fish_deliveries SET stop_seq = v_seq WHERE id = v_rest[i];
    delivery_id := v_rest[i]; stop_seq := v_seq; leg_km := NULL;
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_delivery_stops(DATE)                                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_route_deliveries(DATE, TEXT)                        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_route_deliveries_by_road(DATE, TEXT, UUID[], JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_delivery_stops(DATE)                                TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_route_deliveries(DATE, TEXT)                        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_route_deliveries_by_road(DATE, TEXT, UUID[], JSONB) TO authenticated;

-- ── 6. Box labels (FR2-6.4, FR2-0.7, FR2-0.8) ───────────────────────────────
-- One row per box: the default depot's origin code (E_NOT_FOUND until it has
-- one), the customer and site, the day it ships, and the label size of the
-- company's default format (100 × 75 mm without one, A2-07).

CREATE OR REPLACE FUNCTION public.fn2_label_rows(p_delivery_id UUID)
RETURNS TABLE (
  box_no        INTEGER,
  box_count     INTEGER,
  origin_code   TEXT,
  customer_name TEXT,
  site_name     TEXT,
  delivery_date DATE,
  delivery_no   TEXT,
  so_no         TEXT,
  width_mm      NUMERIC(6,1),
  height_mm     NUMERIC(6,1)
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_origin  TEXT;
  v_w       NUMERIC(6,1) := 100;
  v_h       NUMERIC(6,1) := 75;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fish_deliveries WHERE id = p_delivery_id AND company_id = v_company) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  SELECT dp.origin_code INTO v_origin
    FROM public.fish_depots dp
   WHERE dp.company_id = v_company AND dp.is_default AND dp.is_active;
  IF v_origin IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'origin code';
  END IF;
  SELECT f.width_mm, f.height_mm INTO v_w, v_h
    FROM public.fish_label_formats f
   WHERE f.company_id = v_company AND f.is_default;
  IF NOT FOUND THEN
    v_w := 100; v_h := 75;
  END IF;

  RETURN QUERY
  SELECT b::INTEGER, d.box_count, v_origin, c.name, cs.name, d.planned_date, d.delivery_no, so.so_no, v_w, v_h
    FROM public.fish_deliveries d
    JOIN public.sales_orders so        ON so.id = d.so_id
    JOIN public.customers c            ON c.id = so.customer_id
    JOIN public.fish_schedules sc      ON sc.id = d.schedule_id
    JOIN public.fish_customer_sites cs ON cs.id = sc.site_id
   CROSS JOIN generate_series(1, d.box_count) b
   WHERE d.id = p_delivery_id
   ORDER BY b;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_label_rows(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_label_rows(UUID) TO authenticated;

-- ── 7. Views (no price, no cost) ────────────────────────────────────────────
-- Readers: logistics, ho_sales, executive, admin; sales their own orders.

-- FR2-6.1: every closed production order (one schedule), with its live
-- delivery. ship_state is READY (no live delivery), or the delivery's status.
DROP VIEW IF EXISTS public.v2_ship_schedules;
DROP FUNCTION IF EXISTS public.fn2_ship_schedules_rows();
CREATE FUNCTION public.fn2_ship_schedules_rows()
RETURNS TABLE (
  po_id           UUID,
  company_id      UUID,
  po_no           TEXT,
  schedule_id     UUID,
  so_id           UUID,
  so_no           TEXT,
  so_status       so_status,
  sales_user_id   UUID,
  customer_name   TEXT,
  site_name       TEXT,
  site_address    TEXT,
  delivery_date   DATE,
  lot_no          TEXT,
  species         TEXT,
  weight_class    TEXT,
  pcs             INTEGER,
  output_kg       NUMERIC(12,3),
  packing         TEXT,
  completed_at    TIMESTAMPTZ,
  delivery_id     UUID,
  delivery_no     TEXT,
  planned_date    DATE,
  ship_state      TEXT
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid),
  live AS (
    SELECT d.schedule_id, d.id, d.delivery_no, d.planned_date, d.status
      FROM public.fish_deliveries d
     WHERE d.status <> 'FAILED'
       AND d.company_id IN (SELECT public.app_visible_companies())
  ),
  pk AS (
    SELECT o.so_line_id, max(c.name) AS name
      FROM public.fish_so_line_options o
      JOIN public.fish_cut_options c ON c.id = o.option_id
     WHERE o.tier = 'PACKING'
       AND o.company_id IN (SELECT public.app_visible_companies())
     GROUP BY o.so_line_id
  )
  SELECT po.id, po.company_id, po.po_no, po.schedule_id, so.id, so.so_no, so.status, so.sales_user_id,
         cu.name, cs.name, COALESCE(NULLIF(btrim(cs.address), ''), cu.address), sc.delivery_date,
         l.lot_no, s.name_th, wc.name, po.pcs, po.output_kg, pk.name, po.completed_at,
         lv.id, lv.delivery_no, lv.planned_date,
         COALESCE(lv.status::TEXT, 'READY')
    FROM public.fish_production_orders po
    JOIN public.sales_orders so         ON so.id = po.so_id
    JOIN public.customers cu            ON cu.id = so.customer_id
    JOIN public.fish_schedules sc       ON sc.id = po.schedule_id
    JOIN public.fish_customer_sites cs  ON cs.id = sc.site_id
    JOIN public.fish_so_lines sl        ON sl.id = po.so_line_id
    JOIN public.fish_booking_lines bl   ON bl.id = sl.booking_line_id
    JOIN public.fish_lot_groups g       ON g.id = bl.lot_group_id
    JOIN public.auction_lots l          ON l.id = g.lot_id
    JOIN public.fish_species s          ON s.id = l.species_id
    JOIN public.fish_weight_classes wc  ON wc.id = g.weight_class_id
    LEFT JOIN live lv                   ON lv.schedule_id = po.schedule_id
    LEFT JOIN pk                        ON pk.so_line_id = sl.id
   CROSS JOIN me
   WHERE po.status = 'COMPLETED'
     AND po.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('logistics', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'sales' AND so.sales_user_id = me.uid));
$$;
REVOKE ALL ON FUNCTION public.fn2_ship_schedules_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_ship_schedules_rows() TO authenticated;
CREATE VIEW public.v2_ship_schedules WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_ship_schedules_rows();

-- A delivery with what its note prints (FR2-6.3): customer, site, address,
-- group, pieces, kg, spec and boxes.
DROP VIEW IF EXISTS public.v2_deliveries;
DROP FUNCTION IF EXISTS public.fn2_deliveries_rows();
CREATE FUNCTION public.fn2_deliveries_rows()
RETURNS TABLE (
  id               UUID,
  company_id       UUID,
  delivery_no      TEXT,
  so_id            UUID,
  po_id            UUID,
  schedule_id      UUID,
  route_name       TEXT,
  vehicle_plate    TEXT,
  driver_name      TEXT,
  stop_seq         INTEGER,
  box_count        INTEGER,
  planned_date     DATE,
  status           delivery_status,
  dispatched_at    TIMESTAMPTZ,
  delivered_at     TIMESTAMPTZ,
  received_by      TEXT,
  fail_reason      TEXT,
  proof_path       TEXT,
  created_at       TIMESTAMPTZ,
  so_no            TEXT,
  so_status        so_status,
  sales_user_id    UUID,
  customer_name    TEXT,
  customer_code    TEXT,
  sap_code         TEXT,
  contact_name     TEXT,
  phone            TEXT,
  site_name        TEXT,
  delivery_address TEXT,
  schedule_date    DATE,
  po_no            TEXT,
  lot_no           TEXT,
  species          TEXT,
  weight_class     TEXT,
  pcs              INTEGER,
  issued_kg        NUMERIC(12,3),
  output_kg        NUMERIC(12,3),
  tier1            TEXT,
  tier2            TEXT,
  tier3            TEXT,
  packing          TEXT
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid),
  wt AS (
    SELECT w.po_id, SUM(w.weight_kg) FILTER (WHERE w.issued_at IS NOT NULL) AS ikg
      FROM public.fish_piece_weights w
     WHERE w.company_id IN (SELECT public.app_visible_companies())
     GROUP BY w.po_id
  ),
  spec AS (
    SELECT o.so_line_id,
           max(c.name) FILTER (WHERE o.tier = 'TIER1_CUT')       AS t1,
           max(c.name) FILTER (WHERE o.tier = 'TIER2_PORTION')   AS t2,
           max(c.name) FILTER (WHERE o.tier = 'TIER3_BYPRODUCT') AS t3,
           max(c.name) FILTER (WHERE o.tier = 'PACKING')         AS pk
      FROM public.fish_so_line_options o
      JOIN public.fish_cut_options c ON c.id = o.option_id
     WHERE o.company_id IN (SELECT public.app_visible_companies())
     GROUP BY o.so_line_id
  )
  SELECT d.id, d.company_id, d.delivery_no, d.so_id, d.po_id, d.schedule_id, d.route_name,
         d.vehicle_plate, d.driver_name, d.stop_seq, d.box_count, d.planned_date, d.status,
         d.dispatched_at, d.delivered_at, d.received_by, d.fail_reason, d.proof_path, d.created_at,
         so.so_no, so.status, so.sales_user_id,
         cu.name, cu.code, cu.sap_code, cu.contact_name, cu.phone,
         cs.name, COALESCE(NULLIF(btrim(cs.address), ''), cu.address), sc.delivery_date,
         po.po_no, l.lot_no, s.name_th, wc.name, po.pcs,
         COALESCE(wt.ikg, 0)::NUMERIC(12,3), po.output_kg,
         sp.t1, sp.t2, sp.t3, sp.pk
    FROM public.fish_deliveries d
    JOIN public.sales_orders so         ON so.id = d.so_id
    JOIN public.customers cu            ON cu.id = so.customer_id
    JOIN public.fish_production_orders po ON po.id = d.po_id
    JOIN public.fish_schedules sc       ON sc.id = d.schedule_id
    JOIN public.fish_customer_sites cs  ON cs.id = sc.site_id
    JOIN public.fish_so_lines sl        ON sl.id = po.so_line_id
    JOIN public.fish_booking_lines bl   ON bl.id = sl.booking_line_id
    JOIN public.fish_lot_groups g       ON g.id = bl.lot_group_id
    JOIN public.auction_lots l          ON l.id = g.lot_id
    JOIN public.fish_species s          ON s.id = l.species_id
    JOIN public.fish_weight_classes wc  ON wc.id = g.weight_class_id
    LEFT JOIN wt                        ON wt.po_id = po.id
    LEFT JOIN spec sp                   ON sp.so_line_id = sl.id
   CROSS JOIN me
   WHERE d.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('logistics', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'sales' AND so.sales_user_id = me.uid));
$$;
REVOKE ALL ON FUNCTION public.fn2_deliveries_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_deliveries_rows() TO authenticated;
CREATE VIEW public.v2_deliveries WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_deliveries_rows();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['v2_ship_schedules', 'v2_deliveries'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
  END LOOP;
END $$;

COMMIT;

-- Rollback (only while no v2 delivery exists):
--   DROP VIEW IF EXISTS public.v2_deliveries;
--   DROP FUNCTION IF EXISTS public.fn2_deliveries_rows();
--   DROP VIEW IF EXISTS public.v2_ship_schedules;
--   DROP FUNCTION IF EXISTS public.fn2_ship_schedules_rows();
--   DROP FUNCTION IF EXISTS public.fn2_label_rows(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_route_deliveries_by_road(DATE, TEXT, UUID[], JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_route_deliveries(DATE, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_lock_day(UUID, DATE, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_delivery_stops(DATE);
--   DROP FUNCTION IF EXISTS public.fn2_fail_delivery(UUID, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_confirm_delivery(UUID, TEXT, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_update_delivery_status(UUID, delivery_status, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_update_delivery_plan(UUID, DATE, INTEGER, TEXT, TEXT, TEXT, INTEGER);
--   DROP FUNCTION IF EXISTS public.fn2_plan_delivery(UUID, DATE, INTEGER, TEXT, TEXT, TEXT, INTEGER);
--   DROP FUNCTION IF EXISTS public.fn2_check_plan(DATE, INTEGER, INTEGER);
--   DROP FUNCTION IF EXISTS public.fn2_refresh_so_delivery(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_lock_delivery(UUID, UUID);
--   DROP POLICY IF EXISTS fish2_delivery_proof_insert ON storage.objects;
--   DROP POLICY IF EXISTS fish2_delivery_proof_select ON storage.objects;
--   ALTER PUBLICATION supabase_realtime DROP TABLE public.fish_deliveries;
--   DROP TABLE IF EXISTS public.fish_delivery_events;
--   DROP TABLE IF EXISTS public.fish_deliveries;
