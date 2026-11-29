-- ============================================================
-- NSL-IIP Migration v30: Fish MRP — Phase P5, Module 4.0
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P5), FR-4.1–4.5, BR-07, BR-08,
--      BR-11, A-06, A-13
--   D5 sales_orders, sales_order_lines; D6 production_orders,
--   production_order_lines (tables only);
--   fn_create_so / fn_add_so_line / fn_remove_so_line / fn_confirm_so /
--   fn_cancel_so; fn_cancel_allocation now refuses an allocation an SO holds.
-- ============================================================
--
-- Depends on v12, v13, v14, v27, v28, v29.
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-29):
--
--   1. Phase boundary. P5's definition of done is "confirming an SO creates
--      the production order" (BR-08, FR-5.1), but SRS 9.2 lists the D6 tables
--      under P6. This migration creates production_orders and
--      production_order_lines (SRS 6.2) with their RLS, and fn_confirm_so
--      fills them. Issue, output and close (FR-5.2–5.4), v_so_for_production
--      and the /production pages stay in P6.
--   2. Price. fn_add_so_line takes the lot's current approved price (BR-07),
--      and fn_confirm_so takes it again for every line, so the price is
--      fixed at confirmation. A lot with no approved price by then fails
--      with E_NO_APPROVED_PRICE.
--   3. Ownership. sales creates SOs for itself. admin may create one for a
--      named sales user (p_sales_user_id), who then owns it; admin may also
--      add / remove lines, confirm and cancel any SO of its company.
--
-- BR-07: a line's allocation must be CONFIRMED, belong to the SO's owner
-- (E_NOT_OWNER otherwise), sit on no other SO line (E_INVALID_STATE; enforced
-- by a unique key) and have an approved price. qty = the allocation's
-- remaining quantity, never typed in (A-06).
--
-- BR-11 / A-13: cancelling a DRAFT or CONFIRMED SO cancels its allocations
-- (fish back to available) and a PLANNED production order. Once production
-- has started the SO cannot be cancelled.
--
-- fn_cancel_allocation (v29) is replaced to refuse an allocation that a live
-- SO line holds: cancel the SO instead. The rest of its body is unchanged.
--
-- Notification text (SRS 5.8: SO confirmed → production) is Thai data, as in
-- v28.
--
-- Additive only; nothing outside the Fish MRP tables is touched.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. D5 sales_orders (SRS 6.2, FR-4.1) ──────────────────────────────────────

