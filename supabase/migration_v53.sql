-- ============================================================================
-- v53 — Fish MRP: a sales order confirms only with its whole kg split
--
-- Agreed with the owner on 2026-12-02 (tightens v52):
--   * every sales order names its processing for every kilogram it sells —
--     a whole-fish order uses "ทั้งตัว (ไม่แปรรูป)" (WHOLE) for the full kg;
--   * an order leaves DRAFT only when its split adds up to exactly what its
--     lines sell (all lines, every lot) — not less, not more.
--
-- While DRAFT, fn_set_so_processing still saves a split smaller than the
-- order, so a user can save part of it and finish later. Orders already past
-- DRAFT are not touched.
--
-- 1. fn_trg_so_processing_fits — requires equality instead of "no more than"
--
-- Depends on v52. Idempotent. Changes only the body of v52's trigger
-- function; the trigger itself stays as v52 created it.
-- Re-run v53 after any re-run of v52.
-- ============================================================================

BEGIN;

-- ── 1. Guard: an order leaves DRAFT only with its whole kg split ───────────

CREATE OR REPLACE FUNCTION public.fn_trg_so_processing_fits()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_split   NUMERIC;
  v_ordered NUMERIC;
BEGIN
  SELECT COALESCE(SUM(p.qty_kg), 0) INTO v_split
    FROM public.sales_order_processing p WHERE p.so_id = NEW.id;
  SELECT COALESCE(SUM(l.qty_kg), 0) INTO v_ordered
    FROM public.sales_order_lines l WHERE l.so_id = NEW.id;
  IF v_split > v_ordered THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'processing exceeds ordered';
  END IF;
  IF v_split < v_ordered THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'processing must cover the whole order';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_so_processing_fits() FROM PUBLIC, anon, authenticated;

COMMIT;

-- Rollback (back to v52's "no more than"): re-run migration_v52.sql.
