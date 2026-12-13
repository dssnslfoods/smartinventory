-- ============================================================================
-- v66 — SmartFishFlow v2, phase R10: lots bought by the piece, cost per piece
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-1.1 to FR2-1.4, BR2-02,
-- FR2-7.3 and appendix B #21. The owner (2026-12-13): fish are auctioned by
-- the piece, each weight class at its own baht per piece; nobody weighs them
-- at the auction or when they arrive — receiving counts pieces; production
-- weighs each piece for the sales order (R6), and the sale is weighed kg ×
-- the round's baht/kg as before. Other lot costs are spread evenly over every
-- piece received.
--
-- 1. auction_lots.purchase_cost, fish_lot_groups.price_per_pcs / cost_per_pcs,
--    fish_price_rounds.cost_per_pcs_snapshot (nullable, v2 only)
-- 2. fn2_apply_lot_groups / fn2_set_lot_cost — groups carry pieces and baht
--    per piece; the lot's cost follows from them
-- 3. fn2_create_lot / fn2_update_lot — new arguments: no total kg, no price
--    per kg, no total pieces (the groups give it); the v57 forms are dropped
-- 4. fn2_receive_lot — pieces per group only; cost per piece per group
-- 5. fn2_issue / fn2_update_weight — the ledger's kg is an estimate, so pieces
--    leave with their share of it and a corrected weight moves no stock
-- 6. trg_price_round_cost — a price round's cost snapshot is its group's cost
--    per piece, and the estimated cost/kg from it
-- 7. rpt2_pool_summary — stock value at cost per piece (columns change)
-- 8. rpt2_margin — cost = issued pieces × the group's cost per piece
--
-- The v1 columns a v2 lot still has to fill (auction_lots.auctioned_qty_kg,
-- received_qty_kg, cost_per_kg, pool_ledger.qty_kg, all NOT NULL / > 0 by
-- v27) get an estimate: pieces × the middle of the class's weight range. A v2
-- lot stores unit_price = 0 and other_cost = purchase + other costs, so v27's
-- generated total_cost stays the lot's true cost; the other costs alone are
-- other_cost − purchase_cost. No v1 table or function changes (CLAUDE.md).
--
-- Re-run v66 after any re-run of v57, v58, v61, v63 or v64: it replaces
-- functions they define. Idempotent.
-- ============================================================================

BEGIN;

-- ── 1. Columns ──────────────────────────────────────────────────────────────

ALTER TABLE public.auction_lots ADD COLUMN IF NOT EXISTS purchase_cost NUMERIC(14,2);
ALTER TABLE public.auction_lots DROP CONSTRAINT IF EXISTS auction_lots_purchase_cost_check;
ALTER TABLE public.auction_lots ADD CONSTRAINT auction_lots_purchase_cost_check
  CHECK (purchase_cost IS NULL OR (purchase_cost >= 0 AND total_pcs IS NOT NULL));

ALTER TABLE public.fish_lot_groups ADD COLUMN IF NOT EXISTS price_per_pcs NUMERIC(12,2);
ALTER TABLE public.fish_lot_groups ADD COLUMN IF NOT EXISTS cost_per_pcs  NUMERIC(12,4);
ALTER TABLE public.fish_lot_groups DROP CONSTRAINT IF EXISTS fish_lot_groups_price_per_pcs_check;
ALTER TABLE public.fish_lot_groups ADD CONSTRAINT fish_lot_groups_price_per_pcs_check
  CHECK ((price_per_pcs IS NULL OR price_per_pcs >= 0) AND (cost_per_pcs IS NULL OR cost_per_pcs >= 0));

ALTER TABLE public.fish_price_rounds ADD COLUMN IF NOT EXISTS cost_per_pcs_snapshot NUMERIC(12,4);

-- Internal: the middle of a weight class's range, the kg a piece is taken to
-- weigh until production weighs it.
CREATE OR REPLACE FUNCTION public.fn2_class_mid_kg(p_class_id UUID)
RETURNS NUMERIC
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT round((w.min_kg + w.max_kg) / 2, 3) FROM public.fish_weight_classes w WHERE w.id = p_class_id;
$$;
REVOKE ALL ON FUNCTION public.fn2_class_mid_kg(UUID) FROM PUBLIC, anon, authenticated;

