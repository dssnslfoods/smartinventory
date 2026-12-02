-- ============================================================================
-- v48 — Fish MRP: the customer drives the booking, and unsold fish goes back
--
-- Four changes the project owner asked for on 2026-12-02, after v46/v47 put
-- booking in the sales user's hands:
--
--   1. A demand names its customer. fn_create_demand and fn_book_lots refuse
--      a booking with no customer (E_CUSTOMER_REQUIRED). The sales order
--      picker finds the bookings by customer, so an unnamed booking is
--      invisible there and the fish sits held with nobody able to sell it.
--   2. fn_release_allocation takes a quantity: the sales user hands part of a
--      booking back and keeps the rest. NULL is still all of it (v45).
--   3. fn_add_so_line hands the rest back by itself: a line for less than the
--      booking has free shrinks the booking to what the order takes, and the
--      remainder is sellable again at once. This REPLACES the deviation
--      agreed on 2026-12-02 ("the rest stays the sales user's until
--      fn_release_allocation") and returns to SRS A-06 / BR-11.
--   4. (no database part) the pricing screen leads with the lots that have no
--      price and shows the auction and cost behind each one.
--
-- Existing rows are untouched: a demand saved before this with no customer
-- stays readable and sellable; only new bookings must name one.
--
-- Depends on v45, v46, v47. Idempotent. Additive: no DDL on any table.
-- Re-run this after any re-run of v29, v45, v46 or v47.
-- ============================================================================

BEGIN;

-- ── 1. fn_create_demand (v29 body) — the customer is required ───────────────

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
  -- v48: a demand always names the customer it is for.
  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_CUSTOMER_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer_id AND company_id = v_company AND is_active) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'customer';
  END IF;

  INSERT INTO fish_demands (company_id, demand_no, sales_user_id, customer_id, species_id, qty_kg, needed_date, note)
  VALUES (v_company, public.fn_next_doc_no('DMD'), auth.uid(), p_customer_id, p_species_id,
          p_qty_kg, p_needed_date, NULLIF(btrim(p_note), ''))
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_create_demand(UUID, NUMERIC, DATE, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_create_demand(UUID, NUMERIC, DATE, UUID, TEXT) TO authenticated;

-- ── 2. fn_book_lots (v47 body) — the customer is required ───────────────────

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

-- ── 3. fn_release_allocation (v45 body) — hand back a chosen quantity ───────
-- The 2-argument version goes, so the new one is the only candidate and a
-- call by position cannot land on the old body.

DROP FUNCTION IF EXISTS public.fn_release_allocation(UUID, TEXT);

CREATE OR REPLACE FUNCTION public.fn_release_allocation(p_id UUID, p_reason TEXT DEFAULT NULL, p_qty_kg NUMERIC DEFAULT NULL)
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
  v_give    NUMERIC;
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

  -- v48: how much goes back. NULL still means all of it, so the v45 callers
  -- are unchanged; a smaller figure shrinks the booking and keeps the rest.
  v_give := COALESCE(p_qty_kg, v_free);
  IF v_give <= 0 OR v_give > v_free OR v_give <> round(v_give, 3) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  IF v_give < v_free THEN
    -- Part of it: the booking stays CONFIRMED, smaller by what went back.
    UPDATE allocations SET qty_kg = qty_kg - v_give, cancel_reason = COALESCE(v_reason, cancel_reason)
     WHERE id = p_id RETURNING * INTO v_row;
  ELSIF v_open > 0 THEN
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
REVOKE ALL ON FUNCTION public.fn_release_allocation(UUID, TEXT, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_release_allocation(UUID, TEXT, NUMERIC) TO authenticated;

-- ── 4. fn_add_so_line (v45 body) — the rest goes back to the pool ───────────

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
  v_left  NUMERIC;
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

  -- v48: selling less than the booking has free hands the rest back to the
  -- pool at once (SRS A-06/BR-11). Until v47 it stayed with the sales user
  -- until they released it; the owner asked for it to go back by itself, so
  -- fish nobody is selling becomes sellable again without anyone acting.
  v_left := v_free - v_qty;
  IF v_left > 0 THEN
    UPDATE allocations SET qty_kg = qty_kg - v_left WHERE id = p_allocation_id;
    PERFORM public.fn_refresh_demand(v_alloc.demand_id);
  END IF;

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

COMMIT;

-- Rollback: re-run section 1 of v29, section 1 of v47, and sections 3 and 7
-- of v45, then
--   DROP FUNCTION IF EXISTS public.fn_release_allocation(UUID, TEXT, NUMERIC);
