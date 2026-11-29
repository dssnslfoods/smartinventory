-- ============================================================
-- NSL-IIP Migration v32: Fish MRP — Phase P7, Module 6.0
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P7), FR-6.1–6.4, BR-10
--   D7 deliveries, delivery_events; v_so_for_delivery;
--   fn_plan_delivery / fn_update_delivery_plan / fn_update_delivery_status /
--   fn_confirm_delivery / fn_fail_delivery; private Storage bucket
--   delivery-proof; Realtime on deliveries.
-- ============================================================
--
-- Depends on v12–v14, v27–v31.
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-29):
--
--   1. The delivery note shows the production output (what is on the truck)
--      next to the ordered quantity. The SO amount is not touched.
--   2. fn_update_delivery_plan is ADDED (not in SRS 6.4): logistics / admin
--      correct a delivery while it is still PLANNED. No new status.
--   3. A proof photo is visible to whoever can see its delivery. Only
--      logistics and admin upload, while the delivery is IN_TRANSIT. No
--      UPDATE or DELETE policy: a photo cannot be replaced or removed.
--      JPG / PNG / WebP, 5 MB. Path: <company_id>/<delivery_id>/<file>.
--
-- Status chain (SRS 4.2): PLANNED → DISPATCHED → IN_TRANSIT → DELIVERED, and
-- DISPATCHED / IN_TRANSIT → FAILED. Nothing is skipped.
--
-- Every RPC locks the SO first, then the delivery, so two deliveries planned
-- for one SO at once are decided one after the other (BR-10); the partial
-- unique index is the last word.
--
-- FR-6.3 real-time: deliveries joins the supabase_realtime publication.
-- postgres_changes applies the table's RLS per subscriber, and sales may read
-- the deliveries of its own SOs. The table carries no price or cost.
--
-- Outside the Fish MRP tables, additive only: one storage bucket, two policies
-- on storage.objects scoped to that bucket, one table in supabase_realtime.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. D7 tables (SRS 6.2) ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS deliveries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES companies(id) ON DELETE CASCADE,
  delivery_no   TEXT NOT NULL,
  so_id         UUID NOT NULL REFERENCES sales_orders(id) ON DELETE RESTRICT,
  route_name    TEXT,
  vehicle_plate TEXT,
  driver_name   TEXT,
  stop_seq      INT CHECK (stop_seq > 0),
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
  CONSTRAINT deliveries_dispatch_ck CHECK (status = 'PLANNED' OR dispatched_at IS NOT NULL),
  CONSTRAINT deliveries_delivered_ck CHECK (
    status <> 'DELIVERED'
    OR (delivered_at IS NOT NULL AND NULLIF(btrim(received_by), '') IS NOT NULL)
  ),
  CONSTRAINT deliveries_failed_ck CHECK (
    status <> 'FAILED' OR NULLIF(btrim(fail_reason), '') IS NOT NULL
  )
);

-- BR-10: one delivery that has not FAILED per SO.
CREATE UNIQUE INDEX IF NOT EXISTS deliveries_one_live_per_so
  ON deliveries(so_id) WHERE status <> 'FAILED';
CREATE INDEX IF NOT EXISTS deliveries_so_idx          ON deliveries(so_id);
CREATE INDEX IF NOT EXISTS deliveries_status_date_idx ON deliveries(status, planned_date);
CREATE INDEX IF NOT EXISTS deliveries_company_idx     ON deliveries(company_id);
CREATE INDEX IF NOT EXISTS deliveries_created_by_idx  ON deliveries(created_by);

CREATE TABLE IF NOT EXISTS delivery_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL DEFAULT public.get_my_company_id()
                REFERENCES companies(id) ON DELETE CASCADE,
  delivery_id UUID NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  status      delivery_status NOT NULL,
  note        TEXT,
  event_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS delivery_events_delivery_idx   ON delivery_events(delivery_id, event_at);
