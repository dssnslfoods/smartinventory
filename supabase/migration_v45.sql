-- ============================================================================
-- v45 — Fish MRP: a sales order may take part of an allocation
--
-- Agreed with the project owner 2026-12-02 (deviation 5 in CLAUDE.md). Changes
-- SRS A-06, BR-07 and BR-11 / A-13:
--
--   1. An SO line takes a quantity the sales user chooses, up to what the
--      allocation still has free. One allocation can feed several SOs, but
--      appears at most once on one SO.
--        free = qty_kg − issued_kg − open
--        open = Σ (line qty − issued on that line) over lines whose SO is not
--               CANCELLED and whose production order is not COMPLETED
--   2. What is not on any SO stays the sales user's allocation (still held,
--      not back in the pool). fn_release_allocation hands the free part back
--      to the pool when the sales user will not sell it.
--   3. Cancelling an SO no longer cancels its allocations: its lines simply
--      stop counting, so the quantity is free on the allocation again.
--   4. Completing production gives back the unissued part of its own lines
--      (BR-09, as before). The allocation becomes CONSUMED only when nothing
--      is left on it; otherwise it stays CONFIRMED with the rest.
--
--   fn_allocation_free_rows() returns the free quantity and the demand's
--   customer per allocation, for the SO line picker and the release button.
--
-- Depends on v29, v30, v33, v34. Idempotent. Re-run it after any re-run of
-- v30, v31 or v34: they restore the whole-allocation versions.
-- ============================================================================

BEGIN;

-- ── 1. One allocation may sit on several SO lines ───────────────────────────

ALTER TABLE public.sales_order_lines DROP CONSTRAINT IF EXISTS sales_order_lines_allocation_id_key;
CREATE INDEX IF NOT EXISTS sales_order_lines_allocation_idx ON public.sales_order_lines(allocation_id);
-- Still at most once per SO: a second pick of the same allocation is refused.
CREATE UNIQUE INDEX IF NOT EXISTS sales_order_lines_so_allocation_key
  ON public.sales_order_lines(so_id, allocation_id);

-- ── 2. Internal: what is on open SO lines, and what is free ─────────────────

CREATE OR REPLACE FUNCTION public.fn_alloc_open_kg(p_allocation_id UUID)
RETURNS NUMERIC
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(SUM(l.qty_kg - COALESCE(pol.issued_qty_kg, 0)), 0)
  FROM public.sales_order_lines l
  JOIN public.sales_orders so ON so.id = l.so_id
  LEFT JOIN public.production_order_lines pol ON pol.so_line_id = l.id
  LEFT JOIN public.production_orders po       ON po.id = pol.po_id
  WHERE l.allocation_id = p_allocation_id
    AND so.status <> 'CANCELLED'
    AND (po.id IS NULL OR po.status NOT IN ('COMPLETED', 'CANCELLED'))
    AND current_user NOT IN ('anon', 'authenticated');
$$;

REVOKE ALL ON FUNCTION public.fn_alloc_open_kg(UUID) FROM PUBLIC, anon, authenticated;

-- ── 3. fn_add_so_line: a chosen quantity, up to the free part ───────────────

DROP FUNCTION IF EXISTS public.fn_add_so_line(UUID, UUID);

CREATE OR REPLACE FUNCTION public.fn_add_so_line(p_so_id UUID, p_allocation_id UUID, p_qty_kg NUMERIC DEFAULT NULL)
RETURNS sales_order_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so    sales_orders := public.fn_so_for_write(p_so_id);
  v_alloc allocations;
  v_lot   auction_lots;
  v_price NUMERIC;
  v_free  NUMERIC;
  v_qty   NUMERIC;
  v_row   sales_order_lines;