-- ── 2. Groups and the lot's cost ────────────────────────────────────────────

-- Internal: replace the groups of a locked AUCTIONED lot (FR2-1.2).
-- p_groups: [{weight_class_id, pcs, price_per_pcs}]. Every class belongs to
-- the lot's species and company, appears once, and is active (or already on
-- the lot); pieces are whole and > 0, the price ≥ 0; the pieces add up to the
-- lot's total.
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
      v_price := (v_g->>'price_per_pcs')::numeric;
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
  INSERT INTO public.fish_lot_groups (company_id, lot_id, weight_class_id, auctioned_pcs, auctioned_kg, price_per_pcs)
  SELECT p_lot.company_id, p_lot.id, c.id, ((x->>'pcs')::numeric)::int,
         ((x->>'pcs')::numeric) * public.fn2_class_mid_kg(c.id),
         round((x->>'price_per_pcs')::numeric, 2)
    FROM jsonb_array_elements(p_groups) x
    JOIN public.fish_weight_classes c ON c.id = (x->>'weight_class_id')::uuid
  ON CONFLICT (lot_id, weight_class_id)
  DO UPDATE SET auctioned_pcs = EXCLUDED.auctioned_pcs, auctioned_kg = EXCLUDED.auctioned_kg,
                price_per_pcs = EXCLUDED.price_per_pcs;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_apply_lot_groups(public.auction_lots, JSONB) FROM PUBLIC, anon, authenticated;

-- Internal: the lot's cost from its groups (FR2-1.3): purchase = Σ pieces ×
-- baht/piece; total_cost = purchase + other costs, through other_cost.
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
  SELECT COALESCE(SUM(g.auctioned_pcs * g.price_per_pcs), 0), COALESCE(SUM(g.auctioned_kg), 0)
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

-- Internal: the whole pieces in a groups argument, or E_QTY_INVALID.
CREATE OR REPLACE FUNCTION public.fn2_groups_pcs(p_groups JSONB)
RETURNS INTEGER
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sum NUMERIC;
BEGIN
  IF p_groups IS NULL OR jsonb_typeof(p_groups) <> 'array' OR jsonb_array_length(p_groups) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: at least one';
  END IF;
  BEGIN
    SELECT SUM((x->>'pcs')::numeric) INTO v_sum FROM jsonb_array_elements(p_groups) x;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: bad value';
  END;
  IF v_sum IS NULL OR v_sum <= 0 OR v_sum <> trunc(v_sum) OR v_sum > 2147483647 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  RETURN v_sum::INTEGER;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_groups_pcs(JSONB) FROM PUBLIC, anon, authenticated;

-- ── 3. Create and edit ──────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.fn2_create_lot(DATE, UUID, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.fn2_update_lot(UUID, DATE, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB);

-- FR2-1.1 + FR2-1.2. purchase, admin. The groups are required: they carry
-- the pieces and the price.
CREATE OR REPLACE FUNCTION public.fn2_create_lot(
  p_auction_date DATE,
  p_species_id   UUID,
  p_source_name  TEXT,
  p_other_cost   NUMERIC,
  p_note         TEXT,
  p_groups       JSONB
)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots;
  v_pcs     INTEGER;
BEGIN
  IF p_auction_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_DATE';
  END IF;
  IF COALESCE(p_other_cost, 0) < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fish_species s
                  WHERE s.id = p_species_id AND s.company_id = v_company AND s.is_active) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'species';
  END IF;
  v_pcs := public.fn2_groups_pcs(p_groups);

  -- auctioned_qty_kg and the cost columns are set from the groups just below.
  INSERT INTO public.auction_lots (
    company_id, lot_no, auction_date, species_id, source_name, total_pcs,
    auctioned_qty_kg, unit_price, other_cost, note, created_by
  ) VALUES (
    v_company, public.fn_next_doc_no('LOT'), p_auction_date, p_species_id,
    NULLIF(btrim(p_source_name), ''), v_pcs, 1, 0, 0,
    NULLIF(btrim(p_note), ''), auth.uid()
  )
  RETURNING * INTO v_lot;

  PERFORM public.fn2_apply_lot_groups(v_lot, p_groups);
  RETURN public.fn2_set_lot_cost(v_lot.id, COALESCE(p_other_cost, 0));
