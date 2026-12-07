-- ============================================================================
-- v61 — SmartFishFlow v2, phase R6: weighing piece by piece, issue, output,
-- close-out per production order
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-5.1 to FR2-5.5, BR2-09,
-- BR2-11 to BR2-13, BR2-15. Production weighs each piece of a production
-- order (one per delivery schedule, v60), which sets the sales order's real
-- amount (Σ piece kg × the line's price per kg) and tells sales once every
-- piece is weighed; issues the weighed pieces out of the pool (CONSUME, pcs
-- and kg); records output and by-product; and closes the order, which makes
-- its delivery schedule ready to ship and tells logistics.
--
-- 1. fish_piece_weights (D6) — one row per weighed piece
-- 2. fish_production_orders gains output_kg, byproduct_kg, output_note
-- 3. Held pieces in the pool exclude what was issued (BR2-01)
-- 4. fn2_weigh / fn2_update_weight / fn2_issue / fn2_record_output /
--    fn2_complete_production
-- 5. v2_production_orders — what production needs, no price
-- 6. v2_so_lines gains weighed pieces, weighed kg and the real amount
--
-- Decision for this phase (SRS v2 appendix B #17): a v2 production order
-- covers exactly one order line (it is one delivery schedule of it), so the
-- SRS's fish_po_lines would hold one row per order. Weights and output sit on
-- the production order itself: fish_piece_weights.po_id, and the output
-- columns on fish_production_orders. The RPCs take the production order id
-- where the SRS names a po_line.
--
-- Depends on v13, v27, v56–v60. Idempotent. No v1 table or function changed.
-- Redefines v59's fn2_group_held, fn2_pool_balance_rows,
-- fn2_sellable_groups_rows and v60's v2_so_lines.
-- Re-run v61 after any re-run of v59 or v60.
-- ============================================================================

BEGIN;

-- ── 1. Piece weights ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_piece_weights (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL DEFAULT public.get_my_company_id()
                REFERENCES public.companies(id) ON DELETE CASCADE,
  po_id       UUID NOT NULL REFERENCES public.fish_production_orders(id) ON DELETE RESTRICT,
  seq         INTEGER NOT NULL CHECK (seq > 0),
  weight_kg   NUMERIC(12,3) NOT NULL CHECK (weight_kg > 0),
  issued_at   TIMESTAMPTZ,
  weighed_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (po_id, seq)
);
CREATE INDEX IF NOT EXISTS fish_piece_weights_company_idx    ON public.fish_piece_weights(company_id);
CREATE INDEX IF NOT EXISTS fish_piece_weights_weighed_by_idx ON public.fish_piece_weights(weighed_by);

ALTER TABLE public.fish_production_orders ADD COLUMN IF NOT EXISTS output_kg    NUMERIC(12,3);
ALTER TABLE public.fish_production_orders ADD COLUMN IF NOT EXISTS byproduct_kg NUMERIC(12,3);
ALTER TABLE public.fish_production_orders ADD COLUMN IF NOT EXISTS output_note  TEXT;
ALTER TABLE public.fish_production_orders DROP CONSTRAINT IF EXISTS fish_production_orders_output_ck;
ALTER TABLE public.fish_production_orders ADD CONSTRAINT fish_production_orders_output_ck
  CHECK ((output_kg IS NULL OR output_kg > 0) AND (byproduct_kg IS NULL OR byproduct_kg >= 0));
ALTER TABLE public.fish_production_orders DROP CONSTRAINT IF EXISTS fish_production_orders_complete_ck;
ALTER TABLE public.fish_production_orders ADD CONSTRAINT fish_production_orders_complete_ck
  CHECK (status <> 'COMPLETED' OR (completed_at IS NOT NULL AND output_kg IS NOT NULL));

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_piece_weights;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_piece_weights
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();
DROP TRIGGER IF EXISTS trg_audit ON public.fish_piece_weights;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_piece_weights
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();
ALTER TABLE public.fish_piece_weights ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fish_piece_weights FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.fish_piece_weights FROM authenticated;
GRANT SELECT ON TABLE public.fish_piece_weights TO authenticated;

-- D6: with the production order (production, ho_sales, executive, admin;
-- sales for their own orders).
DROP POLICY IF EXISTS fish_piece_weights_select ON public.fish_piece_weights;
CREATE POLICY fish_piece_weights_select ON public.fish_piece_weights
  FOR SELECT TO authenticated
  USING (po_id IN (SELECT po.id FROM public.fish_production_orders po));

-- ── 2. Internal helpers ─────────────────────────────────────────────────────

-- Pieces held in a group: booked and not given back, less what was issued
-- (BR2-01). Issued pieces have left the pool, so they are no longer held.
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
            FROM public.fish_booking_lines l WHERE l.lot_group_id = p_group_id)
       - (SELECT count(*)::INTEGER
            FROM public.fish_piece_weights w
            JOIN public.fish_production_orders po ON po.id = w.po_id
            JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
            JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
           WHERE bl.lot_group_id = p_group_id AND w.issued_at IS NOT NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_group_held(UUID) FROM PUBLIC, anon, authenticated;

-- BR2-09: the order's amount = Σ piece kg × the line's price per kg. Each
-- line is rounded to satang first, the way v2_so_lines shows it, so the stored
-- and notified total equals the sum of the line amounts on screen.
CREATE OR REPLACE FUNCTION public.fn2_refresh_so_amount(p_so_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_amount NUMERIC(14,2);
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT COALESCE(SUM(t.line_amount), 0) INTO v_amount
    FROM (SELECT round(SUM(w.weight_kg) * sl.price_per_kg, 2) AS line_amount
            FROM public.fish_piece_weights w
            JOIN public.fish_production_orders po ON po.id = w.po_id
            JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
           WHERE po.so_id = p_so_id AND po.status <> 'CANCELLED'
           GROUP BY sl.id, sl.price_per_kg) t;
  PERFORM set_config('fish.v2_rpc', 'on', true);
  UPDATE public.sales_orders SET total_amount = v_amount
   WHERE id = p_so_id AND total_amount IS DISTINCT FROM v_amount;
  RETURN v_amount;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_refresh_so_amount(UUID) FROM PUBLIC, anon, authenticated;

-- Lock a production order for production work: its sales order first, then
-- the order itself (the order fn2_cancel_so uses), in the caller's company.
CREATE OR REPLACE FUNCTION public.fn2_lock_po(p_company UUID, p_po_id UUID)
RETURNS public.fish_production_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so UUID;
  v_po public.fish_production_orders;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT so_id INTO v_so FROM public.fish_production_orders WHERE id = p_po_id AND company_id = p_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  PERFORM 1 FROM public.sales_orders WHERE id = v_so FOR UPDATE;
  SELECT * INTO v_po FROM public.fish_production_orders WHERE id = p_po_id FOR UPDATE;
  RETURN v_po;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_lock_po(UUID, UUID) FROM PUBLIC, anon, authenticated;

-- BR2-16: weights of a cancelled production order no longer count towards
-- the order's amount.
CREATE OR REPLACE FUNCTION public.fn_trg_po_cancel_amount()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM public.fn2_refresh_so_amount(NEW.so_id);
  RETURN NULL;   -- AFTER trigger
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_po_cancel_amount() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_po_cancel_amount ON public.fish_production_orders;
CREATE TRIGGER trg_po_cancel_amount
  AFTER UPDATE OF status ON public.fish_production_orders
  FOR EACH ROW WHEN (NEW.status = 'CANCELLED' AND OLD.status IS DISTINCT FROM 'CANCELLED')
  EXECUTE FUNCTION public.fn_trg_po_cancel_amount();

-- A weight in kg: > 0, at most 3 decimals.
CREATE OR REPLACE FUNCTION public.fn2_check_kg(p_kg NUMERIC, p_zero_ok BOOLEAN DEFAULT false)
RETURNS VOID
LANGUAGE plpgsql IMMUTABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_kg IS NULL OR p_kg < 0 OR (p_kg = 0 AND NOT p_zero_ok) OR p_kg <> round(p_kg, 3) OR p_kg >= 1e9 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_check_kg(NUMERIC, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- ── 3. RPCs ─────────────────────────────────────────────────────────────────

-- FR2-5.2 / BR2-11: weigh the next piece. Sales hear once every piece of the
-- order is weighed, with the real amount.
CREATE OR REPLACE FUNCTION public.fn2_weigh(p_po_id UUID, p_kg NUMERIC)
RETURNS public.fish_piece_weights
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_po      public.fish_production_orders := public.fn2_lock_po(v_company, p_po_id);
  v_n       INTEGER;
  v_w       public.fish_piece_weights;
  v_left    INTEGER;
  v_so      public.sales_orders;
  v_amount  NUMERIC;
BEGIN
  IF v_po.status NOT IN ('PLANNED', 'IN_PROGRESS') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM public.fn2_check_kg(p_kg);
  SELECT count(*) INTO v_n FROM public.fish_piece_weights WHERE po_id = p_po_id;
  IF v_n >= v_po.pcs THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'every piece is weighed';
  END IF;

  INSERT INTO public.fish_piece_weights (company_id, po_id, seq, weight_kg, weighed_by)
  VALUES (v_company, p_po_id,
          COALESCE((SELECT max(seq) FROM public.fish_piece_weights WHERE po_id = p_po_id), 0) + 1,
          p_kg, auth.uid())
  RETURNING * INTO v_w;
  v_amount := public.fn2_refresh_so_amount(v_po.so_id);

  -- The piece that completes the whole order: tell its sales user.
  SELECT COALESCE(SUM(po.pcs), 0) - (SELECT count(*) FROM public.fish_piece_weights w
                                       JOIN public.fish_production_orders p2 ON p2.id = w.po_id
                                      WHERE p2.so_id = v_po.so_id AND p2.status <> 'CANCELLED')
    INTO v_left
    FROM public.fish_production_orders po WHERE po.so_id = v_po.so_id AND po.status <> 'CANCELLED';
  IF v_left = 0 THEN
    SELECT * INTO v_so FROM public.sales_orders WHERE id = v_po.so_id;
    PERFORM public.fn_notify_user(v_so.sales_user_id, 'ชั่งครบแล้ว',
      format('%s ยอดจริง %s บาท', v_so.so_no, to_char(v_amount, 'FM999,999,999,990.00')),
      '/fish/orders/' || v_so.id);
  END IF;
  RETURN v_w;
END;
$$;

-- BR2-11: correct a weight. Before it is issued, production or admin; after,
-- admin only, and the pool's kg is put right with an ADJUST row.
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
  v_group   UUID;
  v_lot     UUID;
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

  IF v_w.issued_at IS NOT NULL THEN
    SELECT bl.lot_group_id, g.lot_id INTO v_group, v_lot
      FROM public.fish_so_lines sl
      JOIN public.fish_booking_lines bl ON bl.id = sl.booking_line_id
      JOIN public.fish_lot_groups g     ON g.id = bl.lot_group_id
     WHERE sl.id = v_po.so_line_id;
    INSERT INTO public.pool_ledger (company_id, lot_id, lot_group_id, movement, qty_pcs, qty_kg,
                                    ref_type, ref_id, note, created_by)
    VALUES (v_company, v_lot, v_group, 'ADJUST', 0, v_w.weight_kg - p_kg,
            'fish_piece_weight', p_weight_id,
            format('%s ชิ้นที่ %s: %s → %s กก.', v_po.po_no, v_w.seq, v_w.weight_kg, p_kg), auth.uid());
  END IF;
  UPDATE public.fish_piece_weights SET weight_kg = p_kg WHERE id = p_weight_id RETURNING * INTO v_w;
  PERFORM public.fn2_refresh_so_amount(v_po.so_id);
  RETURN v_w;
END;
$$;

-- FR2-5.3 / BR2-12 / BR2-15: issue every weighed piece not yet issued, one
-- CONSUME row (−pieces, −Σ kg). The order goes IN_PROGRESS and its sales
-- order IN_PRODUCTION.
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

-- FR2-5.4: output and by-product of an order in progress; may be recorded
-- again until the order is closed. Yield = output ÷ issued kg (view).
CREATE OR REPLACE FUNCTION public.fn2_record_output(
  p_po_id        UUID,
  p_output_kg    NUMERIC,
  p_byproduct_kg NUMERIC DEFAULT NULL,
  p_note         TEXT DEFAULT NULL
)
RETURNS public.fish_production_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_po      public.fish_production_orders := public.fn2_lock_po(v_company, p_po_id);
BEGIN
  IF v_po.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  PERFORM public.fn2_check_kg(p_output_kg);
  IF p_byproduct_kg IS NOT NULL THEN
    PERFORM public.fn2_check_kg(p_byproduct_kg, true);
  END IF;
  UPDATE public.fish_production_orders
     SET output_kg = p_output_kg, byproduct_kg = p_byproduct_kg, output_note = NULLIF(btrim(p_note), '')
   WHERE id = p_po_id
  RETURNING * INTO v_po;
  RETURN v_po;
END;
$$;

-- FR2-5.5 / BR2-13 / BR2-15: close an order once every piece is issued and
-- the output is recorded. Its schedule is ready to ship; the sales order is
-- READY_TO_SHIP; logistics are told.
CREATE OR REPLACE FUNCTION public.fn2_complete_production(p_po_id UUID)
RETURNS public.fish_production_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_po      public.fish_production_orders := public.fn2_lock_po(v_company, p_po_id);
  v_issued  INTEGER;
  v_so      public.sales_orders;
BEGIN
  IF v_po.status = 'COMPLETED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_po.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  SELECT count(*) INTO v_issued FROM public.fish_piece_weights WHERE po_id = p_po_id AND issued_at IS NOT NULL;
  IF v_issued < v_po.pcs THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_WEIGHED', DETAIL = 'every piece must be issued';
  END IF;
  IF v_po.output_kg IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'output is required';
  END IF;

  UPDATE public.fish_production_orders
     SET status = 'COMPLETED', completed_at = NOW(), completed_by = auth.uid()
   WHERE id = p_po_id
  RETURNING * INTO v_po;
  PERFORM set_config('fish.v2_rpc', 'on', true);
  UPDATE public.sales_orders SET status = 'READY_TO_SHIP'
   WHERE id = v_po.so_id AND status IN ('CONFIRMED', 'IN_PRODUCTION')
  RETURNING * INTO v_so;
  IF v_so.id IS NULL THEN
    SELECT * INTO v_so FROM public.sales_orders WHERE id = v_po.so_id;
  END IF;
  PERFORM public.fn_notify_roles(v_company, ARRAY['logistics'], 'พร้อมจัดส่ง',
    format('%s ของ %s พร้อมส่ง', v_po.po_no, v_so.so_no), '/fish/deliveries');
  RETURN v_po;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_weigh(UUID, NUMERIC)                                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_update_weight(UUID, NUMERIC)                        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_issue(UUID)                                         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_record_output(UUID, NUMERIC, NUMERIC, TEXT)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn2_complete_production(UUID)                           FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_weigh(UUID, NUMERIC)                            TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_update_weight(UUID, NUMERIC)                    TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_issue(UUID)                                     TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_record_output(UUID, NUMERIC, NUMERIC, TEXT)     TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn2_complete_production(UUID)                       TO authenticated;

-- ── 4. Pool and sellable: issued pieces are no longer held ──────────────────
-- Same columns as v59.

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
  booked AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  ),
  issued AS (
    SELECT bl.lot_group_id, count(*) AS pcs
      FROM public.fish_piece_weights w
      JOIN public.fish_production_orders po ON po.id = w.po_id
      JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
      JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
     WHERE w.issued_at IS NOT NULL
       AND w.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  ),
  held AS (
    SELECT bk.lot_group_id, bk.pcs - COALESCE(i.pcs, 0) AS pcs
      FROM booked bk LEFT JOIN issued i ON i.lot_group_id = bk.lot_group_id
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
  booked AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  ),
  issued AS (
    SELECT bl.lot_group_id, count(*) AS pcs
      FROM public.fish_piece_weights w
      JOIN public.fish_production_orders po ON po.id = w.po_id
      JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
      JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
     WHERE w.issued_at IS NOT NULL
       AND w.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  ),
  held AS (
    SELECT bk.lot_group_id, bk.pcs - COALESCE(i.pcs, 0) AS pcs
      FROM booked bk LEFT JOIN issued i ON i.lot_group_id = bk.lot_group_id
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

-- ── 5. v2_production_orders: what production needs, no price (FR2-5.1) ─────
-- production, ho_sales, executive, admin; sales for their own orders.

DROP VIEW IF EXISTS public.v2_production_orders;
DROP FUNCTION IF EXISTS public.fn2_production_orders_rows();
CREATE FUNCTION public.fn2_production_orders_rows()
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
           max(c.name) FILTER (WHERE o.tier = 'TIER1_CUT')       AS t1,
           max(c.name) FILTER (WHERE o.tier = 'TIER2_PORTION')   AS t2,
           max(c.name) FILTER (WHERE o.tier = 'TIER3_BYPRODUCT') AS t3,
           max(c.name) FILTER (WHERE o.tier = 'PACKING')         AS pk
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

CREATE VIEW public.v2_production_orders WITH (security_invoker = on) AS
  SELECT * FROM public.fn2_production_orders_rows();
REVOKE ALL ON TABLE public.v2_production_orders FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.v2_production_orders FROM authenticated;
GRANT SELECT ON TABLE public.v2_production_orders TO authenticated;

-- ── 6. v2_so_lines: weighed pieces and the real amount (BR2-09) ─────────────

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
  amount            NUMERIC(14,2)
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
           COALESCE(a.adj, 0)::NUMERIC(12,2) AS adj,
           COALESCE(sl.price_per_kg, sl.base_price_per_kg + COALESCE(a.adj, 0))::NUMERIC(12,2) AS price,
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
         round(x.wkg * x.price, 2)::NUMERIC(14,2)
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

-- Rollback (only while no piece is weighed; then re-run v59 and v60 to put
-- back their pool, sellable, held and order-line functions):
--   DROP VIEW IF EXISTS public.v2_production_orders;
--   DROP FUNCTION IF EXISTS public.fn2_production_orders_rows();
--   DROP FUNCTION IF EXISTS public.fn2_complete_production(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_record_output(UUID, NUMERIC, NUMERIC, TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_issue(UUID);
--   DROP FUNCTION IF EXISTS public.fn2_update_weight(UUID, NUMERIC);
--   DROP FUNCTION IF EXISTS public.fn2_weigh(UUID, NUMERIC);
--   DROP FUNCTION IF EXISTS public.fn2_check_kg(NUMERIC, BOOLEAN);
--   DROP TRIGGER IF EXISTS trg_po_cancel_amount ON public.fish_production_orders;
--   DROP FUNCTION IF EXISTS public.fn_trg_po_cancel_amount();
--   DROP FUNCTION IF EXISTS public.fn2_lock_po(UUID, UUID);
--   DROP FUNCTION IF EXISTS public.fn2_refresh_so_amount(UUID);
--   DROP TABLE IF EXISTS public.fish_piece_weights;
--   ALTER TABLE public.fish_production_orders DROP CONSTRAINT IF EXISTS fish_production_orders_complete_ck;
--   ALTER TABLE public.fish_production_orders DROP CONSTRAINT IF EXISTS fish_production_orders_output_ck;
--   ALTER TABLE public.fish_production_orders DROP COLUMN IF EXISTS output_note;
--   ALTER TABLE public.fish_production_orders DROP COLUMN IF EXISTS byproduct_kg;
--   ALTER TABLE public.fish_production_orders DROP COLUMN IF EXISTS output_kg;
