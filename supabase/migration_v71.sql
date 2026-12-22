-- ============================================================================
-- v71 — SmartFishFlow v2, phase R15: lots bought by the kg, weighed at receipt
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-1.1 to FR2-1.4, BR2-02,
-- FR2-7.3 and appendix B #26. The owner (2026-12-22) replaced the 13 December
-- rule of v66 (#21): the auction is priced in baht per KG, each weight group
-- at its own price; each group is weighed when the lot arrives; cost is per
-- kg, and the cost of a sale is the kg production weighed × cost per kg.
--
-- 1. fish_lot_groups.price_per_kg / cost_per_kg (nullable, v2 only)
-- 2. fn2_apply_lot_groups / fn2_set_lot_cost — groups carry pieces and baht
--    per kg; until receipt the kg (and so the purchase) is an estimate from
--    the middle of the class's range
-- 3. fn2_receive_lot — pieces AND weighed kg per group; the purchase becomes
--    Σ weighed kg × price; the other costs are spread evenly over every kg
-- 4. fn2_adjust_pool — a given-back piece carries the group's received
--    average kg
-- 5. trg_price_round_cost, rpt2_pool_summary (+ cost_per_kg), rpt2_margin
--
-- A group received under v66 keeps price_per_pcs / cost_per_pcs and is costed
-- per piece as before. A v66 lot not yet received must be edited to give its
-- prices per kg before it can be received. No v1 table or function changes;
-- the create, edit and set-groups RPCs of v66 are unchanged (they call the two
-- helpers). Run v70 first. Re-run v71 after any re-run of v57, v58, v61, v63,
-- v64, v66 or v67. Idempotent.
-- ============================================================================

BEGIN;

ALTER TABLE public.fish_lot_groups ADD COLUMN IF NOT EXISTS price_per_kg NUMERIC(12,2);
ALTER TABLE public.fish_lot_groups ADD COLUMN IF NOT EXISTS cost_per_kg  NUMERIC(12,4);
ALTER TABLE public.fish_lot_groups DROP CONSTRAINT IF EXISTS fish_lot_groups_price_per_kg_check;
ALTER TABLE public.fish_lot_groups ADD CONSTRAINT fish_lot_groups_price_per_kg_check
  CHECK ((price_per_kg IS NULL OR price_per_kg >= 0) AND (cost_per_kg IS NULL OR cost_per_kg >= 0));

-- ── Groups and the lot's cost ──

CREATE OR REPLACE FUNCTION public.fn2_apply_lot_groups(p_lot public.auction_lots, p_groups JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g     JSONB;
  v_class UUID;
  v_pcs   NUMERIC;
  v_price NUMERIC;
  v_sum   NUMERIC := 0;
  v_seen  UUID[] := '{}';
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF p_groups IS NULL OR jsonb_typeof(p_groups) <> 'array' OR jsonb_array_length(p_groups) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: at least one';
  END IF;

  FOR v_g IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    BEGIN
      v_class := (v_g->>'weight_class_id')::uuid;
      v_pcs   := (v_g->>'pcs')::numeric;
      v_price := (v_g->>'price_per_kg')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: bad value';
    END;
    IF v_class IS NULL OR v_class = ANY (v_seen) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: weight class missing or repeated';
    END IF;
    v_seen := v_seen || v_class;
    IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) OR v_price IS NULL OR v_price < 0 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.fish_weight_classes w
       WHERE w.id = v_class AND w.company_id = p_lot.company_id AND w.species_id = p_lot.species_id
         AND (w.is_active OR EXISTS (SELECT 1 FROM public.fish_lot_groups g
                                      WHERE g.lot_id = p_lot.id AND g.weight_class_id = w.id))
    ) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'weight class';
    END IF;
    v_sum := v_sum + v_pcs;
  END LOOP;

  IF v_sum <> p_lot.total_pcs THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'group pieces must add up to the lot';
  END IF;

  DELETE FROM public.fish_lot_groups g
   WHERE g.lot_id = p_lot.id AND NOT (g.weight_class_id = ANY (v_seen));
  INSERT INTO public.fish_lot_groups (company_id, lot_id, weight_class_id, auctioned_pcs, auctioned_kg, price_per_kg)
  SELECT p_lot.company_id, p_lot.id, c.id, ((x->>'pcs')::numeric)::int,
         ((x->>'pcs')::numeric) * public.fn2_class_mid_kg(c.id),
         round((x->>'price_per_kg')::numeric, 2)
    FROM jsonb_array_elements(p_groups) x
    JOIN public.fish_weight_classes c ON c.id = (x->>'weight_class_id')::uuid
  ON CONFLICT (lot_id, weight_class_id)
  DO UPDATE SET auctioned_pcs = EXCLUDED.auctioned_pcs, auctioned_kg = EXCLUDED.auctioned_kg,
                price_per_kg = EXCLUDED.price_per_kg,
                price_per_pcs = NULL, cost_per_pcs = NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_apply_lot_groups(public.auction_lots, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn2_set_lot_cost(p_lot_id UUID, p_other_cost NUMERIC)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_purchase NUMERIC;
  v_kg       NUMERIC;
  v_lot      public.auction_lots;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT COALESCE(SUM(g.auctioned_kg * g.price_per_kg), 0), COALESCE(SUM(g.auctioned_kg), 0)
    INTO v_purchase, v_kg
    FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id;
  UPDATE public.auction_lots SET
    purchase_cost    = round(v_purchase, 2),
    unit_price       = 0,
    other_cost       = round(v_purchase, 2) + COALESCE(p_other_cost, 0),
    auctioned_qty_kg = GREATEST(v_kg, 0.001)
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;
  RETURN v_lot;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_set_lot_cost(UUID, NUMERIC) FROM PUBLIC, anon, authenticated;

-- ── Receive: pieces and weighed kg per group. p_groups: [{lot_group_id, pcs, kg}] ──

CREATE OR REPLACE FUNCTION public.fn2_receive_lot(p_lot_id UUID, p_groups JSONB)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company   UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot       public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
  v_g         JSONB;
  v_id        UUID;
  v_pcs       NUMERIC;
  v_kg        NUMERIC;
  v_seen      UUID[] := '{}';
  v_total_pcs NUMERIC := 0;
  v_total_kg  NUMERIC := 0;
  v_groups    INTEGER;
  v_other     NUMERIC;
  v_purchase  NUMERIC;
  v_spread    NUMERIC;
BEGIN
  IF v_lot.status = 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF v_lot.purchase_cost IS NULL
     OR EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id AND g.price_per_kg IS NULL) THEN
    -- A lot saved before v71 has no price per kg: edit it first.
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'price per kg missing';
  END IF;
  SELECT count(*) INTO v_groups FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id;
  IF v_groups = 0 OR p_groups IS NULL OR jsonb_typeof(p_groups) <> 'array'
     OR jsonb_array_length(p_groups) <> v_groups THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'one entry per group of the lot';
  END IF;

  FOR v_g IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    BEGIN
      v_id  := (v_g->>'lot_group_id')::uuid;
      v_pcs := (v_g->>'pcs')::numeric;
      v_kg  := round(COALESCE((v_g->>'kg')::numeric, 0), 3);
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: bad value';
    END;
    IF v_id IS NULL OR v_id = ANY (v_seen)
       OR NOT EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.id = v_id AND g.lot_id = p_lot_id) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: unknown or repeated group';
    END IF;
    v_seen := v_seen || v_id;
    IF v_pcs IS NULL OR v_pcs < 0 OR v_pcs <> trunc(v_pcs) OR v_pcs > 2147483647 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    -- Pieces and weighed kg together, or neither.
    IF v_kg < 0 OR v_kg > 1000000 OR (v_pcs = 0) <> (v_kg = 0) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'kg';
    END IF;
    v_total_pcs := v_total_pcs + v_pcs;
    v_total_kg  := v_total_kg + v_kg;
  END LOOP;
  IF v_total_pcs <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'nothing received';
  END IF;

  -- The other costs, taken out before the estimate is replaced by the
  -- purchase actually weighed.
  v_other := GREATEST(v_lot.other_cost - v_lot.purchase_cost, 0);

  UPDATE public.fish_lot_groups g SET
    received_pcs = ((x->>'pcs')::numeric)::int,
    received_kg  = round(COALESCE((x->>'kg')::numeric, 0), 3)
  FROM jsonb_array_elements(p_groups) x
  WHERE g.id = (x->>'lot_group_id')::uuid;

  SELECT round(COALESCE(SUM(g.received_kg * g.price_per_kg), 0), 2) INTO v_purchase
    FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id;
  v_spread := v_other / v_total_kg;

  UPDATE public.fish_lot_groups g SET
    cost_per_kg = CASE WHEN g.received_kg > 0 THEN round(g.price_per_kg + v_spread, 4) END
  WHERE g.lot_id = p_lot_id;

  -- unit_price is 0 on a v2 lot, so total_cost = other_cost.
  UPDATE public.auction_lots SET
    status          = 'IN_POOL',
    received_qty_kg = v_total_kg,
    received_at     = NOW(),
    purchase_cost   = v_purchase,
    other_cost      = v_purchase + v_other,
    cost_per_kg     = round((v_purchase + v_other) / v_total_kg, 4)
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  INSERT INTO public.pool_ledger (company_id, lot_id, lot_group_id, movement, qty_kg, qty_pcs, ref_type, ref_id, created_by)
  SELECT v_company, p_lot_id, g.id, 'RECEIVE', g.received_kg, g.received_pcs, 'fish_lot_groups', g.id, auth.uid()
    FROM public.fish_lot_groups g
   WHERE g.lot_id = p_lot_id AND g.received_pcs > 0
   ORDER BY g.id;

  RETURN v_lot;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_receive_lot(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_receive_lot(UUID, JSONB) TO authenticated;

-- ── Pool adjustment (v67) ──

CREATE OR REPLACE FUNCTION public.fn2_adjust_pool(p_lot_group_id UUID, p_pcs INTEGER, p_reason TEXT)
RETURNS public.pool_ledger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company  UUID := public.fn2_require_v2(ARRAY['admin']::app_role[]);
  v_lot_id   UUID;
  v_class    UUID;
  v_lot      public.auction_lots;
  v_pcs      BIGINT;
  v_kg       NUMERIC;
  v_adjusted BIGINT;
  v_qty_kg   NUMERIC(12,3);
  v_piece    NUMERIC;
  v_row      public.pool_ledger;
BEGIN
  SELECT g.lot_id, g.weight_class_id INTO v_lot_id, v_class
    FROM public.fish_lot_groups g
   WHERE g.id = p_lot_group_id AND g.company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  -- Lock the lot first, as fn2_issue does (the ledger trigger locks it too),
  -- then the group row, which fn2_book locks before it counts what is free:
  -- an adjustment, an issue and a booking of one group run in turn, so a
  -- write-off can never take a piece a booking is taking at the same moment.
  v_lot := public.fn2_lock_lot(v_company, v_lot_id);
  PERFORM 1 FROM public.fish_lot_groups WHERE id = p_lot_group_id FOR UPDATE;
  IF v_lot.status <> 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_pcs IS NULL OR p_pcs = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  SELECT COALESCE(SUM(pl.qty_pcs), 0), COALESCE(SUM(pl.qty_kg), 0),
         COALESCE(SUM(pl.qty_pcs) FILTER (WHERE pl.movement = 'ADJUST'), 0)
    INTO v_pcs, v_kg, v_adjusted
    FROM public.pool_ledger pl WHERE pl.lot_group_id = p_lot_group_id;

  IF p_pcs < 0 THEN
    IF v_pcs - public.fn2_group_held(p_lot_group_id) < -p_pcs THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
    END IF;
    v_qty_kg := -(CASE WHEN v_pcs = -p_pcs THEN v_kg
                       ELSE GREATEST(0.001, LEAST(v_kg, round(v_kg * -p_pcs / v_pcs, 3))) END);
  ELSE
    IF v_adjusted + p_pcs > 0 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'only pieces taken out by an adjustment come back';
    END IF;
    -- v71: a lot bought by the kg gives a piece back at the average kg it
    -- was received at; older lots at the middle of the class.
    SELECT CASE WHEN g.cost_per_kg IS NOT NULL THEN g.received_kg / g.received_pcs END INTO v_piece
      FROM public.fish_lot_groups g WHERE g.id = p_lot_group_id;
    v_qty_kg := GREATEST(0.001, round(p_pcs * COALESCE(v_piece, public.fn2_class_mid_kg(v_class)), 3));
  END IF;

  INSERT INTO public.pool_ledger (company_id, lot_id, lot_group_id, movement, qty_pcs, qty_kg,
                                  ref_type, ref_id, note, created_by)
  VALUES (v_company, v_lot_id, p_lot_group_id, 'ADJUST', p_pcs, v_qty_kg,
          'fish_lot_groups', p_lot_group_id, btrim(p_reason), auth.uid())
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_adjust_pool(UUID, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_adjust_pool(UUID, INTEGER, TEXT) TO authenticated;

-- ── Price round cost snapshot ──

CREATE OR REPLACE FUNCTION public.fn_trg_price_round_cost()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_kg  NUMERIC;
  v_pcs NUMERIC;
  v_mid NUMERIC;
BEGIN
  SELECT g.cost_per_kg, g.cost_per_pcs, public.fn2_class_mid_kg(g.weight_class_id)
    INTO v_kg, v_pcs, v_mid
    FROM public.fish_lot_groups g WHERE g.id = NEW.lot_group_id;
  IF v_kg IS NOT NULL THEN
    NEW.cost_per_pcs_snapshot := NULL;
    NEW.cost_per_kg_snapshot  := v_kg;
  ELSIF v_pcs IS NOT NULL THEN
    NEW.cost_per_pcs_snapshot := v_pcs;
    NEW.cost_per_kg_snapshot  := round(v_pcs / NULLIF(v_mid, 0), 4);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_price_round_cost() FROM PUBLIC, anon, authenticated;

-- ── Dashboard ──

DROP FUNCTION IF EXISTS public.rpt2_pool_summary();
CREATE FUNCTION public.rpt2_pool_summary()
RETURNS TABLE (
  lot_group_id  UUID,
  lot_id        UUID,
  lot_no        TEXT,
  species_id    UUID,
  species       TEXT,
  weight_class  TEXT,
  class_sort    INTEGER,
  min_kg        NUMERIC,
  max_kg        NUMERIC,
  on_hand_pcs   INTEGER,
  held_pcs      INTEGER,
  available_pcs INTEGER,
  cost_per_pcs  NUMERIC,
  stock_value   NUMERIC,
  received_at   TIMESTAMPTZ,
  age_days      INTEGER,
  cost_per_kg   NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT b.lot_group_id, b.lot_id, b.lot_no, b.species_id, b.species, b.weight_class, b.class_sort,
         b.min_kg::NUMERIC, b.max_kg::NUMERIC,
         b.on_hand_pcs, b.held_pcs, b.available_pcs,
         g.cost_per_pcs::NUMERIC,
         CASE WHEN g.cost_per_kg IS NOT NULL THEN round(b.on_hand_kg * g.cost_per_kg, 2)
              ELSE round(b.on_hand_pcs * g.cost_per_pcs, 2) END,
         b.received_at,
         GREATEST(0, (now() AT TIME ZONE 'Asia/Bangkok')::DATE
                     - (b.received_at AT TIME ZONE 'Asia/Bangkok')::DATE)::INTEGER,
         g.cost_per_kg::NUMERIC
    FROM public.fn2_pool_balance_rows() b
    JOIN public.fish_lot_groups g ON g.id = b.lot_group_id
   WHERE b.company_id = v_company AND b.on_hand_pcs <> 0;
END;
$$;
REVOKE ALL ON FUNCTION public.rpt2_pool_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpt2_pool_summary() TO authenticated;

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
           CASE WHEN g.cost_per_kg IS NOT NULL THEN round(i.kg * g.cost_per_kg, 2)
                ELSE round(i.n * COALESCE(g.cost_per_pcs, 0), 2) END AS cost,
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

-- ── Rollback (run by hand; only while no lot was saved or received by v71) ──
-- Re-run v66 (it drops and recreates rpt2_pool_summary) and then v67, then:
-- ALTER TABLE public.fish_lot_groups DROP COLUMN IF EXISTS cost_per_kg, DROP COLUMN IF EXISTS price_per_kg;
