-- ============================================================================
-- v57 — SmartFishFlow v2, phase R2: lots by weight class, pieces in the pool
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-1.1 to FR2-1.5, BR2-01,
-- BR2-02. A v2 lot records how many pieces were auctioned and splits them
-- into groups by weight class (fish_weight_classes, v56). Receiving books
-- pieces and kg per group into pool_ledger; the pool is counted in pieces per
-- group as well as kg.
--
-- 1. auction_lots.total_pcs — set on v2 lots only; it is what marks a lot v2
-- 2. fish_lot_groups (D1) — one row per weight class in a lot
-- 3. pool_ledger.lot_group_id / qty_pcs — set on v2 rows only, both or neither
-- 4. trg_pool_ledger_v2 — a v2 lot moves only through its groups, and a
--    group's pieces never go below zero
-- 5. fn2_require_v2 (internal) — role check plus fish_flow_version = v2
-- 6. fn2_create_lot / fn2_update_lot / fn2_set_lot_groups / fn2_receive_lot /
--    fn2_cancel_lot
-- 7. v2_pool_balance — pieces and kg per group, no cost
--
-- Depends on v13, v27, v56. Idempotent. Additive: one new table, nullable
-- columns on auction_lots and pool_ledger, one new trigger on pool_ledger that
-- only acts on v2 rows; no v1 function changed. v1 RPCs stay as they are; a
-- v1 RPC that tries to move stock of a v2 lot is refused by the trigger.
-- ============================================================================

BEGIN;

-- ── 1. Pieces on the lot ─────────────────────────────────────────────────────

ALTER TABLE public.auction_lots ADD COLUMN IF NOT EXISTS total_pcs INTEGER;
ALTER TABLE public.auction_lots DROP CONSTRAINT IF EXISTS auction_lots_total_pcs_check;
ALTER TABLE public.auction_lots ADD CONSTRAINT auction_lots_total_pcs_check
  CHECK (total_pcs IS NULL OR total_pcs > 0);

-- ── 2. Groups (FR2-1.2) ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_lot_groups (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL DEFAULT public.get_my_company_id()
                    REFERENCES public.companies(id) ON DELETE CASCADE,
  lot_id          UUID NOT NULL REFERENCES public.auction_lots(id) ON DELETE RESTRICT,
  -- RESTRICT: a weight class used in a lot can be deactivated, never deleted.
  weight_class_id UUID NOT NULL REFERENCES public.fish_weight_classes(id) ON DELETE RESTRICT,
  auctioned_pcs   INTEGER NOT NULL CHECK (auctioned_pcs > 0),
  auctioned_kg    NUMERIC(12,3) NOT NULL CHECK (auctioned_kg > 0),
  received_pcs    INTEGER CHECK (received_pcs >= 0),
  received_kg     NUMERIC(12,3) CHECK (received_kg >= 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lot_id, weight_class_id),
  -- Received both or neither; no pieces means no kg.
  CONSTRAINT fish_lot_groups_receipt_check CHECK (
    (received_pcs IS NULL) = (received_kg IS NULL)
    AND (received_pcs IS NULL OR (received_pcs = 0) = (received_kg = 0)))
);
CREATE INDEX IF NOT EXISTS fish_lot_groups_lot_idx   ON public.fish_lot_groups(lot_id);
CREATE INDEX IF NOT EXISTS fish_lot_groups_class_idx ON public.fish_lot_groups(weight_class_id);
CREATE INDEX IF NOT EXISTS fish_lot_groups_company_idx ON public.fish_lot_groups(company_id);

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_lot_groups;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_lot_groups
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_lot_groups;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_lot_groups
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_lot_groups ENABLE ROW LEVEL SECURITY;

-- Same readers as auction_lots (D1); production reads v2_pool_balance.
-- Writes only through the fn2_* RPCs.
DROP POLICY IF EXISTS fish_lot_groups_select ON public.fish_lot_groups;
CREATE POLICY fish_lot_groups_select ON public.fish_lot_groups
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
    AND company_id IN (SELECT public.app_visible_companies())
  );

REVOKE ALL ON TABLE public.fish_lot_groups FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.fish_lot_groups FROM authenticated;
GRANT SELECT ON TABLE public.fish_lot_groups TO authenticated;

-- ── 3. Pieces in the ledger (BR2-01) ────────────────────────────────────────

