-- ============================================================================
-- v60 — SmartFishFlow v2, phase R5: sales orders from bookings, cut spec,
-- production orders per delivery schedule
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-4.1 to FR2-4.7, BR2-07,
-- BR2-08, BR2-10, BR2-16. sales open a DRAFT sales order for a customer they
-- booked for, take pieces from their bookings into lines, give each line a
-- cut spec (Tier 1 and packing required, Tier 2 and 3 optional) and its own
-- delivery plan, and confirm. Confirming fixes each line's price per kg
-- (booked price + the spec's adjustments) and opens one production order per
-- delivery schedule.
--
-- 1. sales_orders.flow_version — 'v2' marks a v2 order (nullable, NULL = v1)
-- 2. fish_so_lines, fish_so_line_options (D5); fish_schedules.so_line_id (D9)
-- 3. fish_production_orders (D6) — a new table, not v1's production_orders:
--    v1 allows one production order per sales order (UNIQUE so_id) and its
--    dashboard and production functions rely on that; v2 needs one per
--    schedule. Agreed with the owner 2026-12-07, SRS v2 appendix B #16.
-- 4. Guard trigger: v1 RPCs cannot touch a v2 order
-- 5. Bookings: what an open order holds is no longer free to re-plan or
--    cancel (BR2-16); fn2_set_booking_schedules and fn2_cancel_booking are
--    redefined, v2_booking_lines gains in_so_pcs and free_pcs
-- 6. fn2_create_so / fn2_set_so_line / fn2_remove_so_line / fn2_confirm_so /
--    fn2_cancel_so
-- 7. v2_so_lines — order lines with lot, class, price and estimate
--
-- Decisions taken for this phase:
--   * The booking's delivery plan always covers its free pieces (those in no
--     open order). A line taken into an order takes its pieces out of the
--     booking's plan: first from the same date and site, then from the latest
--     dates. Removing the line or cancelling the order puts its plan back.
--   * An order line may draw on any open booking of the same customer and
--     sales user (BR2-07), one line per booking line.
--   * sales_orders.total_amount stays 0 until production weighs (R6, BR2-09);
--     pages show the estimate from v2_so_lines.
--   * A booking becomes CLOSED when every piece it still holds sits in a
--     confirmed order, and OPEN again when such an order is cancelled.
--
-- Depends on v13, v30, v56–v59. Idempotent. Additive on v1 tables: one
-- nullable column on sales_orders and guard triggers on sales_orders,
-- sales_order_lines, sales_order_processing, production_orders and
-- deliveries that act on v2 orders only. No v1 function changed. Redefines
-- v59's fn2_set_booking_schedules, fn2_cancel_booking and v2_booking_lines.
-- Re-run v60 after any re-run of v59.
-- ============================================================================

BEGIN;

-- ── 1. sales_orders.flow_version ────────────────────────────────────────────

ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS flow_version TEXT;
ALTER TABLE public.sales_orders DROP CONSTRAINT IF EXISTS sales_orders_flow_version_ck;
ALTER TABLE public.sales_orders ADD CONSTRAINT sales_orders_flow_version_ck
  CHECK (flow_version IS NULL OR flow_version IN ('v1', 'v2'));
CREATE INDEX IF NOT EXISTS sales_orders_company_flow_idx ON public.sales_orders(company_id, flow_version);

-- ── 2. Order lines, their spec, and their delivery plan ─────────────────────

