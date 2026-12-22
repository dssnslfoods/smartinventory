-- ============================================================================
-- v73 — SmartFishFlow v2, phase R17: one selling price per species and size
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, appendix B #28. The owner
-- (2026-12-22): each species and weight class has ONE price per kg, whatever
-- the lot cost; purchase sets it, in as many rounds as needed, and it takes
-- effect at once; sales see one item without lots, and booking takes the
-- oldest lot first.
--
-- 1. fish_species_prices — the rounds per (species, weight class). Each is
--    copied into fish_price_rounds for every group in the pool (and for a lot
--    when it is received), so bookings, orders, margins and reports keep
--    reading the per-group round as before.
-- 2. fn2_set_species_price — purchase or admin.
-- 3. fn2_book_species — sales book pieces of a species and class; the pieces
--    are split over the lots, oldest first, and booked with fn2_book.
-- 4. fn2_set_booking_plan — one delivery plan for the lines of a booking that
--    are the same species and class.
-- 5. The per-group price RPCs of v58 are closed to clients.
--
-- Depends on v57–v61, v66 and v71. Additive: one table, one nullable column, new
-- functions, one trigger. Idempotent. Re-run it after any re-run of v58.
-- ============================================================================

BEGIN;

-- ── 1. Price rounds per species and weight class ────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_species_prices (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL DEFAULT public.get_my_company_id()
                    REFERENCES public.companies(id) ON DELETE CASCADE,
  species_id      UUID NOT NULL REFERENCES public.fish_species(id) ON DELETE RESTRICT,
  weight_class_id UUID NOT NULL REFERENCES public.fish_weight_classes(id) ON DELETE RESTRICT,
  round_no        INTEGER NOT NULL CHECK (round_no > 0),
  price_per_kg    NUMERIC(12,2) NOT NULL CHECK (price_per_kg >= 0),
  note            TEXT,
  set_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  set_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  superseded_at   TIMESTAMPTZ,
  UNIQUE (company_id, weight_class_id, round_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS fish_species_prices_one_current
  ON public.fish_species_prices(company_id, weight_class_id) WHERE superseded_at IS NULL;
CREATE INDEX IF NOT EXISTS fish_species_prices_species_idx ON public.fish_species_prices(species_id);
CREATE INDEX IF NOT EXISTS fish_species_prices_class_idx   ON public.fish_species_prices(weight_class_id);

DROP TRIGGER IF EXISTS trg_audit ON public.fish_species_prices;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_species_prices
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_species_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fish_species_prices_select ON public.fish_species_prices;
CREATE POLICY fish_species_prices_select ON public.fish_species_prices
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT public.app_visible_companies())
    AND (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
  );
REVOKE ALL ON TABLE public.fish_species_prices FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.fish_species_prices FROM authenticated;
GRANT SELECT ON TABLE public.fish_species_prices TO authenticated;

ALTER TABLE public.fish_price_rounds
  ADD COLUMN IF NOT EXISTS species_price_id UUID REFERENCES public.fish_species_prices(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS fish_price_rounds_species_price_idx ON public.fish_price_rounds(species_price_id);

-- ── 2. Copy a species price to one group ────────────────────────────────────

-- Internal. The caller holds the lot and group locks. An open request of the
-- old flow gives way too.
CREATE OR REPLACE FUNCTION public.fn2_apply_species_price(p_group_id UUID, p_price_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_p    public.fish_species_prices;
  v_cost NUMERIC;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT * INTO v_p FROM public.fish_species_prices WHERE id = p_price_id;
  SELECT l.cost_per_kg INTO v_cost
    FROM public.fish_lot_groups g JOIN public.auction_lots l ON l.id = g.lot_id
   WHERE g.id = p_group_id;

  UPDATE public.fish_price_rounds SET status = 'SUPERSEDED'
   WHERE lot_group_id = p_group_id AND status IN ('PENDING', 'APPROVED');
  INSERT INTO public.fish_price_rounds (
    company_id, lot_group_id, round_no, source, status, cost_per_kg_snapshot,
    approved_price_per_kg, decided_by, decided_at, decision_note, species_price_id
  ) VALUES (
    v_p.company_id, p_group_id, public.fn2_next_round(p_group_id), 'DIRECT', 'APPROVED', v_cost,
    v_p.price_per_kg, v_p.set_by, NOW(), v_p.note, v_p.id
  );
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_apply_species_price(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- A received lot takes the price of its species and classes at once. v66
-- writes each group's received pieces (v71: and its cost per kg) before it moves
-- the lot to IN_POOL, so the round opened here takes that cost.
CREATE OR REPLACE FUNCTION public.fn_trg_species_price_on_receipt()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_r RECORD;
BEGIN
  FOR v_r IN
    SELECT g.id AS group_id, p.id AS price_id
      FROM public.fish_lot_groups g
      JOIN public.fish_species_prices p
        ON p.company_id = g.company_id AND p.weight_class_id = g.weight_class_id AND p.superseded_at IS NULL
     WHERE g.lot_id = NEW.id AND g.received_pcs > 0
     ORDER BY g.id
  LOOP
    PERFORM public.fn2_apply_species_price(v_r.group_id, v_r.price_id);
  END LOOP;
  RETURN NULL;   -- AFTER trigger
END;
$$;
-- A trigger runs as its definer here, so the helper's role guard passes.
REVOKE ALL ON FUNCTION public.fn_trg_species_price_on_receipt() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_species_price_on_receipt ON public.auction_lots;
CREATE TRIGGER trg_species_price_on_receipt
  AFTER UPDATE OF status ON public.auction_lots
  FOR EACH ROW
  WHEN (NEW.status = 'IN_POOL' AND OLD.status IS DISTINCT FROM 'IN_POOL' AND NEW.total_pcs IS NOT NULL)
  EXECUTE FUNCTION public.fn_trg_species_price_on_receipt();

-- ── 3. Set a price ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_set_species_price(
  p_weight_class_id UUID,
  p_price_per_kg    NUMERIC,
  p_note            TEXT DEFAULT NULL
)
RETURNS public.fish_species_prices
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_class   public.fish_weight_classes;
  v_species TEXT;
  v_row     public.fish_species_prices;
  v_group   UUID;
  v_body    TEXT;
BEGIN
  IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  -- The class row serialises two people pricing it at once.
  SELECT * INTO v_class FROM public.fish_weight_classes
   WHERE id = p_weight_class_id AND company_id = v_company
   FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  UPDATE public.fish_species_prices SET superseded_at = NOW()
   WHERE company_id = v_company AND weight_class_id = p_weight_class_id AND superseded_at IS NULL;
  INSERT INTO public.fish_species_prices (
    company_id, species_id, weight_class_id, round_no, price_per_kg, note, set_by
  ) VALUES (
    v_company, v_class.species_id, p_weight_class_id,
    (SELECT COALESCE(MAX(p.round_no), 0) + 1 FROM public.fish_species_prices p
      WHERE p.company_id = v_company AND p.weight_class_id = p_weight_class_id),
    round(p_price_per_kg, 2), NULLIF(btrim(p_note), ''), auth.uid()
  )
  RETURNING * INTO v_row;

  -- Lots, then groups, each in id order: the same order as receipts and
  -- bookings, so none of them deadlock.
  PERFORM 1 FROM public.auction_lots l
   WHERE l.company_id = v_company AND l.status = 'IN_POOL'
     AND EXISTS (SELECT 1 FROM public.fish_lot_groups g
                  WHERE g.lot_id = l.id AND g.weight_class_id = p_weight_class_id)
   ORDER BY l.id FOR NO KEY UPDATE;
  FOR v_group IN
    SELECT g.id FROM public.fish_lot_groups g
      JOIN public.auction_lots l ON l.id = g.lot_id
     WHERE g.company_id = v_company AND g.weight_class_id = p_weight_class_id
       AND l.status = 'IN_POOL' AND g.received_pcs > 0
     ORDER BY g.id
     FOR UPDATE OF g
  LOOP
    PERFORM public.fn2_apply_species_price(v_group, v_row.id);
  END LOOP;

  SELECT s.name_th INTO v_species FROM public.fish_species s WHERE s.id = v_class.species_id;
  v_body := v_species || ' ' || v_class.name || ' ราคา ' || to_char(v_row.price_per_kg, 'FM999,999,990.00') || ' บาท/กก.';
  PERFORM public.fn_notify_roles(v_company, ARRAY['sales'], 'ราคาขายรอบใหม่', v_body, '/fish/sellable');
  PERFORM public.fn_notify_roles(v_company, ARRAY['executive', 'ho_sales'], 'ราคาขายรอบใหม่', v_body, '/fish/pricing');
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_set_species_price(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_set_species_price(UUID, NUMERIC, TEXT) TO authenticated;

-- ── 4. Booking by species and class, oldest lot first ───────────────────────

-- Internal. Split one delivery plan over lines that hold p_takes pieces each,
-- in order: the earliest dates go to the first line. The plan must not hold
-- more than the takes add up to; lines past its end get an empty plan.
CREATE OR REPLACE FUNCTION public.fn2_split_schedules(p_schedules JSONB, p_takes INTEGER[])
RETURNS JSONB[]
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_out  JSONB[] := '{}';
  v_part JSONB;
  v_room INTEGER;
  v_rows JSONB[];
  v_left INTEGER[];
  v_i    INTEGER := 1;
  v_n    INTEGER;
  v_take INTEGER;
BEGIN
  SELECT array_agg(x ORDER BY x->>'delivery_date', x->>'site_id'),
         array_agg((x->>'pcs')::numeric::int ORDER BY x->>'delivery_date', x->>'site_id')
    INTO v_rows, v_left
    FROM jsonb_array_elements(p_schedules) x;

  FOR v_n IN 1 .. COALESCE(array_length(p_takes, 1), 0) LOOP
    v_part := '[]'::jsonb;
    v_room := p_takes[v_n];
    WHILE v_room > 0 AND v_i <= COALESCE(array_length(v_rows, 1), 0) LOOP
      v_take := LEAST(v_room, v_left[v_i]);
      v_part := v_part || jsonb_build_array(v_rows[v_i] || jsonb_build_object('pcs', v_take));
      v_room := v_room - v_take;
      v_left[v_i] := v_left[v_i] - v_take;
      IF v_left[v_i] = 0 THEN v_i := v_i + 1; END IF;
    END LOOP;
    v_out := v_out || v_part;
  END LOOP;
  RETURN v_out;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_split_schedules(JSONB, INTEGER[]) FROM PUBLIC, anon, authenticated;

-- Internal. The pieces a plan holds; every row a whole number above zero.
CREATE OR REPLACE FUNCTION public.fn2_plan_pcs(p_schedules JSONB)
RETURNS INTEGER
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_s   JSONB;
  v_pcs NUMERIC;
  v_sum INTEGER := 0;
BEGIN
  IF p_schedules IS NULL OR jsonb_typeof(p_schedules) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: an array';
  END IF;
  FOR v_s IN SELECT value FROM jsonb_array_elements(p_schedules) LOOP
    BEGIN
      v_pcs := (v_s->>'pcs')::numeric;
      IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) THEN
        RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
      END IF;
      v_sum := v_sum + v_pcs::int;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'schedules: bad value';
    END;
  END LOOP;
  RETURN v_sum;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_plan_pcs(JSONB) FROM PUBLIC, anon, authenticated;

-- p_lines: [{weight_class_id, pcs, schedules: [{delivery_date, site_id, pcs}]}].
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
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: at least one';
  END IF;
  FOR v_l IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    BEGIN
      v_class := (v_l->>'weight_class_id')::uuid;
      v_pcs   := (v_l->>'pcs')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: bad value';
    END;
    IF v_class IS NULL OR v_class = ANY (v_classes) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines: size missing or repeated';
    END IF;
    IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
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

  RETURN public.fn2_book(p_customer_id, v_out, p_note);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_book_species(UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_book_species(UUID, JSONB, TEXT) TO authenticated;

-- One plan for the lines of a booking that share a species and class. The plan
-- may hold less than their free pieces: the newest lots give the rest back,
-- with a reason (fn2_set_booking_schedules checks and records it).
CREATE OR REPLACE FUNCTION public.fn2_set_booking_plan(
  p_line_ids  UUID[],
  p_schedules JSONB,
  p_reason    TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['sales', 'admin']::app_role[]);
  v_booking UUID;
  v_n       INTEGER;
  v_ids     UUID[];
  v_free    INTEGER[];
  v_total   INTEGER;
  v_plans   JSONB[];
  v_i       INTEGER;
BEGIN
  SELECT count(*), count(DISTINCT (l.booking_id, g.weight_class_id)), min(l.booking_id::text)::uuid
    INTO v_n, v_total, v_booking
    FROM public.fish_booking_lines l
    JOIN public.fish_lot_groups g ON g.id = l.lot_group_id
   WHERE l.id = ANY (p_line_ids) AND l.company_id = v_company;
  IF v_n = 0 OR v_n <> cardinality(p_line_ids) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_total <> 1 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'lines of one booking and size only';
  END IF;
  -- Holds the booking, so the free pieces read below cannot change.
  PERFORM public.fn2_lock_own_booking(v_company, v_booking);

  SELECT array_agg(x.id ORDER BY x.received_at, x.lot_no, x.id),
         array_agg(x.free ORDER BY x.received_at, x.lot_no, x.id),
         SUM(x.free)::INTEGER
    INTO v_ids, v_free, v_total
    FROM (SELECT l.id, a.received_at, a.lot_no,
                 l.pcs - l.released_pcs - public.fn2_booking_line_in_so(l.id) AS free
            FROM public.fish_booking_lines l
            JOIN public.fish_lot_groups g ON g.id = l.lot_group_id
            JOIN public.auction_lots a ON a.id = g.lot_id
           WHERE l.id = ANY (p_line_ids)) x
   WHERE x.free > 0;

  IF public.fn2_plan_pcs(p_schedules) > COALESCE(v_total, 0) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'more than the booking has free';
  END IF;
  IF v_ids IS NULL THEN
    RETURN;
  END IF;
  v_plans := public.fn2_split_schedules(p_schedules, v_free);
  FOR v_i IN 1 .. array_length(v_ids, 1) LOOP
    PERFORM public.fn2_set_booking_schedules(v_ids[v_i], v_plans[v_i], p_reason);
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_set_booking_plan(UUID[], JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_set_booking_plan(UUID[], JSONB, TEXT) TO authenticated;

-- ── 5. No more per-lot prices ───────────────────────────────────────────────

REVOKE EXECUTE ON FUNCTION public.fn2_request_price(UUID, NUMERIC)               FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn2_decide_price(UUID, BOOLEAN, NUMERIC, TEXT) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.fn2_set_group_price(UUID, NUMERIC, TEXT)       FROM authenticated;

-- ── 6. Starting prices ──────────────────────────────────────────────────────
-- Each species and class starts at the newest approved price among its groups
-- in the pool; every group of it then takes that price. Bookings keep theirs.

INSERT INTO public.fish_species_prices (company_id, species_id, weight_class_id, round_no, price_per_kg, note, set_by, set_at)
SELECT DISTINCT ON (g.company_id, g.weight_class_id)
       g.company_id, w.species_id, g.weight_class_id, 1, r.approved_price_per_kg,
       'ราคาเริ่มต้นจากรอบที่อนุมัติล่าสุด', r.decided_by, r.decided_at
  FROM public.fish_price_rounds r
  JOIN public.fish_lot_groups g     ON g.id = r.lot_group_id
  JOIN public.auction_lots l        ON l.id = g.lot_id
  JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
 WHERE r.status = 'APPROVED' AND l.status = 'IN_POOL'
   AND NOT EXISTS (SELECT 1 FROM public.fish_species_prices p
                    WHERE p.company_id = g.company_id AND p.weight_class_id = g.weight_class_id)
 ORDER BY g.company_id, g.weight_class_id, r.decided_at DESC, r.id;

DO $$
DECLARE
  v_r RECORD;
BEGIN
  FOR v_r IN
    SELECT g.id AS group_id, p.id AS price_id, p.price_per_kg, r.id AS round_id, r.approved_price_per_kg AS cur
      FROM public.fish_lot_groups g
      JOIN public.auction_lots l ON l.id = g.lot_id
      JOIN public.fish_species_prices p
        ON p.company_id = g.company_id AND p.weight_class_id = g.weight_class_id AND p.superseded_at IS NULL
      LEFT JOIN public.fish_price_rounds r ON r.lot_group_id = g.id AND r.status = 'APPROVED'
     WHERE l.status = 'IN_POOL' AND g.received_pcs > 0
       AND (r.id IS NULL OR r.species_price_id IS DISTINCT FROM p.id)
     ORDER BY g.id
  LOOP
    IF v_r.cur = v_r.price_per_kg THEN
      UPDATE public.fish_price_rounds SET species_price_id = v_r.price_id WHERE id = v_r.round_id;
    ELSE
      PERFORM public.fn2_apply_species_price(v_r.group_id, v_r.price_id);
    END IF;
  END LOOP;
  -- Requests of the old flow that nobody can decide any more.
  UPDATE public.fish_price_rounds SET status = 'SUPERSEDED' WHERE status = 'PENDING';
END $$;

COMMIT;

-- Rollback:
--   DROP TRIGGER IF EXISTS trg_species_price_on_receipt ON public.auction_lots;
--   DROP FUNCTION IF EXISTS public.fn_trg_species_price_on_receipt();
--   DROP FUNCTION IF EXISTS public.fn2_set_booking_plan(UUID[], JSONB, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_book_species(UUID, JSONB, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_plan_pcs(JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_split_schedules(JSONB, INTEGER[]);
--   DROP FUNCTION IF EXISTS public.fn2_set_species_price(UUID, NUMERIC, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_apply_species_price(UUID, UUID);
--   GRANT EXECUTE ON FUNCTION public.fn2_request_price(UUID, NUMERIC)               TO authenticated;
--   GRANT EXECUTE ON FUNCTION public.fn2_decide_price(UUID, BOOLEAN, NUMERIC, TEXT) TO authenticated;
--   GRANT EXECUTE ON FUNCTION public.fn2_set_group_price(UUID, NUMERIC, TEXT)       TO authenticated;
--   ALTER TABLE public.fish_price_rounds DROP COLUMN IF EXISTS species_price_id;
--   DROP TABLE IF EXISTS public.fish_species_prices;
