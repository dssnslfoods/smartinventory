-- ============================================================================
-- v74 — SmartFishFlow v2, phase R18: sales set the customer's price at booking
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, appendix B #29. The owner
-- (2026-12-22): sales name the sale price per kg for the customer when they
-- book, at or above the purchase side's price; on the sales order they may
-- change it, at or above the price agreed at booking. So
--   purchase price <= booking sale price <= sales order sale price.
-- This replaces v72's rule that the sale price is strictly above.
--
-- 1. fish_booking_lines.sale_price_per_kg — nullable; bookings made before
--    v74 keep NULL and the purchase price stays their floor.
-- 2. fn2_book_species (v73) — each line carries sale_price_per_kg, required.
--    fn2_book is closed to clients: it would book without a sale price.
-- 3. fn2_set_sale_price, fn2_confirm_so (v72) — the new floor.
-- 4. v2_booking_lines (v60) — the sale price, and the estimate from it.
--    v2_so_lines (v72) — min_sale_price_per_kg, the line's floor.
--
-- Needs v72 and v73. The client before v74 cannot book once this has run:
-- deploy right after. Idempotent. Re-run after any re-run of v59, v60, v61,
-- v64 or v73. Do not re-run v72 after it: a sale price equal to the purchase
-- price breaks v72's constraint.
-- ============================================================================

BEGIN;

ALTER TABLE public.fish_booking_lines ADD COLUMN IF NOT EXISTS sale_price_per_kg NUMERIC(12,2);
ALTER TABLE public.fish_booking_lines DROP CONSTRAINT IF EXISTS fish_booking_lines_sale_price_ck;
ALTER TABLE public.fish_booking_lines ADD CONSTRAINT fish_booking_lines_sale_price_ck
  CHECK (sale_price_per_kg IS NULL OR sale_price_per_kg >= price_per_kg);

ALTER TABLE public.fish_so_lines DROP CONSTRAINT IF EXISTS fish_so_lines_sale_price_ck;
ALTER TABLE public.fish_so_lines ADD CONSTRAINT fish_so_lines_sale_price_ck
  CHECK (sale_price_per_kg IS NULL OR sale_price_per_kg >= base_price_per_kg);

-- ── 1. Booking ────────────────────────────────────────────────────────────────