END;
$$;

-- Edit while AUCTIONED: header and groups together.
CREATE OR REPLACE FUNCTION public.fn2_update_lot(
  p_lot_id       UUID,
  p_auction_date DATE,
  p_source_name  TEXT,
  p_other_cost   NUMERIC,
  p_note         TEXT,
  p_groups       JSONB
)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
  v_pcs     INTEGER;
BEGIN
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_auction_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_DATE';
  END IF;
  IF COALESCE(p_other_cost, 0) < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  v_pcs := public.fn2_groups_pcs(p_groups);

  UPDATE public.auction_lots SET
    auction_date = p_auction_date,
    source_name  = NULLIF(btrim(p_source_name), ''),
    total_pcs    = v_pcs,
    note         = NULLIF(btrim(p_note), '')
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  PERFORM public.fn2_apply_lot_groups(v_lot, p_groups);
  RETURN public.fn2_set_lot_cost(p_lot_id, COALESCE(p_other_cost, 0));
END;
$$;

-- FR2-1.2 on its own: the lot's other costs stay as they were.
CREATE OR REPLACE FUNCTION public.fn2_set_lot_groups(p_lot_id UUID, p_groups JSONB)
RETURNS SETOF public.fish_lot_groups
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
  v_other   NUMERIC := v_lot.other_cost - COALESCE(v_lot.purchase_cost, 0);
BEGIN
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  UPDATE public.auction_lots SET total_pcs = public.fn2_groups_pcs(p_groups)
   WHERE id = p_lot_id RETURNING * INTO v_lot;
  PERFORM public.fn2_apply_lot_groups(v_lot, p_groups);
  PERFORM public.fn2_set_lot_cost(p_lot_id, GREATEST(v_other, 0));
  RETURN QUERY SELECT * FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id ORDER BY g.created_at;
END;
$$;

-- ── 4. Receive (FR2-1.3, FR2-1.4, BR2-02) ───────────────────────────────────
-- p_groups: [{lot_group_id, pcs}], one entry per group of the lot; any kg is
-- ignored. A group may arrive empty; the lot as a whole may not. Cost per
-- piece of a group that arrived = its purchase ÷ its pieces received + an
-- even share of (other costs + the purchase of groups that arrived empty)
-- over every piece received, so Σ received × cost per piece = total_cost.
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
  v_seen      UUID[] := '{}';
  v_total_pcs NUMERIC := 0;
  v_groups    INTEGER;
  v_spread    NUMERIC;
  v_est_kg    NUMERIC;
BEGIN
  IF v_lot.status = 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF v_lot.purchase_cost IS NULL
     OR EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id AND g.price_per_pcs IS NULL) THEN
    -- A lot saved before v66 has no price per piece: edit it first.
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'price per piece missing';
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
    v_total_pcs := v_total_pcs + v_pcs;
  END LOOP;
  IF v_total_pcs <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'nothing received';
  END IF;

  UPDATE public.fish_lot_groups g SET
    received_pcs = ((x->>'pcs')::numeric)::int,
    received_kg  = ((x->>'pcs')::numeric) * public.fn2_class_mid_kg(g.weight_class_id)
  FROM jsonb_array_elements(p_groups) x
  WHERE g.id = (x->>'lot_group_id')::uuid;

  SELECT ((v_lot.other_cost - v_lot.purchase_cost)
          + COALESCE(SUM(g.auctioned_pcs * g.price_per_pcs) FILTER (WHERE g.received_pcs = 0), 0))
         / v_total_pcs,
         SUM(g.received_kg)
    INTO v_spread, v_est_kg
    FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id;

  UPDATE public.fish_lot_groups g SET
    cost_per_pcs = CASE WHEN g.received_pcs > 0
                        THEN round(g.auctioned_pcs * g.price_per_pcs / g.received_pcs + v_spread, 4) END
  WHERE g.lot_id = p_lot_id;

  UPDATE public.auction_lots SET
    status          = 'IN_POOL',
    received_qty_kg = v_est_kg,
    received_at     = NOW(),
    cost_per_kg     = round(total_cost / v_est_kg, 4)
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