CREATE TABLE IF NOT EXISTS sales_orders (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL DEFAULT public.get_my_company_id()
                     REFERENCES companies(id) ON DELETE CASCADE,
  so_no            TEXT NOT NULL,
  customer_id      UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  sales_user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  order_date       DATE NOT NULL,
  delivery_date    DATE NOT NULL,
  delivery_address TEXT,
  status           so_status NOT NULL DEFAULT 'DRAFT',
  total_amount     NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  note             TEXT,
  confirmed_at     TIMESTAMPTZ,
  cancel_reason    TEXT,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, so_no),
  CONSTRAINT sales_orders_dates_ck   CHECK (delivery_date >= order_date),
  CONSTRAINT sales_orders_confirm_ck CHECK (status IN ('DRAFT', 'CANCELLED') OR confirmed_at IS NOT NULL),
  CONSTRAINT sales_orders_cancel_ck  CHECK (status <> 'CANCELLED' OR NULLIF(btrim(cancel_reason), '') IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS sales_orders_sales_status_idx   ON sales_orders(sales_user_id, status);
CREATE INDEX IF NOT EXISTS sales_orders_company_status_idx ON sales_orders(company_id, status);
CREATE INDEX IF NOT EXISTS sales_orders_customer_idx       ON sales_orders(customer_id);
CREATE INDEX IF NOT EXISTS sales_orders_created_by_idx     ON sales_orders(created_by);

-- ── 2. D5 sales_order_lines (SRS 6.2, FR-4.2) ─────────────────────────────────

CREATE TABLE IF NOT EXISTS sales_order_lines (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES companies(id) ON DELETE CASCADE,
  so_id         UUID NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  line_no       INT  NOT NULL CHECK (line_no > 0),
  allocation_id UUID NOT NULL UNIQUE REFERENCES allocations(id) ON DELETE RESTRICT,
  lot_id        UUID NOT NULL REFERENCES auction_lots(id) ON DELETE RESTRICT,
  species_id    UUID NOT NULL REFERENCES fish_species(id) ON DELETE RESTRICT,
  qty_kg        NUMERIC(12,3) NOT NULL CHECK (qty_kg > 0),
  price_per_kg  NUMERIC(12,2) NOT NULL CHECK (price_per_kg >= 0),
  line_amount   NUMERIC(14,2) GENERATED ALWAYS AS (qty_kg * price_per_kg) STORED,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (so_id, line_no)
);

CREATE INDEX IF NOT EXISTS sales_order_lines_lot_idx     ON sales_order_lines(lot_id);
CREATE INDEX IF NOT EXISTS sales_order_lines_species_idx ON sales_order_lines(species_id);
CREATE INDEX IF NOT EXISTS sales_order_lines_company_idx ON sales_order_lines(company_id);

-- ── 3. D6 production_orders / production_order_lines (SRS 6.2; decision 1) ───

CREATE TABLE IF NOT EXISTS production_orders (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL DEFAULT public.get_my_company_id()
                 REFERENCES companies(id) ON DELETE CASCADE,
  po_no        TEXT NOT NULL,
  so_id        UUID NOT NULL UNIQUE REFERENCES sales_orders(id) ON DELETE RESTRICT,
  status       prod_status NOT NULL DEFAULT 'PLANNED',
  started_at   TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  completed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, po_no)
);

CREATE INDEX IF NOT EXISTS production_orders_company_status_idx ON production_orders(company_id, status);
CREATE INDEX IF NOT EXISTS production_orders_completed_by_idx   ON production_orders(completed_by);

CREATE TABLE IF NOT EXISTS production_order_lines (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID NOT NULL DEFAULT public.get_my_company_id()
                   REFERENCES companies(id) ON DELETE CASCADE,
  po_id          UUID NOT NULL REFERENCES production_orders(id) ON DELETE CASCADE,
  so_line_id     UUID NOT NULL UNIQUE REFERENCES sales_order_lines(id) ON DELETE RESTRICT,
  allocation_id  UUID NOT NULL REFERENCES allocations(id) ON DELETE RESTRICT,
  lot_id         UUID NOT NULL REFERENCES auction_lots(id) ON DELETE RESTRICT,
  planned_qty_kg NUMERIC(12,3) NOT NULL CHECK (planned_qty_kg > 0),
  issued_qty_kg  NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (issued_qty_kg >= 0),
  output_qty_kg  NUMERIC(12,3) CHECK (output_qty_kg >= 0),
  output_note    TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT production_order_lines_issued_ck CHECK (issued_qty_kg <= planned_qty_kg)
);

CREATE INDEX IF NOT EXISTS production_order_lines_po_idx         ON production_order_lines(po_id);
CREATE INDEX IF NOT EXISTS production_order_lines_allocation_idx ON production_order_lines(allocation_id);
CREATE INDEX IF NOT EXISTS production_order_lines_lot_idx        ON production_order_lines(lot_id);
CREATE INDEX IF NOT EXISTS production_order_lines_company_idx    ON production_order_lines(company_id);

-- ── 4. updated_at + audit (BR-12) ─────────────────────────────────────────────

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_orders', 'sales_order_lines', 'production_orders', 'production_order_lines'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_set_updated_at ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON %I
                      FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at()', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_audit ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON %I
                      FOR EACH ROW EXECUTE FUNCTION fn_trg_audit()', t);
  END LOOP;
END $$;

