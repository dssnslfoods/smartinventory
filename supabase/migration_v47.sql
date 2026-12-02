-- ============================================================================
-- v47 — Fish MRP: tell the allocators about every shortfall a booking leaves
--
-- v46's fn_book_lots told ho_sales / purchase only when a lot gave less than
-- the line asked for. The usual shortfall is a plan that is short from the
-- start because the pool is (100 kg wanted, 90 kg free: every line books in
-- full), or a demand saved with nothing to book; neither was reported.
-- Now the notification follows the demand: whenever it is still OPEN after
-- the booking, the allocators are told how much it still lacks.
--
-- fn_book_lots is the v46 body with only that block changed. Depends on v46.
-- Idempotent. Re-run it after any re-run of v46.
-- ============================================================================

BEGIN;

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
    IF p_customer_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM customers WHERE id = p_customer_id AND company_id = v_company AND is_active) THEN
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

COMMIT;

-- Rollback: re-run section 1 of v46.