REVOKE ALL ON FUNCTION public.fn2_create_lot(DATE, UUID, TEXT, NUMERIC, TEXT, JSONB)       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_update_lot(UUID, DATE, TEXT, NUMERIC, TEXT, JSONB)       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_set_lot_groups(UUID, JSONB)                              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_receive_lot(UUID, JSONB)                                 FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_create_lot(DATE, UUID, TEXT, NUMERIC, TEXT, JSONB)    TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_update_lot(UUID, DATE, TEXT, NUMERIC, TEXT, JSONB)    TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_set_lot_groups(UUID, JSONB)                           TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_receive_lot(UUID, JSONB)                              TO authenticated;

-- ── 5. Issue and weight correction ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_issue(p_po_id UUID)
RETURNS public.fish_production_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_po      public.fish_production_orders := public.fn2_lock_po(v_company, p_po_id);
  v_n       INTEGER;
  v_kg      NUMERIC(12,3);
  v_group   UUID;
  v_lot     UUID;
  v_left_pcs BIGINT;
  v_left_kg  NUMERIC;
BEGIN
  IF v_po.status NOT IN ('PLANNED', 'IN_PROGRESS') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  SELECT count(*), COALESCE(SUM(weight_kg), 0) INTO v_n, v_kg
    FROM public.fish_piece_weights WHERE po_id = p_po_id AND issued_at IS NULL;
  IF v_n = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_WEIGHED';
  END IF;

  SELECT bl.lot_group_id, g.lot_id INTO v_group, v_lot
    FROM public.fish_so_lines sl
    JOIN public.fish_booking_lines bl ON bl.id = sl.booking_line_id
    JOIN public.fish_lot_groups g     ON g.id = bl.lot_group_id
   WHERE sl.id = v_po.so_line_id;
  -- v66: the ledger's kg is the receipt's estimate, so the pieces leave with
  -- their share of what the group still holds (all of it with the last piece),
  -- never the weighed kg, which lives in fish_piece_weights.
  -- Lock the lot first (the ledger trigger would lock it next anyway, after
  -- the order): two issues of one group then read the group in turn.
  PERFORM 1 FROM public.auction_lots WHERE id = v_lot FOR UPDATE;
  SELECT COALESCE(SUM(pl.qty_pcs), 0), COALESCE(SUM(pl.qty_kg), 0) INTO v_left_pcs, v_left_kg
    FROM public.pool_ledger pl WHERE pl.lot_group_id = v_group;
  IF v_left_pcs < v_n OR v_left_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
  END IF;
  v_kg := CASE WHEN v_left_pcs = v_n THEN v_left_kg
               ELSE GREATEST(0.001, LEAST(v_left_kg, round(v_left_kg * v_n / v_left_pcs, 3))) END;
  INSERT INTO public.pool_ledger (company_id, lot_id, lot_group_id, movement, qty_pcs, qty_kg,
                                  ref_type, ref_id, note, created_by)
  VALUES (v_company, v_lot, v_group, 'CONSUME', -v_n, -v_kg, 'fish_production_order', p_po_id,
          v_po.po_no, auth.uid());
  UPDATE public.fish_piece_weights SET issued_at = NOW() WHERE po_id = p_po_id AND issued_at IS NULL;

  UPDATE public.fish_production_orders
     SET status = 'IN_PROGRESS', started_at = COALESCE(started_at, NOW())
   WHERE id = p_po_id
  RETURNING * INTO v_po;
  PERFORM set_config('fish.v2_rpc', 'on', true);
  UPDATE public.sales_orders SET status = 'IN_PRODUCTION'
   WHERE id = v_po.so_id AND status = 'CONFIRMED';
  RETURN v_po;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn2_update_weight(p_weight_id UUID, p_kg NUMERIC)
RETURNS public.fish_piece_weights
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_po_id   UUID;
  v_po      public.fish_production_orders;
  v_w       public.fish_piece_weights;