CREATE TABLE IF NOT EXISTS public.fish_so_lines (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id        UUID NOT NULL DEFAULT public.get_my_company_id()
                      REFERENCES public.companies(id) ON DELETE CASCADE,
  so_id             UUID NOT NULL REFERENCES public.sales_orders(id) ON DELETE RESTRICT,
  booking_line_id   UUID NOT NULL REFERENCES public.fish_booking_lines(id) ON DELETE RESTRICT,
  pcs               INTEGER NOT NULL CHECK (pcs > 0),
  -- the booked price (BR2-04), copied when the line is set
  base_price_per_kg NUMERIC(12,2) NOT NULL CHECK (base_price_per_kg >= 0),
  -- booked price + the spec's adjustments, fixed on confirm (BR2-08)
  price_per_kg      NUMERIC(12,2) CHECK (price_per_kg >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (so_id, booking_line_id)
);
CREATE INDEX IF NOT EXISTS fish_so_lines_so_idx      ON public.fish_so_lines(so_id);
CREATE INDEX IF NOT EXISTS fish_so_lines_booking_idx ON public.fish_so_lines(booking_line_id);
CREATE INDEX IF NOT EXISTS fish_so_lines_company_idx ON public.fish_so_lines(company_id);

CREATE TABLE IF NOT EXISTS public.fish_so_line_options (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL DEFAULT public.get_my_company_id()
                REFERENCES public.companies(id) ON DELETE CASCADE,
  so_line_id  UUID NOT NULL REFERENCES public.fish_so_lines(id) ON DELETE CASCADE,
  option_id   UUID NOT NULL REFERENCES public.fish_cut_options(id) ON DELETE RESTRICT,
  tier        public.cut_tier NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (so_line_id, tier)          -- one choice per tier at most
);
CREATE INDEX IF NOT EXISTS fish_so_line_options_option_idx  ON public.fish_so_line_options(option_id);
CREATE INDEX IF NOT EXISTS fish_so_line_options_company_idx ON public.fish_so_line_options(company_id);

ALTER TABLE public.fish_schedules ADD COLUMN IF NOT EXISTS so_line_id UUID
  REFERENCES public.fish_so_lines(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS fish_schedules_so_line_idx ON public.fish_schedules(so_line_id);
ALTER TABLE public.fish_schedules DROP CONSTRAINT IF EXISTS fish_schedules_parent_ck;
ALTER TABLE public.fish_schedules ADD CONSTRAINT fish_schedules_parent_ck
  CHECK (num_nonnulls(booking_line_id, so_line_id) = 1);

-- ── 3. Production orders, one per delivery schedule (BR2-10) ────────────────

CREATE TABLE IF NOT EXISTS public.fish_production_orders (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES public.companies(id) ON DELETE CASCADE,
  po_no         TEXT NOT NULL,
  so_id         UUID NOT NULL REFERENCES public.sales_orders(id) ON DELETE RESTRICT,
  so_line_id    UUID NOT NULL REFERENCES public.fish_so_lines(id) ON DELETE RESTRICT,
  schedule_id   UUID NOT NULL UNIQUE REFERENCES public.fish_schedules(id) ON DELETE RESTRICT,
  pcs           INTEGER NOT NULL CHECK (pcs > 0),
  status        prod_status NOT NULL DEFAULT 'PLANNED',
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  completed_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, po_no)
);
CREATE INDEX IF NOT EXISTS fish_production_orders_so_idx             ON public.fish_production_orders(so_id);
CREATE INDEX IF NOT EXISTS fish_production_orders_so_line_idx        ON public.fish_production_orders(so_line_id);
CREATE INDEX IF NOT EXISTS fish_production_orders_company_status_idx ON public.fish_production_orders(company_id, status);
CREATE INDEX IF NOT EXISTS fish_production_orders_completed_by_idx   ON public.fish_production_orders(completed_by);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['fish_so_lines', 'fish_so_line_options', 'fish_production_orders'] LOOP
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

-- D5: lines carry prices, so they follow sales_orders (ho_sales, executive,
-- admin; sales their own). production and logistics read none of it.
DROP POLICY IF EXISTS fish_so_lines_select ON public.fish_so_lines;
CREATE POLICY fish_so_lines_select ON public.fish_so_lines
  FOR SELECT TO authenticated
  USING (so_id IN (SELECT so.id FROM public.sales_orders so));

DROP POLICY IF EXISTS fish_so_line_options_select ON public.fish_so_line_options;
CREATE POLICY fish_so_line_options_select ON public.fish_so_line_options
  FOR SELECT TO authenticated
  USING (so_line_id IN (SELECT l.id FROM public.fish_so_lines l));

-- D6: production, ho_sales, executive, admin; sales for their own orders.
-- No price here.
DROP POLICY IF EXISTS fish_production_orders_select ON public.fish_production_orders;
CREATE POLICY fish_production_orders_select ON public.fish_production_orders
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT public.app_visible_companies())
    AND ((SELECT public.app_current_role()) IN ('production', 'ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales'
             AND so_id IN (SELECT so.id FROM public.sales_orders so)))
  );

