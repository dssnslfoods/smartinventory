-- ============================================================================
-- v72 — SmartFishFlow v2, phase R16: sales set the sale price per kg
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, BR2-08, FR2-4.8 and appendix B #27.
-- The owner (2026-12-22): on the sales order, sales set the price per kg this
-- customer pays. It must be ABOVE the price the purchase side set (the approved
-- round locked by the booking), which sales see beside it.
--
-- 1. fish_so_lines.sale_price_per_kg — nullable; orders confirmed before v72
--    keep NULL and the price they were fixed with.
--    Line price/kg = sale price + the spec's adjustments.
-- 2. fn2_set_sale_price(line, price) — the order's sales user or admin, while
--    DRAFT and after confirmation until an invoice of the line is ISSUED. A
--    fixed price moves by the difference (its spec part stays as fixed) and the
--    weighed amount of the order follows.
-- 3. fn2_set_so_line_priced(...) — fn2_set_so_line and the price in one
--    transaction, for the line dialog.
-- 4. fn2_confirm_so — refuses a line without a valid sale price.
-- 5. fn2_so_lines_rows / v2_so_lines — two more columns at the end.
--
-- The invoice (v68), the order amount (v61) and the margin (v66) already read
-- fish_so_lines.price_per_kg, so they follow without a change.
-- Run BEFORE releasing the client. Idempotent. Re-run after any re-run of
-- v60, v61 or v64. Needs v68.
-- ============================================================================

BEGIN;

ALTER TABLE public.fish_so_lines ADD COLUMN IF NOT EXISTS sale_price_per_kg NUMERIC(12,2);
ALTER TABLE public.fish_so_lines DROP CONSTRAINT IF EXISTS fish_so_lines_sale_price_ck;
ALTER TABLE public.fish_so_lines ADD CONSTRAINT fish_so_lines_sale_price_ck
  CHECK (sale_price_per_kg IS NULL OR sale_price_per_kg > base_price_per_kg);

-- ── 1. Is any production order of the line on a live invoice? ───────────────

CREATE OR REPLACE FUNCTION public.fn2_so_line_invoiced(p_so_line_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.fish_production_orders po
      JOIN public.fish_deliveries d ON d.po_id = po.id
      JOIN public.fish_invoices i   ON i.delivery_id = d.id
     WHERE po.so_line_id = p_so_line_id AND i.status = 'ISSUED');
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_so_line_invoiced(UUID) FROM PUBLIC, anon, authenticated;

-- ── 2. fn2_set_sale_price ───────────────────────────────────────────────────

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
  -- Whole satang only, so nothing is rounded behind the user's back; NaN and
  -- amounts the column cannot hold are refused too.
  IF p_price IS NULL OR p_price = 'NaN'::NUMERIC OR p_price >= 1000000 OR p_price <> round(p_price, 2)
     OR p_price <= v_line.base_price_per_kg THEN
    RAISE EXCEPTION USING MESSAGE = 'E_SALE_PRICE_INVALID', DETAIL = 'must be above the booked price';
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

-- ── 3. fn2_set_so_line_priced — the line and its price together ─────────────
-- Both calls check the caller, the company and the order themselves.

CREATE OR REPLACE FUNCTION public.fn2_set_so_line_priced(
  p_so_id           UUID,
  p_booking_line_id UUID,
  p_pcs             INTEGER,
  p_options         JSONB,
  p_schedules       JSONB,
  p_sale_price      NUMERIC
)
RETURNS public.fish_so_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.fish_so_lines;
BEGIN
  v_line := public.fn2_set_so_line(p_so_id, p_booking_line_id, p_pcs, p_options, p_schedules);
  RETURN public.fn2_set_sale_price(v_line.id, p_sale_price);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_set_so_line_priced(UUID, UUID, INTEGER, JSONB, JSONB, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_set_so_line_priced(UUID, UUID, INTEGER, JSONB, JSONB, NUMERIC) TO authenticated;

-- ── 4. fn2_confirm_so (v64): every line has its sale price ──────────────────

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
  -- v72: sales set the sale price of every line, above the purchase side's.
  IF EXISTS (SELECT 1 FROM public.fish_so_lines l
              WHERE l.so_id = p_so_id
                AND (l.sale_price_per_kg IS NULL OR l.sale_price_per_kg <= l.base_price_per_kg)) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_SALE_PRICE_INVALID', DETAIL = 'every line needs a sale price above its booked price';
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

-- ── 5. Order lines (v61) with the sale price and whether it is invoiced ─────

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
  invoiced          BOOLEAN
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
         public.fn2_so_line_invoiced(x.id)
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

-- Rollback: re-run v61's fn2_so_lines_rows / v2_so_lines and v64's
-- fn2_confirm_so (drop the view and function first), then
--   DROP FUNCTION IF EXISTS public.fn2_set_so_line_priced(UUID, UUID, INTEGER, JSONB, JSONB, NUMERIC);
--   DROP FUNCTION IF EXISTS public.fn2_set_sale_price(UUID, NUMERIC);
--   DROP FUNCTION IF EXISTS public.fn2_so_line_invoiced(UUID);
-- Keep the column: prices already fixed were computed from it.