BEGIN
  SELECT po_id INTO v_po_id FROM public.fish_piece_weights WHERE id = p_weight_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  v_po := public.fn2_lock_po(v_company, v_po_id);
  IF v_po.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM public.fn2_check_kg(p_kg);
  SELECT * INTO v_w FROM public.fish_piece_weights WHERE id = p_weight_id FOR UPDATE;
  IF v_w.issued_at IS NOT NULL AND public.app_current_role() <> 'admin' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN', DETAIL = 'issued: admin only';
  END IF;
  IF v_w.weight_kg = p_kg THEN
    RETURN v_w;
  END IF;

  -- v66: the pool's kg is an estimate, so a corrected weight moves no stock.
  UPDATE public.fish_piece_weights SET weight_kg = p_kg WHERE id = p_weight_id RETURNING * INTO v_w;
  PERFORM public.fn2_refresh_so_amount(v_po.so_id);
  RETURN v_w;
END;
$$;


-- ── 6. Price round cost snapshot ────────────────────────────────────────────
-- v58's RPCs write the lot's cost/kg; this puts the group's own cost there:
-- its cost per piece, and that ÷ the middle of its class's range as the
-- estimated cost/kg the approver compares a price/kg with.
CREATE OR REPLACE FUNCTION public.fn_trg_price_round_cost()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cost NUMERIC;
  v_mid  NUMERIC;
BEGIN
  SELECT g.cost_per_pcs, public.fn2_class_mid_kg(g.weight_class_id) INTO v_cost, v_mid
    FROM public.fish_lot_groups g WHERE g.id = NEW.lot_group_id;
  IF v_cost IS NOT NULL THEN
    NEW.cost_per_pcs_snapshot := v_cost;
    NEW.cost_per_kg_snapshot  := round(v_cost / NULLIF(v_mid, 0), 4);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_price_round_cost() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_price_round_cost ON public.fish_price_rounds;
CREATE TRIGGER trg_price_round_cost
  BEFORE INSERT ON public.fish_price_rounds
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_price_round_cost();

-- ── 7. FR2-7.1 rpt2_pool_summary at cost per piece ──────────────────────────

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
  age_days      INTEGER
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
         round(b.on_hand_pcs * g.cost_per_pcs, 2),
         b.received_at,
         GREATEST(0, (now() AT TIME ZONE 'Asia/Bangkok')::DATE
                     - (b.received_at AT TIME ZONE 'Asia/Bangkok')::DATE)::INTEGER
    FROM public.fn2_pool_balance_rows() b
    JOIN public.fish_lot_groups g ON g.id = b.lot_group_id
   WHERE b.company_id = v_company AND b.on_hand_pcs <> 0;
END;
$$;
REVOKE ALL ON FUNCTION public.rpt2_pool_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpt2_pool_summary() TO authenticated;

-- ── 8. FR2-7.3 rpt2_margin: cost = issued pieces × cost per piece ───────────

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
           round(i.n * COALESCE(g.cost_per_pcs, 0), 2)      AS cost,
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

-- ── Rollback (run by hand; only while no lot was saved by v66) ───────────────
-- Re-run v57, v61, v63 and v64 (in that order), then:
-- BEGIN;
-- DROP TRIGGER IF EXISTS trg_price_round_cost ON public.fish_price_rounds;
-- DROP FUNCTION IF EXISTS public.fn_trg_price_round_cost();
-- DROP FUNCTION IF EXISTS public.fn2_create_lot(DATE, UUID, TEXT, NUMERIC, TEXT, JSONB);
-- DROP FUNCTION IF EXISTS public.fn2_update_lot(UUID, DATE, TEXT, NUMERIC, TEXT, JSONB);
-- DROP FUNCTION IF EXISTS public.fn2_set_lot_cost(UUID, NUMERIC);
-- DROP FUNCTION IF EXISTS public.fn2_groups_pcs(JSONB);
-- DROP FUNCTION IF EXISTS public.fn2_class_mid_kg(UUID);
-- ALTER TABLE public.fish_price_rounds DROP COLUMN IF EXISTS cost_per_pcs_snapshot;
-- ALTER TABLE public.fish_lot_groups DROP COLUMN IF EXISTS cost_per_pcs, DROP COLUMN IF EXISTS price_per_pcs;
-- ALTER TABLE public.auction_lots DROP COLUMN IF EXISTS purchase_cost;
-- COMMIT;