-- D9: a schedule is read with its booking line, its order line, or its
-- production order.
DROP POLICY IF EXISTS fish_schedules_select ON public.fish_schedules;
CREATE POLICY fish_schedules_select ON public.fish_schedules
  FOR SELECT TO authenticated
  USING (
    booking_line_id IN (SELECT l.id FROM public.fish_booking_lines l)
    OR so_line_id IN (SELECT l.id FROM public.fish_so_lines l)
    OR id IN (SELECT po.schedule_id FROM public.fish_production_orders po)
  );

-- ── 4. v1 RPCs keep off v2 orders ───────────────────────────────────────────
-- The v2 RPCs set fish.v2_rpc for their own transaction; anything else that
-- writes a v2 order, its v1 lines, its processing split, a v1 production
-- order or a delivery of it is refused with E_FLOW_VERSION.

CREATE OR REPLACE FUNCTION public.fn_trg_v2_so_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so UUID;
BEGIN
  IF current_setting('fish.v2_rpc', true) = 'on' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF TG_TABLE_NAME = 'sales_orders' THEN
    IF OLD.flow_version = 'v2' OR NEW.flow_version IS DISTINCT FROM OLD.flow_version THEN
      RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
    END IF;
    RETURN NEW;
  END IF;
  v_so := CASE WHEN TG_OP = 'DELETE' THEN OLD.so_id ELSE NEW.so_id END;
  IF EXISTS (SELECT 1 FROM public.sales_orders so WHERE so.id = v_so AND so.flow_version = 'v2') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_v2_so_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_v2_so_guard ON public.sales_orders;
CREATE TRIGGER trg_v2_so_guard BEFORE UPDATE ON public.sales_orders
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_v2_so_guard();
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_order_lines', 'sales_order_processing', 'production_orders', 'deliveries'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_v2_so_guard ON public.%I', t);
    EXECUTE format('CREATE TRIGGER trg_v2_so_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.fn_trg_v2_so_guard()', t);
  END LOOP;
END $$;

-- ── 5. Internal helpers ─────────────────────────────────────────────────────

-- Pieces of a booking line held by orders that are not cancelled (BR2-07).
CREATE OR REPLACE FUNCTION public.fn2_booking_line_in_so(p_line_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN (SELECT COALESCE(SUM(l.pcs), 0)::INTEGER
            FROM public.fish_so_lines l
            JOIN public.sales_orders so ON so.id = l.so_id
           WHERE l.booking_line_id = p_line_id AND so.status <> 'CANCELLED');
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_booking_line_in_so(UUID) FROM PUBLIC, anon, authenticated;

-- Validate a delivery plan without writing it: whole pieces > 0, no date
-- before today (Bangkok), a live site of the customer, adding up to p_total.
CREATE OR REPLACE FUNCTION public.fn2_check_schedules(p_customer_id UUID, p_schedules JSONB, p_total INTEGER)
RETURNS DATE
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s     JSONB;
  v_date  DATE;
  v_site  UUID;
  v_pcs   NUMERIC;
  v_sum   NUMERIC := 0;
  v_first DATE;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF p_schedules IS NULL OR jsonb_typeof(p_schedules) <> 'array' OR jsonb_array_length(p_schedules) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: at least one';
  END IF;
  FOR v_s IN SELECT value FROM jsonb_array_elements(p_schedules) LOOP
    BEGIN
      v_date := (v_s->>'delivery_date')::date;
      v_site := (v_s->>'site_id')::uuid;
      v_pcs  := (v_s->>'pcs')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: bad value';
    END;
    IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    IF v_date IS NULL OR v_date < v_today THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_DATE';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fish_customer_sites s
                    WHERE s.id = v_site AND s.customer_id = p_customer_id AND s.is_active) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'site';
    END IF;
    v_sum := v_sum + v_pcs;
    v_first := LEAST(v_first, v_date);
  END LOOP;
  IF v_sum <> p_total THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules must add up to the line';
  END IF;
  RETURN v_first;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_check_schedules(UUID, JSONB, INTEGER) FROM PUBLIC, anon, authenticated;

