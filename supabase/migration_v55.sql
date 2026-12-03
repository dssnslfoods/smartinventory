-- ============================================================================
-- migration_v55.sql — Fish MRP: route a day's deliveries by road distance
-- ============================================================================
-- Agreed with the project owner 2026-12-02 (deviation #10, SRS FR-6.5).
--
-- v54 orders the stops by straight-line distance. The client now asks Google
-- (Routes API, computeRouteMatrix) for the driving distance between every
-- pair of points — the default depot and each stop with a point — and hands
-- that table to the database, which still does the ordering:
--
-- fn_route_deliveries_by_road(date, route, ids, meters)
--   ids    — the stops the table covers, in the order of its rows 1..n
--   meters — (n+1)×(n+1) JSON array of driving metres; row/column 0 is the
--            default depot; null where Google found no road
--
-- The ids must be exactly the day's PLANNED deliveries (on that route) whose
-- customer has a point, so a table built from a stale screen is refused
-- (E_INVALID_STATE) instead of ordering half the day. Nearest by road first
-- from the depot; stops no road reaches from where the van is come next, in
-- the order given; stops with no point last — as in v54.
--
-- The metres are the caller's word: they only decide an order logistics may
-- set anyway. Role, company, date and state are checked here as in v54.
--
-- v54's fn_route_deliveries stays: the client falls back to it when Google is
-- not configured or does not answer.
--
-- Depends on v54. Idempotent. Additive: one new function.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_route_deliveries_by_road(
  p_date       DATE,
  p_route_name TEXT,
  p_ids        UUID[],
  p_meters     JSONB
)
RETURNS TABLE (delivery_id UUID, stop_seq INT, leg_km NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['logistics', 'admin']::app_role[]);
  v_route   TEXT := NULLIF(btrim(p_route_name), '');
  v_n       INT  := COALESCE(array_length(p_ids, 1), 0);
  v_m       NUMERIC[][];
  v_used    BOOLEAN[];
  v_at      INT := 0;           -- matrix index of where the van is; 0 = depot
  v_seq     INT := 0;
  v_best    INT;
  v_best_m  NUMERIC;
  v_cell    JSONB;
  v_row     JSONB;
  v_expect  UUID[];
  v_rest    UUID[];
  i         INT;
  j         INT;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'date is required';
  END IF;
  PERFORM 1 FROM public.fish_depots dp
   WHERE dp.company_id = v_company AND dp.is_default AND dp.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'no default depot';
  END IF;

  -- Same locks, same order as v54 (and fn_delivery_for_write).
  PERFORM 1 FROM public.sales_orders so
   WHERE so.id IN (SELECT d.so_id FROM public.deliveries d
                    WHERE d.company_id = v_company AND d.planned_date = p_date
                      AND d.status = 'PLANNED'
                      AND (v_route IS NULL OR d.route_name = v_route))
   ORDER BY so.id FOR UPDATE;
  PERFORM 1 FROM public.deliveries d
   WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status = 'PLANNED'
     AND (v_route IS NULL OR d.route_name = v_route)
   ORDER BY d.id FOR UPDATE;

  -- The stops the table must cover, and the ones with no point.
  SELECT array_agg(d.id ORDER BY d.id) FILTER (WHERE c.lat IS NOT NULL),
         array_agg(d.id ORDER BY d.stop_seq NULLS LAST, d.delivery_no) FILTER (WHERE c.lat IS NULL)
    INTO v_expect, v_rest
    FROM public.deliveries d
    JOIN public.sales_orders so ON so.id = d.so_id
    JOIN public.customers c     ON c.id = so.customer_id
   WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status = 'PLANNED'
     AND (v_route IS NULL OR d.route_name = v_route);

  IF array_position(p_ids, NULL) IS NOT NULL
     OR (SELECT count(DISTINCT x) FROM unnest(p_ids) x) <> v_n
     OR COALESCE((SELECT array_agg(x ORDER BY x) FROM unnest(p_ids) x), '{}')
        IS DISTINCT FROM COALESCE(v_expect, '{}') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'the stops have changed; reload and route again';
  END IF;

  -- The table: (n+1) rows of (n+1) non-negative numbers or nulls.
  IF v_n > 0 THEN
    IF jsonb_typeof(p_meters) IS DISTINCT FROM 'array' OR jsonb_array_length(p_meters) <> v_n + 1 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'distance table has the wrong size';
    END IF;
    v_m := array_fill(NULL::NUMERIC, ARRAY[v_n + 1, v_n + 1]);
    FOR i IN 0 .. v_n LOOP
      v_row := p_meters -> i;
      IF jsonb_typeof(v_row) IS DISTINCT FROM 'array' OR jsonb_array_length(v_row) <> v_n + 1 THEN
        RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'distance table has the wrong size';
      END IF;
      FOR j IN 0 .. v_n LOOP
        v_cell := v_row -> j;
        CONTINUE WHEN jsonb_typeof(v_cell) = 'null';
        IF jsonb_typeof(v_cell) <> 'number' OR (v_cell #>> '{}')::NUMERIC < 0 THEN
          RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'distance table holds a bad value';
        END IF;
        v_m[i + 1][j + 1] := (v_cell #>> '{}')::NUMERIC;
      END LOOP;
    END LOOP;
  END IF;

  -- Nearest by road first, from where the van is now. Ties keep the earlier stop.
  v_used := array_fill(false, ARRAY[GREATEST(v_n, 1)]);
  LOOP
    v_best := NULL;
    FOR i IN 1 .. v_n LOOP
      CONTINUE WHEN v_used[i] OR v_m[v_at + 1][i + 1] IS NULL;
      IF v_best IS NULL OR v_m[v_at + 1][i + 1] < v_best_m THEN
        v_best := i;
        v_best_m := v_m[v_at + 1][i + 1];
      END IF;
    END LOOP;
    EXIT WHEN v_best IS NULL;
    v_used[v_best] := true;
    v_seq := v_seq + 1;
    UPDATE public.deliveries SET stop_seq = v_seq WHERE id = p_ids[v_best];
    delivery_id := p_ids[v_best]; stop_seq := v_seq; leg_km := round(v_best_m / 1000, 2);
    RETURN NEXT;
    v_at := v_best;
  END LOOP;

  -- No road from where the van ended: next, in the order given.
  FOR i IN 1 .. v_n LOOP
    CONTINUE WHEN v_used[i];
    v_seq := v_seq + 1;
    UPDATE public.deliveries SET stop_seq = v_seq WHERE id = p_ids[i];
    delivery_id := p_ids[i]; stop_seq := v_seq; leg_km := NULL;
    RETURN NEXT;
  END LOOP;

  -- No point on the map: last, in the order they had.
  FOR i IN 1 .. COALESCE(array_length(v_rest, 1), 0) LOOP
    v_seq := v_seq + 1;
    UPDATE public.deliveries SET stop_seq = v_seq WHERE id = v_rest[i];
    delivery_id := v_rest[i]; stop_seq := v_seq; leg_km := NULL;
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_route_deliveries_by_road(DATE, TEXT, UUID[], JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_route_deliveries_by_road(DATE, TEXT, UUID[], JSONB) TO authenticated;

COMMIT;

-- Rollback:
--   DROP FUNCTION IF EXISTS public.fn_route_deliveries_by_road(DATE, TEXT, UUID[], JSONB);
