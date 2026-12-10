-- ============================================================================
-- v64 — SmartFishFlow v2, phase R9: product codes and the full order spec
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-0.1, FR2-0.6, FR2-4.2 and
-- appendix B #20. The owner's sheet "รหัสปลาสดและข้อมูลแล่" (2026-12-10)
-- gives each species × weight range a SAP product code and lists what sales
-- tell production: cut (Tier 1), portions (Tier 2), by-product (Tier 3),
-- packing, special documents and special processes, several with an
-- "อื่นๆ (ระบุ)" choice that takes free text.
--
-- 1. fish_weight_classes.sap_item_code — the SAP product code of a class,
--    unique per company among active classes
-- 2. cut_tier gains DOCUMENT and SPECIAL_PROCESS
-- 3. fish_cut_options.requires_detail — the option asks for a detail
-- 4. fish_so_line_options.detail; one option per tier only for Tier 1–3:
--    packing, documents and special processes take several options
-- 5. fn2_set_so_line — the new option rules; fn2_confirm_so also refuses a
--    line whose option asks for a detail it does not have
-- 6. fn2_po_spec_rows — every option and detail of a production order, for
--    production and logistics
-- 7. fn2_production_orders_rows, fn2_ship_schedules_rows, fn2_deliveries_rows
--    — the spec columns list every option with its detail
-- 8. rpt2_margin — the spec key ignores documents and special processes and
--    no longer depends on the order options come back in
--
-- Decisions (owner 2026-12-10, SRS v2 appendix B #20):
-- - packing, documents and special processes are multi-select; Tier 1 and at
--   least one packing stay required (A2-02), documents and processes optional
-- - an "อื่นๆ (ระบุ)" option makes its detail required
--
-- The new enum values are added in this transaction, so nothing below may use
-- them as enum literals outside a plpgsql body (Postgres refuses an unsafe
-- use of a new enum value): SQL bodies compare tier::TEXT instead.
--
-- Re-run v64 after any re-run of v60, v61, v62 or v63: it replaces functions
-- they define. Idempotent.
-- ============================================================================

BEGIN;

-- ── 1. SAP product code per weight class (FR2-0.1) ───────────────────────────

ALTER TABLE public.fish_weight_classes ADD COLUMN IF NOT EXISTS sap_item_code TEXT;
DO $$
BEGIN
  ALTER TABLE public.fish_weight_classes ADD CONSTRAINT fish_weight_classes_sap_item_code_check
    CHECK (sap_item_code IS NULL OR (btrim(sap_item_code) = sap_item_code AND sap_item_code <> ''));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE UNIQUE INDEX IF NOT EXISTS fish_weight_classes_sap_item_code_uq
  ON public.fish_weight_classes (company_id, sap_item_code)
  WHERE sap_item_code IS NOT NULL AND is_active;

-- ── 2. Two more spec groups (FR2-0.6) ───────────────────────────────────────

ALTER TYPE public.cut_tier ADD VALUE IF NOT EXISTS 'DOCUMENT';
ALTER TYPE public.cut_tier ADD VALUE IF NOT EXISTS 'SPECIAL_PROCESS';

-- ── 3. Options that ask for a detail ────────────────────────────────────────

ALTER TABLE public.fish_cut_options ADD COLUMN IF NOT EXISTS requires_detail BOOLEAN NOT NULL DEFAULT false;

-- ── 4. A line's options: a detail, several per multi-select group ───────────

ALTER TABLE public.fish_so_line_options ADD COLUMN IF NOT EXISTS detail TEXT;
DO $$
BEGIN
  ALTER TABLE public.fish_so_line_options ADD CONSTRAINT fish_so_line_options_detail_check
    CHECK (detail IS NULL OR (btrim(detail) <> '' AND length(detail) <= 500));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- v60's UNIQUE (so_line_id, tier) becomes: one option per tier for Tier 1–3,
-- and an option at most once per line.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.fish_so_line_options'::regclass AND contype = 'u'
              AND pg_get_constraintdef(oid) = 'UNIQUE (so_line_id, tier)' LOOP
    EXECUTE format('ALTER TABLE public.fish_so_line_options DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS fish_so_line_options_one_per_tier
  ON public.fish_so_line_options (so_line_id, tier)
  WHERE tier IN ('TIER1_CUT', 'TIER2_PORTION', 'TIER3_BYPRODUCT');
CREATE UNIQUE INDEX IF NOT EXISTS fish_so_line_options_once
  ON public.fish_so_line_options (so_line_id, option_id);

-- ── 5. fn2_set_so_line (v60) with the v64 option rules ──────────────────────
-- p_options: [{tier, option_id, detail?}]

CREATE OR REPLACE FUNCTION public.fn2_set_so_line(
  p_so_id           UUID,
  p_booking_line_id UUID,
  p_pcs             INTEGER,
  p_options         JSONB,
  p_schedules       JSONB
)
RETURNS public.fish_so_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_so      public.sales_orders := public.fn2_lock_own_so(v_company, p_so_id);
  v_bl      public.fish_booking_lines;
  v_b       public.fish_bookings;
  v_old     UUID;
  v_free    INTEGER;
  v_o       JSONB;
  v_tier    public.cut_tier;
  v_opt     UUID;
  v_tiers   public.cut_tier[] := '{}';
  v_opts    UUID[] := '{}';
  v_c       public.fish_cut_options;
  v_detail  TEXT;
  v_line    public.fish_so_lines;
BEGIN
  PERFORM set_config('fish.v2_rpc', 'on', true);
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  SELECT * INTO v_bl FROM public.fish_booking_lines WHERE id = p_booking_line_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  SELECT * INTO v_b FROM public.fish_bookings WHERE id = v_bl.booking_id FOR UPDATE;
  -- BR2-07: the same customer and sales user as the order.
  IF v_b.customer_id <> v_so.customer_id OR v_b.sales_user_id IS DISTINCT FROM v_so.sales_user_id THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'booking of another customer or sales user';
  END IF;
  IF v_b.status <> 'OPEN' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  SELECT * INTO v_bl FROM public.fish_booking_lines WHERE id = p_booking_line_id FOR UPDATE;

  -- Options (v64): Tier 1, 2 and 3 take one option each; packing, documents
  -- and special processes take any number. No option twice. An option that
  -- asks for a detail ("อื่นๆ (ระบุ)") needs one, up to 500 characters; other
  -- options keep none.
  IF p_options IS NULL OR jsonb_typeof(p_options) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: an array';
  END IF;
  FOR v_o IN SELECT value FROM jsonb_array_elements(p_options) LOOP
    BEGIN
      v_tier := (v_o->>'tier')::public.cut_tier;
      v_opt  := (v_o->>'option_id')::uuid;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: bad value';
    END;
    IF v_tier IS NULL OR v_opt IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: bad value';
    END IF;
    IF v_tier::TEXT IN ('TIER1_CUT', 'TIER2_PORTION', 'TIER3_BYPRODUCT') AND v_tier = ANY (v_tiers) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: one per tier';
    END IF;
    IF v_opt = ANY (v_opts) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: an option twice';
    END IF;
    SELECT * INTO v_c FROM public.fish_cut_options c
     WHERE c.id = v_opt AND c.company_id = v_company AND c.is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'option';
    END IF;
    IF v_c.tier <> v_tier THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'option of another tier';
    END IF;
    IF jsonb_typeof(v_o->'detail') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: bad detail';
    END IF;
    v_detail := NULLIF(btrim(v_o->>'detail'), '');
    IF v_c.requires_detail AND v_detail IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'option needs a detail';
    END IF;
    IF length(v_detail) > 500 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'detail over 500 characters';
    END IF;
    v_tiers := v_tiers || v_tier;
    v_opts  := v_opts || v_opt;
  END LOOP;

  -- Replacing the line: its plan goes back to the booking first.
  SELECT id INTO v_old FROM public.fish_so_lines WHERE so_id = p_so_id AND booking_line_id = p_booking_line_id;
  IF v_old IS NOT NULL THEN
    PERFORM public.fn2_give_back_schedules(v_old);
    DELETE FROM public.fish_schedules WHERE so_line_id = v_old;
    DELETE FROM public.fish_so_line_options WHERE so_line_id = v_old;
  END IF;

  v_free := v_bl.pcs - v_bl.released_pcs - public.fn2_booking_line_in_so(p_booking_line_id)
          + COALESCE((SELECT pcs FROM public.fish_so_lines WHERE id = v_old), 0);
  IF p_pcs IS NULL OR p_pcs <= 0 OR p_pcs > v_free THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'more than the booking has free';
  END IF;
  PERFORM public.fn2_check_schedules(v_so.customer_id, p_schedules, p_pcs);

  IF v_old IS NULL THEN
    INSERT INTO public.fish_so_lines (company_id, so_id, booking_line_id, pcs, base_price_per_kg)
    VALUES (v_company, p_so_id, p_booking_line_id, p_pcs, v_bl.price_per_kg)
    RETURNING * INTO v_line;
  ELSE
    UPDATE public.fish_so_lines SET pcs = p_pcs, base_price_per_kg = v_bl.price_per_kg
     WHERE id = v_old RETURNING * INTO v_line;
  END IF;

  INSERT INTO public.fish_so_line_options (company_id, so_line_id, option_id, tier, detail)
  SELECT v_company, v_line.id, c.id, c.tier,
         CASE WHEN c.requires_detail THEN NULLIF(btrim(x->>'detail'), '') END
    FROM jsonb_array_elements(p_options) x
    JOIN public.fish_cut_options c ON c.id = (x->>'option_id')::uuid;
  INSERT INTO public.fish_schedules (company_id, so_line_id, delivery_date, site_id, pcs)
  SELECT v_company, v_line.id, (x->>'delivery_date')::date, (x->>'site_id')::uuid, ((x->>'pcs')::numeric)::int
    FROM jsonb_array_elements(p_schedules) x;
  PERFORM public.fn2_take_booking_schedules(v_line.id);

  UPDATE public.sales_orders SET delivery_date = GREATEST(order_date,
           (SELECT min(s.delivery_date) FROM public.fish_schedules s
              JOIN public.fish_so_lines l ON l.id = s.so_line_id WHERE l.so_id = p_so_id))
   WHERE id = p_so_id;
  RETURN v_line;
END;
$$;

-- ── 5b. fn2_confirm_so (v60): every detail an option asks for is there ─────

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
     SET price_per_kg = l.base_price_per_kg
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

-- ── 6. fn2_po_spec_rows — the full spec of production orders ─────────────────
-- fish_so_line_options follows the sales order's readers, so production and
-- logistics cannot read it, and the spec columns of the rows functions carry
-- only Tier 1–3 and packing. This gives every option with its detail (no
-- price) per production order, to the readers fn2_production_orders_rows and
-- fn2_ship_schedules_rows have: production every order, logistics completed
-- ones, sales their own, ho_sales, executive and admin all.

CREATE OR REPLACE FUNCTION public.fn2_po_spec_rows(p_po_ids UUID[])
RETURNS TABLE (
  po_id      UUID,
  tier       TEXT,
  option_id  UUID,
  name       TEXT,
  detail     TEXT,
  sort_order INTEGER
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid)
  SELECT po.id, o.tier::TEXT, o.option_id, c.name, o.detail, c.sort_order
    FROM public.fish_production_orders po
    JOIN public.sales_orders so         ON so.id = po.so_id
    JOIN public.fish_so_line_options o  ON o.so_line_id = po.so_line_id
    JOIN public.fish_cut_options c      ON c.id = o.option_id
   CROSS JOIN me
   WHERE po.id = ANY (p_po_ids)
     AND po.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('production', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'logistics' AND po.status = 'COMPLETED')
          OR (me.role = 'sales' AND so.sales_user_id = me.uid))
   ORDER BY po.id, o.tier, c.sort_order, c.name;
$$;
REVOKE ALL ON FUNCTION public.fn2_po_spec_rows(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_po_spec_rows(UUID[]) TO authenticated;

-- ── 7. Spec columns list every option with its detail (v61, v62) ────────────

CREATE OR REPLACE FUNCTION public.fn2_production_orders_rows()
RETURNS TABLE (
  po_id          UUID,
  company_id     UUID,
  po_no          TEXT,
  status         prod_status,
  so_id          UUID,
  so_no          TEXT,
  so_status      so_status,
  sales_user_id  UUID,
  customer_name  TEXT,
  delivery_date  DATE,
  site_name      TEXT,
  lot_no         TEXT,
  species        TEXT,
  weight_class   TEXT,
  pcs            INTEGER,
  tier1          TEXT,
  tier2          TEXT,
  tier3          TEXT,
  packing        TEXT,
  weighed_pcs    INTEGER,
  weighed_kg     NUMERIC(12,3),
  issued_pcs     INTEGER,
  issued_kg      NUMERIC(12,3),
  output_kg      NUMERIC(12,3),
  byproduct_kg   NUMERIC(12,3),
  output_note    TEXT,
  yield_pct      NUMERIC(6,2),
  started_at     TIMESTAMPTZ,
  completed_at   TIMESTAMPTZ,
  created_at     TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid),
  wt AS (
    SELECT w.po_id, count(*) AS pcs, SUM(w.weight_kg) AS kg,
           count(*) FILTER (WHERE w.issued_at IS NOT NULL) AS ipcs,
           COALESCE(SUM(w.weight_kg) FILTER (WHERE w.issued_at IS NOT NULL), 0) AS ikg
      FROM public.fish_piece_weights w
     WHERE w.company_id IN (SELECT public.app_visible_companies())
     GROUP BY w.po_id
  ),
  spec AS (
    SELECT o.so_line_id,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'TIER1_CUT')       AS t1,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'TIER2_PORTION')   AS t2,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'TIER3_BYPRODUCT') AS t3,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'PACKING')         AS pk
      FROM public.fish_so_line_options o
      JOIN public.fish_cut_options c ON c.id = o.option_id
     WHERE o.company_id IN (SELECT public.app_visible_companies())
     GROUP BY o.so_line_id
  )
  SELECT po.id, po.company_id, po.po_no, po.status, so.id, so.so_no, so.status, so.sales_user_id,
         cu.name, sc.delivery_date, cs.name, l.lot_no, s.name_th, wc.name, po.pcs,
         sp.t1, sp.t2, sp.t3, sp.pk,
         COALESCE(wt.pcs, 0)::INTEGER, COALESCE(wt.kg, 0)::NUMERIC(12,3),
         COALESCE(wt.ipcs, 0)::INTEGER, COALESCE(wt.ikg, 0)::NUMERIC(12,3),
         po.output_kg, po.byproduct_kg, po.output_note,
         CASE WHEN po.output_kg IS NOT NULL AND COALESCE(wt.ikg, 0) > 0
              THEN round(po.output_kg / wt.ikg * 100, 2) END::NUMERIC(6,2),
         po.started_at, po.completed_at, po.created_at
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
    LEFT JOIN wt                        ON wt.po_id = po.id
    LEFT JOIN spec sp                   ON sp.so_line_id = sl.id
   CROSS JOIN me
   WHERE po.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('production', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'sales' AND so.sales_user_id = me.uid));
