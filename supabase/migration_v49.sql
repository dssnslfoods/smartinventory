-- ============================================================================
-- v49 — Fish MRP: no booking without a customer, in the database as well
--
-- v48 made fn_create_demand and fn_book_lots refuse a new demand with no
-- customer, and the screens now find a sales order's bookings by customer.
-- Two doors were still open, and some fish is already stuck behind them:
--
--   1. fn_allocate took demand_id as optional, so an allocator could grant a
--      booking with no demand and therefore no customer. No sales order can
--      reach it, and the fish stays held for good. It is required now, and
--      its demand must name a customer (E_CUSTOMER_REQUIRED).
--   2. fn_book_lots guarded only the branch that creates the demand. Booking
--      more onto a demand saved before v48 skipped the guard; it does not
--      now.
--   3. The bookings already made with no customer are cancelled, which hands
--      their fish straight back to the pool (an allocation holds fish only
--      while it is ALLOCATED or CONFIRMED). Only what nobody has started on
--      is touched: nothing issued, and nothing on a live sales order.
--
-- Depends on v29 (fn_allocate), v45–v48. Idempotent: the data fix matches no
-- row once it has run. Re-run it after any re-run of v29, v46, v47 or v48.
-- Additive: no DDL on an existing table, no change to Smart Inventory.
-- ============================================================================

BEGIN;

-- ── 1. fn_allocate: a demand, and a customer, are required ─────────────────

CREATE OR REPLACE FUNCTION public.fn_allocate(
  p_lot_id        UUID,
  p_sales_user_id UUID,
  p_qty_kg        NUMERIC,
  p_demand_id     UUID DEFAULT NULL
)
RETURNS allocations
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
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

  -- v49: the allocation takes its customer from the demand, and the sales
  -- order finds its bookings by customer. An allocation with no demand, or
  -- one whose demand names no customer, is fish nobody can ever sell.
  IF p_demand_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_CUSTOMER_REQUIRED';
  END IF;
  SELECT * INTO v_demand FROM fish_demands
  WHERE id = p_demand_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'demand';
  END IF;
  IF v_demand.customer_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_CUSTOMER_REQUIRED';
  END IF;
  -- Decision 2.
  IF v_demand.status <> 'OPEN'
     OR v_demand.species_id <> v_lot.species_id
     OR v_demand.sales_user_id <> p_sales_user_id THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'demand does not match';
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

