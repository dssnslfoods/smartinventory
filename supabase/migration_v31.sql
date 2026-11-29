-- ============================================================
-- NSL-IIP Migration v31: Fish MRP — Phase P6, Module 5.0
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P6), FR-5.1–5.4, BR-09, A-08
--   v_so_for_production; fn_issue_fish / fn_record_output /
--   fn_complete_production. The D6 tables and PO creation (FR-5.1) came
--   with P5 (migration_v30, decision 1).
-- ============================================================
--
-- Depends on v12, v13, v14, v27–v30.
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-29):
--
--   1. Closing (FR-5.4) needs every line issued (> 0) and its output
--      recorded. A line may be issued below plan; when the order closes its
--      allocation becomes CONSUMED and the unissued rest returns to
--      available (BR-09), because a CONSUMED allocation holds nothing.
--   2. Closing leaves the SO's quantities and amount as confirmed. What was
--      really issued lives on production_order_lines.issued_qty_kg (and in
--      pool_ledger), which P8 uses for cost.
--   3. Output may exceed what was issued (ice, marinade); only output ≥ 0 is
--      enforced. The UI warns when yield passes 100 %.
--
-- BR-09 under concurrency: fn_issue_fish locks the lot row first (the same
-- order fn_allocate uses), then the allocation, the PO and the line, so two
-- issues against one line or lot are checked one after the other.
--
-- Stock effect of an issue: pool_ledger CONSUME −qty lowers on-hand, and
-- allocations.issued_kg +qty lowers held by the same amount, so available is
-- unchanged until the order closes.
--
-- v_so_for_production (SRS 6.3) carries no price or cost. production cannot
-- read sales_orders or auction_lots, so it reads through a SECURITY DEFINER
-- row function behind an invoker view, as v27–v29 do.
--
-- Notification text (SRS 5.8: order closed → logistics) is Thai data.
--
-- Additive only; nothing outside the Fish MRP tables is touched.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. v_so_for_production (SRS 6.3) ──────────────────────────────────────────
-- One row per production-order line of a live SO (CONFIRMED and later).
-- production, ho_sales, executive, admin.

CREATE OR REPLACE FUNCTION public.fn_so_for_production_rows()
RETURNS TABLE (
  po_id            UUID,
  company_id       UUID,
  po_no            TEXT,
  po_status        prod_status,
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  so_id            UUID,
  so_no            TEXT,
  so_status        so_status,
  customer_name    TEXT,
  delivery_date    DATE,
  delivery_address TEXT,
  so_note          TEXT,
  po_line_id       UUID,
  line_no          INT,
  lot_id           UUID,
  lot_no           TEXT,
  species          TEXT,
  allocation_no    TEXT,
  planned_qty_kg   NUMERIC(12,3),
  issued_qty_kg    NUMERIC(12,3),
  output_qty_kg    NUMERIC(12,3),
  output_note      TEXT,
  lot_on_hand_kg   NUMERIC(12,3)
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH me AS (SELECT public.app_current_role() AS role),
  bal AS (
    SELECT pl.lot_id, SUM(pl.qty_kg) AS on_hand FROM pool_ledger pl GROUP BY pl.lot_id
  )
  SELECT
    po.id, po.company_id, po.po_no, po.status, po.started_at, po.completed_at,
    so.id, so.so_no, so.status, c.name, so.delivery_date, so.delivery_address, so.note,
    pol.id, sol.line_no, pol.lot_id, l.lot_no, s.name_th, a.allocation_no,
    pol.planned_qty_kg, pol.issued_qty_kg, pol.output_qty_kg, pol.output_note,
    COALESCE(b.on_hand, 0)::NUMERIC(12,3)
  FROM production_orders po
  JOIN sales_orders so            ON so.id = po.so_id
  JOIN customers c                ON c.id = so.customer_id
  JOIN production_order_lines pol ON pol.po_id = po.id
  JOIN sales_order_lines sol      ON sol.id = pol.so_line_id
  JOIN auction_lots l             ON l.id = pol.lot_id
  JOIN fish_species s             ON s.id = l.species_id
  JOIN allocations a              ON a.id = pol.allocation_id
  LEFT JOIN bal b                 ON b.lot_id = pol.lot_id
  CROSS JOIN me
  WHERE so.status NOT IN ('DRAFT', 'CANCELLED')
    AND me.role IN ('production', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(po.company_id);
$$;

CREATE OR REPLACE VIEW v_so_for_production WITH (security_invoker = on) AS
  SELECT * FROM public.fn_so_for_production_rows();

-- ── 2. RPC FR-5.2 fn_issue_fish (BR-09) ───────────────────────────────────────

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

  -- Lock order: lot, allocation, PO, line (lot first, as fn_allocate does).
  PERFORM 1 FROM auction_lots WHERE id = v_line.lot_id FOR UPDATE;
  SELECT * INTO v_alloc FROM allocations WHERE id = v_line.allocation_id FOR UPDATE;
  SELECT * INTO v_po    FROM production_orders WHERE id = v_line.po_id FOR UPDATE;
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

-- ── 3. RPC FR-5.3 fn_record_output (A-08, decision 3) ─────────────────────────

CREATE OR REPLACE FUNCTION public.fn_record_output(
  p_po_line_id    UUID,
  p_output_qty_kg NUMERIC,
  p_note          TEXT DEFAULT NULL
)
RETURNS production_order_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['production', 'admin']::app_role[]);
  v_line    production_order_lines;
  v_po      production_orders;
BEGIN
  SELECT * INTO v_line FROM production_order_lines
  WHERE id = p_po_line_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  SELECT * INTO v_po FROM production_orders WHERE id = v_line.po_id FOR UPDATE;
  SELECT * INTO v_line FROM production_order_lines WHERE id = p_po_line_id FOR UPDATE;

  IF v_po.status = 'COMPLETED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_po.status <> 'IN_PROGRESS' OR v_line.issued_qty_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'issue fish first';
  END IF;
  IF p_output_qty_kg IS NULL OR p_output_qty_kg < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  UPDATE production_order_lines
     SET output_qty_kg = p_output_qty_kg, output_note = NULLIF(btrim(p_note), '')
   WHERE id = p_po_line_id
  RETURNING * INTO v_line;

  RETURN v_line;
END;
$$;

-- ── 4. RPC FR-5.4 fn_complete_production (BR-09, decisions 1–2) ───────────────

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

-- ── 5. Grants ─────────────────────────────────────────────────────────────────

REVOKE ALL ON TABLE v_so_for_production FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE v_so_for_production FROM authenticated;
GRANT SELECT ON TABLE v_so_for_production TO authenticated;

REVOKE ALL ON FUNCTION public.fn_so_for_production_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_so_for_production_rows() TO authenticated;

REVOKE ALL ON FUNCTION public.fn_issue_fish(UUID, NUMERIC)             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_record_output(UUID, NUMERIC, TEXT)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_complete_production(UUID)             FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_issue_fish(UUID, NUMERIC)          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_record_output(UUID, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_complete_production(UUID)          TO authenticated;

-- ============================================================
-- Done. v31 (P6, Module 5.0) adds:
--   ✓ v_so_for_production (no price, no cost)
--   ✓ fn_issue_fish: CONSUME ledger, issued_kg on allocation and line,
--     PO IN_PROGRESS / SO IN_PRODUCTION on the first issue (BR-09)
--   ✓ fn_record_output: output kg + note; yield shown in the UI (A-08)
--   ✓ fn_complete_production: allocations CONSUMED (rest back to
--     available), PO COMPLETED, SO READY_TO_SHIP, logistics notified
-- ============================================================
