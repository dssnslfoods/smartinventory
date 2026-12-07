-- ============================================================================
-- v58 — SmartFishFlow v2, phase R3: price rounds per weight-class group
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-2.1 to FR2-2.5, BR2-03, 5.8.
-- A v2 lot is priced per group (fish_lot_groups, v57), not per lot. purchase
-- asks for a price, ho_sales / executive / admin approve or reject it, and an
-- executive or admin may set a group's price directly. Every approved price is
-- a new round (round_no + 1 per group); the round it replaces becomes
-- SUPERSEDED and every round stays as history.
--
-- Deviation from SRS v2 6.1 (agreed with the project owner 2026-12-07, SRS
-- appendix B): the rounds live in a new table, fish_price_rounds, not in v1's
-- price_requests. price_requests allows one APPROVED row per lot by a unique
-- index, while a v2 lot carries one price per group; and the v1 RPCs and
-- views (fn_set_lot_price, fn_decide_price, v_sellable_lots, fn_book_lots)
-- select prices by lot, so v2 rows in that table would be read and superseded
-- by v1 code. A separate table leaves v1 exactly as it is.
--
-- 1. fish_price_rounds (D3, v2) — one PENDING and one APPROVED per group
-- 2. trg_price_requests_v2_guard — the v1 price RPCs refuse a v2 lot
-- 3. trg_price_round_broadcast — the cost-free 'price_changed' signal of v28,
--    on the same topic, carrying the lot and group ids
-- 4. fn2_request_price / fn2_decide_price / fn2_set_group_price
-- 5. v2_group_current_price (cost roles) and v2_sellable_groups (cost-free,
--    sales included: this is how sales reads the pool of priced groups,
--    SRS 3.1 D2 "R (กลุ่มที่มีราคา)")
--
-- Depends on v13, v14, v28, v56, v57. Idempotent. Additive: one new table,
-- one new trigger on price_requests that only acts on v2 lots; no v1 function
-- changed. Re-run v58 after any re-run of v57.
--
-- held_pcs is 0 until bookings arrive in R4, which redefines
-- fn2_sellable_groups_rows (same columns). The pieces sold in each round
-- (FR2-2.1) come with the bookings in R4 as well.
-- ============================================================================

BEGIN;

-- ── 1. D3 v2: price rounds per group ────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_price_rounds (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             UUID NOT NULL DEFAULT public.get_my_company_id()
                           REFERENCES public.companies(id) ON DELETE CASCADE,
  lot_group_id           UUID NOT NULL REFERENCES public.fish_lot_groups(id) ON DELETE RESTRICT,
  -- Set when the round takes effect (APPROVED), 1, 2, 3 … per group.
  round_no               INTEGER CHECK (round_no > 0),
  source                 TEXT NOT NULL DEFAULT 'REQUEST' CHECK (source IN ('REQUEST', 'DIRECT')),
  status                 price_req_status NOT NULL DEFAULT 'PENDING',
  requested_by           UUID REFERENCES auth.users(id) ON DELETE SET NULL,   -- NULL when DIRECT
  requested_price_per_kg NUMERIC(12,2) CHECK (requested_price_per_kg >= 0),   -- what purchase proposed
  cost_per_kg_snapshot   NUMERIC(12,4) NOT NULL,
  approved_price_per_kg  NUMERIC(12,2) CHECK (approved_price_per_kg >= 0),
  decided_by             UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at             TIMESTAMPTZ,
  reject_reason          TEXT,
  decision_note          TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A request carries the proposed price; a DIRECT price is never pending and
  -- has no requester.
  CONSTRAINT fish_price_rounds_source_ck CHECK (
    (source = 'REQUEST' AND requested_price_per_kg IS NOT NULL)
    OR (source = 'DIRECT' AND status <> 'PENDING' AND requested_by IS NULL)),
  -- A round number exactly when there is an approved price.
  CONSTRAINT fish_price_rounds_round_ck CHECK (
    (round_no IS NULL) = (approved_price_per_kg IS NULL)),
  CONSTRAINT fish_price_rounds_approved_ck CHECK (
    status <> 'APPROVED' OR (approved_price_per_kg IS NOT NULL AND decided_at IS NOT NULL)),
  CONSTRAINT fish_price_rounds_rejected_ck CHECK (
    status <> 'REJECTED' OR NULLIF(btrim(reject_reason), '') IS NOT NULL)
);