CREATE INDEX IF NOT EXISTS delivery_events_company_idx    ON delivery_events(company_id);
CREATE INDEX IF NOT EXISTS delivery_events_created_by_idx ON delivery_events(created_by);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['deliveries', 'delivery_events'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON %I
                      FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON %I
                      FOR EACH ROW EXECUTE FUNCTION fn_trg_audit()', t);
  END LOOP;
END $$;

-- ── 2. v_so_for_delivery (SRS 6.3) ────────────────────────────────────────────
-- One row per SO line, READY_TO_SHIP and later. No price, no cost. logistics,
-- ho_sales, executive, admin; sales for its own SOs (to follow and print).

CREATE OR REPLACE FUNCTION public.fn_so_for_delivery_rows()
RETURNS TABLE (
  so_id            UUID,
  company_id       UUID,
  so_no            TEXT,
  so_status        so_status,
  customer_name    TEXT,
  contact_name     TEXT,
  phone            TEXT,
  delivery_address TEXT,
  delivery_date    DATE,
  so_note          TEXT,
  so_line_id       UUID,
  line_no          INT,
  species          TEXT,
  lot_no           TEXT,
  ordered_qty_kg   NUMERIC(12,3),
  output_qty_kg    NUMERIC(12,3),
  output_note      TEXT
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH me AS (SELECT public.app_current_role() AS role, auth.uid() AS uid)
  SELECT
    so.id, so.company_id, so.so_no, so.status, c.name, c.contact_name, c.phone,
    so.delivery_address, so.delivery_date, so.note,
    sol.id, sol.line_no, s.name_th, l.lot_no, sol.qty_kg,
    pol.output_qty_kg, pol.output_note
  FROM sales_orders so
  JOIN customers c           ON c.id = so.customer_id
  JOIN sales_order_lines sol ON sol.so_id = so.id
  JOIN fish_species s        ON s.id = sol.species_id
  JOIN auction_lots l        ON l.id = sol.lot_id
  LEFT JOIN production_order_lines pol ON pol.so_line_id = sol.id
  CROSS JOIN me
  WHERE so.status IN ('READY_TO_SHIP', 'IN_DELIVERY', 'DELIVERED')
    AND (me.role IN ('logistics', 'ho_sales', 'executive', 'admin')
         OR (me.role = 'sales' AND so.sales_user_id = me.uid))
    AND public.app_in_scope(so.company_id);
$$;

CREATE OR REPLACE VIEW v_so_for_delivery WITH (security_invoker = on) AS
  SELECT * FROM public.fn_so_for_delivery_rows();

-- ── 3. Internal helper ────────────────────────────────────────────────────────
-- Lock the SO, then the delivery, for a logistics / admin caller.

CREATE OR REPLACE FUNCTION public.fn_delivery_for_write(p_delivery_id UUID)
RETURNS deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['logistics', 'admin']::app_role[]);
  v_so_id   UUID;
  v_row     deliveries;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT so_id INTO v_so_id FROM deliveries WHERE id = p_delivery_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  PERFORM 1 FROM sales_orders WHERE id = v_so_id FOR UPDATE;
  SELECT * INTO v_row FROM deliveries WHERE id = p_delivery_id FOR UPDATE;
  RETURN v_row;
END;
$$;

-- ── 4. RPC FR-6.1 fn_plan_delivery (BR-10) ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_plan_delivery(
  p_so_id         UUID,
  p_planned_date  DATE,
  p_route_name    TEXT DEFAULT NULL,
  p_vehicle_plate TEXT DEFAULT NULL,
  p_driver_name   TEXT DEFAULT NULL,
  p_stop_seq      INT  DEFAULT NULL
)
RETURNS deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['logistics', 'admin']::app_role[]);
  v_so      sales_orders;
  v_row     deliveries;