$$;
REVOKE ALL ON FUNCTION public.fn2_production_orders_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_production_orders_rows() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn2_ship_schedules_rows()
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
    SELECT o.so_line_id, string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) AS name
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

CREATE OR REPLACE FUNCTION public.fn2_deliveries_rows()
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
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'TIER1_CUT')       AS t1,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'TIER2_PORTION')   AS t2,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'TIER3_BYPRODUCT') AS t3,
           string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY c.sort_order, c.name) FILTER (WHERE o.tier = 'PACKING')         AS pk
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

-- ── 8. rpt2_margin (v63): a stable spec key of the cut and packing only ────

CREATE OR REPLACE FUNCTION public.rpt2_margin(
  p_from     DATE DEFAULT NULL,
  p_to       DATE DEFAULT NULL,
  p_group_by TEXT DEFAULT 'species'
)
RETURNS TABLE (
  group_key    TEXT,
  group_label  TEXT,
  so_count     BIGINT,
  pcs          BIGINT,
  issued_kg    NUMERIC,
  sales_amount NUMERIC,
  cost_amount  NUMERIC,
  gross_profit NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  IF p_group_by IS NULL OR p_group_by NOT IN ('species', 'customer', 'spec', 'day', 'week', 'month') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'group_by';
  END IF;

  RETURN QUERY
  WITH issued AS (
    SELECT w.po_id, (w.issued_at AT TIME ZONE 'Asia/Bangkok')::DATE AS sold_on,
           count(*) AS n, SUM(w.weight_kg) AS kg
      FROM public.fish_piece_weights w
     WHERE w.company_id = v_company AND w.issued_at IS NOT NULL
     GROUP BY w.po_id, (w.issued_at AT TIME ZONE 'Asia/Bangkok')::DATE
  ),
  x AS (
    SELECT i.sold_on, i.n, i.kg, po.so_id, so.customer_id, c.name AS cname,
           lot.species_id, s.name_th,
           round(i.kg * sl.price_per_kg, 2)                AS amount,
           round(i.kg * COALESCE(lot.cost_per_kg, 0), 2)    AS cost,
           spec.k AS spec_key, spec.lbl AS spec_label
      FROM issued i
      JOIN public.fish_production_orders po ON po.id = i.po_id
      JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
      JOIN public.sales_orders so           ON so.id = po.so_id
      JOIN public.customers c               ON c.id = so.customer_id
      JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
      JOIN public.fish_lot_groups g         ON g.id = bl.lot_group_id
      JOIN public.auction_lots lot          ON lot.id = g.lot_id
      JOIN public.fish_species s            ON s.id = lot.species_id
      LEFT JOIN LATERAL (
        SELECT string_agg(o.option_id::TEXT, ',' ORDER BY o.tier, o.option_id)          AS k,
               string_agg(co.name, ' · ' ORDER BY o.tier, co.sort_order, co.name, o.option_id) AS lbl
          FROM public.fish_so_line_options o
          JOIN public.fish_cut_options co ON co.id = o.option_id
         WHERE o.so_line_id = sl.id
           AND o.tier::TEXT NOT IN ('DOCUMENT', 'SPECIAL_PROCESS')
      ) spec ON true
     WHERE (p_from IS NULL OR i.sold_on >= p_from) AND (p_to IS NULL OR i.sold_on <= p_to)
  ),
  keyed AS (
    SELECT x.*,
      CASE p_group_by
        WHEN 'species'  THEN x.species_id::TEXT
        WHEN 'customer' THEN x.customer_id::TEXT
        WHEN 'spec'     THEN COALESCE(x.spec_key, '-')
        ELSE to_char(date_trunc(p_group_by, x.sold_on::TIMESTAMP), 'YYYY-MM-DD')
      END AS k,
      CASE p_group_by
        WHEN 'species'  THEN x.name_th
        WHEN 'customer' THEN x.cname
        WHEN 'spec'     THEN COALESCE(x.spec_label, '-')
      END AS lbl
      FROM x
  )
  SELECT keyed.k, COALESCE(keyed.lbl, keyed.k), count(DISTINCT keyed.so_id), SUM(keyed.n)::BIGINT,
         SUM(keyed.kg)::NUMERIC, SUM(keyed.amount), SUM(keyed.cost), SUM(keyed.amount) - SUM(keyed.cost)
    FROM keyed
   GROUP BY keyed.k, COALESCE(keyed.lbl, keyed.k);
END;
$$;
COMMIT;

-- ── Rollback (run by hand if v64 must be undone) ─────────────────────────────
-- Enum values cannot be dropped; DOCUMENT and SPECIAL_PROCESS stay unused.
-- BEGIN;
-- DELETE FROM public.fish_so_line_options WHERE tier::TEXT IN ('DOCUMENT', 'SPECIAL_PROCESS');
-- DELETE FROM public.fish_cut_options     WHERE tier::TEXT IN ('DOCUMENT', 'SPECIAL_PROCESS');
-- -- keep one packing option per line before restoring the v60 key:
-- DELETE FROM public.fish_so_line_options o USING public.fish_so_line_options k
--  WHERE o.so_line_id = k.so_line_id AND o.tier = k.tier AND o.id > k.id;
-- DROP INDEX IF EXISTS public.fish_so_line_options_one_per_tier;
-- DROP INDEX IF EXISTS public.fish_so_line_options_once;
-- ALTER TABLE public.fish_so_line_options ADD UNIQUE (so_line_id, tier);
-- ALTER TABLE public.fish_so_line_options DROP COLUMN IF EXISTS detail;
-- ALTER TABLE public.fish_cut_options     DROP COLUMN IF EXISTS requires_detail;
-- DROP INDEX IF EXISTS public.fish_weight_classes_sap_item_code_uq;
-- ALTER TABLE public.fish_weight_classes  DROP COLUMN IF EXISTS sap_item_code;
-- DROP FUNCTION IF EXISTS public.fn2_po_spec_rows(UUID[]);
-- COMMIT;
-- then re-run v60, v61, v62 and v63 to restore their functions (v60 restores
-- fn2_set_so_line and fn2_confirm_so).
