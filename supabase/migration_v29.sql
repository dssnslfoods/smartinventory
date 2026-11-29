-- ============================================================
-- NSL-IIP Migration v29: Fish MRP — Phase P4, Module 3.0
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P4), FR-3.1–3.6, BR-02–BR-06,
--      A-01, A-02, A-03, A-15
--   D4 fish_demands, allocations, v_user_directory, v_allocations,
--   fn_create_demand / fn_cancel_demand / fn_allocate /
--   fn_confirm_allocation / fn_reject_allocation / fn_cancel_allocation /
--   fn_expire_allocations; held stock now counts in v_pool_balance and
--   v_sellable_lots.
-- ============================================================
--
-- Depends on v12, v13, v14, v27, v28.
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-29):
--
--   1. A demand becomes FULFILLED by itself when the allocations linked to it
--      that still count (ALLOCATED and not past expiry, CONFIRMED, CONSUMED)
--      reach its quantity, and returns to OPEN if a rejection, cancellation
--      or expiry takes it back below. fn_cancel_demand is ADDED (not in SRS
--      6.4): the owning sales user or admin cancels an OPEN demand with a
--      reason. Its allocations are left as they are.
--   2. An allocation that names a demand must match it: same species as the
--      lot, same sales user, and the demand must be OPEN. Allocating more
--      than the demand asks for is allowed; only the lot's available_kg
--      limits the quantity (BR-03).
--   3. Expiry is lazy (A-15; pg_cron is not installed). An ALLOCATED row
--      past expires_at stops counting as held at once (BR-04/06 read it as
--      expired), confirming or rejecting it raises E_EXPIRED, and the
--      allocation RPCs mark such rows EXPIRED before they act.
--      fn_expire_allocations() does the same on demand: admin over the API
--      (own company), or a scheduler with no API role (every company).
--
-- Additions beyond SRS 6.3/6.4, all read paths:
--   * v_allocations: allocations joined to lot number, species, the lot's
--     approved price and user names, row-filtered like the table (sales sees
--     its own). Sales may not read auction_lots, so it cannot join itself.
--   * v_user_directory (SRS 6.3) reads through fn_user_directory_rows():
--     user_module_roles is only readable by the user and admins.
--
-- v_pool_balance / v_sellable_lots: fn_pool_balance_rows() and
-- fn_sellable_lots_rows() are redefined so held_kg = Σ(qty − issued) of
-- counting allocations (BR-02). Column lists are unchanged.
--
-- Allocations of a lot are serialised by the lot row lock taken in
-- fn_allocate (BR-03), so two concurrent allocations can never together
-- exceed available_kg.
--
-- Additive only; nothing outside the Fish MRP tables is touched.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. D4 fish_demands (SRS 6.2, FR-3.1) ──────────────────────────────────────