-- BR2-03: one open request and one current price per group; rounds unique.
CREATE UNIQUE INDEX IF NOT EXISTS fish_price_rounds_one_pending
  ON public.fish_price_rounds(lot_group_id) WHERE status = 'PENDING';
CREATE UNIQUE INDEX IF NOT EXISTS fish_price_rounds_one_approved
  ON public.fish_price_rounds(lot_group_id) WHERE status = 'APPROVED';
CREATE UNIQUE INDEX IF NOT EXISTS fish_price_rounds_round_uq
  ON public.fish_price_rounds(lot_group_id, round_no) WHERE round_no IS NOT NULL;

CREATE INDEX IF NOT EXISTS fish_price_rounds_company_status_idx ON public.fish_price_rounds(company_id, status);
CREATE INDEX IF NOT EXISTS fish_price_rounds_group_idx          ON public.fish_price_rounds(lot_group_id);
CREATE INDEX IF NOT EXISTS fish_price_rounds_requested_by_idx   ON public.fish_price_rounds(requested_by);
CREATE INDEX IF NOT EXISTS fish_price_rounds_decided_by_idx     ON public.fish_price_rounds(decided_by);

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_price_rounds;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_price_rounds
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_price_rounds;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_price_rounds
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_price_rounds ENABLE ROW LEVEL SECURITY;

-- The rounds carry cost (cost_per_kg_snapshot): the four cost roles read them,
-- as with price_requests (SRS 3.1). sales reads the current price through
-- v2_sellable_groups. No write policy: RPC only.
DROP POLICY IF EXISTS fish_price_rounds_select ON public.fish_price_rounds;
CREATE POLICY fish_price_rounds_select ON public.fish_price_rounds
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
    AND company_id IN (SELECT public.app_visible_companies())
  );

REVOKE ALL ON TABLE public.fish_price_rounds FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.fish_price_rounds FROM authenticated;
GRANT SELECT ON TABLE public.fish_price_rounds TO authenticated;

-- ── 2. The v1 price RPCs keep off v2 lots ───────────────────────────────────
-- fn_request_price and fn_set_lot_price take any IN_POOL lot. A v1 price on a
-- v2 lot would list it on the v1 sellable page and let fn_book_lots book it by
-- kg, so a v2 lot never gets a price_requests row.

CREATE OR REPLACE FUNCTION public.fn_trg_price_requests_v2_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.auction_lots l WHERE l.id = NEW.lot_id AND l.total_pcs IS NOT NULL) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION', DETAIL = 'a v2 lot is priced per group';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_price_requests_v2_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_price_requests_v2_guard ON public.price_requests;
CREATE TRIGGER trg_price_requests_v2_guard
  BEFORE INSERT ON public.price_requests
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_price_requests_v2_guard();

-- ── 3. Cost-free broadcast (as v28 decision 3) ──────────────────────────────
-- Same topic and event as v28, so the client's one subscription refetches the
-- v2 pages too. The payload is ids only. A failed send never undoes a price.

