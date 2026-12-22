-- ============================================================================
-- v70 — SmartFishFlow v2, phase R14: production summary by delivery date
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-5.6 and appendix B #25. The
-- owner (2026-12-22): production want the sales orders summed up by delivery
-- date (Tier 1, Tier 2, customer, shop, pieces, selling price per kg) and to
-- issue many of them at once.
--
-- 1. fn2_po_price_rows(ids[]) — the SELLING price per kg of production orders:
--    the price fixed on the sales order line at confirmation, spec included
--    (BR2-08). Readers are those of v2_production_orders. PRODUCTION READ IT
--    FROM NOW ON: the owner decided so on 2026-12-22; until v69 production saw
--    no price at all. Costs stay closed to production, and logistics still
--    read neither. v2_production_orders itself keeps carrying no price.
-- 2. fn2_issue_many(ids[]) — production or admin: fn2_issue for each order, in
--    one transaction. One order that cannot be issued refuses the whole list,
--    with its number in DETAIL. Every row the issues touch is locked first, in
--    the order fn2_issue takes them (sales orders, production orders, lots)
--    and by id within each, so two lists that overlap do not deadlock.
--
-- Additive: two new functions. No table, view, policy or existing function
-- changes. Idempotent.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fn2_po_price_rows(p_po_ids UUID[])
RETURNS TABLE (po_id UUID, price_per_kg NUMERIC(12,2))
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role, auth.uid() AS uid)
  SELECT po.id, sl.price_per_kg
    FROM public.fish_production_orders po
    JOIN public.sales_orders so  ON so.id = po.so_id
    JOIN public.fish_so_lines sl ON sl.id = po.so_line_id
   CROSS JOIN me
   WHERE po.id = ANY (p_po_ids)
     AND po.company_id IN (SELECT public.app_visible_companies())
     AND (me.role IN ('production', 'ho_sales', 'executive', 'admin')
          OR (me.role = 'sales' AND so.sales_user_id = me.uid))
   ORDER BY po.id;
$$;
REVOKE ALL ON FUNCTION public.fn2_po_price_rows(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_po_price_rows(UUID[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn2_issue_many(p_po_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_ids     UUID[];
  v_po      RECORD;
  v_n       INTEGER := 0;
BEGIN
  SELECT array_agg(DISTINCT x) INTO v_ids FROM unnest(p_po_ids) x;
  IF v_ids IS NULL OR cardinality(v_ids) > 200 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = '1 to 200 production orders';
  END IF;
  IF (SELECT count(*) FROM public.fish_production_orders
       WHERE id = ANY (v_ids) AND company_id = v_company) <> cardinality(v_ids) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  PERFORM 1 FROM public.sales_orders
   WHERE id IN (SELECT so_id FROM public.fish_production_orders WHERE id = ANY (v_ids))
   ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.fish_production_orders WHERE id = ANY (v_ids) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.auction_lots
   WHERE id IN (SELECT g.lot_id
                  FROM public.fish_production_orders po
                  JOIN public.fish_so_lines sl      ON sl.id = po.so_line_id
                  JOIN public.fish_booking_lines bl ON bl.id = sl.booking_line_id
                  JOIN public.fish_lot_groups g     ON g.id = bl.lot_group_id
                 WHERE po.id = ANY (v_ids))
   ORDER BY id FOR UPDATE;

  FOR v_po IN SELECT id, po_no FROM public.fish_production_orders WHERE id = ANY (v_ids) ORDER BY po_no LOOP
    BEGIN
      PERFORM public.fn2_issue(v_po.id);
    EXCEPTION WHEN raise_exception THEN
      -- Raised again, so the whole list is rolled back; DETAIL says which one.
      RAISE EXCEPTION USING MESSAGE = SQLERRM, DETAIL = v_po.po_no;
    END;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_issue_many(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_issue_many(UUID[]) TO authenticated;

COMMIT;

-- ── Rollback (run by hand) ───────────────────────────────────────────────────
-- Dropping fn2_po_price_rows closes the selling price to production again.
-- DROP FUNCTION IF EXISTS public.fn2_issue_many(UUID[]);
-- DROP FUNCTION IF EXISTS public.fn2_po_price_rows(UUID[]);