BEGIN
  SELECT * INTO v_so FROM sales_orders
  WHERE id = p_so_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_so.status <> 'READY_TO_SHIP'
     OR EXISTS (SELECT 1 FROM deliveries WHERE so_id = p_so_id AND status <> 'FAILED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_planned_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'planned_date is required';
  END IF;
  IF p_stop_seq IS NOT NULL AND p_stop_seq <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  INSERT INTO deliveries (company_id, delivery_no, so_id, route_name, vehicle_plate,
                          driver_name, stop_seq, planned_date, created_by)
  VALUES (v_company, public.fn_next_doc_no('DL'), p_so_id,
          NULLIF(btrim(p_route_name), ''), NULLIF(btrim(p_vehicle_plate), ''),
          NULLIF(btrim(p_driver_name), ''), p_stop_seq, p_planned_date, auth.uid())
  RETURNING * INTO v_row;

  INSERT INTO delivery_events (company_id, delivery_id, status, created_by)
  VALUES (v_company, v_row.id, 'PLANNED', auth.uid());

  RETURN v_row;
END;
$$;

-- ── 5. RPC fn_update_delivery_plan (decision 2; added) ────────────────────────

CREATE OR REPLACE FUNCTION public.fn_update_delivery_plan(
  p_delivery_id   UUID,
  p_planned_date  DATE,
  p_route_name    TEXT,
  p_vehicle_plate TEXT,
  p_driver_name   TEXT,
  p_stop_seq      INT
)
RETURNS deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row deliveries := public.fn_delivery_for_write(p_delivery_id);
BEGIN
  IF v_row.status <> 'PLANNED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_planned_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'planned_date is required';
  END IF;
  IF p_stop_seq IS NOT NULL AND p_stop_seq <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  UPDATE deliveries SET
    planned_date  = p_planned_date,
    route_name    = NULLIF(btrim(p_route_name), ''),
    vehicle_plate = NULLIF(btrim(p_vehicle_plate), ''),
    driver_name   = NULLIF(btrim(p_driver_name), ''),
    stop_seq      = p_stop_seq
  WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ── 6. RPC FR-6.3 fn_update_delivery_status ───────────────────────────────────
-- PLANNED → DISPATCHED → IN_TRANSIT only. DELIVERED and FAILED have their own
-- RPCs because they need a receiver or a reason.

CREATE OR REPLACE FUNCTION public.fn_update_delivery_status(
  p_delivery_id UUID,
  p_status      delivery_status,
  p_note        TEXT DEFAULT NULL
)
RETURNS deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row deliveries := public.fn_delivery_for_write(p_delivery_id);
BEGIN
  IF v_row.status = p_status THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF p_status IS NULL
     OR NOT ((v_row.status = 'PLANNED' AND p_status = 'DISPATCHED')
             OR (v_row.status = 'DISPATCHED' AND p_status = 'IN_TRANSIT')) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  UPDATE deliveries SET
    status        = p_status,
    dispatched_at = CASE WHEN p_status = 'DISPATCHED' THEN NOW() ELSE dispatched_at END
  WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  IF p_status = 'DISPATCHED' THEN
    UPDATE sales_orders SET status = 'IN_DELIVERY' WHERE id = v_row.so_id AND status = 'READY_TO_SHIP';
  END IF;

  INSERT INTO delivery_events (company_id, delivery_id, status, note, created_by)
  VALUES (v_row.company_id, p_delivery_id, p_status, NULLIF(btrim(p_note), ''), auth.uid());

  RETURN v_row;
END;
$$;

-- ── 7. RPC FR-6.4 fn_confirm_delivery ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_confirm_delivery(
  p_delivery_id UUID,
  p_received_by TEXT,
  p_proof_path  TEXT DEFAULT NULL
)
RETURNS deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row   deliveries := public.fn_delivery_for_write(p_delivery_id);
  v_proof TEXT := NULLIF(btrim(p_proof_path), '');
  v_so    sales_orders;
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

  UPDATE deliveries SET
    status       = 'DELIVERED',
    delivered_at = NOW(),
    received_by  = btrim(p_received_by),
    proof_path   = v_proof
  WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  UPDATE sales_orders SET status = 'DELIVERED' WHERE id = v_row.so_id
  RETURNING * INTO v_so;

  INSERT INTO delivery_events (company_id, delivery_id, status, note, created_by)
  VALUES (v_row.company_id, p_delivery_id, 'DELIVERED', btrim(p_received_by), auth.uid());

  PERFORM public.fn_notify_user(
    v_so.sales_user_id,
    'ส่งมอบสำเร็จ',
    v_so.so_no || ' (' || v_row.delivery_no || ') ผู้รับ: ' || v_row.received_by,
    '/fish/deliveries/' || v_row.id::TEXT
  );

  RETURN v_row;
END;
$$;

-- ── 8. RPC FR-6.4 fn_fail_delivery (BR-10) ────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_fail_delivery(p_delivery_id UUID, p_reason TEXT)
RETURNS deliveries
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row deliveries := public.fn_delivery_for_write(p_delivery_id);
  v_so  sales_orders;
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

  UPDATE deliveries SET status = 'FAILED', fail_reason = btrim(p_reason)
   WHERE id = p_delivery_id
  RETURNING * INTO v_row;

  UPDATE sales_orders SET status = 'READY_TO_SHIP' WHERE id = v_row.so_id
  RETURNING * INTO v_so;

  INSERT INTO delivery_events (company_id, delivery_id, status, note, created_by)
  VALUES (v_row.company_id, p_delivery_id, 'FAILED', btrim(p_reason), auth.uid());

  PERFORM public.fn_notify_user(
    v_so.sales_user_id,
    'ส่งไม่สำเร็จ',
    v_so.so_no || ' (' || v_row.delivery_no || ') เหตุผล: ' || v_row.fail_reason,
    '/fish/deliveries/' || v_row.id::TEXT
  );

  RETURN v_row;
END;
$$;

-- ── 9. Row Level Security (SRS 3.1) ───────────────────────────────────────────

ALTER TABLE deliveries      ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS deliveries_select ON deliveries;
CREATE POLICY deliveries_select ON deliveries
  FOR SELECT TO authenticated
  USING (
    public.app_in_scope(company_id)
    AND ((SELECT public.app_current_role()) IN ('logistics', 'ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales'
             AND EXISTS (SELECT 1 FROM sales_orders so
                         WHERE so.id = deliveries.so_id
                           AND so.sales_user_id = (SELECT auth.uid()))))
  );

-- An event is visible exactly when its delivery is.
DROP POLICY IF EXISTS delivery_events_select ON delivery_events;
CREATE POLICY delivery_events_select ON delivery_events
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM deliveries d WHERE d.id = delivery_events.delivery_id));

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['deliveries', 'delivery_events', 'v_so_for_delivery'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE %I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE %I TO authenticated', t);
  END LOOP;
END $$;

-- ── 10. Storage: private bucket delivery-proof (FR-6.4, NFR, decision 3) ──────

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('delivery-proof', 'delivery-proof', false, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public             = false,
  file_size_limit    = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Read: the subquery runs under the caller's RLS on deliveries, so a photo is
-- visible exactly when its delivery is.
DROP POLICY IF EXISTS fish_delivery_proof_select ON storage.objects;
CREATE POLICY fish_delivery_proof_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'delivery-proof'
    AND EXISTS (
      SELECT 1 FROM public.deliveries d
      WHERE d.company_id::TEXT = (storage.foldername(objects.name))[1]
        AND d.id::TEXT         = (storage.foldername(objects.name))[2])
  );

-- Upload: logistics / admin of the company, while the delivery is IN_TRANSIT.
DROP POLICY IF EXISTS fish_delivery_proof_insert ON storage.objects;
CREATE POLICY fish_delivery_proof_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'delivery-proof'
    AND (SELECT public.app_current_role()) IN ('logistics', 'admin')
    AND EXISTS (
      SELECT 1 FROM public.deliveries d
      WHERE d.company_id       = (SELECT public.get_my_company_id())
        AND d.company_id::TEXT = (storage.foldername(objects.name))[1]
        AND d.id::TEXT         = (storage.foldername(objects.name))[2]
        AND d.status           = 'IN_TRANSIT')
  );