-- ── 5. Internal helpers ───────────────────────────────────────────────────────

-- Lock an SO the caller may change: the owning sales user, or admin of the
-- same company (decision 3). Raises E_NOT_FOUND / E_NOT_OWNER.
CREATE OR REPLACE FUNCTION public.fn_so_for_write(p_so_id UUID)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID     := public.fn_fish_require_role(ARRAY['sales', 'admin']::app_role[]);
  v_role    app_role := public.app_current_role();
  v_so      sales_orders;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT * INTO v_so FROM sales_orders
  WHERE id = p_so_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_role = 'sales' AND v_so.sales_user_id <> auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
  END IF;
  RETURN v_so;
END;
$$;

-- The lot's current approved price, or NULL (v_lot_current_price, internal).
CREATE OR REPLACE FUNCTION public.fn_lot_approved_price(p_lot_id UUID)
RETURNS NUMERIC
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT approved_price_per_kg FROM price_requests
  WHERE lot_id = p_lot_id AND status = 'APPROVED'
    AND current_user NOT IN ('anon', 'authenticated');
$$;

-- ── 6. RPC FR-4.1 fn_create_so ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_create_so(
  p_customer_id      UUID,
  p_delivery_date    DATE,
  p_delivery_address TEXT    DEFAULT NULL,
  p_note             TEXT    DEFAULT NULL,
  p_order_date       DATE    DEFAULT NULL,
  p_sales_user_id    UUID    DEFAULT NULL
)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company  UUID     := public.fn_fish_require_role(ARRAY['sales', 'admin']::app_role[]);
  v_role     app_role := public.app_current_role();
  v_owner    UUID;
  v_customer customers;
  v_order    DATE     := COALESCE(p_order_date, (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE);
  v_row      sales_orders;
BEGIN
  -- Decision 3: sales owns what it creates; admin names the owner.
  IF v_role = 'sales' THEN
    IF p_sales_user_id IS NOT NULL AND p_sales_user_id <> auth.uid() THEN
      RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
    END IF;
    v_owner := auth.uid();
  ELSE
    IF p_sales_user_id IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'sales user is required';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM user_module_roles umr
      JOIN user_profiles up ON up.id = umr.user_id AND up.is_active
      WHERE umr.user_id = p_sales_user_id AND umr.company_id = v_company
        AND umr.module_key = 'fish_mrp' AND umr.module_role = 'sales'
    ) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'sales user';
    END IF;
    v_owner := p_sales_user_id;
  END IF;

  SELECT * INTO v_customer FROM customers
  WHERE id = p_customer_id AND company_id = v_company AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'customer';
  END IF;
  IF p_delivery_date IS NULL OR p_delivery_date < v_order THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'delivery_date';
  END IF;

  INSERT INTO sales_orders (company_id, so_no, customer_id, sales_user_id, order_date,
                            delivery_date, delivery_address, note, created_by)
  VALUES (v_company, public.fn_next_doc_no('SO'), p_customer_id, v_owner, v_order,
          p_delivery_date,
          COALESCE(NULLIF(btrim(p_delivery_address), ''), v_customer.address),
          NULLIF(btrim(p_note), ''), auth.uid())
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ── 7. RPC FR-4.2 fn_add_so_line / fn_remove_so_line (BR-07) ──────────────────

