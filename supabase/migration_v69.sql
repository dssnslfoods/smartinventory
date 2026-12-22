-- ============================================================================
-- v69 — SmartFishFlow v2, phase R13: set the stop order by hand
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-6.2 and appendix B #24. The
-- owner (2026-12-22): logistics want to put the day's stops in their own
-- order, from scratch or after the automatic routing (v62) has run. Until now
-- a stop number could only be typed on one delivery at a time through
-- fn2_update_delivery_plan, which rewrites the rest of the plan with it.
--
-- fn2_set_stop_order(date, route, ids[]) — logistics or admin:
--   * ids holds every PLANNED delivery of the day (on the route, or on all of
--     them when the route is empty), each once, in the order to visit them.
--     Anything else is E_INVALID_STATE: a delivery was added, moved or
--     dispatched since the screen was read, so the caller reloads
--   * only stop_seq is written; boxes, vehicle, driver and route stay
--   * deliveries that have left keep their number, and the hand-made order
--     continues after the highest of them, so no two stops share a number
--   * no depot and no map point is needed
-- Same locks in the same order as the automatic routing (fn2_lock_day).
--
-- Additive: one new function. No table, view or existing function changes.
-- Idempotent.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn2_set_stop_order(p_date DATE, p_route_name TEXT, p_ids UUID[])
RETURNS TABLE (delivery_id UUID, stop_seq INT)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'admin']::app_role[]);
  v_route   TEXT := NULLIF(btrim(p_route_name), '');
  v_n       INT  := COALESCE(cardinality(p_ids), 0);
  v_expect  UUID[];
  v_base    INT;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'date is required';
  END IF;
  PERFORM public.fn2_lock_day(v_company, p_date, v_route);

  SELECT array_agg(d.id ORDER BY d.id) FILTER (WHERE d.status = 'PLANNED'),
         COALESCE(max(d.stop_seq) FILTER (WHERE d.status <> 'PLANNED'), 0)
    INTO v_expect, v_base
    FROM public.fish_deliveries d
   WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status <> 'FAILED'
     AND (v_route IS NULL OR d.route_name = v_route);

  -- Sorted, the list must equal the day's own: a NULL, a repeat, a stranger
  -- or a missing delivery all make the two differ.
  IF v_n = 0 OR (SELECT array_agg(x ORDER BY x) FROM unnest(p_ids) x) IS DISTINCT FROM v_expect THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'the stops have changed; reload and order again';
  END IF;

  UPDATE public.fish_deliveries d
     SET stop_seq = v_base + o.ord::INT
    FROM unnest(p_ids) WITH ORDINALITY AS o(id, ord)
   WHERE d.id = o.id AND d.stop_seq IS DISTINCT FROM v_base + o.ord::INT;

  RETURN QUERY
  SELECT o.id, v_base + o.ord::INT
    FROM unnest(p_ids) WITH ORDINALITY AS o(id, ord)
   ORDER BY o.ord;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_set_stop_order(DATE, TEXT, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_set_stop_order(DATE, TEXT, UUID[]) TO authenticated;

COMMIT;

-- ── Rollback (run by hand) ───────────────────────────────────────────────────
-- Stop numbers already set stay on the deliveries; only the RPC goes.
-- DROP FUNCTION IF EXISTS public.fn2_set_stop_order(DATE, TEXT, UUID[]);
