-- ============================================================================
-- v59 — SmartFishFlow v2, phase R4: booking pieces with a delivery schedule
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-3.1 to FR2-3.5, BR2-04,
-- BR2-05, BR2-06, BR2-16. sales books pieces of priced weight-class groups
-- for a customer with an SAP code. Each line locks the price of the round in
-- force (price_per_kg + price_round_id) and is split into a delivery schedule
-- (date × customer site × pieces) that adds up to the line exactly. Booked
-- pieces are held: available = on hand − held, at once for everyone.
--
-- 1. booking_status enum
-- 2. fish_bookings (D4), fish_booking_lines (D4), fish_schedules (D9)
-- 3. fn2_group_held (internal) — the pieces a group's bookings hold
-- 4. fn2_book / fn2_set_booking_schedules / fn2_cancel_booking
-- 5. v2_booking_lines — lines with their lot and class, for sales too
-- 6. v2_pool_balance and v2_sellable_groups now subtract held pieces
--
-- Decisions taken for this phase:
--   * A line is released, never shrunk: released_pcs counts the pieces given
--     back (BR2-16) and open = pcs − released_pcs. fn2_set_booking_schedules
--     both re-plans a line and gives pieces back: a schedule that adds up to
--     less than the open pieces releases the difference (a reason is then
--     required). This is the "cancel some pieces" of FR2-3.5.
--   * A booking whose lines are all released becomes CANCELLED. CLOSED comes
--     with sales orders in R5.
--   * fish_schedules.so_line_id arrives in R5 together with its table; until
--     then every schedule belongs to a booking line.
--   * Held pieces are Σ open pieces of every line (a cancelled booking has
--     released them all). R6 subtracts the pieces issued to production.
--
-- Depends on v13, v46, v56, v57, v58. Idempotent. Additive: new enum, three
-- new tables; fn2_pool_balance_rows (v57) and fn2_sellable_groups_rows (v58)
-- are redefined with the same columns. No v1 function changed. Re-run v59
-- after any re-run of v57 or v58.
-- ============================================================================

BEGIN;