CREATE OR REPLACE FUNCTION public.fn_add_so_line(p_so_id UUID, p_allocation_id UUID)
RETURNS sales_order_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_so    sales_orders := public.fn_so_for_write(p_so_id);
  v_alloc allocations;
  v_lot   auction_lots;
  v_price NUMERIC;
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
  IF v_alloc.status <> 'CONFIRMED' OR v_alloc.qty_kg - v_alloc.issued_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF EXISTS (SELECT 1 FROM sales_order_lines WHERE allocation_id = p_allocation_id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'allocation already on an SO';
  END IF;

  v_price := public.fn_lot_approved_price(v_alloc.lot_id);
  IF v_price IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NO_APPROVED_PRICE';
  END IF;

  SELECT * INTO v_lot FROM auction_lots WHERE id = v_alloc.lot_id;

  INSERT INTO sales_order_lines (company_id, so_id, line_no, allocation_id, lot_id, species_id, qty_kg, price_per_kg)
  VALUES (v_so.company_id, p_so_id,
          COALESCE((SELECT MAX(line_no) FROM sales_order_lines WHERE so_id = p_so_id), 0) + 1,
          p_allocation_id, v_alloc.lot_id, v_lot.species_id,
          v_alloc.qty_kg - v_alloc.issued_kg, v_price)
  RETURNING * INTO v_row;

  UPDATE sales_orders
     SET total_amount = (SELECT COALESCE(SUM(line_amount), 0) FROM sales_order_lines WHERE so_id = p_so_id)
   WHERE id = p_so_id;

  RETURN v_row;
EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'allocation already on an SO';
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_remove_so_line(p_line_id UUID)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['sales', 'admin']::app_role[]);
  v_so_id   UUID;
  v_so      sales_orders;
BEGIN
  SELECT so_id INTO v_so_id FROM sales_order_lines WHERE id = p_line_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  v_so := public.fn_so_for_write(v_so_id);
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  DELETE FROM sales_order_lines WHERE id = p_line_id;

  UPDATE sales_orders
     SET total_amount = (SELECT COALESCE(SUM(line_amount), 0) FROM sales_order_lines WHERE so_id = v_so_id)
   WHERE id = v_so_id
  RETURNING * INTO v_so;

  RETURN v_so;
END;
$$;

-- ── 8. RPC FR-4.3 fn_confirm_so (BR-07, BR-08, decision 2) ────────────────────

CREATE OR REPLACE FUNCTION public.fn_confirm_so(p_so_id UUID)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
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

  FOR v_line IN SELECT * FROM sales_order_lines WHERE so_id = p_so_id ORDER BY line_no FOR UPDATE LOOP
    v_n := v_n + 1;
    SELECT * INTO v_alloc FROM allocations WHERE id = v_line.allocation_id FOR UPDATE;
    IF v_alloc.status <> 'CONFIRMED' OR v_alloc.sales_user_id <> v_so.sales_user_id
       OR v_alloc.qty_kg - v_alloc.issued_kg <> v_line.qty_kg THEN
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

-- ── 9. RPC FR-4.4 fn_cancel_so (BR-11, A-13) ──────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_cancel_so(p_so_id UUID, p_reason TEXT)
RETURNS sales_orders
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_so      sales_orders := public.fn_so_for_write(p_so_id);
  v_po      production_orders;
  v_demands UUID[];
  v_d       UUID;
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

  -- A-13: the SO's allocations go back to the pool.
  WITH x AS (
    UPDATE allocations a SET status = 'CANCELLED',
                             cancel_reason = 'ยกเลิกใบสั่งขาย ' || v_so.so_no || ': ' || btrim(p_reason)
      FROM sales_order_lines l
     WHERE l.so_id = p_so_id AND a.id = l.allocation_id AND a.status = 'CONFIRMED'
    RETURNING a.demand_id
  )
  SELECT array_agg(DISTINCT demand_id) FILTER (WHERE demand_id IS NOT NULL) INTO v_demands FROM x;

  FOREACH v_d IN ARRAY COALESCE(v_demands, ARRAY[]::UUID[]) LOOP
    PERFORM public.fn_refresh_demand(v_d);
  END LOOP;

  UPDATE sales_orders SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_so_id
  RETURNING * INTO v_so;

  RETURN v_so;
END;
$$;

-- ── 10. fn_cancel_allocation: refuse what a live SO holds ─────────────────────
-- v29 body plus the SO check.

CREATE OR REPLACE FUNCTION public.fn_cancel_allocation(p_id UUID, p_reason TEXT)
RETURNS allocations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
  v_row     allocations;