ALTER TABLE public.pool_ledger ADD COLUMN IF NOT EXISTS lot_group_id UUID
  REFERENCES public.fish_lot_groups(id) ON DELETE RESTRICT;
ALTER TABLE public.pool_ledger ADD COLUMN IF NOT EXISTS qty_pcs INTEGER;
ALTER TABLE public.pool_ledger DROP CONSTRAINT IF EXISTS pool_ledger_pcs_check;
ALTER TABLE public.pool_ledger ADD CONSTRAINT pool_ledger_pcs_check CHECK (
  (lot_group_id IS NULL) = (qty_pcs IS NULL)
  AND (qty_pcs IS NULL
       OR (movement = 'RECEIVE' AND qty_pcs > 0)
       OR (movement = 'CONSUME' AND qty_pcs < 0)
       OR movement = 'ADJUST'));
CREATE INDEX IF NOT EXISTS pool_ledger_lot_group_idx ON public.pool_ledger(lot_group_id)
  WHERE lot_group_id IS NOT NULL;

-- ── 4. The v2 ledger rule ───────────────────────────────────────────────────
-- Fires after trg_pool_ledger_nonneg (triggers run in name order), which has
-- already locked the lot row. A row of a v2 lot must name one of that lot's
-- groups, a group row must belong to a v2 lot, and a group's pieces may never
-- go below zero.

CREATE OR REPLACE FUNCTION public.fn_trg_pool_ledger_v2()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total_pcs INTEGER;
  v_pcs       BIGINT;
BEGIN
  SELECT l.total_pcs INTO v_total_pcs FROM public.auction_lots l WHERE l.id = NEW.lot_id;

  IF NEW.lot_group_id IS NULL THEN
    IF v_total_pcs IS NOT NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION', DETAIL = 'a v2 lot moves through its groups';
    END IF;
    RETURN NULL;
  END IF;

  PERFORM 1 FROM public.fish_lot_groups g
   WHERE g.id = NEW.lot_group_id AND g.lot_id = NEW.lot_id
   FOR UPDATE;
  IF NOT FOUND OR v_total_pcs IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'lot_group_id must belong to the v2 lot';
  END IF;

  SELECT COALESCE(SUM(pl.qty_pcs), 0) INTO v_pcs
    FROM public.pool_ledger pl WHERE pl.lot_group_id = NEW.lot_group_id;
  IF v_pcs < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
  END IF;
  RETURN NULL;   -- AFTER trigger
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_pool_ledger_v2() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pool_ledger_v2 ON public.pool_ledger;
CREATE TRIGGER trg_pool_ledger_v2
  AFTER INSERT ON public.pool_ledger
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_pool_ledger_v2();