CREATE OR REPLACE FUNCTION public.fn_trg_price_round_broadcast()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lot UUID;
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.status = 'APPROVED')
     OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status
         AND (NEW.status = 'APPROVED' OR OLD.status = 'APPROVED')) THEN
    BEGIN
      SELECT g.lot_id INTO v_lot FROM public.fish_lot_groups g WHERE g.id = NEW.lot_group_id;
      PERFORM realtime.send(
        jsonb_build_object('lot_id', v_lot, 'lot_group_id', NEW.lot_group_id),
        'price_changed',
        'fish:prices:' || NEW.company_id::TEXT,
        true
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fish price broadcast failed: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;   -- AFTER trigger
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_price_round_broadcast() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_price_round_broadcast ON public.fish_price_rounds;
CREATE TRIGGER trg_price_round_broadcast AFTER INSERT OR UPDATE OF status ON public.fish_price_rounds
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_price_round_broadcast();

-- ── 4. RPCs ─────────────────────────────────────────────────────────────────

-- Internal: lock the lot, then the group (the order every v2 price RPC uses),
-- and check the group can be priced: its lot is in the pool and the group
-- arrived with pieces. Returns the lot; p_label receives "LOT-… กลุ่ม …" for
-- the notifications.
CREATE OR REPLACE FUNCTION public.fn2_lock_priced_group(
  p_company  UUID,
  p_group_id UUID,
  OUT o_lot   public.auction_lots,
  OUT o_label TEXT
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_lot_id UUID;
  v_pcs    INTEGER;
  v_class  TEXT;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT g.lot_id INTO v_lot_id FROM public.fish_lot_groups g
   WHERE g.id = p_group_id AND g.company_id = p_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  o_lot := public.fn2_lock_lot(p_company, v_lot_id);

  SELECT g.received_pcs, w.name INTO v_pcs, v_class
    FROM public.fish_lot_groups g
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
   WHERE g.id = p_group_id
   FOR UPDATE OF g;
  IF o_lot.status <> 'IN_POOL' OR COALESCE(v_pcs, 0) = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  o_label := 'ล็อต ' || o_lot.lot_no || ' กลุ่ม ' || v_class;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_priced_group(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- Internal: the next round number of a locked group.
CREATE OR REPLACE FUNCTION public.fn2_next_round(p_group_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN (SELECT COALESCE(MAX(r.round_no), 0) + 1 FROM public.fish_price_rounds r
           WHERE r.lot_group_id = p_group_id);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_next_round(UUID) FROM PUBLIC, anon, authenticated;

-- Internal: tell purchase and sales about a group's new price (SRS 5.8), and
-- the requester too when they would not hear it as purchase.
CREATE OR REPLACE FUNCTION public.fn2_notify_new_price(
  p_company   UUID,
  p_label     TEXT,
  p_price     NUMERIC,
  p_requester UUID
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_body TEXT := p_label || ' ราคา ' || to_char(p_price, 'FM999,999,990.00') || ' บาท/กก.';
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  PERFORM public.fn_notify_roles(p_company, ARRAY['purchase'], 'ราคาขายรอบใหม่', v_body, '/fish/pricing');
  PERFORM public.fn_notify_roles(p_company, ARRAY['sales'],    'ราคาขายรอบใหม่', v_body, '/fish/sellable');
  IF p_requester IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.user_module_roles umr
        WHERE umr.user_id = p_requester AND umr.company_id = p_company
          AND umr.module_key = 'fish_mrp' AND umr.module_role = 'purchase') THEN
    PERFORM public.fn_notify_user(p_requester, 'ราคาได้รับการอนุมัติ', v_body, '/fish/pricing');
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_notify_new_price(UUID, TEXT, NUMERIC, UUID) FROM PUBLIC, anon, authenticated;

-- FR2-2.2: purchase / admin ask for a new round at a proposed price.
CREATE OR REPLACE FUNCTION public.fn2_request_price(p_lot_group_id UUID, p_price_per_kg NUMERIC)
RETURNS public.fish_price_rounds
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['purchase', 'admin']::app_role[]);
  v_lock    RECORD;
  v_row     public.fish_price_rounds;
BEGIN
  SELECT * INTO v_lock FROM public.fn2_lock_priced_group(v_company, p_lot_group_id);
  IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fish_price_rounds r
              WHERE r.lot_group_id = p_lot_group_id AND r.status = 'PENDING') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_DUPLICATE_OPEN_REQUEST';
  END IF;

  INSERT INTO public.fish_price_rounds (
    company_id, lot_group_id, source, requested_by, requested_price_per_kg, cost_per_kg_snapshot
  ) VALUES (
    v_company, p_lot_group_id, 'REQUEST', auth.uid(), round(p_price_per_kg, 2), (v_lock.o_lot).cost_per_kg
  )
  RETURNING * INTO v_row;

  PERFORM public.fn_notify_roles(
    v_company, ARRAY['ho_sales', 'executive'],
    'มีคำขอราคาใหม่',
    v_lock.o_label || ' เสนอ ' || to_char(p_price_per_kg, 'FM999,999,990.00') || ' บาท/กก. รออนุมัติ',
    '/fish/pricing'
  );
  RETURN v_row;
EXCEPTION
  -- The partial unique index is the last word if two requests still race.
  WHEN unique_violation THEN
    RAISE EXCEPTION USING MESSAGE = 'E_DUPLICATE_OPEN_REQUEST';
END;
$$;

-- FR2-2.3: approve at a price (≥ 0) or reject with a reason.
CREATE OR REPLACE FUNCTION public.fn2_decide_price(
  p_round_id     UUID,
  p_approve      BOOLEAN,
  p_price_per_kg NUMERIC,
  p_reason       TEXT
)
RETURNS public.fish_price_rounds
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['ho_sales', 'executive', 'admin']::app_role[]);
  v_group   UUID;
  v_lock    RECORD;
  v_row     public.fish_price_rounds;
BEGIN
  SELECT r.lot_group_id INTO v_group FROM public.fish_price_rounds r
   WHERE r.id = p_round_id AND r.company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  -- Lot, then group, then the round: the same order as the other two RPCs.
  SELECT * INTO v_lock FROM public.fn2_lock_priced_group(v_company, v_group);
  SELECT * INTO v_row FROM public.fish_price_rounds WHERE id = p_round_id FOR UPDATE;

  IF v_row.status <> 'PENDING' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  IF p_approve THEN
    IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    -- BR2-03: the new round replaces the old one.
    UPDATE public.fish_price_rounds SET status = 'SUPERSEDED'
     WHERE lot_group_id = v_group AND status = 'APPROVED';
    UPDATE public.fish_price_rounds SET
      status                = 'APPROVED',
      round_no              = public.fn2_next_round(v_group),
      approved_price_per_kg = round(p_price_per_kg, 2),
      decided_by            = auth.uid(),
      decided_at            = NOW(),
      decision_note         = NULLIF(btrim(p_reason), '')
    WHERE id = p_round_id
    RETURNING * INTO v_row;
    PERFORM public.fn2_notify_new_price(v_company, v_lock.o_label, v_row.approved_price_per_kg, v_row.requested_by);
  ELSE
    IF NULLIF(btrim(p_reason), '') IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
    END IF;
    UPDATE public.fish_price_rounds SET
      status        = 'REJECTED',
      reject_reason = btrim(p_reason),
      decided_by    = auth.uid(),
      decided_at    = NOW()
    WHERE id = p_round_id
    RETURNING * INTO v_row;
    IF v_row.requested_by IS NOT NULL THEN
      PERFORM public.fn_notify_user(
        v_row.requested_by, 'คำขอราคาถูกปฏิเสธ',
        v_lock.o_label || ' เหตุผล: ' || btrim(p_reason), '/fish/pricing');
    END IF;
  END IF;
  RETURN v_row;
END;
$$;

-- FR2-2.4: executive / admin set a group's price at once, as a new round.
-- The open request and the current price both give way; the reason is
-- optional (as v50 for v1).
CREATE OR REPLACE FUNCTION public.fn2_set_group_price(
  p_lot_group_id UUID,
  p_price_per_kg NUMERIC,
  p_reason       TEXT
)
RETURNS public.fish_price_rounds
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['executive', 'admin']::app_role[]);
  v_lock    RECORD;
  v_row     public.fish_price_rounds;