-- Take an order line's plan out of its booking line's plan: the same date and
-- site first, then the latest dates. The booking's plan keeps covering
-- exactly its free pieces.
CREATE OR REPLACE FUNCTION public.fn2_take_booking_schedules(p_so_line_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bl   UUID;
  v_s    RECORD;
  v_b    RECORD;
  v_left INTEGER := 0;
  v_take INTEGER;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT booking_line_id INTO v_bl FROM public.fish_so_lines WHERE id = p_so_line_id;

  FOR v_s IN SELECT delivery_date, site_id, pcs FROM public.fish_schedules
              WHERE so_line_id = p_so_line_id ORDER BY delivery_date, id LOOP
    v_take := v_s.pcs;
    FOR v_b IN SELECT id, pcs FROM public.fish_schedules
                WHERE booking_line_id = v_bl AND delivery_date = v_s.delivery_date AND site_id = v_s.site_id
                ORDER BY id FOR UPDATE LOOP
      EXIT WHEN v_take = 0;
      IF v_b.pcs <= v_take THEN
        DELETE FROM public.fish_schedules WHERE id = v_b.id;
        v_take := v_take - v_b.pcs;
      ELSE
        UPDATE public.fish_schedules SET pcs = pcs - v_take WHERE id = v_b.id;
        v_take := 0;
      END IF;
    END LOOP;
    v_left := v_left + v_take;
  END LOOP;

  FOR v_b IN SELECT id, pcs FROM public.fish_schedules
              WHERE booking_line_id = v_bl ORDER BY delivery_date DESC, id DESC FOR UPDATE LOOP
    EXIT WHEN v_left = 0;
    IF v_b.pcs <= v_left THEN
      DELETE FROM public.fish_schedules WHERE id = v_b.id;
      v_left := v_left - v_b.pcs;
    ELSE
      UPDATE public.fish_schedules SET pcs = pcs - v_left WHERE id = v_b.id;
      v_left := 0;
    END IF;
  END LOOP;
  IF v_left > 0 THEN
    -- The booking's plan always covers its free pieces; this cannot happen
    -- unless that invariant was broken.
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'booking plan short';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_take_booking_schedules(UUID) FROM PUBLIC, anon, authenticated;

-- Put an order line's plan back into its booking line's plan.
CREATE OR REPLACE FUNCTION public.fn2_give_back_schedules(p_so_line_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bl UUID;
  v_s  RECORD;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT booking_line_id INTO v_bl FROM public.fish_so_lines WHERE id = p_so_line_id;
  FOR v_s IN SELECT company_id, delivery_date, site_id, pcs FROM public.fish_schedules
              WHERE so_line_id = p_so_line_id LOOP
    UPDATE public.fish_schedules SET pcs = pcs + v_s.pcs
     WHERE id = (SELECT b.id FROM public.fish_schedules b
                  WHERE b.booking_line_id = v_bl AND b.delivery_date = v_s.delivery_date
                    AND b.site_id = v_s.site_id ORDER BY b.id LIMIT 1);
    IF NOT FOUND THEN
      INSERT INTO public.fish_schedules (company_id, booking_line_id, delivery_date, site_id, pcs)
      VALUES (v_s.company_id, v_bl, v_s.delivery_date, v_s.site_id, v_s.pcs);
    END IF;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_give_back_schedules(UUID) FROM PUBLIC, anon, authenticated;

-- OPEN or CLOSED from what the booking still holds: CLOSED when every piece
-- not given back sits in a confirmed order. A booking with nothing left is
-- left to its caller (it needs a reason to become CANCELLED).
CREATE OR REPLACE FUNCTION public.fn2_refresh_booking_status(p_booking_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_open INTEGER;
  v_conf INTEGER;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT COALESCE(SUM(bl.pcs - bl.released_pcs), 0) INTO v_open
    FROM public.fish_booking_lines bl WHERE bl.booking_id = p_booking_id;
  SELECT COALESCE(SUM(sl.pcs), 0) INTO v_conf
    FROM public.fish_so_lines sl
    JOIN public.fish_booking_lines bl ON bl.id = sl.booking_line_id
    JOIN public.sales_orders so ON so.id = sl.so_id
   WHERE bl.booking_id = p_booking_id AND so.status NOT IN ('DRAFT', 'CANCELLED');
  IF v_open = 0 THEN
    RETURN;
  END IF;
  UPDATE public.fish_bookings
     SET status = CASE WHEN v_conf = v_open THEN 'CLOSED' ELSE 'OPEN' END::booking_status
   WHERE id = p_booking_id AND status <> 'CANCELLED'
     AND status IS DISTINCT FROM (CASE WHEN v_conf = v_open THEN 'CLOSED' ELSE 'OPEN' END)::booking_status;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_refresh_booking_status(UUID) FROM PUBLIC, anon, authenticated;

-- Lock a v2 order the caller may change: its sales user, or admin.
CREATE OR REPLACE FUNCTION public.fn2_lock_own_so(p_company UUID, p_so_id UUID)
RETURNS public.sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so public.sales_orders;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT * INTO v_so FROM public.sales_orders
   WHERE id = p_so_id AND company_id = p_company AND flow_version = 'v2'
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF public.app_current_role() <> 'admin' AND v_so.sales_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN v_so;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_own_so(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ── 5b. Bookings: only free pieces may be re-planned or given back ──────────

CREATE OR REPLACE FUNCTION public.fn2_set_booking_schedules(
  p_line_id   UUID,
  p_schedules JSONB,
  p_reason    TEXT DEFAULT NULL
)
RETURNS public.fish_booking_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_booking UUID;
  v_b       public.fish_bookings;
  v_line    public.fish_booking_lines;
  v_free    INTEGER;
  v_keep    INTEGER := 0;
  v_s       JSONB;
BEGIN
  SELECT l.booking_id INTO v_booking FROM public.fish_booking_lines l
   WHERE l.id = p_line_id AND l.company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  v_b := public.fn2_lock_own_booking(v_company, v_booking);
  IF v_b.status <> 'OPEN' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  SELECT * INTO v_line FROM public.fish_booking_lines WHERE id = p_line_id FOR UPDATE;
  v_free := v_line.pcs - v_line.released_pcs - public.fn2_booking_line_in_so(p_line_id);

  IF p_schedules IS NULL OR jsonb_typeof(p_schedules) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: an array';
  END IF;
  FOR v_s IN SELECT value FROM jsonb_array_elements(p_schedules) LOOP
    BEGIN
      v_keep := v_keep + ((v_s->>'pcs')::numeric)::int;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: bad value';
    END;
  END LOOP;
  IF v_keep > v_free THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'more than the line has free';
  END IF;
  IF v_keep < v_free AND NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  PERFORM public.fn2_apply_schedules(p_line_id, v_b.customer_id, p_schedules, v_keep);

  IF v_keep < v_free THEN
    UPDATE public.fish_booking_lines SET
      released_pcs = released_pcs + (v_free - v_keep),
      release_note = btrim(p_reason)
    WHERE id = p_line_id;
    IF NOT EXISTS (SELECT 1 FROM public.fish_booking_lines l
                    WHERE l.booking_id = v_booking AND l.pcs > l.released_pcs) THEN
      UPDATE public.fish_bookings SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
       WHERE id = v_booking;
    ELSE
      PERFORM public.fn2_refresh_booking_status(v_booking);
    END IF;
  END IF;

  SELECT * INTO v_line FROM public.fish_booking_lines WHERE id = p_line_id;
  RETURN v_line;
END;
$$;

-- BR2-16: cancelling a booking gives back what no open order holds. With
-- pieces still in an order the booking stays (OPEN, or CLOSED once those
-- orders are confirmed); with none it is CANCELLED.
CREATE OR REPLACE FUNCTION public.fn2_cancel_booking(p_booking_id UUID, p_reason TEXT)
RETURNS public.fish_bookings
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_b       public.fish_bookings := public.fn2_lock_own_booking(v_company, p_booking_id);
  v_l       RECORD;
BEGIN
  IF v_b.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_b.status <> 'OPEN' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  DELETE FROM public.fish_schedules s
   USING public.fish_booking_lines l
   WHERE s.booking_line_id = l.id AND l.booking_id = p_booking_id;
  FOR v_l IN SELECT id FROM public.fish_booking_lines WHERE booking_id = p_booking_id ORDER BY id FOR UPDATE LOOP
    UPDATE public.fish_booking_lines
       SET released_pcs = pcs - public.fn2_booking_line_in_so(v_l.id), release_note = btrim(p_reason)
     WHERE id = v_l.id AND released_pcs < pcs - public.fn2_booking_line_in_so(v_l.id);
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM public.fish_booking_lines l
                  WHERE l.booking_id = p_booking_id AND l.pcs > l.released_pcs) THEN
    UPDATE public.fish_bookings SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
     WHERE id = p_booking_id;
  ELSE
    PERFORM public.fn2_refresh_booking_status(p_booking_id);
  END IF;
  SELECT * INTO v_b FROM public.fish_bookings WHERE id = p_booking_id;
  RETURN v_b;
END;
$$;

-- ── 6. Sales order RPCs ─────────────────────────────────────────────────────

-- FR2-4.1: a DRAFT order for the booking's customer and sales user.
CREATE OR REPLACE FUNCTION public.fn2_create_so(p_booking_id UUID)
RETURNS public.sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_b       public.fish_bookings := public.fn2_lock_own_booking(v_company, p_booking_id);
  v_today   DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
  v_so      public.sales_orders;
BEGIN
  IF v_b.status <> 'OPEN' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM set_config('fish.v2_rpc', 'on', true);
  INSERT INTO public.sales_orders (company_id, so_no, customer_id, sales_user_id, order_date, delivery_date,
                                   status, created_by, flow_version)
  VALUES (v_company, public.fn_next_doc_no('SO'), v_b.customer_id, COALESCE(v_b.sales_user_id, auth.uid()),
          v_today, v_today, 'DRAFT', auth.uid(), 'v2')
  RETURNING * INTO v_so;
  RETURN v_so;
END;
$$;

-- FR2-4.1–4.4: add or replace the order's line for one booking line: its
-- pieces, its spec ([{tier, option_id}]) and its delivery plan
-- ([{delivery_date, site_id, pcs}], adding up to the pieces).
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

  -- Options: one per tier, each a live option of the company.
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
    IF v_tier IS NULL OR v_tier = ANY (v_tiers) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'options: one per tier';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fish_cut_options c
                    WHERE c.id = v_opt AND c.company_id = v_company AND c.is_active) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'option';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fish_cut_options c WHERE c.id = v_opt AND c.tier = v_tier) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'option of another tier';
    END IF;
    v_tiers := v_tiers || v_tier;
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

  INSERT INTO public.fish_so_line_options (company_id, so_line_id, option_id, tier)
  SELECT v_company, v_line.id, (x->>'option_id')::uuid, (x->>'tier')::public.cut_tier
    FROM jsonb_array_elements(p_options) x;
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

-- Take a line off a DRAFT order; its pieces and plan go back to the booking.
CREATE OR REPLACE FUNCTION public.fn2_remove_so_line(p_so_line_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_line    public.fish_so_lines;
  v_so      public.sales_orders;
BEGIN
  PERFORM set_config('fish.v2_rpc', 'on', true);
  SELECT * INTO v_line FROM public.fish_so_lines WHERE id = p_so_line_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  v_so := public.fn2_lock_own_so(v_company, v_line.so_id);
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM 1 FROM public.fish_bookings b
    JOIN public.fish_booking_lines bl ON bl.booking_id = b.id
   WHERE bl.id = v_line.booking_line_id FOR UPDATE OF b;
  PERFORM public.fn2_give_back_schedules(p_so_line_id);
  DELETE FROM public.fish_so_lines WHERE id = p_so_line_id;   -- options and plan cascade
END;
$$;

-- FR2-4.5 / BR2-08 / BR2-10: confirm a DRAFT order. Every line needs Tier 1
-- and packing; the price per kg is fixed as booked price + the spec's
-- adjustments; one production order per delivery schedule; production is
-- told.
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

-- FR2-4.6 / BR2-16: cancel before anything was issued. PLANNED production
-- orders are cancelled and every line's pieces and plan go back to their
-- bookings.
CREATE OR REPLACE FUNCTION public.fn2_cancel_so(p_so_id UUID, p_reason TEXT)
RETURNS public.sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_so      public.sales_orders := public.fn2_lock_own_so(v_company, p_so_id);
  v_l       RECORD;
  v_bk      UUID;
  v_was     so_status := v_so.status;
BEGIN
  PERFORM set_config('fish.v2_rpc', 'on', true);
  IF v_so.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_so.status NOT IN ('DRAFT', 'CONFIRMED')
     OR EXISTS (SELECT 1 FROM public.fish_production_orders WHERE so_id = p_so_id AND status <> 'PLANNED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  FOR v_bk IN SELECT DISTINCT bl.booking_id FROM public.fish_so_lines l
                JOIN public.fish_booking_lines bl ON bl.id = l.booking_line_id
               WHERE l.so_id = p_so_id ORDER BY bl.booking_id LOOP
    PERFORM 1 FROM public.fish_bookings WHERE id = v_bk FOR UPDATE;
  END LOOP;

  UPDATE public.fish_production_orders SET status = 'CANCELLED' WHERE so_id = p_so_id;
  FOR v_l IN SELECT id FROM public.fish_so_lines WHERE so_id = p_so_id ORDER BY id LOOP
    PERFORM public.fn2_give_back_schedules(v_l.id);
  END LOOP;
  UPDATE public.sales_orders SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_so_id
  RETURNING * INTO v_so;

  FOR v_bk IN SELECT DISTINCT bl.booking_id FROM public.fish_so_lines l
                JOIN public.fish_booking_lines bl ON bl.id = l.booking_line_id
               WHERE l.so_id = p_so_id LOOP
    PERFORM public.fn2_refresh_booking_status(v_bk);
  END LOOP;

  IF v_was = 'CONFIRMED' THEN
    PERFORM public.fn_notify_roles(v_company, ARRAY['production'], 'ใบสั่งผลิตถูกยกเลิก',
      format('%s ถูกยกเลิก: %s', v_so.so_no, btrim(p_reason)), '/fish/production');
  END IF;
  RETURN v_so;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_set_booking_schedules(UUID, JSONB, TEXT)            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_cancel_booking(UUID, TEXT)                         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_create_so(UUID)                                    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_set_so_line(UUID, UUID, INTEGER, JSONB, JSONB)     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_remove_so_line(UUID)                               FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_confirm_so(UUID)                                   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_cancel_so(UUID, TEXT)                              FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_set_booking_schedules(UUID, JSONB, TEXT)        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_cancel_booking(UUID, TEXT)                     TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_create_so(UUID)                                TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_set_so_line(UUID, UUID, INTEGER, JSONB, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_remove_so_line(UUID)                           TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_confirm_so(UUID)                               TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_cancel_so(UUID, TEXT)                          TO authenticated;

-- ── 7. Views ────────────────────────────────────────────────────────────────

-- v2_booking_lines (v59) gains what open orders hold and what is free.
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
  free_pcs        INTEGER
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
              THEN round((bl.pcs - bl.released_pcs) * (g.received_kg / g.received_pcs) * bl.price_per_kg, 2) END::NUMERIC(14,2),
         bl.release_note, bl.created_at,
         COALESCE(i.pcs, 0)::INTEGER,
         (bl.pcs - bl.released_pcs - COALESCE(i.pcs, 0))::INTEGER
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

-- v2_so_lines: order lines with the lot and class (which sales cannot read
-- from fish_lot_groups), the spec's adjustment, the price and the estimate.
-- Same readers as sales_orders; no cost.
CREATE OR REPLACE FUNCTION public.fn2_so_lines_rows()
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
  created_at        TIMESTAMPTZ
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
  x AS (
    SELECT sl.*, so.so_no, so.status AS so_status, so.customer_id, so.sales_user_id,
           bl.booking_id, b.booking_no, g.id AS group_id, l.lot_no, s.name_th, w.name AS class_name,
           COALESCE(a.adj, 0)::NUMERIC(12,2) AS adj,
           COALESCE(sl.price_per_kg, sl.base_price_per_kg + COALESCE(a.adj, 0))::NUMERIC(12,2) AS price,
           CASE WHEN g.received_pcs > 0 THEN g.received_kg / g.received_pcs END AS avg
      FROM public.fish_so_lines sl
      JOIN public.sales_orders so        ON so.id = sl.so_id
      JOIN public.fish_booking_lines bl  ON bl.id = sl.booking_line_id
      JOIN public.fish_bookings b        ON b.id = bl.booking_id
      JOIN public.fish_lot_groups g      ON g.id = bl.lot_group_id
      JOIN public.auction_lots l         ON l.id = g.lot_id
      JOIN public.fish_species s         ON s.id = l.species_id
      JOIN public.fish_weight_classes w  ON w.id = g.weight_class_id
      LEFT JOIN adj a                    ON a.so_line_id = sl.id
     WHERE sl.company_id IN (SELECT public.app_visible_companies())
  )
  SELECT x.id, x.so_id, x.company_id, x.so_no, x.so_status, x.customer_id, x.sales_user_id,
         x.booking_line_id, x.booking_id, x.booking_no, x.group_id, x.lot_no, x.name_th, x.class_name,
         x.pcs, x.base_price_per_kg, x.adj, x.price,
         round(x.avg, 3)::NUMERIC(12,3),
         round(x.pcs * x.avg * x.price, 2)::NUMERIC(14,2),
         x.created_at
    FROM x CROSS JOIN me
   WHERE me.role IN ('ho_sales', 'executive', 'admin')
      OR (me.role = 'sales' AND x.sales_user_id = me.uid);
$$;
REVOKE ALL ON FUNCTION public.fn2_so_lines_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_so_lines_rows() TO authenticated;

CREATE OR REPLACE VIEW public.v2_so_lines WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_so_lines_rows();
REVOKE ALL ON TABLE public.v2_so_lines FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_so_lines FROM authenticated;
GRANT SELECT ON TABLE public.v2_so_lines TO authenticated;

COMMIT;

-- Rollback (only while no v2 order exists; then re-run v59):
--   DROP VIEW IF EXISTS public.v2_so_lines;
--   DROP FUNCTION IF EXISTS public.fn2_so_lines_rows();
--   DROP FUNCTION IF EXISTS public.fn2_cancel_so(UUID, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_confirm_so(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_remove_so_line(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_set_so_line(UUID, UUID, INTEGER, JSONB, JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_create_so(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_lock_own_so(UUID, UUID);
--   DROP FUNCTION IF EXISTS public.fn2_refresh_booking_status(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_give_back_schedules(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_take_booking_schedules(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_check_schedules(UUID, JSONB, INTEGER);
--   DROP FUNCTION IF EXISTS public.fn2_booking_line_in_so(UUID);
--   DROP TRIGGER IF EXISTS trg_v2_so_guard ON public.sales_orders;   -- and on sales_order_lines,
--     sales_order_processing, production_orders, deliveries
--   DROP FUNCTION IF EXISTS public.fn_trg_v2_so_guard();
--   DROP TABLE IF EXISTS public.fish_production_orders;
--   ALTER TABLE public.fish_schedules DROP CONSTRAINT IF EXISTS fish_schedules_parent_ck;
--   ALTER TABLE public.fish_schedules DROP COLUMN IF EXISTS so_line_id;
--   DROP TABLE IF EXISTS public.fish_so_line_options;
--   DROP TABLE IF EXISTS public.fish_so_lines;
--   ALTER TABLE public.sales_orders DROP CONSTRAINT IF EXISTS sales_orders_flow_version_ck;
--   DROP INDEX IF EXISTS public.sales_orders_company_flow_idx;
--   ALTER TABLE public.sales_orders DROP COLUMN IF EXISTS flow_version;