-- The v1 fn_update_lot still runs on any lot and writes species_id. On a v2
-- lot that would leave its groups on another species' weight classes, so a
-- v2 lot keeps its species and stays v2 whoever updates it.
CREATE OR REPLACE FUNCTION public.fn_trg_auction_lots_v2_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.total_pcs IS NOT NULL
     AND (NEW.species_id IS DISTINCT FROM OLD.species_id OR NEW.total_pcs IS NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION', DETAIL = 'a v2 lot keeps its species and its pieces';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_auction_lots_v2_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_auction_lots_v2_guard ON public.auction_lots;
CREATE TRIGGER trg_auction_lots_v2_guard
  BEFORE UPDATE OF species_id, total_pcs ON public.auction_lots
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_auction_lots_v2_guard();

-- ── 5. Internal guard ───────────────────────────────────────────────────────
-- The caller's company, when the caller holds one of the roles and the
-- company runs flow v2. Otherwise E_FORBIDDEN or E_FLOW_VERSION.

CREATE OR REPLACE FUNCTION public.fn2_require_v2(p_roles app_role[])
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  v_company := public.fn_fish_require_role(p_roles);
  IF public.fn2_flow_version(v_company) <> 'v2' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
  END IF;
  RETURN v_company;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_require_v2(app_role[]) FROM PUBLIC, anon, authenticated;

-- Internal: lock a v2 lot of the company, or raise.
CREATE OR REPLACE FUNCTION public.fn2_lock_lot(p_company UUID, p_lot_id UUID)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lot public.auction_lots;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT * INTO v_lot FROM public.auction_lots
   WHERE id = p_lot_id AND company_id = p_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_lot.total_pcs IS NULL THEN
    -- A v1 lot: the v1 RPCs own it.
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
  END IF;
  RETURN v_lot;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_lot(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- Internal: replace the groups of a locked AUCTIONED lot (FR2-1.2).
-- p_groups: [{weight_class_id, pcs, kg}]. Every class belongs to the lot's
-- species and company, appears once, and is active (or already on the lot);
-- pieces are whole and > 0, kg > 0; the pieces add up to the lot's total.
CREATE OR REPLACE FUNCTION public.fn2_apply_lot_groups(p_lot public.auction_lots, p_groups JSONB)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_g     JSONB;
  v_class UUID;
  v_pcs   NUMERIC;
  v_kg    NUMERIC;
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
      v_kg    := (v_g->>'kg')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: bad value';
    END;
    IF v_class IS NULL OR v_class = ANY (v_seen) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: weight class missing or repeated';
    END IF;
    v_seen := v_seen || v_class;
    IF v_pcs IS NULL OR v_pcs <= 0 OR v_pcs <> trunc(v_pcs) OR v_kg IS NULL OR v_kg <= 0 THEN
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

  -- Replace: drop the classes no longer listed, upsert the rest.
  DELETE FROM public.fish_lot_groups g
   WHERE g.lot_id = p_lot.id AND NOT (g.weight_class_id = ANY (v_seen));
  INSERT INTO public.fish_lot_groups (company_id, lot_id, weight_class_id, auctioned_pcs, auctioned_kg)
  SELECT p_lot.company_id, p_lot.id, (x->>'weight_class_id')::uuid, ((x->>'pcs')::numeric)::int, (x->>'kg')::numeric
    FROM jsonb_array_elements(p_groups) x
  ON CONFLICT (lot_id, weight_class_id)
  DO UPDATE SET auctioned_pcs = EXCLUDED.auctioned_pcs, auctioned_kg = EXCLUDED.auctioned_kg;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_apply_lot_groups(public.auction_lots, JSONB) FROM PUBLIC, anon, authenticated;

-- ── 6. RPCs ─────────────────────────────────────────────────────────────────

-- FR2-1.1 (+ FR2-1.2 when groups are given). purchase, admin.
CREATE OR REPLACE FUNCTION public.fn2_create_lot(
  p_auction_date DATE,
  p_species_id   UUID,
  p_source_name  TEXT,
  p_total_pcs    INTEGER,
  p_total_kg     NUMERIC,
  p_unit_price   NUMERIC,
  p_other_cost   NUMERIC DEFAULT 0,
  p_note         TEXT    DEFAULT NULL,
  p_groups       JSONB   DEFAULT NULL
)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots;
BEGIN
  IF p_auction_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_DATE';
  END IF;
  IF p_total_pcs IS NULL OR p_total_pcs <= 0
     OR p_total_kg IS NULL OR p_total_kg <= 0
     OR p_unit_price IS NULL OR p_unit_price < 0
     OR COALESCE(p_other_cost, 0) < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fish_species s
                  WHERE s.id = p_species_id AND s.company_id = v_company AND s.is_active) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'species';
  END IF;

  INSERT INTO public.auction_lots (
    company_id, lot_no, auction_date, species_id, source_name, total_pcs,
    auctioned_qty_kg, unit_price, other_cost, note, created_by
  ) VALUES (
    v_company, public.fn_next_doc_no('LOT'), p_auction_date, p_species_id,
    NULLIF(btrim(p_source_name), ''), p_total_pcs,
    p_total_kg, p_unit_price, COALESCE(p_other_cost, 0),
    NULLIF(btrim(p_note), ''), auth.uid()
  )
  RETURNING * INTO v_lot;

  IF p_groups IS NOT NULL AND jsonb_typeof(p_groups) = 'array' AND jsonb_array_length(p_groups) > 0 THEN
    PERFORM public.fn2_apply_lot_groups(v_lot, p_groups);
  END IF;
  RETURN v_lot;
END;
$$;

-- Header edit while AUCTIONED. The groups must still add up, so a change of
-- total pieces is checked against them (pass the new groups with it).
CREATE OR REPLACE FUNCTION public.fn2_update_lot(
  p_lot_id       UUID,
  p_auction_date DATE,
  p_source_name  TEXT,
  p_total_pcs    INTEGER,
  p_total_kg     NUMERIC,
  p_unit_price   NUMERIC,
  p_other_cost   NUMERIC,
  p_note         TEXT,
  p_groups       JSONB DEFAULT NULL
)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
  v_sum     BIGINT;
BEGIN
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_auction_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_DATE';
  END IF;
  IF p_total_pcs IS NULL OR p_total_pcs <= 0
     OR p_total_kg IS NULL OR p_total_kg <= 0
     OR p_unit_price IS NULL OR p_unit_price < 0
     OR COALESCE(p_other_cost, 0) < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  UPDATE public.auction_lots SET
    auction_date     = p_auction_date,
    source_name      = NULLIF(btrim(p_source_name), ''),
    total_pcs        = p_total_pcs,
    auctioned_qty_kg = p_total_kg,
    unit_price       = p_unit_price,
    other_cost       = COALESCE(p_other_cost, 0),
    note             = NULLIF(btrim(p_note), '')
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  IF p_groups IS NOT NULL THEN
    PERFORM public.fn2_apply_lot_groups(v_lot, p_groups);
  ELSE
    SELECT SUM(g.auctioned_pcs) INTO v_sum FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id;
    IF v_sum IS NOT NULL AND v_sum <> p_total_pcs THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'group pieces must add up to the lot';
    END IF;
  END IF;
  RETURN v_lot;
END;
$$;

-- FR2-1.2 on its own.
CREATE OR REPLACE FUNCTION public.fn2_set_lot_groups(p_lot_id UUID, p_groups JSONB)
RETURNS SETOF public.fish_lot_groups
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
BEGIN
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM public.fn2_apply_lot_groups(v_lot, p_groups);
  RETURN QUERY SELECT * FROM public.fish_lot_groups g WHERE g.lot_id = p_lot_id ORDER BY g.created_at;
END;
$$;

-- FR2-1.3, FR2-1.4: receive every group of the lot at once.
-- p_groups: [{lot_group_id, pcs, kg}], one entry per group of the lot. A
-- group may arrive empty (0 pieces, 0 kg); the lot as a whole may not.
-- cost_per_kg = total_cost ÷ Σ received kg (BR2-02), one figure for every group.
CREATE OR REPLACE FUNCTION public.fn2_receive_lot(p_lot_id UUID, p_groups JSONB)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company  UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot      public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
  v_g        JSONB;
  v_id       UUID;
  v_pcs      NUMERIC;
  v_kg       NUMERIC;
  v_seen     UUID[] := '{}';
  v_total_kg NUMERIC := 0;
  v_groups   INTEGER;
BEGIN
  IF v_lot.status = 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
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
      v_kg  := (v_g->>'kg')::numeric;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: bad value';
    END;
    IF v_id IS NULL OR v_id = ANY (v_seen)
       OR NOT EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.id = v_id AND g.lot_id = p_lot_id) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'groups: unknown or repeated group';
    END IF;
    v_seen := v_seen || v_id;
    IF v_pcs IS NULL OR v_pcs < 0 OR v_pcs <> trunc(v_pcs) OR v_kg IS NULL OR v_kg < 0
       OR (v_pcs = 0) <> (v_kg = 0) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    v_total_kg := v_total_kg + v_kg;
  END LOOP;
  IF v_total_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'nothing received';
  END IF;

  UPDATE public.auction_lots SET
    status          = 'IN_POOL',
    received_qty_kg = v_total_kg,
    received_at     = NOW(),
    cost_per_kg     = round(total_cost / v_total_kg, 4)
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  UPDATE public.fish_lot_groups g SET
    received_pcs = ((x->>'pcs')::numeric)::int,
    received_kg  = (x->>'kg')::numeric
  FROM jsonb_array_elements(p_groups) x
  WHERE g.id = (x->>'lot_group_id')::uuid;

  INSERT INTO public.pool_ledger (company_id, lot_id, lot_group_id, movement, qty_kg, qty_pcs, ref_type, ref_id, created_by)
  SELECT v_company, p_lot_id, g.id, 'RECEIVE', g.received_kg, g.received_pcs, 'fish_lot_groups', g.id, auth.uid()
    FROM public.fish_lot_groups g
   WHERE g.lot_id = p_lot_id AND g.received_pcs > 0
   ORDER BY g.id;

  RETURN v_lot;