BEGIN
  SELECT * INTO v_lock FROM public.fn2_lock_priced_group(v_company, p_lot_group_id);
  IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  UPDATE public.fish_price_rounds SET status = 'SUPERSEDED'
   WHERE lot_group_id = p_lot_group_id AND status IN ('PENDING', 'APPROVED');

  INSERT INTO public.fish_price_rounds (
    company_id, lot_group_id, round_no, source, status, cost_per_kg_snapshot,
    approved_price_per_kg, decided_by, decided_at, decision_note
  ) VALUES (
    v_company, p_lot_group_id, public.fn2_next_round(p_lot_group_id), 'DIRECT', 'APPROVED',
    (v_lock.o_lot).cost_per_kg, round(p_price_per_kg, 2), auth.uid(), NOW(), NULLIF(btrim(p_reason), '')
  )
  RETURNING * INTO v_row;

  PERFORM public.fn2_notify_new_price(v_company, v_lock.o_label, v_row.approved_price_per_kg, NULL);
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_request_price(UUID, NUMERIC)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_decide_price(UUID, BOOLEAN, NUMERIC, TEXT)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_set_group_price(UUID, NUMERIC, TEXT)         FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_request_price(UUID, NUMERIC)               TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_decide_price(UUID, BOOLEAN, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_set_group_price(UUID, NUMERIC, TEXT)       TO authenticated;

-- ── 5. Views ────────────────────────────────────────────────────────────────

-- The current round of each group. No cost column, but it reads
-- fish_price_rounds under the caller's RLS, so only the cost roles see it.
CREATE OR REPLACE VIEW public.v2_group_current_price WITH (security_invoker = on) AS
  SELECT r.lot_group_id,
         r.company_id,
         r.id                    AS round_id,
         r.round_no,
         r.approved_price_per_kg AS price_per_kg,
         r.source,
         r.decided_by,
         r.decided_at
    FROM public.fish_price_rounds r
   WHERE r.status = 'APPROVED';
REVOKE ALL ON TABLE public.v2_group_current_price FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_group_current_price FROM authenticated;
GRANT SELECT ON TABLE public.v2_group_current_price TO authenticated;

-- Groups sales may offer: in the pool, an approved price, pieces available.
-- Cost-free. Readable by purchase, ho_sales, sales, executive, admin.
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
  )
  SELECT g.id, g.company_id, l.id, l.lot_no, l.received_at,
         l.species_id, s.name_th, w.id, w.name, w.min_kg, w.max_kg, w.sort_order,
         (b.pcs - 0)::INTEGER,                -- minus held_pcs from R4
         b.kg::NUMERIC(12,3),
         round(b.kg / b.pcs, 3)::NUMERIC(12,3),
         r.approved_price_per_kg, r.round_no, r.decided_at
    FROM public.fish_lot_groups g
    JOIN public.auction_lots l        ON l.id = g.lot_id
    JOIN public.fish_species s        ON s.id = l.species_id
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
    JOIN public.fish_price_rounds r   ON r.lot_group_id = g.id AND r.status = 'APPROVED'
    JOIN bal b                        ON b.lot_group_id = g.id
   CROSS JOIN me
   WHERE l.status = 'IN_POOL'
     AND b.pcs - 0 > 0
     AND me.role IN ('purchase', 'ho_sales', 'sales', 'executive', 'admin')
     AND g.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn2_sellable_groups_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_sellable_groups_rows() TO authenticated;

