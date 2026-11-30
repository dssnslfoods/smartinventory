-- ============================================================
-- NSL-IIP Migration v34: Fish MRP — one lock order for production
-- ============================================================
--
-- Depends on v31. Changes the two bodies below and nothing else.
--
-- fn_issue_fish locked the allocation before the PO, while
-- fn_complete_production and fn_cancel_so lock the PO before the allocations
-- and fn_cancel_so locks the SO before the PO. Two of them at once on one
-- order could deadlock, and Postgres then aborts one. Every function now
-- locks in the order fn_cancel_so (v30) uses, with the lot added before the
-- allocation as fn_allocate (v29) does:
--
--   sales order → production order → lot → allocation → line
--
-- Re-running v31 restores the old bodies: re-run v34 after it.
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

CREATE OR REPLACE FUNCTION public.fn_issue_fish(p_po_line_id UUID, p_qty_kg NUMERIC)
RETURNS production_order_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['production', 'admin']::app_role[]);
  v_line    production_order_lines;
  v_po      production_orders;
  v_alloc   allocations;
  v_on_hand NUMERIC;
BEGIN
  SELECT * INTO v_line FROM production_order_lines
  WHERE id = p_po_line_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  -- Lock order: SO, PO, lot, allocation, line.
  PERFORM 1 FROM sales_orders so JOIN production_orders po ON po.so_id = so.id
   WHERE po.id = v_line.po_id FOR UPDATE OF so;
  SELECT * INTO v_po    FROM production_orders WHERE id = v_line.po_id FOR UPDATE;
  PERFORM 1 FROM auction_lots WHERE id = v_line.lot_id FOR UPDATE;
  SELECT * INTO v_alloc FROM allocations WHERE id = v_line.allocation_id FOR UPDATE;
  SELECT * INTO v_line  FROM production_order_lines WHERE id = p_po_line_id FOR UPDATE;

  IF v_po.status = 'COMPLETED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_po.status NOT IN ('PLANNED', 'IN_PROGRESS') OR v_alloc.status <> 'CONFIRMED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_qty_kg IS NULL OR p_qty_kg <= 0
     OR p_qty_kg > v_line.planned_qty_kg - v_line.issued_qty_kg
     OR p_qty_kg > v_alloc.qty_kg - v_alloc.issued_kg THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  SELECT COALESCE(SUM(qty_kg), 0) INTO v_on_hand FROM pool_ledger WHERE lot_id = v_line.lot_id;
  IF p_qty_kg > v_on_hand THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
  END IF;

  INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg, ref_type, ref_id, note, created_by)
  VALUES (v_company, v_line.lot_id, 'CONSUME', -p_qty_kg, 'production_order_lines', p_po_line_id,
          v_po.po_no, auth.uid());

  UPDATE allocations SET issued_kg = issued_kg + p_qty_kg WHERE id = v_alloc.id;

  UPDATE production_order_lines SET issued_qty_kg = issued_qty_kg + p_qty_kg
   WHERE id = p_po_line_id
  RETURNING * INTO v_line;

  IF v_po.status = 'PLANNED' THEN
    UPDATE production_orders SET status = 'IN_PROGRESS', started_at = NOW() WHERE id = v_po.id;
    UPDATE sales_orders SET status = 'IN_PRODUCTION' WHERE id = v_po.so_id AND status = 'CONFIRMED';
  END IF;

  RETURN v_line;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_complete_production(p_po_id UUID)
RETURNS production_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['production', 'admin']::app_role[]);
  v_po      production_orders;
  v_so      sales_orders;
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

  -- BR-09: CONSUMED holds nothing, so any unissued quantity is available again.
  UPDATE allocations a SET status = 'CONSUMED'
    FROM production_order_lines pol
   WHERE pol.po_id = p_po_id AND a.id = pol.allocation_id AND a.status = 'CONFIRMED';

  UPDATE production_orders
     SET status = 'COMPLETED', completed_at = NOW(), completed_by = auth.uid()
   WHERE id = p_po_id
  RETURNING * INTO v_po;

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

REVOKE ALL ON FUNCTION public.fn_issue_fish(UUID, NUMERIC)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_complete_production(UUID)    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_issue_fish(UUID, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_complete_production(UUID) TO authenticated;