-- p_lines: [{weight_class_id, pcs, sale_price_per_kg, schedules: [{delivery_date, site_id, pcs}]}].
CREATE OR REPLACE FUNCTION public.fn2_book_species(
  p_customer_id UUID,
  p_lines       JSONB,
  p_note        TEXT DEFAULT NULL
)
RETURNS public.fish_bookings
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_l       JSONB;
  v_class   UUID;
  v_pcs     NUMERIC;
  v_classes UUID[] := '{}';
  v_g       RECORD;
  v_left    INTEGER;
  v_free    INTEGER;
  v_priced  BOOLEAN;
  v_groups  UUID[];
  v_takes   INTEGER[];
  v_plans   JSONB[];
  v_out     JSONB := '[]'::jsonb;
  v_i       INTEGER;
  v_sale    NUMERIC;
  v_booking public.fish_bookings;
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: at least one';
  END IF;
  FOR v_l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    BEGIN
      v_class := (v_l->>'weight_class_id')::uuid;
      v_pcs   := (v_l->>'pcs')::numeric;
      v_sale  := (v_l->>'sale_price_per_kg')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: bad value';
    END;
    IF v_class IS NULL OR v_class = ANY (v_classes) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: size missing or repeated';
    END IF;
    IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    -- v74: whole satang, so nothing is rounded behind the user's back.
    IF v_sale IS NULL OR v_sale = 'NaN'::NUMERIC OR v_sale < 0 OR v_sale >= 1000000 OR v_sale <> round(v_sale, 2) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_SALE_PRICE_INVALID', DETAIL = 'every line needs a sale price';
    END IF;
    IF public.fn2_plan_pcs(v_l->'schedules') <> v_pcs THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules must add up to the line';
    END IF;
    v_classes := v_classes || v_class;
  END LOOP;

  -- Every candidate group, in id order, before any stock is read: the order
  -- fn2_book locks in, so two bookings queue instead of deadlocking.
  PERFORM 1 FROM public.fish_lot_groups g
    JOIN public.auction_lots l ON l.id = g.lot_id
   WHERE g.company_id = v_company AND g.weight_class_id = ANY (v_classes) AND l.status = 'IN_POOL'
   ORDER BY g.id
   FOR UPDATE OF g;

  FOR v_l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_class  := (v_l->>'weight_class_id')::uuid;
    v_left   := ((v_l->>'pcs')::numeric)::int;
    v_groups := '{}';
    v_takes  := '{}';
    v_priced := false;

    FOR v_g IN
      SELECT g.id
        FROM public.fish_lot_groups g
        JOIN public.auction_lots l ON l.id = g.lot_id
        JOIN public.fish_price_rounds r ON r.lot_group_id = g.id AND r.status = 'APPROVED'
       WHERE g.company_id = v_company AND g.weight_class_id = v_class AND l.status = 'IN_POOL'
       ORDER BY l.received_at, l.lot_no, g.id
    LOOP
      v_priced := true;
      EXIT WHEN v_left = 0;
      SELECT COALESCE(SUM(pl.qty_pcs), 0)::INTEGER - public.fn2_group_held(v_g.id) INTO v_free
        FROM public.pool_ledger pl WHERE pl.lot_group_id = v_g.id;
      IF v_free > 0 THEN
        v_groups := v_groups || v_g.id;
        v_takes  := v_takes || LEAST(v_free, v_left);
        v_left   := v_left - LEAST(v_free, v_left);
      END IF;
    END LOOP;

    IF NOT v_priced THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NO_APPROVED_PRICE';
    END IF;
    IF v_left > 0 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
    END IF;

    v_plans := public.fn2_split_schedules(v_l->'schedules', v_takes);
    FOR v_i IN 1 .. array_length(v_groups, 1) LOOP
      v_out := v_out || jsonb_build_array(jsonb_build_object(
        'lot_group_id', v_groups[v_i], 'pcs', v_takes[v_i], 'schedules', v_plans[v_i]));
    END LOOP;
  END LOOP;

  v_booking := public.fn2_book(p_customer_id, v_out, p_note);

  -- v74: checked against the purchase price fn2_book has just locked on the
  -- lines, not the one the form showed.
  FOR v_l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_class := (v_l->>'weight_class_id')::uuid;
    v_sale  := (v_l->>'sale_price_per_kg')::numeric;
    IF EXISTS (SELECT 1 FROM public.fish_booking_lines bl
                 JOIN public.fish_lot_groups g ON g.id = bl.lot_group_id
                WHERE bl.booking_id = v_booking.id AND g.weight_class_id = v_class
                  AND v_sale < bl.price_per_kg) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_SALE_PRICE_INVALID', DETAIL = 'below the purchase price';
    END IF;
    UPDATE public.fish_booking_lines bl SET sale_price_per_kg = v_sale
      FROM public.fish_lot_groups g
     WHERE g.id = bl.lot_group_id AND bl.booking_id = v_booking.id AND g.weight_class_id = v_class;
  END LOOP;
  RETURN v_booking;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_book_species(UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_book_species(UUID, JSONB, TEXT) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.fn2_book(UUID, JSONB, TEXT) FROM authenticated;

-- ── 2. Sales order: the sale price ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_set_sale_price(p_so_line_id UUID, p_price NUMERIC)
RETURNS public.fish_so_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_so_id   UUID;
  v_so      public.sales_orders;
  v_line    public.fish_so_lines;
  v_floor   NUMERIC;
BEGIN
  SELECT l.so_id INTO v_so_id FROM public.fish_so_lines l
   WHERE l.id = p_so_line_id AND l.company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  -- NO KEY: fn2_issue_invoice holds the weights and then takes a key share on
  -- the order through its foreign key. FOR UPDATE here would deadlock with it.
  -- Confirm, cancel and weighing lock the order FOR UPDATE and still wait.
  SELECT * INTO v_so FROM public.sales_orders
   WHERE id = v_so_id AND company_id = v_company AND flow_version = 'v2'
   FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF public.app_current_role() <> 'admin' AND v_so.sales_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF v_so.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  -- The deliveries first, as fn2_issue_invoice does: the two then queue here
  -- and never take the weights in opposite orders. No delivery can be added
  -- meanwhile, since fn2_plan_delivery locks the order.
  PERFORM 1 FROM public.fish_deliveries d
    JOIN public.fish_production_orders po ON po.id = d.po_id
   WHERE po.so_line_id = p_so_line_id
   ORDER BY d.id
   FOR UPDATE OF d;
  -- The weights an invoice locks: an invoice under way finishes first and is
  -- seen by the check below; a later one reads the new price.
  PERFORM 1 FROM public.fish_piece_weights w
    JOIN public.fish_production_orders po ON po.id = w.po_id
   WHERE po.so_line_id = p_so_line_id
   ORDER BY w.id
   FOR UPDATE OF w;
  IF public.fn2_so_line_invoiced(p_so_line_id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'invoiced: void the invoice first';
  END IF;

  SELECT * INTO v_line FROM public.fish_so_lines WHERE id = p_so_line_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  -- v74: the price agreed at booking is the floor; a booking made before v74
  -- has none, so the purchase price is.
  SELECT GREATEST(v_line.base_price_per_kg, COALESCE(bl.sale_price_per_kg, 0)) INTO v_floor
    FROM public.fish_booking_lines bl WHERE bl.id = v_line.booking_line_id;
  -- Whole satang only, so nothing is rounded behind the user's back; NaN and
  -- amounts the column cannot hold are refused too.
  IF p_price IS NULL OR p_price = 'NaN'::NUMERIC OR p_price >= 1000000 OR p_price <> round(p_price, 2)
     OR p_price < v_floor THEN
    RAISE EXCEPTION USING MESSAGE = 'E_SALE_PRICE_INVALID', DETAIL = 'below the price agreed at booking';
  END IF;

  UPDATE public.fish_so_lines
     SET sale_price_per_kg = p_price,
         price_per_kg = price_per_kg - COALESCE(sale_price_per_kg, base_price_per_kg) + p_price
   WHERE id = p_so_line_id
  RETURNING * INTO v_line;
  IF EXISTS (SELECT 1 FROM public.fish_piece_weights w
               JOIN public.fish_production_orders po ON po.id = w.po_id
              WHERE po.so_id = v_so_id AND po.status <> 'CANCELLED') THEN
    PERFORM public.fn2_refresh_so_amount(v_so_id);
  END IF;
  RETURN v_line;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_set_sale_price(UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_set_sale_price(UUID, NUMERIC) TO authenticated;

-- ── 3. Sales order: confirm ───────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_confirm_so(p_so_id UUID)
RETURNS public.sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_so      public.sales_orders := public.fn2_lock_own_so(v_company, p_so_id);
  v_today   DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
  v_s       RECORD;
  v_n       INTEGER := 0;
  v_bk      UUID;
  v_cust    TEXT;
BEGIN
  PERFORM set_config('fish.v2_rpc', 'on', true);
  IF v_so.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fish_so_lines WHERE so_id = p_so_id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'an order needs a line';
  END IF;
  -- v74: every line has a sale price, not below the one agreed at booking.
  IF EXISTS (SELECT 1 FROM public.fish_so_lines l
               JOIN public.fish_booking_lines bl ON bl.id = l.booking_line_id
              WHERE l.so_id = p_so_id
                AND (l.sale_price_per_kg IS NULL
                  OR l.sale_price_per_kg < GREATEST(l.base_price_per_kg, COALESCE(bl.sale_price_per_kg, 0)))) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_SALE_PRICE_INVALID', DETAIL = 'every line needs a sale price, not below its booking';
  END IF;
  -- A-02: Tier 1 and packing are required.
  IF EXISTS (SELECT 1 FROM public.fish_so_lines l
              WHERE l.so_id = p_so_id
                AND (NOT EXISTS (SELECT 1 FROM public.fish_so_line_options o WHERE o.so_line_id = l.id AND o.tier = 'TIER1_CUT')
                  OR NOT EXISTS (SELECT 1 FROM public.fish_so_line_options o WHERE o.so_line_id = l.id AND o.tier = 'PACKING'))) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'Tier 1 and packing are required';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fish_so_line_options o
               JOIN public.fish_so_lines l ON l.id = o.so_line_id
               JOIN public.fish_cut_options c ON c.id = o.option_id
              WHERE l.so_id = p_so_id AND NOT c.is_active) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'option no longer active';
  END IF;
  -- v64: an option may have been set to ask for a detail after the line was
  -- saved; such a line goes back to sales before it reaches production.
  IF EXISTS (SELECT 1 FROM public.fish_so_line_options o
               JOIN public.fish_so_lines l ON l.id = o.so_line_id
               JOIN public.fish_cut_options c ON c.id = o.option_id
              WHERE l.so_id = p_so_id AND c.requires_detail AND o.detail IS NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'option needs a detail';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fish_schedules s JOIN public.fish_so_lines l ON l.id = s.so_line_id
              WHERE l.so_id = p_so_id AND s.delivery_date < v_today) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_DATE';
  END IF;

  -- Bookings in id order, the same order every writer of them uses.
  FOR v_bk IN SELECT DISTINCT bl.booking_id FROM public.fish_so_lines l
                JOIN public.fish_booking_lines bl ON bl.id = l.booking_line_id
               WHERE l.so_id = p_so_id ORDER BY bl.booking_id LOOP
    PERFORM 1 FROM public.fish_bookings WHERE id = v_bk FOR UPDATE;
  END LOOP;

  UPDATE public.fish_so_lines l
     SET price_per_kg = l.sale_price_per_kg
       + COALESCE((SELECT SUM(c.price_adj_per_kg) FROM public.fish_so_line_options o
                     JOIN public.fish_cut_options c ON c.id = o.option_id
                    WHERE o.so_line_id = l.id), 0)
   WHERE l.so_id = p_so_id;

  UPDATE public.sales_orders
     SET status = 'CONFIRMED', confirmed_at = NOW(),
         delivery_date = (SELECT min(s.delivery_date) FROM public.fish_schedules s
                            JOIN public.fish_so_lines l ON l.id = s.so_line_id WHERE l.so_id = p_so_id)
   WHERE id = p_so_id
  RETURNING * INTO v_so;

  FOR v_s IN SELECT s.id, s.so_line_id, s.pcs FROM public.fish_schedules s
               JOIN public.fish_so_lines l ON l.id = s.so_line_id
               JOIN public.fish_customer_sites cs ON cs.id = s.site_id
              WHERE l.so_id = p_so_id ORDER BY s.delivery_date, cs.name, s.id LOOP
    INSERT INTO public.fish_production_orders (company_id, po_no, so_id, so_line_id, schedule_id, pcs)
    VALUES (v_company, public.fn_next_doc_no('PO'), p_so_id, v_s.so_line_id, v_s.id, v_s.pcs);
    v_n := v_n + 1;
  END LOOP;

  FOR v_bk IN SELECT DISTINCT bl.booking_id FROM public.fish_so_lines l
                JOIN public.fish_booking_lines bl ON bl.id = l.booking_line_id
               WHERE l.so_id = p_so_id LOOP
    PERFORM public.fn2_refresh_booking_status(v_bk);
  END LOOP;

  SELECT c.name INTO v_cust FROM public.customers c WHERE c.id = v_so.customer_id;
  PERFORM public.fn_notify_roles(v_company, ARRAY['production'], 'ใบสั่งผลิตใหม่',
    format('%s ลูกค้า %s ใบสั่งผลิต %s ใบ', v_so.so_no, v_cust, v_n), '/fish/production');
  RETURN v_so;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_confirm_so(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_confirm_so(UUID) TO authenticated;

-- ── 4. Booking lines ──────────────────────────────────────────────────────────

DROP VIEW IF EXISTS public.v2_booking_lines;
DROP FUNCTION IF EXISTS public.fn2_booking_lines_rows();
CREATE FUNCTION public.fn2_booking_lines_rows()
RETURNS TABLE (
  line_id         UUID,
  booking_id      UUID,
  company_id      UUID,
  booking_no      TEXT,
  booking_status  booking_status,
  customer_id     UUID,
  sales_user_id   UUID,
  lot_group_id    UUID,
  lot_id          UUID,
  lot_no          TEXT,
  species         TEXT,
  weight_class    TEXT,
  min_kg          NUMERIC(12,3),
  pcs             INTEGER,
  released_pcs    INTEGER,
  open_pcs        INTEGER,
  price_per_kg    NUMERIC(12,2),
  price_round_id  UUID,
  round_no        INTEGER,
  avg_kg          NUMERIC(12,3),
  est_amount      NUMERIC(14,2),
  release_note    TEXT,
  created_at      TIMESTAMPTZ,
  in_so_pcs       INTEGER,
  free_pcs        INTEGER,
  sale_price_per_kg NUMERIC(12,2)
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid),
  ins AS (
    SELECT sl.booking_line_id, SUM(sl.pcs) AS pcs
      FROM public.fish_so_lines sl
      JOIN public.sales_orders so ON so.id = sl.so_id
     WHERE so.status <> 'CANCELLED'
       AND sl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY sl.booking_line_id
  )
  SELECT bl.id, b.id, b.company_id, b.booking_no, b.status, b.customer_id, b.sales_user_id,
         g.id, l.id, l.lot_no, s.name_th, w.name, w.min_kg,
         bl.pcs, bl.released_pcs, bl.pcs - bl.released_pcs,
         bl.price_per_kg, bl.price_round_id, r.round_no,
         CASE WHEN g.received_pcs > 0 THEN round(g.received_kg / g.received_pcs, 3) END::NUMERIC(12,3),
         CASE WHEN g.received_pcs > 0
              THEN round((bl.pcs - bl.released_pcs) * (g.received_kg / g.received_pcs)
                         * COALESCE(bl.sale_price_per_kg, bl.price_per_kg), 2) END::NUMERIC(14,2),
         bl.release_note, bl.created_at,
         COALESCE(i.pcs, 0)::INTEGER,
         (bl.pcs - bl.released_pcs - COALESCE(i.pcs, 0))::INTEGER,
         bl.sale_price_per_kg
    FROM public.fish_booking_lines bl
    JOIN public.fish_bookings b        ON b.id = bl.booking_id
    JOIN public.fish_lot_groups g      ON g.id = bl.lot_group_id
    JOIN public.auction_lots l         ON l.id = g.lot_id
    JOIN public.fish_species s         ON s.id = l.species_id
    JOIN public.fish_weight_classes w  ON w.id = g.weight_class_id
    JOIN public.fish_price_rounds r    ON r.id = bl.price_round_id
    LEFT JOIN ins i                    ON i.booking_line_id = bl.id
   CROSS JOIN me
   WHERE b.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('purchase', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'sales' AND b.sales_user_id = me.uid));
$$;
REVOKE ALL ON FUNCTION public.fn2_booking_lines_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_booking_lines_rows() TO authenticated;

CREATE VIEW public.v2_booking_lines WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_booking_lines_rows();
REVOKE ALL ON TABLE public.v2_booking_lines FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_booking_lines FROM authenticated;
GRANT SELECT ON TABLE public.v2_booking_lines TO authenticated;

-- ── 5. Order lines ────────────────────────────────────────────────────────────

DROP VIEW IF EXISTS public.v2_so_lines;
DROP FUNCTION IF EXISTS public.fn2_so_lines_rows();
CREATE FUNCTION public.fn2_so_lines_rows()
RETURNS TABLE (
  so_line_id        UUID,
  so_id             UUID,
  company_id        UUID,
  so_no             TEXT,
  so_status         so_status,
  customer_id       UUID,
  sales_user_id     UUID,
  booking_line_id   UUID,
  booking_id        UUID,
  booking_no        TEXT,
  lot_group_id      UUID,
  lot_no            TEXT,
  species           TEXT,
  weight_class      TEXT,
  pcs               INTEGER,
  base_price_per_kg NUMERIC(12,2),
  adj_per_kg        NUMERIC(12,2),
  price_per_kg      NUMERIC(12,2),
  avg_kg            NUMERIC(12,3),
  est_amount        NUMERIC(14,2),
  created_at        TIMESTAMPTZ,
  weighed_pcs       INTEGER,
  weighed_kg        NUMERIC(12,3),
  amount            NUMERIC(14,2),
  sale_price_per_kg NUMERIC(12,2),
  invoiced          BOOLEAN,
  min_sale_price_per_kg NUMERIC(12,2)
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid),
  adj AS (
    SELECT o.so_line_id, SUM(COALESCE(c.price_adj_per_kg, 0)) AS adj
      FROM public.fish_so_line_options o
      JOIN public.fish_cut_options c ON c.id = o.option_id
     WHERE o.company_id IN (SELECT public.app_visible_companies())
     GROUP BY o.so_line_id
  ),
  wt AS (
    SELECT po.so_line_id, count(*) AS pcs, SUM(w.weight_kg) AS kg
      FROM public.fish_piece_weights w
      JOIN public.fish_production_orders po ON po.id = w.po_id
     WHERE po.status <> 'CANCELLED'
       AND w.company_id IN (SELECT public.app_visible_companies())
     GROUP BY po.so_line_id
  ),
  x AS (
    SELECT sl.*, so.so_no, so.status AS so_status, so.customer_id, so.sales_user_id,
           bl.booking_id, b.booking_no, g.id AS group_id, l.lot_no, s.name_th, w.name AS class_name,
           GREATEST(sl.base_price_per_kg, COALESCE(bl.sale_price_per_kg, 0)) AS floor_price,
           -- a fixed price keeps the adjustment it was fixed with
           (CASE WHEN sl.price_per_kg IS NULL THEN COALESCE(a.adj, 0)
                 ELSE sl.price_per_kg - COALESCE(sl.sale_price_per_kg, sl.base_price_per_kg)
            END)::NUMERIC(12,2) AS adj,
           COALESCE(sl.price_per_kg, COALESCE(sl.sale_price_per_kg, sl.base_price_per_kg)
             + COALESCE(a.adj, 0))::NUMERIC(12,2) AS price,
           CASE WHEN g.received_pcs > 0 THEN g.received_kg / g.received_pcs END AS avg,
           COALESCE(t.pcs, 0) AS wpcs, COALESCE(t.kg, 0) AS wkg
      FROM public.fish_so_lines sl
      JOIN public.sales_orders so        ON so.id = sl.so_id
      JOIN public.fish_booking_lines bl  ON bl.id = sl.booking_line_id
      JOIN public.fish_bookings b        ON b.id = bl.booking_id
      JOIN public.fish_lot_groups g      ON g.id = bl.lot_group_id
      JOIN public.auction_lots l         ON l.id = g.lot_id
      JOIN public.fish_species s         ON s.id = l.species_id
      JOIN public.fish_weight_classes w  ON w.id = g.weight_class_id
      LEFT JOIN adj a                    ON a.so_line_id = sl.id
      LEFT JOIN wt t                     ON t.so_line_id = sl.id
     WHERE sl.company_id IN (SELECT public.app_visible_companies())
  )
  SELECT x.id, x.so_id, x.company_id, x.so_no, x.so_status, x.customer_id, x.sales_user_id,
         x.booking_line_id, x.booking_id, x.booking_no, x.group_id, x.lot_no, x.name_th, x.class_name,
         x.pcs, x.base_price_per_kg, x.adj, x.price,
         round(x.avg, 3)::NUMERIC(12,3),
         round(x.pcs * x.avg * x.price, 2)::NUMERIC(14,2),
         x.created_at,
         x.wpcs::INTEGER, x.wkg::NUMERIC(12,3),
         round(x.wkg * x.price, 2)::NUMERIC(14,2),
         x.sale_price_per_kg,
         public.fn2_so_line_invoiced(x.id),
         x.floor_price::NUMERIC(12,2)
    FROM x CROSS JOIN me
   WHERE me.role IN ('ho_sales', 'executive', 'admin')
      OR (me.role = 'sales' AND x.sales_user_id = me.uid);
$$;
REVOKE ALL ON FUNCTION public.fn2_so_lines_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_so_lines_rows() TO authenticated;

CREATE VIEW public.v2_so_lines WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_so_lines_rows();
REVOKE ALL ON TABLE public.v2_so_lines FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_so_lines FROM authenticated;
GRANT SELECT ON TABLE public.v2_so_lines TO authenticated;

COMMIT;

-- Rollback: re-run the fn2_booking_lines_rows / v2_booking_lines part of v60,
-- fn2_book_species of v73, and fn2_set_sale_price, fn2_confirm_so and
-- fn2_so_lines_rows / v2_so_lines of v72 (drop the views and functions whose
-- columns change first), then
--   GRANT EXECUTE ON FUNCTION public.fn2_book(UUID, JSONB, TEXT) TO authenticated;
-- Keep the column and the relaxed constraint: saved prices depend on them.
