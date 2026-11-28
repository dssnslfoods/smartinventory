-- ============================================================
-- NSL-IIP Migration v16: Lock down receive_po_line() and rls_auto_enable()
-- ============================================================
--
-- The last two `anon`-callable SECURITY DEFINER functions from the advisor.
--
-- 1. receive_po_line() — a real hole. SECURITY DEFINER, no caller check, no
--    company scope, reachable by `anon`. It inserts a Goods Receipt row into
--    inventory_transactions and advances purchase_order_lines /
--    purchase_orders, so anyone could have injected fake stock receipts into
--    the ledger without signing in. Both PO tables are currently empty, so
--    tightening it changes nothing in practice. The client wrapper
--    (useReceivePOLine in src/hooks/useSupabaseQuery.ts) is not used by any
--    screen today, and it already checks the returned error.
--
-- 2. rls_auto_enable() — flagged, but not actually reachable. It returns
--    `event_trigger`, and Postgres refuses to call an event trigger function
--    directly. It backs the live `ensure_rls` event trigger that enables RLS
--    on every new public table (which is why the v12/v13 tables came up with
--    RLS already on). Event triggers run as the trigger owner and need no
--    EXECUTE grant, so dropping the grants is free and silences the warning
--    without touching behaviour.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. receive_po_line: authenticate, authorize, scope to one company ────────

CREATE OR REPLACE FUNCTION public.receive_po_line(
  p_po_number  TEXT,
  p_item_code  TEXT,
  p_warehouse  TEXT,
  p_qty        NUMERIC,
  p_unit_price NUMERIC DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role      TEXT;
  v_company   UUID;
  v_trans_num BIGINT;
  v_line_id   BIGINT;
  v_ordered   NUMERIC;
  v_received  NUMERIC;
BEGIN
  -- Caller must be a signed-in, active user.
  SELECT role, company_id INTO v_role, v_company
  FROM user_profiles
  WHERE id = auth.uid() AND is_active;

  IF v_role IS NULL OR v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- Receiving goods writes the inventory ledger, so it needs the same standing
  -- as importing data: super_admin/admin, or a role the company granted
  -- action.import.execute.
  IF NOT (
    v_role IN ('super_admin', 'admin')
    OR EXISTS (
      SELECT 1 FROM role_permissions rp
      WHERE rp.company_id     = v_company
        AND rp.role           = v_role
        AND rp.permission_key = 'action.import.execute'
        AND rp.is_enabled
    )
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  -- Lock and fetch the PO line, within the caller's company only.
  SELECT id, ordered_qty, received_qty
    INTO v_line_id, v_ordered, v_received
  FROM purchase_order_lines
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
  FROM inventory_transactions
  WHERE company_id = v_company;

  INSERT INTO inventory_transactions (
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
      (SELECT moving_avg FROM items
        WHERE item_code = p_item_code AND company_id = v_company),
      0
    ),
    'In'
  );

  UPDATE purchase_order_lines
  SET received_qty = v_received + p_qty,
      status = CASE
        WHEN v_received + p_qty >= v_ordered THEN 'complete'
        ELSE 'partial'
      END
  WHERE id = v_line_id;

  UPDATE purchase_orders
  SET status = 'arrived',
      actual_arrival = CURRENT_DATE
  WHERE po_number  = p_po_number
    AND company_id = v_company
    AND NOT EXISTS (
      SELECT 1 FROM purchase_order_lines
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

-- ── 2. rls_auto_enable: no API role needs a grant ─────────────────────────────
-- The function body is left exactly as it is. The `ensure_rls` event trigger
-- keeps firing: event triggers execute as their owner, independently of these
-- grants.

REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- ============================================================
-- Done. v16:
--   ✓ receive_po_line() requires sign-in + action.import.execute (or admin),
--     validates qty, and is scoped to the caller's company on read and write
--   ✓ rls_auto_enable() unreachable from the API; ensure_rls untouched
--   ✓ no SECURITY DEFINER function added by this project is anon-callable
-- ============================================================