CREATE OR REPLACE VIEW public.v2_sellable_groups WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_sellable_groups_rows();
REVOKE ALL ON TABLE public.v2_sellable_groups FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_sellable_groups FROM authenticated;
GRANT SELECT ON TABLE public.v2_sellable_groups TO authenticated;

COMMIT;

-- Rollback (only while no v2 price round exists):
--   DROP VIEW IF EXISTS public.v2_sellable_groups;
--   DROP FUNCTION IF EXISTS public.fn2_sellable_groups_rows();
--   DROP VIEW IF EXISTS public.v2_group_current_price;
--   DROP FUNCTION IF EXISTS public.fn2_set_group_price(UUID, NUMERIC, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_decide_price(UUID, BOOLEAN, NUMERIC, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_request_price(UUID, NUMERIC);
--   DROP FUNCTION IF EXISTS public.fn2_notify_new_price(UUID, TEXT, NUMERIC, UUID);
--   DROP FUNCTION IF EXISTS public.fn2_next_round(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_lock_priced_group(UUID, UUID);
--   DROP TRIGGER IF EXISTS trg_price_round_broadcast ON public.fish_price_rounds;
--   DROP FUNCTION IF EXISTS public.fn_trg_price_round_broadcast();
--   DROP TRIGGER IF EXISTS trg_price_requests_v2_guard ON public.price_requests;
--   DROP FUNCTION IF EXISTS public.fn_trg_price_requests_v2_guard();
--   DROP TABLE IF EXISTS public.fish_price_rounds;