-- ── 1. booking_status (SRS v2 4.1) ──────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE booking_status AS ENUM ('OPEN', 'CLOSED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. Tables ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_bookings (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL DEFAULT public.get_my_company_id()
                   REFERENCES public.companies(id) ON DELETE CASCADE,
  booking_no     TEXT NOT NULL,
  customer_id    UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  sales_user_id  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status         booking_status NOT NULL DEFAULT 'OPEN',
  note           TEXT,
  cancel_reason  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, booking_no),
  CONSTRAINT fish_bookings_cancel_ck CHECK (
    status <> 'CANCELLED' OR NULLIF(btrim(cancel_reason), '') IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS fish_bookings_company_status_idx ON public.fish_bookings(company_id, status);
CREATE INDEX IF NOT EXISTS fish_bookings_customer_idx       ON public.fish_bookings(customer_id);
CREATE INDEX IF NOT EXISTS fish_bookings_sales_idx          ON public.fish_bookings(sales_user_id);

CREATE TABLE IF NOT EXISTS public.fish_booking_lines (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL DEFAULT public.get_my_company_id()
                   REFERENCES public.companies(id) ON DELETE CASCADE,
  booking_id     UUID NOT NULL REFERENCES public.fish_bookings(id) ON DELETE RESTRICT,
  lot_group_id   UUID NOT NULL REFERENCES public.fish_lot_groups(id) ON DELETE RESTRICT,
  pcs            INTEGER NOT NULL CHECK (pcs > 0),
  released_pcs   INTEGER NOT NULL DEFAULT 0 CHECK (released_pcs >= 0),
  -- BR2-04: the price of the round in force when booked; never changes.
  price_per_kg   NUMERIC(12,2) NOT NULL CHECK (price_per_kg >= 0),
  price_round_id UUID NOT NULL REFERENCES public.fish_price_rounds(id) ON DELETE RESTRICT,
  release_note   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (booking_id, lot_group_id),
  CONSTRAINT fish_booking_lines_released_ck CHECK (released_pcs <= pcs)
);
CREATE INDEX IF NOT EXISTS fish_booking_lines_booking_idx ON public.fish_booking_lines(booking_id);
CREATE INDEX IF NOT EXISTS fish_booking_lines_group_idx   ON public.fish_booking_lines(lot_group_id);
CREATE INDEX IF NOT EXISTS fish_booking_lines_round_idx   ON public.fish_booking_lines(price_round_id);
CREATE INDEX IF NOT EXISTS fish_booking_lines_company_idx ON public.fish_booking_lines(company_id);

CREATE TABLE IF NOT EXISTS public.fish_schedules (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL DEFAULT public.get_my_company_id()
                    REFERENCES public.companies(id) ON DELETE CASCADE,
  booking_line_id UUID REFERENCES public.fish_booking_lines(id) ON DELETE CASCADE,
  delivery_date   DATE NOT NULL,
  -- RESTRICT: a site used in a schedule can be deactivated, not deleted.
  site_id         UUID NOT NULL REFERENCES public.fish_customer_sites(id) ON DELETE RESTRICT,
  pcs             INTEGER NOT NULL CHECK (pcs > 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- R5 adds so_line_id and widens this to "exactly one parent".
  CONSTRAINT fish_schedules_parent_ck CHECK (booking_line_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS fish_schedules_line_idx    ON public.fish_schedules(booking_line_id);
CREATE INDEX IF NOT EXISTS fish_schedules_site_idx    ON public.fish_schedules(site_id);
CREATE INDEX IF NOT EXISTS fish_schedules_company_date_idx ON public.fish_schedules(company_id, delivery_date);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['fish_bookings', 'fish_booking_lines', 'fish_schedules'] LOOP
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

-- SRS v2 3.1 D4: purchase, ho_sales, executive, admin read all; sales its own.
-- No cost lives in these tables. Writes only through the fn2_* RPCs.
DROP POLICY IF EXISTS fish_bookings_select ON public.fish_bookings;
CREATE POLICY fish_bookings_select ON public.fish_bookings
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT public.app_visible_companies())
    AND ((SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales' AND sales_user_id = (SELECT auth.uid())))
  );

DROP POLICY IF EXISTS fish_booking_lines_select ON public.fish_booking_lines;
CREATE POLICY fish_booking_lines_select ON public.fish_booking_lines
  FOR SELECT TO authenticated
  USING (booking_id IN (SELECT b.id FROM public.fish_bookings b));

DROP POLICY IF EXISTS fish_schedules_select ON public.fish_schedules;
CREATE POLICY fish_schedules_select ON public.fish_schedules
  FOR SELECT TO authenticated
  USING (booking_line_id IN (SELECT l.id FROM public.fish_booking_lines l));

-- Stock moved: the cost-free signal of v46, so every open pool or sellable
-- page refetches. Ids only.
CREATE OR REPLACE FUNCTION public.fn_trg_booking_stock_broadcast()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lot UUID;
BEGIN
  IF TG_OP = 'INSERT' OR NEW.released_pcs IS DISTINCT FROM OLD.released_pcs THEN
    BEGIN
      SELECT g.lot_id INTO v_lot FROM public.fish_lot_groups g WHERE g.id = NEW.lot_group_id;
      PERFORM realtime.send(
        jsonb_build_object('lot_id', v_lot, 'lot_group_id', NEW.lot_group_id),
        'stock_changed',
        'fish:prices:' || NEW.company_id::TEXT,
        true
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fish stock broadcast failed: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;   -- AFTER trigger
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_booking_stock_broadcast() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_booking_stock_broadcast ON public.fish_booking_lines;
CREATE TRIGGER trg_booking_stock_broadcast AFTER INSERT OR UPDATE OF released_pcs ON public.fish_booking_lines
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_booking_stock_broadcast();

-- ── 3. Internal helpers ─────────────────────────────────────────────────────

-- The pieces held by bookings in one group (BR2-01 held_pcs).
CREATE OR REPLACE FUNCTION public.fn2_group_held(p_group_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN (SELECT COALESCE(SUM(l.pcs - l.released_pcs), 0)::INTEGER
            FROM public.fish_booking_lines l WHERE l.lot_group_id = p_group_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_group_held(UUID) FROM PUBLIC, anon, authenticated;

-- Replace the schedule of a booking line (BR2-06). p_schedules:
-- [{delivery_date, site_id, pcs}]; whole pieces > 0, a date not before today
-- (Bangkok), a live site of the booking's customer, adding up to p_total.
-- An empty list is allowed only when p_total is 0.
CREATE OR REPLACE FUNCTION public.fn2_apply_schedules(
  p_line_id     UUID,
  p_customer_id UUID,
  p_schedules   JSONB,
  p_total       INTEGER
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s     JSONB;
  v_date  DATE;
  v_site  UUID;
  v_pcs   NUMERIC;
  v_sum   NUMERIC := 0;
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
  v_co    UUID;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF p_schedules IS NULL OR jsonb_typeof(p_schedules) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: an array';
  END IF;
  IF jsonb_array_length(p_schedules) = 0 AND p_total > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: at least one';
  END IF;
  SELECT l.company_id INTO v_co FROM public.fish_booking_lines l WHERE l.id = p_line_id;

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
  END LOOP;
  IF v_sum <> p_total THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules must add up to the line';
  END IF;

  DELETE FROM public.fish_schedules WHERE booking_line_id = p_line_id;
  INSERT INTO public.fish_schedules (company_id, booking_line_id, delivery_date, site_id, pcs)
  SELECT v_co, p_line_id, (x->>'delivery_date')::date, (x->>'site_id')::uuid, ((x->>'pcs')::numeric)::int
    FROM jsonb_array_elements(p_schedules) x;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_apply_schedules(UUID, UUID, JSONB, INTEGER) FROM PUBLIC, anon, authenticated;

-- Lock a booking the caller may change: sales who own it, or admin.
CREATE OR REPLACE FUNCTION public.fn2_lock_own_booking(p_company UUID, p_booking_id UUID)
RETURNS public.fish_bookings
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_b public.fish_bookings;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT * INTO v_b FROM public.fish_bookings
   WHERE id = p_booking_id AND company_id = p_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF public.app_current_role() <> 'admin' AND v_b.sales_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN v_b;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_own_booking(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- ── 4. RPCs ─────────────────────────────────────────────────────────────────

-- FR2-3.1–3.4: one booking, all lines or none. p_lines:
-- [{lot_group_id, pcs, schedules: [{delivery_date, site_id, pcs}]}].
-- The groups are locked in id order, so two bookings of the same groups queue
-- instead of deadlocking, and each line takes the price of the round in force.
CREATE OR REPLACE FUNCTION public.fn2_book(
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
  v_booking public.fish_bookings;
  v_l       JSONB;
  v_group   UUID;
  v_pcs     NUMERIC;
  v_seen    UUID[] := '{}';
  v_g       RECORD;
  v_round   public.fish_price_rounds;
  v_on_hand BIGINT;
  v_line    UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customers c
                  WHERE c.id = p_customer_id AND c.company_id = v_company
                    AND c.is_active AND c.sap_code IS NOT NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_CUSTOMER_REQUIRED';
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: at least one';
  END IF;

  FOR v_l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    BEGIN
      v_group := (v_l->>'lot_group_id')::uuid;
      v_pcs   := (v_l->>'pcs')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: bad value';
    END;
    IF v_group IS NULL OR v_group = ANY (v_seen) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: group missing or repeated';
    END IF;
    IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    v_seen := v_seen || v_group;
  END LOOP;

  -- Lock every group first, in id order (BR2-05 "under the group's row lock").
  PERFORM 1 FROM public.fish_lot_groups g
   WHERE g.id = ANY (v_seen) AND g.company_id = v_company
   ORDER BY g.id
   FOR UPDATE;

  INSERT INTO public.fish_bookings (company_id, booking_no, customer_id, sales_user_id, note)
  VALUES (v_company, public.fn_next_doc_no('BKG'), p_customer_id, auth.uid(), NULLIF(btrim(p_note), ''))
  RETURNING * INTO v_booking;

  FOR v_l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_group := (v_l->>'lot_group_id')::uuid;
    v_pcs   := (v_l->>'pcs')::numeric;

    SELECT g.id, l.status, l.total_pcs INTO v_g
      FROM public.fish_lot_groups g
      JOIN public.auction_lots l ON l.id = g.lot_id
     WHERE g.id = v_group AND g.company_id = v_company;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
    END IF;
    IF v_g.status <> 'IN_POOL' THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
    END IF;

    SELECT * INTO v_round FROM public.fish_price_rounds r
     WHERE r.lot_group_id = v_group AND r.status = 'APPROVED';
    IF NOT FOUND THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NO_APPROVED_PRICE';
    END IF;

    SELECT COALESCE(SUM(pl.qty_pcs), 0) INTO v_on_hand
      FROM public.pool_ledger pl WHERE pl.lot_group_id = v_group;
    IF v_on_hand - public.fn2_group_held(v_group) < v_pcs THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
    END IF;

    INSERT INTO public.fish_booking_lines (company_id, booking_id, lot_group_id, pcs, price_per_kg, price_round_id)
    VALUES (v_company, v_booking.id, v_group, v_pcs::int, v_round.approved_price_per_kg, v_round.id)
    RETURNING id INTO v_line;

    PERFORM public.fn2_apply_schedules(v_line, p_customer_id, COALESCE(v_l->'schedules', 'null'::jsonb), v_pcs::int);
  END LOOP;

  RETURN v_booking;
END;
$$;

-- FR2-3.5: re-plan a line's open pieces, and give back any not planned. The
-- new schedule adds up to the pieces the line keeps; fewer than the open
-- pieces releases the rest to the pool (BR2-16) and needs a reason.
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
  IF v_keep > v_line.pcs - v_line.released_pcs THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'more than the line holds';
  END IF;
  IF v_keep < v_line.pcs - v_line.released_pcs AND NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  PERFORM public.fn2_apply_schedules(p_line_id, v_b.customer_id, p_schedules, v_keep);

  IF v_keep < v_line.pcs - v_line.released_pcs THEN
    UPDATE public.fish_booking_lines SET
      released_pcs = pcs - v_keep,
      release_note = btrim(p_reason)
    WHERE id = p_line_id;
    -- Every line given back: the booking is over.
    IF NOT EXISTS (SELECT 1 FROM public.fish_booking_lines l
                    WHERE l.booking_id = v_booking AND l.pcs > l.released_pcs) THEN
      UPDATE public.fish_bookings SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
       WHERE id = v_booking;
    END IF;
  END IF;

  SELECT * INTO v_line FROM public.fish_booking_lines WHERE id = p_line_id;
  RETURN v_line;
END;
$$;

-- FR2-3.5 / BR2-16: cancel a whole booking; every open piece goes back.
CREATE OR REPLACE FUNCTION public.fn2_cancel_booking(p_booking_id UUID, p_reason TEXT)
RETURNS public.fish_bookings
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_b       public.fish_bookings := public.fn2_lock_own_booking(v_company, p_booking_id);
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
  UPDATE public.fish_booking_lines SET released_pcs = pcs, release_note = btrim(p_reason)
   WHERE booking_id = p_booking_id AND released_pcs < pcs;
  UPDATE public.fish_bookings SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_booking_id
  RETURNING * INTO v_b;
  RETURN v_b;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_book(UUID, JSONB, TEXT)                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_set_booking_schedules(UUID, JSONB, TEXT)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_cancel_booking(UUID, TEXT)                  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_book(UUID, JSONB, TEXT)                  TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_set_booking_schedules(UUID, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_cancel_booking(UUID, TEXT)               TO authenticated;

-- ── 5. v2_booking_lines ─────────────────────────────────────────────────────
-- Booking lines with the lot, species and class they hold, which sales may not
-- read from fish_lot_groups. No cost. Same readers as fish_bookings. avg_kg is
-- the group's received kg per piece, for the estimated amount (pieces × avg ×
-- price) shown until production weighs the fish (R6).

CREATE OR REPLACE FUNCTION public.fn2_booking_lines_rows()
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
  created_at      TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid)
  SELECT bl.id, b.id, b.company_id, b.booking_no, b.status, b.customer_id, b.sales_user_id,
         g.id, l.id, l.lot_no, s.name_th, w.name, w.min_kg,
         bl.pcs, bl.released_pcs, bl.pcs - bl.released_pcs,
         bl.price_per_kg, bl.price_round_id, r.round_no,
         CASE WHEN g.received_pcs > 0 THEN round(g.received_kg / g.received_pcs, 3) END::NUMERIC(12,3),
         CASE WHEN g.received_pcs > 0
              THEN round((bl.pcs - bl.released_pcs) * (g.received_kg / g.received_pcs) * bl.price_per_kg, 2) END::NUMERIC(14,2),
         bl.release_note, bl.created_at
    FROM public.fish_booking_lines bl
    JOIN public.fish_bookings b        ON b.id = bl.booking_id
    JOIN public.fish_lot_groups g      ON g.id = bl.lot_group_id
    JOIN public.auction_lots l         ON l.id = g.lot_id
    JOIN public.fish_species s         ON s.id = l.species_id
    JOIN public.fish_weight_classes w  ON w.id = g.weight_class_id
    JOIN public.fish_price_rounds r    ON r.id = bl.price_round_id
   CROSS JOIN me
   WHERE b.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('purchase', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'sales' AND b.sales_user_id = me.uid));
$$;
REVOKE ALL ON FUNCTION public.fn2_booking_lines_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_booking_lines_rows() TO authenticated;

CREATE OR REPLACE VIEW public.v2_booking_lines WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_booking_lines_rows();
REVOKE ALL ON TABLE public.v2_booking_lines FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_booking_lines FROM authenticated;
GRANT SELECT ON TABLE public.v2_booking_lines TO authenticated;

-- ── 6. Held pieces in the pool and the sellable list (BR2-01) ────────────────
-- Same columns as v57 and v58; held_pcs is now the open booked pieces.

CREATE OR REPLACE FUNCTION public.fn2_pool_balance_rows()
RETURNS TABLE (
  lot_group_id    UUID,
  company_id      UUID,
  lot_id          UUID,
  lot_no          TEXT,
  auction_date    DATE,
  received_at     TIMESTAMPTZ,
  species_id      UUID,
  species         TEXT,
  weight_class_id UUID,
  weight_class    TEXT,
  min_kg          NUMERIC(12,3),
  max_kg          NUMERIC(12,3),
  class_sort      INTEGER,
  on_hand_pcs     INTEGER,
  held_pcs        INTEGER,
  available_pcs   INTEGER,
  on_hand_kg      NUMERIC(12,3),
  avg_kg          NUMERIC(12,3)
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role),
  bal AS (
    SELECT pl.lot_group_id, SUM(pl.qty_pcs) AS pcs, SUM(pl.qty_kg) AS kg
      FROM public.pool_ledger pl
     WHERE pl.lot_group_id IS NOT NULL
       AND pl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY pl.lot_group_id
  ),
  held AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  )
  SELECT g.id, g.company_id, l.id, l.lot_no, l.auction_date, l.received_at,
         l.species_id, s.name_th, w.id, w.name, w.min_kg, w.max_kg, w.sort_order,
         COALESCE(b.pcs, 0)::INTEGER,
         COALESCE(h.pcs, 0)::INTEGER,
         (COALESCE(b.pcs, 0) - COALESCE(h.pcs, 0))::INTEGER,
         COALESCE(b.kg, 0)::NUMERIC(12,3),
         CASE WHEN COALESCE(b.pcs, 0) > 0 THEN round(b.kg / b.pcs, 3) END::NUMERIC(12,3)
    FROM public.fish_lot_groups g
    JOIN public.auction_lots l        ON l.id = g.lot_id
    JOIN public.fish_species s        ON s.id = l.species_id
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
    LEFT JOIN bal b                   ON b.lot_group_id = g.id
    LEFT JOIN held h                  ON h.lot_group_id = g.id
   CROSS JOIN me
   WHERE l.status = 'IN_POOL'
     AND me.role IN ('purchase', 'ho_sales', 'production', 'executive', 'admin')
     AND g.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn2_pool_balance_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_pool_balance_rows() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn2_sellable_groups_rows()
RETURNS TABLE (
  lot_group_id      UUID,
  company_id        UUID,
  lot_id            UUID,
  lot_no            TEXT,
  received_at       TIMESTAMPTZ,
  species_id        UUID,
  species           TEXT,
  weight_class_id   UUID,
  weight_class      TEXT,
  min_kg            NUMERIC(12,3),
  max_kg            NUMERIC(12,3),
  class_sort        INTEGER,
  available_pcs     INTEGER,
  on_hand_kg        NUMERIC(12,3),
  avg_kg            NUMERIC(12,3),
  price_per_kg      NUMERIC(12,2),
  round_no          INTEGER,
  price_approved_at TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role),
  bal AS (
    SELECT pl.lot_group_id, SUM(pl.qty_pcs) AS pcs, SUM(pl.qty_kg) AS kg
      FROM public.pool_ledger pl
     WHERE pl.lot_group_id IS NOT NULL
       AND pl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY pl.lot_group_id
  ),
  held AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  )
  SELECT g.id, g.company_id, l.id, l.lot_no, l.received_at,
         l.species_id, s.name_th, w.id, w.name, w.min_kg, w.max_kg, w.sort_order,
         (b.pcs - COALESCE(h.pcs, 0))::INTEGER,
         b.kg::NUMERIC(12,3),
         round(b.kg / b.pcs, 3)::NUMERIC(12,3),
         r.approved_price_per_kg, r.round_no, r.decided_at
    FROM public.fish_lot_groups g
    JOIN public.auction_lots l        ON l.id = g.lot_id
    JOIN public.fish_species s        ON s.id = l.species_id
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
    JOIN public.fish_price_rounds r   ON r.lot_group_id = g.id AND r.status = 'APPROVED'
    JOIN bal b                        ON b.lot_group_id = g.id
    LEFT JOIN held h                  ON h.lot_group_id = g.id
   CROSS JOIN me
   WHERE l.status = 'IN_POOL'
     AND b.pcs > 0
     AND b.pcs - COALESCE(h.pcs, 0) > 0
     AND me.role IN ('purchase', 'ho_sales', 'sales', 'executive', 'admin')
     AND g.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn2_sellable_groups_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_sellable_groups_rows() TO authenticated;

COMMIT;

-- Rollback (only while no v2 booking exists; then re-run v57 and v58 to put
-- back the held-free pool and sellable functions):
--   DROP VIEW IF EXISTS public.v2_booking_lines;
--   DROP FUNCTION IF EXISTS public.fn2_booking_lines_rows();
--   DROP FUNCTION IF EXISTS public.fn2_cancel_booking(UUID, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_set_booking_schedules(UUID, JSONB, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_book(UUID, JSONB, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_lock_own_booking(UUID, UUID);
--   DROP FUNCTION IF EXISTS public.fn2_apply_schedules(UUID, UUID, JSONB, INTEGER);
--   DROP FUNCTION IF EXISTS public.fn2_group_held(UUID);
--   DROP TRIGGER IF EXISTS trg_booking_stock_broadcast ON public.fish_booking_lines;
--   DROP FUNCTION IF EXISTS public.fn_trg_booking_stock_broadcast();
--   DROP TABLE IF EXISTS public.fish_schedules;
--   DROP TABLE IF EXISTS public.fish_booking_lines;
--   DROP TABLE IF EXISTS public.fish_bookings;
--   DROP TYPE IF EXISTS booking_status;