REVOKE ALL ON FUNCTION public.fn_allocate(UUID, UUID, NUMERIC, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_allocate(UUID, UUID, NUMERIC, UUID) TO authenticated;

-- ── 2. fn_book_lots: the same guard when booking more onto an old demand ───

CREATE OR REPLACE FUNCTION public.fn_book_lots(
  p_lines        JSONB,
  p_demand_id    UUID    DEFAULT NULL,
  p_species_id   UUID    DEFAULT NULL,
  p_qty_kg       NUMERIC DEFAULT NULL,
  p_needed_date  DATE    DEFAULT NULL,
  p_customer_id  UUID    DEFAULT NULL,
  p_note         TEXT    DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company  UUID := public.fn_fish_require_role(ARRAY['sales']::app_role[]);
  v_demand   fish_demands;
  v_line     JSONB;
  v_lot_id   UUID;
  v_req      NUMERIC;
  v_lot      auction_lots;
  v_on_hand  NUMERIC;
  v_held     NUMERIC;
  v_take     NUMERIC;
  v_alloc    allocations;
  v_asked    NUMERIC := 0;
  v_covered  NUMERIC;
  v_booked   NUMERIC := 0;
  v_out      JSONB   := '[]'::JSONB;
  v_n        INT;
BEGIN
  -- ── Lines: [{lot_id, qty_kg}], each lot once, 3 decimals ──
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'lines';
  END IF;
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    BEGIN
      v_lot_id := (v_line->>'lot_id')::UUID;
      v_req    := (v_line->>'qty_kg')::NUMERIC;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'line';
    END;
    IF v_lot_id IS NULL OR v_req IS NULL OR v_req <= 0 OR v_req <> round(v_req, 3) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'line';
    END IF;
    v_asked := v_asked + v_req;
  END LOOP;
  SELECT count(*) - count(DISTINCT (e->>'lot_id')::UUID) INTO v_n FROM jsonb_array_elements(p_lines) e;
  IF v_n > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'a lot appears twice';
  END IF;

  -- Before any lot lock, as fn_allocate does: expiry updates allocations, and
  -- taking those row locks after a lot lock could deadlock with fn_allocate.
  PERFORM public.fn_expire_allocations_for(v_company);

  -- ── BR-03: lock every lot first, in id order ──
  PERFORM 1 FROM auction_lots
   WHERE company_id = v_company
     AND id IN (SELECT (e->>'lot_id')::UUID FROM jsonb_array_elements(p_lines) e)
   ORDER BY id
   FOR UPDATE;

  -- ── The demand: an existing OPEN one of the caller, or a new one ──
  IF p_demand_id IS NOT NULL THEN
    SELECT * INTO v_demand FROM fish_demands
    WHERE id = p_demand_id AND company_id = v_company
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'demand';
    END IF;
    IF v_demand.sales_user_id <> auth.uid() THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_OWNER';
    END IF;
    IF v_demand.status <> 'OPEN' THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'demand is not open';
    END IF;
    -- v49: v48 only guarded the new demand. One saved before v48 may still
    -- name no customer, and booking more onto it would hold fish that no
    -- sales order can reach.
    IF v_demand.customer_id IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_CUSTOMER_REQUIRED';
    END IF;
  ELSE
    IF p_qty_kg IS NULL OR p_qty_kg <= 0 OR p_qty_kg <> round(p_qty_kg, 3) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
    IF p_needed_date IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'needed_date is required';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM fish_species WHERE id = p_species_id AND company_id = v_company AND is_active) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'species';
    END IF;
    -- v48: a booking always names the customer it is for, so the sales order
    -- can later find the bookings made for that customer.
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_CUSTOMER_REQUIRED';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer_id AND company_id = v_company AND is_active) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'customer';
    END IF;
    INSERT INTO fish_demands (company_id, demand_no, sales_user_id, customer_id, species_id, qty_kg, needed_date, note)
    VALUES (v_company, public.fn_next_doc_no('DMD'), auth.uid(), p_customer_id, p_species_id,
            p_qty_kg, p_needed_date, NULLIF(btrim(p_note), ''))
    RETURNING * INTO v_demand;
  END IF;

  -- Never book more than the demand still needs.
  SELECT COALESCE(SUM(qty_kg), 0) INTO v_covered
  FROM allocations
  WHERE demand_id = v_demand.id
    AND (status IN ('CONFIRMED', 'CONSUMED')
         OR (status = 'ALLOCATED' AND (expires_at IS NULL OR expires_at > NOW())));
  IF v_asked > v_demand.qty_kg - v_covered THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'more than the demand needs';
  END IF;

  -- ── Book each line, in the order given, against what is there now ──
  FOR v_line IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_lot_id := (v_line->>'lot_id')::UUID;
    v_req    := (v_line->>'qty_kg')::NUMERIC;

    SELECT * INTO v_lot FROM auction_lots WHERE id = v_lot_id AND company_id = v_company;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'lot';
    END IF;
    IF v_lot.species_id <> v_demand.species_id THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'lot is another species';
    END IF;
    IF public.fn_lot_approved_price(v_lot_id) IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NO_APPROVED_PRICE', DETAIL = v_lot.lot_no;
    END IF;

    v_take := 0;
    IF v_lot.status = 'IN_POOL' THEN
      SELECT COALESCE(SUM(qty_kg), 0) INTO v_on_hand FROM pool_ledger WHERE lot_id = v_lot_id;
      SELECT COALESCE(SUM(held_kg), 0) INTO v_held FROM public.fn_alloc_held_by_lot() WHERE lot_id = v_lot_id;
      v_take := GREATEST(LEAST(v_req, v_on_hand - v_held), 0);
    END IF;

    v_alloc := NULL;
    IF v_take > 0 THEN
      INSERT INTO allocations (company_id, allocation_no, lot_id, demand_id, sales_user_id,
                               qty_kg, status, allocated_by, confirmed_at)
      VALUES (v_company, public.fn_next_doc_no('ALC'), v_lot_id, v_demand.id, auth.uid(),
              v_take, 'CONFIRMED', auth.uid(), NOW())
      RETURNING * INTO v_alloc;
      v_booked := v_booked + v_take;
    END IF;

    v_out := v_out || jsonb_build_object(
      'lot_id', v_lot_id, 'lot_no', v_lot.lot_no,
      'requested_kg', v_req, 'booked_kg', v_take,
      'allocation_id', v_alloc.id, 'allocation_no', v_alloc.allocation_no);
  END LOOP;

  PERFORM public.fn_refresh_demand(v_demand.id);
  SELECT * INTO v_demand FROM fish_demands WHERE id = v_demand.id;

  -- A-11: whatever the demand still lacks after this booking is left OPEN
  -- for the allocators, and they are told. v47: measured against the demand,
  -- not against what this call asked for: a plan is usually short because
  -- the pool is, and then every line books in full.
  IF v_demand.status = 'OPEN' THEN
    v_covered := v_covered + v_booked;
    PERFORM public.fn_notify_roles(
      v_company, ARRAY['ho_sales', 'purchase'],
      'ปลาไม่พอสำหรับความต้องการ',
      v_demand.demand_no || ' ยังขาด ' || to_char(v_demand.qty_kg - v_covered, 'FM999,999,990.000')
        || ' จาก ' || to_char(v_demand.qty_kg, 'FM999,999,990.000') || ' กก.',
      '/fish/demands'
    );
  END IF;

  RETURN jsonb_build_object(
    'demand_id', v_demand.id, 'demand_no', v_demand.demand_no, 'demand_status', v_demand.status,
    'requested_kg', v_asked, 'booked_kg', v_booked, 'short_kg', v_asked - v_booked,
    'lines', v_out);
END;
$$;

REVOKE ALL ON FUNCTION public.fn_book_lots(JSONB, UUID, UUID, NUMERIC, DATE, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_book_lots(JSONB, UUID, UUID, NUMERIC, DATE, UUID, TEXT) TO authenticated;

-- ── 3. Hand back the fish held by a booking nobody can sell ────────────────
--
-- A booking with no customer: no demand at all, or a demand saved before v48
-- that names none. Cancelling it frees the hold at once, because the held
-- quantity is summed from ALLOCATED and CONFIRMED rows (fn_alloc_held_by_lot)
-- and nothing was ever written to the ledger for it.

UPDATE public.allocations a
   SET status        = 'CANCELLED',
       cancel_reason = COALESCE(a.cancel_reason, 'v49: ไม่มีลูกค้า คืนปลาเข้า Pool')
 WHERE a.status IN ('ALLOCATED', 'CONFIRMED')
   AND a.issued_kg = 0
   AND NOT EXISTS (
     SELECT 1 FROM public.fish_demands d
     WHERE d.id = a.demand_id AND d.customer_id IS NOT NULL
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.sales_order_lines l
     JOIN public.sales_orders so ON so.id = l.so_id
     WHERE l.allocation_id = a.id AND so.status <> 'CANCELLED'
   );

-- What is left: a booking with no customer that is already being sold or
-- produced. Those stay as they are; the screens still hide them, so they are
-- listed here for whoever runs this migration.
DO $v49$
DECLARE v_n INTEGER;
BEGIN
  SELECT count(*) INTO v_n
  FROM public.allocations a
  WHERE a.status IN ('ALLOCATED', 'CONFIRMED')
    AND NOT EXISTS (
      SELECT 1 FROM public.fish_demands d
      WHERE d.id = a.demand_id AND d.customer_id IS NOT NULL
    );
  IF v_n > 0 THEN
    RAISE NOTICE 'v49: % booking(s) with no customer are already issued or on a live sales order and were left alone', v_n;
  END IF;
END
$v49$;

COMMIT;

-- Rollback: re-run v29 section for fn_allocate and v48 section 2 for
-- fn_book_lots. The cancelled bookings are not restored by that; find them
-- with cancel_reason = 'v49: ไม่มีลูกค้า คืนปลาเข้า Pool' and decide each one.