BEGIN
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  SELECT * INTO v_alloc FROM allocations
  WHERE id = p_allocation_id AND company_id = v_so.company_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'allocation';
  END IF;
  IF v_alloc.sales_user_id <> v_so.sales_user_id THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
  END IF;
  IF v_alloc.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF EXISTS (SELECT 1 FROM sales_order_lines WHERE so_id = p_so_id AND allocation_id = p_allocation_id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'allocation already on this SO';
  END IF;

  v_free := v_alloc.qty_kg - v_alloc.issued_kg - public.fn_alloc_open_kg(p_allocation_id);
  IF v_free <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'nothing free on the allocation';
  END IF;
  v_qty := COALESCE(p_qty_kg, v_free);
  IF v_qty <= 0 OR v_qty > v_free OR v_qty <> round(v_qty, 3) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  v_price := public.fn_lot_approved_price(v_alloc.lot_id);
  IF v_price IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NO_APPROVED_PRICE';
  END IF;

  SELECT * INTO v_lot FROM auction_lots WHERE id = v_alloc.lot_id;

  INSERT INTO sales_order_lines (company_id, so_id, line_no, allocation_id, lot_id, species_id, qty_kg, price_per_kg)
  VALUES (v_so.company_id, p_so_id,
          COALESCE((SELECT MAX(line_no) FROM sales_order_lines WHERE so_id = p_so_id), 0) + 1,
          p_allocation_id, v_alloc.lot_id, v_lot.species_id, v_qty, v_price)
  RETURNING * INTO v_row;

  UPDATE sales_orders
     SET total_amount = (SELECT COALESCE(SUM(line_amount), 0) FROM sales_order_lines WHERE so_id = p_so_id)
   WHERE id = p_so_id;

  RETURN v_row;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'allocation already on this SO';
END;
$$;

REVOKE ALL ON FUNCTION public.fn_add_so_line(UUID, UUID, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_add_so_line(UUID, UUID, NUMERIC) TO authenticated;

-- ── 4. fn_confirm_so: the open lines fit in the allocation ──────────────────
-- v30 body; only the per-line allocation check changes.

CREATE OR REPLACE FUNCTION public.fn_confirm_so(p_so_id UUID)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so    sales_orders := public.fn_so_for_write(p_so_id);
  v_line  sales_order_lines;
  v_alloc allocations;
  v_price NUMERIC;
  v_po_id UUID;
  v_po_no TEXT;
  v_n     INT := 0;
BEGIN
  IF v_so.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;

  -- Allocations can now be shared by SOs, so take their locks in one order
  -- (by id) before walking the lines: two confirms never wait on each other.
  PERFORM 1 FROM allocations
   WHERE id IN (SELECT allocation_id FROM sales_order_lines WHERE so_id = p_so_id)
   ORDER BY id
   FOR UPDATE;

  FOR v_line IN SELECT * FROM sales_order_lines WHERE so_id = p_so_id ORDER BY line_no FOR UPDATE LOOP
    v_n := v_n + 1;
    SELECT * INTO v_alloc FROM allocations WHERE id = v_line.allocation_id FOR UPDATE;
    -- Open lines include this one, so the allocation is not over-committed.
    IF v_alloc.status <> 'CONFIRMED' OR v_alloc.sales_user_id <> v_so.sales_user_id
       OR public.fn_alloc_open_kg(v_alloc.id) > v_alloc.qty_kg - v_alloc.issued_kg THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'line ' || v_line.line_no;
    END IF;
    v_price := public.fn_lot_approved_price(v_line.lot_id);
    IF v_price IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NO_APPROVED_PRICE', DETAIL = 'line ' || v_line.line_no;
    END IF;
    IF v_price <> v_line.price_per_kg THEN
      UPDATE sales_order_lines SET price_per_kg = v_price WHERE id = v_line.id;
    END IF;
  END LOOP;

  IF v_n = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'no lines';
  END IF;

  UPDATE sales_orders SET
    status       = 'CONFIRMED',
    confirmed_at = NOW(),
    total_amount = (SELECT COALESCE(SUM(line_amount), 0) FROM sales_order_lines WHERE so_id = p_so_id)
  WHERE id = p_so_id
  RETURNING * INTO v_so;

  -- BR-08 / FR-5.1: the production order, in the same transaction.
  v_po_no := public.fn_next_doc_no('PO');
  INSERT INTO production_orders (company_id, po_no, so_id)
  VALUES (v_so.company_id, v_po_no, p_so_id)
  RETURNING id INTO v_po_id;

  INSERT INTO production_order_lines (company_id, po_id, so_line_id, allocation_id, lot_id, planned_qty_kg)
  SELECT v_so.company_id, v_po_id, l.id, l.allocation_id, l.lot_id, l.qty_kg
  FROM sales_order_lines l WHERE l.so_id = p_so_id ORDER BY l.line_no;

  PERFORM public.fn_notify_roles(
    v_so.company_id, ARRAY['production'],
    'มีใบสั่งผลิตใหม่',
    v_po_no || ' จากใบสั่งขาย ' || v_so.so_no || ' ส่ง ' || to_char(v_so.delivery_date, 'DD/MM/YYYY'),
    '/fish/production'
  );

  RETURN v_so;
END;
$$;

-- ── 5. fn_cancel_so: allocations stay with the sales user ───────────────────
-- v30 body without the allocation and demand updates (point 3).

CREATE OR REPLACE FUNCTION public.fn_cancel_so(p_so_id UUID, p_reason TEXT)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so sales_orders := public.fn_so_for_write(p_so_id);
  v_po production_orders;
BEGIN
  IF v_so.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_so.status NOT IN ('DRAFT', 'CONFIRMED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  SELECT * INTO v_po FROM production_orders WHERE so_id = p_so_id FOR UPDATE;
  IF FOUND THEN
    -- Before fish is issued only (BR-11).
    IF v_po.status <> 'PLANNED'
       OR EXISTS (SELECT 1 FROM production_order_lines WHERE po_id = v_po.id AND issued_qty_kg > 0) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'production has started';
    END IF;
    UPDATE production_orders SET status = 'CANCELLED' WHERE id = v_po.id;
  END IF;

  UPDATE sales_orders SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_so_id
  RETURNING * INTO v_so;

  RETURN v_so;
END;
$$;

-- ── 6. fn_complete_production: CONSUMED only when nothing is left ───────────
-- v34 body; only the allocation update changes (point 4).

CREATE OR REPLACE FUNCTION public.fn_complete_production(p_po_id UUID)
RETURNS production_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company  UUID := public.fn_fish_require_role(ARRAY['production', 'admin']::app_role[]);
  v_po       production_orders;
  v_so       sales_orders;
  v_alloc    allocations;
  v_unissued NUMERIC;
BEGIN
  -- Lock order: SO, PO, then the allocations.
  PERFORM 1 FROM sales_orders so JOIN production_orders po ON po.so_id = so.id
   WHERE po.id = p_po_id AND po.company_id = v_company
   FOR UPDATE OF so;
  SELECT * INTO v_po FROM production_orders
  WHERE id = p_po_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_po.status = 'COMPLETED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_po.status <> 'IN_PROGRESS' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF EXISTS (SELECT 1 FROM production_order_lines
             WHERE po_id = p_po_id AND (issued_qty_kg <= 0 OR output_qty_kg IS NULL)) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'every line needs an issue and an output';
  END IF;

  UPDATE production_orders
     SET status = 'COMPLETED', completed_at = NOW(), completed_by = auth.uid()
   WHERE id = p_po_id
  RETURNING * INTO v_po;

  -- BR-09: the unissued part of this order's lines is available again. The
  -- allocation is CONSUMED when that leaves nothing on it; otherwise it keeps
  -- the rest (other open SOs, or the sales user's free part).
  FOR v_alloc IN
    SELECT a.* FROM allocations a
    WHERE a.id IN (SELECT allocation_id FROM production_order_lines WHERE po_id = p_po_id)
      AND a.status = 'CONFIRMED'
    ORDER BY a.id
    FOR UPDATE OF a
  LOOP
    SELECT COALESCE(SUM(planned_qty_kg - issued_qty_kg), 0) INTO v_unissued
    FROM production_order_lines WHERE po_id = p_po_id AND allocation_id = v_alloc.id;

    IF v_alloc.qty_kg - v_alloc.issued_kg - v_unissued <= 0
       AND public.fn_alloc_open_kg(v_alloc.id) = 0 THEN
      UPDATE allocations SET status = 'CONSUMED' WHERE id = v_alloc.id;
    ELSIF v_unissued > 0 THEN
      UPDATE allocations SET qty_kg = qty_kg - v_unissued WHERE id = v_alloc.id;
      -- Less now covers the demand, which may be open again.
      PERFORM public.fn_refresh_demand(v_alloc.demand_id);
    END IF;
  END LOOP;

  UPDATE sales_orders SET status = 'READY_TO_SHIP'
   WHERE id = v_po.so_id AND status IN ('CONFIRMED', 'IN_PRODUCTION')
  RETURNING * INTO v_so;

  PERFORM public.fn_notify_roles(
    v_po.company_id, ARRAY['logistics'],
    'ใบสั่งขายพร้อมจัดส่ง',
    COALESCE(v_so.so_no, '') || ' ผลิตเสร็จแล้ว (' || v_po.po_no || ') ส่ง '
      || COALESCE(to_char(v_so.delivery_date, 'DD/MM/YYYY'), '-'),
    '/fish/deliveries'
  );

  RETURN v_po;
END;
$$;

-- ── 7. fn_release_allocation: the free part back to the pool ────────────────

CREATE OR REPLACE FUNCTION public.fn_release_allocation(p_id UUID, p_reason TEXT DEFAULT NULL)
RETURNS allocations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID     := public.fn_fish_require_role(ARRAY['sales', 'admin']::app_role[]);
  v_role    app_role := public.app_current_role();
  v_row     allocations;
  v_open    NUMERIC;
  v_free    NUMERIC;
  v_reason  TEXT     := NULLIF(btrim(p_reason), '');
BEGIN
  SELECT * INTO v_row FROM allocations
  WHERE id = p_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_role = 'sales' AND v_row.sales_user_id <> auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
  END IF;
  IF v_row.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  v_open := public.fn_alloc_open_kg(p_id);
  v_free := v_row.qty_kg - v_row.issued_kg - v_open;
  IF v_free <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'nothing free on the allocation';
  END IF;

  IF v_open > 0 THEN
    -- Still feeding an SO: keep what it needs.
    UPDATE allocations SET qty_kg = qty_kg - v_free, cancel_reason = COALESCE(v_reason, cancel_reason)
     WHERE id = p_id RETURNING * INTO v_row;
  ELSIF v_row.issued_kg > 0 THEN
    UPDATE allocations SET qty_kg = issued_kg, status = 'CONSUMED', cancel_reason = COALESCE(v_reason, cancel_reason)
     WHERE id = p_id RETURNING * INTO v_row;
  ELSE
    UPDATE allocations SET status = 'CANCELLED', cancel_reason = COALESCE(v_reason, 'คืนสิทธิเข้า Pool')
     WHERE id = p_id RETURNING * INTO v_row;
  END IF;

  PERFORM public.fn_refresh_demand(v_row.demand_id);

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_release_allocation(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_release_allocation(UUID, TEXT) TO authenticated;

-- ── 8. Free quantity per allocation, for the picker and the release button ──
-- Same rows as fn_allocation_rows (v33). No cost column.

CREATE OR REPLACE FUNCTION public.fn_allocation_free_rows()
RETURNS TABLE (allocation_id UUID, free_kg NUMERIC, customer_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid)
  SELECT a.id,
         CASE WHEN a.status = 'CONFIRMED'
              THEN GREATEST(a.qty_kg - a.issued_kg - public.fn_alloc_open_kg(a.id), 0)
              ELSE 0 END::NUMERIC(12,3),
         d.customer_id
  FROM public.allocations a
  LEFT JOIN public.fish_demands d ON d.id = a.demand_id
  CROSS JOIN me
  WHERE a.company_id IN (SELECT public.app_visible_companies())
    AND (me.role IN ('purchase', 'ho_sales', 'executive', 'admin')
         OR (me.role = 'sales' AND a.sales_user_id = me.uid));
$$;

REVOKE ALL ON FUNCTION public.fn_allocation_free_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_allocation_free_rows() TO authenticated;

COMMIT;

-- Rollback: re-run v30 sections 7–10 and v34 (they restore the whole-allocation
-- functions), then
--   BEGIN;
--   DROP FUNCTION IF EXISTS public.fn_add_so_line(UUID, UUID, NUMERIC);
--   DROP FUNCTION IF EXISTS public.fn_release_allocation(UUID, TEXT);
--   DROP FUNCTION IF EXISTS public.fn_allocation_free_rows();
--   DROP FUNCTION IF EXISTS public.fn_alloc_open_kg(UUID);
--   DROP INDEX IF EXISTS public.sales_order_lines_so_allocation_key;
--   -- Only while no allocation sits on two SO lines:
--   ALTER TABLE public.sales_order_lines ADD CONSTRAINT sales_order_lines_allocation_id_key UNIQUE (allocation_id);
--   COMMIT;
