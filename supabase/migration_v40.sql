-- ============================================================
-- NSL-IIP Migration v40: receiving goods follows the company's
--                        permission settings
-- ============================================================
--
-- receive_po_line() as it is live (v16), with these changes only:
--
--   * Permission: action.import.execute and menu.procurement.orders, both
--     resolved by user_has_permission() (v35), so role defaults and the
--     company's feature switches count, as in the rest of the app. Receiving
--     writes inventory_transactions, whose write rule is import.execute (v35);
--     the menu key is the switch v39 uses for orders and lines.
--       super_admin   as before
--       admin         unless the company has either key switched off
--       other roles   need both keys granted; the menu key is not a default
--   * Receipts of one company run one after another (advisory lock, released
--     at the end of the transaction), so two at the same time neither pick the
--     same trans_num nor miss that the order is now complete.
--   * Table names are qualified and pg_temp is searched last, as in v38.
--
-- Unchanged: signature, grants, quantity checks, error codes, tenant scope and
-- what is written. The caller must be signed in, active and have a company.
--
-- Needs v35 and v39. After v40 do not re-run v3, v5 or v16: they restore an
-- earlier body.
--
-- Applied 2026-12-01.
--
-- Run in Supabase SQL Editor. Idempotent. All or nothing.
--
-- ROLLBACK: re-run section 1 of v16 (CREATE OR REPLACE ... GRANT EXECUTE).
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.receive_po_line(
  p_po_number  TEXT,
  p_item_code  TEXT,
  p_warehouse  TEXT,
  p_qty        NUMERIC,
  p_unit_price NUMERIC DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company   UUID;
  v_trans_num BIGINT;
  v_line_id   BIGINT;
  v_ordered   NUMERIC;
  v_received  NUMERIC;
BEGIN
  -- Signed in, active and allowed to receive (v35 resolves all three).
  IF NOT (public.user_has_permission('action.import.execute')
          AND public.user_has_permission('menu.procurement.orders')) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- A user with no company has nothing to receive into.
  SELECT company_id INTO v_company FROM public.user_profiles WHERE id = auth.uid();
  IF v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  -- One receipt at a time per company. Taken before any row lock, so receipts
  -- always lock in the same order.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('receive_po_line:' || v_company::text, 0));

  -- Lock and fetch the PO line, within the caller's company only.
  SELECT id, ordered_qty, received_qty
    INTO v_line_id, v_ordered, v_received
  FROM public.purchase_order_lines
  WHERE po_number  = p_po_number
    AND item_code  = p_item_code
    AND warehouse  = p_warehouse
    AND company_id = v_company
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF (v_received + p_qty) > v_ordered THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  SELECT COALESCE(MAX(trans_num), 0) + 1 INTO v_trans_num
  FROM public.inventory_transactions
  WHERE company_id = v_company;

  INSERT INTO public.inventory_transactions (
    company_id, trans_num, doc_date, trans_type, warehouse,
    doc_line_num, item_code, in_qty, out_qty, amount, direction
  )
  VALUES (
    v_company,
    v_trans_num,
    CURRENT_DATE,
    20,            -- Goods Receipt PO
    p_warehouse,
    0,
    p_item_code,
    p_qty,
    0,
    p_qty * COALESCE(
      p_unit_price,
      (SELECT moving_avg FROM public.items
        WHERE item_code = p_item_code AND company_id = v_company),
      0
    ),
    'In'
  );

  UPDATE public.purchase_order_lines
  SET received_qty = v_received + p_qty,
      status = CASE
        WHEN v_received + p_qty >= v_ordered THEN 'complete'
        ELSE 'partial'
      END
  WHERE id = v_line_id
    AND company_id = v_company;

  UPDATE public.purchase_orders
  SET status = 'arrived',
      actual_arrival = CURRENT_DATE
  WHERE po_number  = p_po_number
    AND company_id = v_company
    AND NOT EXISTS (
      SELECT 1 FROM public.purchase_order_lines
      WHERE po_number  = p_po_number
        AND company_id = v_company
        AND status <> 'complete'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.receive_po_line(TEXT, TEXT, TEXT, NUMERIC, NUMERIC)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_po_line(TEXT, TEXT, TEXT, NUMERIC, NUMERIC)
  TO authenticated;

COMMIT;