-- ── 11. Realtime (FR-6.3) ─────────────────────────────────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables
                     WHERE pubname = 'supabase_realtime'
                       AND schemaname = 'public' AND tablename = 'deliveries') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.deliveries;
  END IF;
END $$;

-- ── 12. Function grants (CLAUDE.md "After every migration that adds a function")

REVOKE ALL ON FUNCTION public.fn_delivery_for_write(UUID) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fn_so_for_delivery_rows()                                       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_plan_delivery(UUID, DATE, TEXT, TEXT, TEXT, INT)             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_update_delivery_plan(UUID, DATE, TEXT, TEXT, TEXT, INT)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_update_delivery_status(UUID, delivery_status, TEXT)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_confirm_delivery(UUID, TEXT, TEXT)                           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_fail_delivery(UUID, TEXT)                                    FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_so_for_delivery_rows()                                    TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_plan_delivery(UUID, DATE, TEXT, TEXT, TEXT, INT)          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_delivery_plan(UUID, DATE, TEXT, TEXT, TEXT, INT)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_delivery_status(UUID, delivery_status, TEXT)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_confirm_delivery(UUID, TEXT, TEXT)                        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_fail_delivery(UUID, TEXT)                                 TO authenticated;

-- ============================================================
-- Done. v32 (P7, Module 6.0) adds:
--   ✓ deliveries, delivery_events (D7), one live delivery per SO (BR-10)
--   ✓ v_so_for_delivery (no price, no cost)
--   ✓ plan / edit plan / dispatch / in transit / confirm / fail RPCs
--   ✓ private bucket delivery-proof, visibility follows the delivery
--   ✓ deliveries in supabase_realtime (FR-6.3)
-- ============================================================