END;
$$;

-- Cancel while AUCTIONED, with a reason. The groups stay as a record.
CREATE OR REPLACE FUNCTION public.fn2_cancel_lot(p_lot_id UUID, p_reason TEXT)
RETURNS public.auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     public.auction_lots := public.fn2_lock_lot(v_company, p_lot_id);
BEGIN
  IF v_lot.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;
  UPDATE public.auction_lots
     SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_lot_id
  RETURNING * INTO v_lot;
  RETURN v_lot;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_create_lot(DATE, UUID, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_update_lot(UUID, DATE, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_set_lot_groups(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_receive_lot(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_cancel_lot(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_create_lot(DATE, UUID, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_update_lot(UUID, DATE, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_set_lot_groups(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_receive_lot(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_cancel_lot(UUID, TEXT) TO authenticated;

-- ── 7. v2_pool_balance (FR2-1.5, BR2-01) ────────────────────────────────────
-- Cost-free. held_pcs is 0 until bookings arrive in R4, which redefines the
-- function body (same columns). sales reads it from R3, once groups carry a
-- price; logistics never.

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
  WITH me AS (SELECT public.app_current_role() AS role),
  bal AS (
    SELECT pl.lot_group_id, SUM(pl.qty_pcs) AS pcs, SUM(pl.qty_kg) AS kg
      FROM public.pool_ledger pl
     WHERE pl.lot_group_id IS NOT NULL
       AND pl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY pl.lot_group_id
  )
  SELECT g.id, g.company_id, l.id, l.lot_no, l.auction_date, l.received_at,
         l.species_id, s.name_th, w.id, w.name, w.min_kg, w.max_kg, w.sort_order,
         COALESCE(b.pcs, 0)::INTEGER,
         0::INTEGER,
         COALESCE(b.pcs, 0)::INTEGER,
         COALESCE(b.kg, 0)::NUMERIC(12,3),
         CASE WHEN COALESCE(b.pcs, 0) > 0 THEN round(b.kg / b.pcs, 3) END::NUMERIC(12,3)
    FROM public.fish_lot_groups g
    JOIN public.auction_lots l        ON l.id = g.lot_id
    JOIN public.fish_species s        ON s.id = l.species_id
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
    LEFT JOIN bal b                   ON b.lot_group_id = g.id
   CROSS JOIN me
   WHERE l.status = 'IN_POOL'
     AND me.role IN ('purchase', 'ho_sales', 'production', 'executive', 'admin')
     AND g.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn2_pool_balance_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_pool_balance_rows() TO authenticated;

CREATE OR REPLACE VIEW public.v2_pool_balance WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_pool_balance_rows();
REVOKE ALL ON TABLE public.v2_pool_balance FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_pool_balance FROM authenticated;
GRANT SELECT ON TABLE public.v2_pool_balance TO authenticated;

COMMIT;

-- Rollback (only while no v2 lot exists):
--   DROP VIEW IF EXISTS public.v2_pool_balance;
--   DROP FUNCTION IF EXISTS public.fn2_pool_balance_rows();
--   DROP FUNCTION IF EXISTS public.fn2_cancel_lot(UUID, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_receive_lot(UUID, JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_set_lot_groups(UUID, JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_update_lot(UUID, DATE, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_create_lot(DATE, UUID, TEXT, INTEGER, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_apply_lot_groups(public.auction_lots, JSONB);
--   DROP FUNCTION IF EXISTS public.fn2_lock_lot(UUID, UUID);
--   DROP FUNCTION IF EXISTS public.fn2_require_v2(app_role[]);
--   DROP TRIGGER IF EXISTS trg_auction_lots_v2_guard ON public.auction_lots;
--   DROP FUNCTION IF EXISTS public.fn_trg_auction_lots_v2_guard();
--   DROP TRIGGER IF EXISTS trg_pool_ledger_v2 ON public.pool_ledger;
--   DROP FUNCTION IF EXISTS public.fn_trg_pool_ledger_v2();
--   ALTER TABLE public.pool_ledger DROP CONSTRAINT IF EXISTS pool_ledger_pcs_check;
--   ALTER TABLE public.pool_ledger DROP COLUMN IF EXISTS qty_pcs;
--   ALTER TABLE public.pool_ledger DROP COLUMN IF EXISTS lot_group_id;
--   DROP TABLE IF EXISTS public.fish_lot_groups;
--   ALTER TABLE public.auction_lots DROP CONSTRAINT IF EXISTS auction_lots_total_pcs_check;
--   ALTER TABLE public.auction_lots DROP COLUMN IF EXISTS total_pcs;
