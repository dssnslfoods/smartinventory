-- ============================================================================
-- v50 — Fish MRP: a direct price no longer needs a reason
--
-- fn_set_lot_price (v28, FR-2.6) refused an empty reason. The owner agreed on
-- 2026-12-02 that an executive setting a lot's price directly may leave the
-- reason out; when given it is still kept in price_requests.decision_note,
-- which has always been nullable. Everything else is unchanged: executive or
-- admin only, the lot must be IN_POOL, the price must not be negative, the
-- pending request and the current price are SUPERSEDED (BR-14), and purchase
-- and ho_sales are notified.
--
-- Depends on v28. Idempotent. Re-run it after any re-run of v28.
-- Additive: no DDL on an existing table, no change to Smart Inventory.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_set_lot_price(
  p_lot_id       UUID,
  p_price_per_kg NUMERIC,
  p_reason       TEXT
)
RETURNS price_requests
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'admin']::app_role[]);
  v_lot     public.auction_lots;
  v_row     public.price_requests;
BEGIN
  SELECT * INTO v_lot FROM public.auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_lot.status <> 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  -- BR-14: the open request and the current price both give way.
  UPDATE public.price_requests SET status = 'SUPERSEDED'
   WHERE lot_id = p_lot_id AND status IN ('PENDING', 'APPROVED');

  -- v50: the reason is optional; a blank one is stored as NULL.
  INSERT INTO public.price_requests (
    company_id, lot_id, requested_by, source, cost_per_kg_snapshot,
    status, approved_price_per_kg, decided_by, decided_at, decision_note
  ) VALUES (
    v_company, p_lot_id, NULL, 'DIRECT', v_lot.cost_per_kg,
    'APPROVED', p_price_per_kg, auth.uid(), NOW(), NULLIF(btrim(p_reason), '')
  )
  RETURNING * INTO v_row;

  PERFORM public.fn_notify_roles(
    v_company, ARRAY['purchase', 'ho_sales'],
    'ผู้บริหารกำหนดราคาขาย',
    'ล็อต ' || v_lot.lot_no || ' ราคา ' || to_char(p_price_per_kg, 'FM999,999,990.00') || ' บาท/กก.',
    '/fish/pricing'
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_set_lot_price(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_lot_price(UUID, NUMERIC, TEXT) TO authenticated;

COMMIT;

-- ============================================================
-- Done. v50 makes the reason of a DIRECT price (FR-2.6) optional.
-- ============================================================