BEGIN
  SELECT * INTO v_row FROM allocations
  WHERE id = p_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_row.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_row.status NOT IN ('ALLOCATED', 'CONFIRMED') OR v_row.issued_kg > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF EXISTS (
    SELECT 1 FROM sales_order_lines l JOIN sales_orders so ON so.id = l.so_id
    WHERE l.allocation_id = p_id AND so.status <> 'CANCELLED'
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'held by a sales order';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  UPDATE allocations SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_id
  RETURNING * INTO v_row;

  PERFORM public.fn_refresh_demand(v_row.demand_id);

  RETURN v_row;
END;
$$;

-- ── 11. Row Level Security (SRS 3.1) ──────────────────────────────────────────

ALTER TABLE sales_orders           ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales_order_lines      ENABLE ROW LEVEL SECURITY;
ALTER TABLE production_orders      ENABLE ROW LEVEL SECURITY;
ALTER TABLE production_order_lines ENABLE ROW LEVEL SECURITY;

-- D5: sales its own; ho_sales, executive, admin the company's.
-- (production / logistics get their cost-free views in P6 / P7.)
DROP POLICY IF EXISTS sales_orders_select ON sales_orders;
CREATE POLICY sales_orders_select ON sales_orders
  FOR SELECT TO authenticated
  USING (
    public.app_in_scope(company_id)
    AND ((SELECT public.app_current_role()) IN ('ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales' AND sales_user_id = (SELECT auth.uid())))
  );

DROP POLICY IF EXISTS sales_order_lines_select ON sales_order_lines;
CREATE POLICY sales_order_lines_select ON sales_order_lines
  FOR SELECT TO authenticated
  USING (
    public.app_in_scope(company_id)
    AND ((SELECT public.app_current_role()) IN ('ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales'
             AND EXISTS (SELECT 1 FROM sales_orders so
                         WHERE so.id = sales_order_lines.so_id
                           AND so.sales_user_id = (SELECT auth.uid()))))
  );

-- D6: production, ho_sales, executive, admin.
DROP POLICY IF EXISTS production_orders_select ON production_orders;
CREATE POLICY production_orders_select ON production_orders
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('production', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  );

DROP POLICY IF EXISTS production_order_lines_select ON production_order_lines;
CREATE POLICY production_order_lines_select ON production_order_lines
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('production', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  );

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_orders', 'sales_order_lines', 'production_orders', 'production_order_lines'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE %I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE %I TO authenticated', t);
  END LOOP;
END $$;

-- ── 12. Function grants (CLAUDE.md "After every migration that adds a function")

REVOKE ALL ON FUNCTION public.fn_so_for_write(UUID)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_lot_approved_price(UUID) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fn_create_so(UUID, DATE, TEXT, TEXT, DATE, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_add_so_line(UUID, UUID)                      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_remove_so_line(UUID)                         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_confirm_so(UUID)                             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_cancel_so(UUID, TEXT)                        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_cancel_allocation(UUID, TEXT)                FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_create_so(UUID, DATE, TEXT, TEXT, DATE, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_add_so_line(UUID, UUID)                      TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_remove_so_line(UUID)                         TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_confirm_so(UUID)                             TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_cancel_so(UUID, TEXT)                        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_cancel_allocation(UUID, TEXT)                TO authenticated;

-- ============================================================
-- Done. v30 (P5, Module 4.0) adds:
--   ✓ sales_orders, sales_order_lines (D5), RPC-only writes
--   ✓ production_orders, production_order_lines (D6 tables; RPCs in P6)
--   ✓ fn_create_so / fn_add_so_line / fn_remove_so_line (BR-07, A-06)
--   ✓ fn_confirm_so: re-prices, totals, creates the PO (BR-08)
--   ✓ fn_cancel_so: allocations back to the pool, PO cancelled (BR-11, A-13)
--   ✓ fn_cancel_allocation refuses an allocation a live SO holds
-- ============================================================
