-- ============================================================================
-- v75 — SmartFishFlow v2, phase R20: the cost of a sale at the average weight
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, appendix B #31. The owner
-- (2026-12-23): cost takes each fish at the average weight of its class; the
-- customer pays for the kg production weighs. Since R19 a lot is received by
-- the piece at that average, but rpt2_margin (v71) still costed a sale at the
-- weighed kg. Only that cost changes: sales, kg and pieces stay as they were,
-- and lots received per piece (v66) keep their cost per piece.
--
-- No table, data or permission changes. Works with the client before and after
-- it. Needs v71. Idempotent. Re-run after any re-run of v63, v64, v66 or v71.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpt2_margin(
  p_from     DATE DEFAULT NULL,
  p_to       DATE DEFAULT NULL,
  p_group_by TEXT DEFAULT 'species'
)
RETURNS TABLE (
  group_key    TEXT,
  group_label  TEXT,
  so_count     BIGINT,
  pcs          BIGINT,
  issued_kg    NUMERIC,
  sales_amount NUMERIC,
  cost_amount  NUMERIC,
  gross_profit NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  IF p_group_by IS NULL OR p_group_by NOT IN ('species', 'customer', 'spec', 'day', 'week', 'month') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'group_by';
  END IF;

  RETURN QUERY
  WITH issued AS (
    SELECT w.po_id, (w.issued_at AT TIME ZONE 'Asia/Bangkok')::DATE AS sold_on,
           count(*) AS n, SUM(w.weight_kg) AS kg
      FROM public.fish_piece_weights w
     WHERE w.company_id = v_company AND w.issued_at IS NOT NULL
     GROUP BY w.po_id, (w.issued_at AT TIME ZONE 'Asia/Bangkok')::DATE
  ),
  x AS (
    SELECT i.sold_on, i.n, i.kg, po.so_id, so.customer_id, c.name AS cname,
           lot.species_id, s.name_th,
           round(i.kg * sl.price_per_kg, 2)                AS amount,
           -- v75: pieces × the average kg they were received at, so a lot that
           -- is all issued costs what was paid for it.
           CASE WHEN g.cost_per_kg IS NOT NULL
                THEN round(i.n * g.cost_per_kg * g.received_kg / g.received_pcs, 2)
                ELSE round(i.n * COALESCE(g.cost_per_pcs, 0), 2) END AS cost,
           spec.k AS spec_key, spec.lbl AS spec_label
      FROM issued i
      JOIN public.fish_production_orders po ON po.id = i.po_id
      JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
      JOIN public.sales_orders so           ON so.id = po.so_id
      JOIN public.customers c               ON c.id = so.customer_id
      JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
      JOIN public.fish_lot_groups g         ON g.id = bl.lot_group_id
      JOIN public.auction_lots lot          ON lot.id = g.lot_id
      JOIN public.fish_species s            ON s.id = lot.species_id
      LEFT JOIN LATERAL (
        SELECT string_agg(o.option_id::TEXT, ',' ORDER BY o.tier, o.option_id)          AS k,
               string_agg(co.name, ' · ' ORDER BY o.tier, co.sort_order, co.name, o.option_id) AS lbl
          FROM public.fish_so_line_options o
          JOIN public.fish_cut_options co ON co.id = o.option_id
         WHERE o.so_line_id = sl.id
           AND o.tier::TEXT NOT IN ('DOCUMENT', 'SPECIAL_PROCESS')
      ) spec ON true
     WHERE (p_from IS NULL OR i.sold_on >= p_from) AND (p_to IS NULL OR i.sold_on <= p_to)
  ),
  keyed AS (
    SELECT x.*,
      CASE p_group_by
        WHEN 'species'  THEN x.species_id::TEXT
        WHEN 'customer' THEN x.customer_id::TEXT
        WHEN 'spec'     THEN COALESCE(x.spec_key, '-')
        ELSE to_char(date_trunc(p_group_by, x.sold_on::TIMESTAMP), 'YYYY-MM-DD')
      END AS k,
      CASE p_group_by
        WHEN 'species'  THEN x.name_th
        WHEN 'customer' THEN x.cname
        WHEN 'spec'     THEN COALESCE(x.spec_label, '-')
      END AS lbl
      FROM x
  )
  SELECT keyed.k, COALESCE(keyed.lbl, keyed.k), count(DISTINCT keyed.so_id), SUM(keyed.n)::BIGINT,
         SUM(keyed.kg)::NUMERIC, SUM(keyed.amount), SUM(keyed.cost), SUM(keyed.amount) - SUM(keyed.cost)
    FROM keyed
   GROUP BY keyed.k, COALESCE(keyed.lbl, keyed.k);
END;
$$;
REVOKE ALL ON FUNCTION public.rpt2_margin(DATE, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpt2_margin(DATE, DATE, TEXT) TO authenticated;

COMMIT;

-- Rollback: re-run only the rpt2_margin part of v71.
