-- ============================================================================
-- v67 — SmartFishFlow v2, phase R11: adjust the pool by the piece
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-1.5 and appendix B #22. The
-- owner (2026-12-14): v1's FR-1.4 pool adjustment (fn_adjust_pool, v27) works
-- in kg on a whole lot, and the v2 ledger rule (v57) refuses it on a v2 lot,
-- so a v2 company had no way to take a dead or damaged fish out of stock.
--
-- fn2_adjust_pool(lot_group_id, pcs, reason) — admin only, a signed whole
-- number of pieces on one weight-class group of a lot that is IN_POOL:
--   * a reason is required (kept in pool_ledger.note, with created_by)
--   * a decrease may not take pieces that bookings hold, so it never breaks a
--     booking or a sales order (BR2-01: available = on hand − held)
--   * an increase only gives back pieces an earlier adjustment took: the
--     group's ADJUST rows may never add up to more than zero, so stock never
--     rises above what was received
--   * the ledger's kg is the receipt's estimate (v66): pieces taken out leave
--     with their share of what the group still holds (all of it with the last
--     piece), pieces given back come in at the class's middle kg
--   * cost per piece does not change: a write-off lowers the stock value
--     (rpt2_pool_summary = pieces on hand × cost per piece) and never touches
--     the margin, which counts issued pieces only
--
-- Additive: one new function. No table, view or existing function changes.
-- Idempotent.
-- ============================================================================

BEGIN;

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
    v_qty_kg := p_pcs * public.fn2_class_mid_kg(v_class);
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

COMMIT;

-- ── Rollback (run by hand) ───────────────────────────────────────────────────
-- The ADJUST rows stay in the append-only ledger; only the RPC goes.
-- DROP FUNCTION IF EXISTS public.fn2_adjust_pool(UUID, INTEGER, TEXT);