CREATE TABLE IF NOT EXISTS fish_demands (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES companies(id) ON DELETE CASCADE,
  demand_no     TEXT NOT NULL,
  sales_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  customer_id   UUID REFERENCES customers(id) ON DELETE RESTRICT,
  species_id    UUID NOT NULL REFERENCES fish_species(id) ON DELETE RESTRICT,
  qty_kg        NUMERIC(12,3) NOT NULL CHECK (qty_kg > 0),
  needed_date   DATE NOT NULL,
  status        demand_status NOT NULL DEFAULT 'OPEN',
  note          TEXT,
  cancel_reason TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, demand_no),
  CONSTRAINT fish_demands_cancel_ck CHECK (
    status <> 'CANCELLED' OR NULLIF(btrim(cancel_reason), '') IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS fish_demands_sales_status_idx ON fish_demands(sales_user_id, status);
CREATE INDEX IF NOT EXISTS fish_demands_company_status_idx ON fish_demands(company_id, status);
CREATE INDEX IF NOT EXISTS fish_demands_species_idx  ON fish_demands(species_id);
CREATE INDEX IF NOT EXISTS fish_demands_customer_idx ON fish_demands(customer_id);

-- ── 2. D4 allocations (SRS 6.2, FR-3.2–3.5) ───────────────────────────────────

CREATE TABLE IF NOT EXISTS allocations (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES companies(id) ON DELETE CASCADE,
  allocation_no TEXT NOT NULL,
  lot_id        UUID NOT NULL REFERENCES auction_lots(id) ON DELETE RESTRICT,
  demand_id     UUID REFERENCES fish_demands(id) ON DELETE RESTRICT,
  sales_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  qty_kg        NUMERIC(12,3) NOT NULL CHECK (qty_kg > 0),
  issued_kg     NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (issued_kg >= 0),
  status        alloc_status NOT NULL DEFAULT 'ALLOCATED',
  allocated_by  UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at    TIMESTAMPTZ,
  confirmed_at  TIMESTAMPTZ,
  cancel_reason TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, allocation_no),
  CONSTRAINT allocations_issued_ck   CHECK (issued_kg <= qty_kg),
  CONSTRAINT allocations_confirm_ck  CHECK (status NOT IN ('CONFIRMED', 'CONSUMED') OR confirmed_at IS NOT NULL),
  CONSTRAINT allocations_cancel_ck   CHECK (status <> 'CANCELLED' OR NULLIF(btrim(cancel_reason), '') IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS allocations_sales_status_idx ON allocations(sales_user_id, status);
CREATE INDEX IF NOT EXISTS allocations_lot_status_idx   ON allocations(lot_id, status);
CREATE INDEX IF NOT EXISTS allocations_company_idx      ON allocations(company_id, status);
CREATE INDEX IF NOT EXISTS allocations_demand_idx       ON allocations(demand_id);
CREATE INDEX IF NOT EXISTS allocations_allocated_by_idx ON allocations(allocated_by);

-- ── 3. updated_at + audit (BR-12) ─────────────────────────────────────────────

DROP TRIGGER IF EXISTS trg_set_updated_at ON fish_demands;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON fish_demands
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at ON allocations;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON allocations
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON fish_demands;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON fish_demands
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

DROP TRIGGER IF EXISTS trg_audit ON allocations;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON allocations
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

-- ── 4. Held stock (BR-02, BR-04, decision 3) ──────────────────────────────────
-- An allocation holds (qty − issued) while ALLOCATED and not past expiry, or
-- CONFIRMED. Internal: no grant, and an API caller gets no rows.

CREATE OR REPLACE FUNCTION public.fn_alloc_held_by_lot()
RETURNS TABLE (lot_id UUID, held_kg NUMERIC)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT a.lot_id, SUM(a.qty_kg - a.issued_kg)
  FROM allocations a
  WHERE current_user NOT IN ('anon', 'authenticated')
    AND (a.status = 'CONFIRMED'
         OR (a.status = 'ALLOCATED' AND (a.expires_at IS NULL OR a.expires_at > NOW())))
  GROUP BY a.lot_id;
$$;

-- Same body as v27 except held_kg (was 0).
CREATE OR REPLACE FUNCTION public.fn_pool_balance_rows()
RETURNS TABLE (
  lot_id        UUID,
  company_id    UUID,
  lot_no        TEXT,
  species_id    UUID,
  species_code  TEXT,
  species       TEXT,
  auction_date  DATE,
  on_hand_kg    NUMERIC(12,3),
  held_kg       NUMERIC(12,3),
  available_kg  NUMERIC(12,3),
  received_at   TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH me AS (
    SELECT public.app_current_role() AS role
  ),
  bal AS (
    SELECT pl.lot_id, SUM(pl.qty_kg) AS on_hand
    FROM pool_ledger pl
    GROUP BY pl.lot_id
  ),
  held AS (
    SELECT * FROM public.fn_alloc_held_by_lot()
  )
  SELECT
    l.id,
    l.company_id,
    l.lot_no,
    l.species_id,
    s.code,
    s.name_th,
    l.auction_date,
    COALESCE(b.on_hand, 0)::NUMERIC(12,3),
    COALESCE(h.held_kg, 0)::NUMERIC(12,3),
    (COALESCE(b.on_hand, 0) - COALESCE(h.held_kg, 0))::NUMERIC(12,3),
    l.received_at
  FROM auction_lots l
  JOIN fish_species s ON s.id = l.species_id
  LEFT JOIN bal b  ON b.lot_id = l.id
  LEFT JOIN held h ON h.lot_id = l.id
  CROSS JOIN me
  WHERE l.status = 'IN_POOL'
    AND me.role IN ('purchase', 'ho_sales', 'production', 'executive', 'admin')
    AND public.app_in_scope(l.company_id);
$$;

-- Same body as v28 except held stock is subtracted.
CREATE OR REPLACE FUNCTION public.fn_sellable_lots_rows()
RETURNS TABLE (
  lot_id                UUID,
  company_id            UUID,
  lot_no                TEXT,
  species_id            UUID,
  species_code          TEXT,
  species               TEXT,
  available_kg          NUMERIC(12,3),
  approved_price_per_kg NUMERIC(12,2),
  price_approved_at     TIMESTAMPTZ,
  received_at           TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH me AS (
    SELECT public.app_current_role() AS role
  ),
  bal AS (
    SELECT pl.lot_id, SUM(pl.qty_kg) AS on_hand
    FROM pool_ledger pl
    GROUP BY pl.lot_id
  ),
  held AS (
    SELECT * FROM public.fn_alloc_held_by_lot()
  )
  SELECT
    l.id,
    l.company_id,
    l.lot_no,
    l.species_id,
    s.code,
    s.name_th,
    (COALESCE(b.on_hand, 0) - COALESCE(h.held_kg, 0))::NUMERIC(12,3),
    pr.approved_price_per_kg,
    pr.decided_at,
    l.received_at
  FROM auction_lots l
  JOIN fish_species s    ON s.id = l.species_id
  JOIN price_requests pr ON pr.lot_id = l.id AND pr.status = 'APPROVED'
  LEFT JOIN bal b        ON b.lot_id = l.id
  LEFT JOIN held h       ON h.lot_id = l.id
  CROSS JOIN me
  WHERE l.status = 'IN_POOL'
    AND COALESCE(b.on_hand, 0) - COALESCE(h.held_kg, 0) > 0
    AND me.role IN ('purchase', 'ho_sales', 'sales', 'executive', 'admin')
    AND public.app_in_scope(l.company_id);
$$;

-- ── 5. Internal helpers ───────────────────────────────────────────────────────

-- Decision 1: recompute OPEN <-> FULFILLED for one demand. CANCELLED stays.
CREATE OR REPLACE FUNCTION public.fn_refresh_demand(p_demand_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qty     NUMERIC;
  v_status  demand_status;
  v_covered NUMERIC;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF p_demand_id IS NULL THEN RETURN; END IF;

  SELECT qty_kg, status INTO v_qty, v_status FROM fish_demands WHERE id = p_demand_id FOR UPDATE;
  IF NOT FOUND OR v_status = 'CANCELLED' THEN RETURN; END IF;

  SELECT COALESCE(SUM(qty_kg), 0) INTO v_covered
  FROM allocations
  WHERE demand_id = p_demand_id
    AND (status IN ('CONFIRMED', 'CONSUMED')
         OR (status = 'ALLOCATED' AND (expires_at IS NULL OR expires_at > NOW())));

  IF v_status = 'OPEN' AND v_covered >= v_qty THEN
    UPDATE fish_demands SET status = 'FULFILLED' WHERE id = p_demand_id;
  ELSIF v_status = 'FULFILLED' AND v_covered < v_qty THEN
    UPDATE fish_demands SET status = 'OPEN' WHERE id = p_demand_id;
  END IF;
END;
$$;

-- Decision 3: mark ALLOCATED rows past expires_at as EXPIRED for one company
-- (NULL = every company). Returns how many changed.
CREATE OR REPLACE FUNCTION public.fn_expire_allocations_for(p_company_id UUID)
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ids     UUID[];
  v_demands UUID[];
  v_d       UUID;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  WITH x AS (
    UPDATE allocations SET status = 'EXPIRED'
     WHERE status = 'ALLOCATED' AND expires_at IS NOT NULL AND expires_at <= NOW()
       AND (p_company_id IS NULL OR company_id = p_company_id)
    RETURNING id, demand_id
  )
  SELECT array_agg(id), array_agg(DISTINCT demand_id) FILTER (WHERE demand_id IS NOT NULL)
    INTO v_ids, v_demands FROM x;

  FOREACH v_d IN ARRAY COALESCE(v_demands, ARRAY[]::UUID[]) LOOP
    PERFORM public.fn_refresh_demand(v_d);
  END LOOP;

  RETURN COALESCE(array_length(v_ids, 1), 0);
END;
$$;

-- A-01: may the caller allocate? admin always; otherwise the role must be in
-- app_settings.allocator_roles (default ho_sales, purchase).
CREATE OR REPLACE FUNCTION public.fn_is_allocator(p_company_id UUID, p_role app_role)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT current_user NOT IN ('anon', 'authenticated')
     AND (p_role = 'admin'
          OR p_role::TEXT IN (
               SELECT jsonb_array_elements_text(
                        COALESCE((SELECT value FROM app_settings
                                   WHERE company_id = p_company_id AND key = 'allocator_roles'
                                     AND jsonb_typeof(value) = 'array'),
                                 '["ho_sales","purchase"]'::JSONB))));
$$;

-- ── 6. RPC FR-3.1 fn_create_demand ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_create_demand(
  p_species_id  UUID,
  p_qty_kg      NUMERIC,
  p_needed_date DATE,
  p_customer_id UUID DEFAULT NULL,
  p_note        TEXT DEFAULT NULL
)
RETURNS fish_demands
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['sales']::app_role[]);
  v_row     fish_demands;
BEGIN
  IF p_qty_kg IS NULL OR p_qty_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF p_needed_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'needed_date is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fish_species WHERE id = p_species_id AND company_id = v_company AND is_active) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'species';
  END IF;
  IF p_customer_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer_id AND company_id = v_company AND is_active) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'customer';
  END IF;

  INSERT INTO fish_demands (company_id, demand_no, sales_user_id, customer_id, species_id, qty_kg, needed_date, note)
  VALUES (v_company, public.fn_next_doc_no('DMD'), auth.uid(), p_customer_id, p_species_id,
          p_qty_kg, p_needed_date, NULLIF(btrim(p_note), ''))
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ── 7. RPC fn_cancel_demand (decision 1; added) ───────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_cancel_demand(p_demand_id UUID, p_reason TEXT)
RETURNS fish_demands
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID     := public.fn_fish_require_role(ARRAY['sales', 'admin']::app_role[]);
  v_role    app_role := public.app_current_role();
  v_row     fish_demands;
BEGIN
  SELECT * INTO v_row FROM fish_demands
  WHERE id = p_demand_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_role = 'sales' AND v_row.sales_user_id <> auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
  END IF;
  IF v_row.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_row.status <> 'OPEN' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  UPDATE fish_demands SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_demand_id
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ── 8. RPC FR-3.2 fn_allocate (BR-03, BR-04, BR-06) ───────────────────────────

CREATE OR REPLACE FUNCTION public.fn_allocate(
  p_lot_id        UUID,
  p_sales_user_id UUID,
  p_qty_kg        NUMERIC,
  p_demand_id     UUID DEFAULT NULL
)
RETURNS allocations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company   UUID := public.fn_fish_require_role(
                        ARRAY['admin', 'purchase', 'ho_sales', 'sales', 'production', 'logistics', 'executive']::app_role[]);
  v_role      app_role := public.app_current_role();
  v_lot       auction_lots;
  v_demand    fish_demands;
  v_on_hand   NUMERIC;
  v_held      NUMERIC;
  v_hours     NUMERIC;
  v_row       allocations;
BEGIN
  IF NOT public.fn_is_allocator(v_company, v_role) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  PERFORM public.fn_expire_allocations_for(v_company);

  -- BR-03: every allocation of this lot waits here for the previous one.
  SELECT * INTO v_lot FROM auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'lot';
  END IF;
  IF v_lot.status <> 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_qty_kg IS NULL OR p_qty_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  -- The receiver must be an active sales user of this company.
  IF NOT EXISTS (
    SELECT 1 FROM user_module_roles umr
    JOIN user_profiles up ON up.id = umr.user_id AND up.is_active
    WHERE umr.user_id = p_sales_user_id AND umr.company_id = v_company
      AND umr.module_key = 'fish_mrp' AND umr.module_role = 'sales'
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'sales user';
  END IF;

  IF p_demand_id IS NOT NULL THEN
    SELECT * INTO v_demand FROM fish_demands
    WHERE id = p_demand_id AND company_id = v_company
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'demand';
    END IF;
    -- Decision 2.
    IF v_demand.status <> 'OPEN'
       OR v_demand.species_id <> v_lot.species_id
       OR v_demand.sales_user_id <> p_sales_user_id THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'demand does not match';
    END IF;
  END IF;

  SELECT COALESCE(SUM(qty_kg), 0) INTO v_on_hand FROM pool_ledger WHERE lot_id = p_lot_id;
  SELECT COALESCE(SUM(held_kg), 0) INTO v_held FROM public.fn_alloc_held_by_lot() WHERE lot_id = p_lot_id;
  IF p_qty_kg > v_on_hand - v_held THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
  END IF;

  -- BR-06 / A-03: null or non-positive hours = never expires.
  SELECT CASE WHEN jsonb_typeof(value) = 'number' THEN (value #>> '{}')::NUMERIC END
    INTO v_hours
  FROM app_settings WHERE company_id = v_company AND key = 'allocation_hold_hours';

  INSERT INTO allocations (company_id, allocation_no, lot_id, demand_id, sales_user_id,
                           qty_kg, allocated_by, expires_at)
  VALUES (v_company, public.fn_next_doc_no('ALC'), p_lot_id, p_demand_id, p_sales_user_id,
          p_qty_kg, auth.uid(),
          CASE WHEN v_hours > 0 THEN NOW() + make_interval(secs => (v_hours * 3600)::DOUBLE PRECISION) END)
  RETURNING * INTO v_row;

  PERFORM public.fn_refresh_demand(p_demand_id);

  PERFORM public.fn_notify_user(
    p_sales_user_id,
    'ได้รับสิทธิการจองปลา',
    v_row.allocation_no || ' ล็อต ' || v_lot.lot_no || ' จำนวน '
      || to_char(p_qty_kg, 'FM999,999,990.000') || ' กก. รอคุณยืนยัน',
    '/fish/allocations'
  );

  RETURN v_row;
END;
$$;

-- ── 9. RPC FR-3.3 fn_confirm_allocation / fn_reject_allocation (BR-05) ────────

CREATE OR REPLACE FUNCTION public.fn_confirm_allocation(p_id UUID)
RETURNS allocations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['sales']::app_role[]);
  v_row     allocations;
BEGIN
  SELECT * INTO v_row FROM allocations
  WHERE id = p_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_row.sales_user_id <> auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
  END IF;
  IF v_row.status = 'EXPIRED'
     OR (v_row.status = 'ALLOCATED' AND v_row.expires_at IS NOT NULL AND v_row.expires_at <= NOW()) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_EXPIRED';
  END IF;
  IF v_row.status <> 'ALLOCATED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;

  UPDATE allocations SET status = 'CONFIRMED', confirmed_at = NOW()
   WHERE id = p_id
  RETURNING * INTO v_row;

  IF v_row.allocated_by IS NOT NULL THEN
    PERFORM public.fn_notify_user(
      v_row.allocated_by,
      'ฝ่ายขายยืนยันรับสิทธิแล้ว',
      v_row.allocation_no || ' จำนวน ' || to_char(v_row.qty_kg, 'FM999,999,990.000') || ' กก.',
      '/fish/allocations'
    );
  END IF;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_reject_allocation(p_id UUID, p_reason TEXT)
RETURNS allocations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['sales']::app_role[]);
  v_row     allocations;
BEGIN
  SELECT * INTO v_row FROM allocations
  WHERE id = p_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_row.sales_user_id <> auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
  END IF;
  IF v_row.status = 'EXPIRED'
     OR (v_row.status = 'ALLOCATED' AND v_row.expires_at IS NOT NULL AND v_row.expires_at <= NOW()) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_EXPIRED';
  END IF;
  IF v_row.status <> 'ALLOCATED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  UPDATE allocations SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_id
  RETURNING * INTO v_row;

  PERFORM public.fn_refresh_demand(v_row.demand_id);

  IF v_row.allocated_by IS NOT NULL THEN
    PERFORM public.fn_notify_user(
      v_row.allocated_by,
      'ฝ่ายขายปฏิเสธสิทธิ',
      v_row.allocation_no || ' เหตุผล: ' || btrim(p_reason),
      '/fish/allocations'
    );
  END IF;

  RETURN v_row;
END;
$$;

-- ── 10. RPC FR-3.5 fn_cancel_allocation (admin) ───────────────────────────────
-- Until fish is issued. P5 adds the check that no SO line holds it.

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

-- ── 11. RPC FR-3.5 fn_expire_allocations (decision 3) ─────────────────────────
-- Over the API: admin only, own company. From a scheduler (no API role):
-- every company.

CREATE OR REPLACE FUNCTION public.fn_expire_allocations()
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID;
BEGIN
  -- Any API call carries a JWT; anon has no grant. No uid = a scheduler.
  IF auth.uid() IS NOT NULL THEN
    v_company := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
    RETURN public.fn_expire_allocations_for(v_company);
  END IF;
  RETURN public.fn_expire_allocations_for(NULL);
END;
$$;

-- ── 12. Read paths ────────────────────────────────────────────────────────────

-- v_user_directory (SRS 6.3): active Fish MRP users of the caller's company
-- with their module role. For whoever picks a sales user.
CREATE OR REPLACE FUNCTION public.fn_user_directory_rows()
RETURNS TABLE (id UUID, company_id UUID, full_name TEXT, role TEXT)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT up.id, umr.company_id, COALESCE(NULLIF(btrim(up.full_name), ''), up.email), umr.module_role
  FROM user_module_roles umr
  JOIN user_profiles up ON up.id = umr.user_id AND up.is_active
  WHERE umr.module_key = 'fish_mrp'
    AND public.app_current_role() IN ('admin', 'purchase', 'ho_sales', 'executive')
    AND public.app_in_scope(umr.company_id);
$$;

CREATE OR REPLACE VIEW v_user_directory WITH (security_invoker = on) AS
  SELECT * FROM public.fn_user_directory_rows();

-- v_allocations: what the allocation pages show. Same row rules as the
-- allocations table (SRS 3.1); no cost. is_expired covers rows that are past
-- expires_at but not yet marked.
CREATE OR REPLACE FUNCTION public.fn_allocation_rows()
RETURNS TABLE (
  id                    UUID,
  company_id            UUID,
  allocation_no         TEXT,
  lot_id                UUID,
  lot_no                TEXT,
  species_id            UUID,
  species               TEXT,
  demand_id             UUID,
  demand_no             TEXT,
  sales_user_id         UUID,
  sales_name            TEXT,
  qty_kg                NUMERIC(12,3),
  issued_kg             NUMERIC(12,3),
  status                alloc_status,
  is_expired            BOOLEAN,
  allocated_by          UUID,
  allocated_by_name     TEXT,
  expires_at            TIMESTAMPTZ,
  confirmed_at          TIMESTAMPTZ,
  cancel_reason         TEXT,
  approved_price_per_kg NUMERIC(12,2),
  created_at            TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH me AS (SELECT public.app_current_role() AS role, auth.uid() AS uid)
  SELECT
    a.id, a.company_id, a.allocation_no, a.lot_id, l.lot_no, l.species_id, s.name_th,
    a.demand_id, d.demand_no, a.sales_user_id,
    COALESCE(NULLIF(btrim(su.full_name), ''), su.email),
    a.qty_kg, a.issued_kg, a.status,
    (a.status = 'ALLOCATED' AND a.expires_at IS NOT NULL AND a.expires_at <= NOW()),
    a.allocated_by,
    COALESCE(NULLIF(btrim(ab.full_name), ''), ab.email),
    a.expires_at, a.confirmed_at, a.cancel_reason,
    pr.approved_price_per_kg,
    a.created_at
  FROM allocations a
  JOIN auction_lots l  ON l.id = a.lot_id
  JOIN fish_species s  ON s.id = l.species_id
  LEFT JOIN fish_demands d  ON d.id = a.demand_id
  LEFT JOIN user_profiles su ON su.id = a.sales_user_id
  LEFT JOIN user_profiles ab ON ab.id = a.allocated_by
  LEFT JOIN price_requests pr ON pr.lot_id = a.lot_id AND pr.status = 'APPROVED'
  CROSS JOIN me
  WHERE public.app_in_scope(a.company_id)
    AND (me.role IN ('purchase', 'ho_sales', 'executive', 'admin')
         OR (me.role = 'sales' AND a.sales_user_id = me.uid));
$$;

CREATE OR REPLACE VIEW v_allocations WITH (security_invoker = on) AS
  SELECT * FROM public.fn_allocation_rows();

-- ── 13. Row Level Security (SRS 3.1, 6.7) ─────────────────────────────────────

ALTER TABLE fish_demands ENABLE ROW LEVEL SECURITY;
ALTER TABLE allocations  ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fish_demands_select ON fish_demands;
CREATE POLICY fish_demands_select ON fish_demands
  FOR SELECT TO authenticated
  USING (
    public.app_in_scope(company_id)
    AND ((SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales' AND sales_user_id = (SELECT auth.uid())))
  );

DROP POLICY IF EXISTS allocations_select ON allocations;
CREATE POLICY allocations_select ON allocations
  FOR SELECT TO authenticated
  USING (
    public.app_in_scope(company_id)
    AND ((SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales' AND sales_user_id = (SELECT auth.uid())))
  );

REVOKE ALL ON TABLE fish_demands FROM anon;
REVOKE ALL ON TABLE allocations  FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE fish_demands FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE allocations  FROM authenticated;
GRANT SELECT ON TABLE fish_demands TO authenticated;
GRANT SELECT ON TABLE allocations  TO authenticated;

REVOKE ALL ON TABLE v_user_directory FROM anon;
REVOKE ALL ON TABLE v_allocations    FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE v_user_directory FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE v_allocations    FROM authenticated;
GRANT SELECT ON TABLE v_user_directory TO authenticated;
GRANT SELECT ON TABLE v_allocations    TO authenticated;

-- ── 14. Function grants (CLAUDE.md "After every migration that adds a function")

-- Internal: no grant; callers run as the definer.
REVOKE ALL ON FUNCTION public.fn_alloc_held_by_lot()                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_refresh_demand(UUID)                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_expire_allocations_for(UUID)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_is_allocator(UUID, app_role)        FROM PUBLIC, anon, authenticated;

-- Read paths behind invoker views.
REVOKE ALL ON FUNCTION public.fn_user_directory_rows() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_allocation_rows()     FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_user_directory_rows() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_allocation_rows()     TO authenticated;

-- Client RPCs.
REVOKE ALL ON FUNCTION public.fn_create_demand(UUID, NUMERIC, DATE, UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_cancel_demand(UUID, TEXT)                     FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_allocate(UUID, UUID, NUMERIC, UUID)           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_confirm_allocation(UUID)                      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_reject_allocation(UUID, TEXT)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_cancel_allocation(UUID, TEXT)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_expire_allocations()                          FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_create_demand(UUID, NUMERIC, DATE, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_cancel_demand(UUID, TEXT)                     TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_allocate(UUID, UUID, NUMERIC, UUID)           TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_confirm_allocation(UUID)                      TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_reject_allocation(UUID, TEXT)                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_cancel_allocation(UUID, TEXT)                 TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_expire_allocations()                          TO authenticated;

-- ============================================================
-- Done. v29 (P4, Module 3.0) adds:
--   ✓ fish_demands and allocations (D4), RPC-only writes
--   ✓ held stock in v_pool_balance / v_sellable_lots (BR-02, BR-04)
--   ✓ fn_allocate serialised by the lot lock (BR-03)
--   ✓ confirm / reject by the owning sales user only (BR-05)
--   ✓ lazy expiry + fn_expire_allocations (BR-06, A-15)
--   ✓ demand OPEN <-> FULFILLED kept in step with its allocations
--   ✓ v_user_directory, v_allocations (cost-free)
-- ============================================================
