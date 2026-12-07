-- ============================================================================
-- v63 — SmartFishFlow v2, phase R8: executive dashboard and cutover
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-7.1 to FR2-7.4, FR2-0.9 and
-- section 10. Executives, HO sales and admins read four reports over the v2
-- tables; an admin switches the company between flow v1 and v2 only when the
-- flow being left has no open work.
--
-- 1. fn_fish_open_work(company, flow) — open work of one flow (internal)
--    fn_fish_flow_open_work(flow) — the same for the caller's company (admin)
-- 2. fn_set_fish_flow_version — v56's setter, now refusing a switch while the
--    flow being left has open work (FR2-0.9)
-- 3. rpt2_pool_summary — stock per group: pieces, kg, held, cost value, age
--    (FR2-7.1)
-- 4. rpt2_price_rounds — every approved round: pieces booked in it, and how
--    long the group took from its first round to selling out (FR2-7.2)
-- 5. rpt2_margin — weighed and issued pieces: sales at the line price, cost at
--    the lot's cost/kg, by species, customer, spec, day, week or month, on
--    the day the pieces were issued (FR2-7.3)
-- 6. rpt2_fulfilment — every live delivery schedule with its stage and
--    lateness (FR2-7.4)
--
-- Decisions for this phase (SRS v2 appendix B #19, owner 2026-12-07):
-- - Sales against cost counts pieces once they are weighed AND issued, on the
--   issue day (Bangkok): the sale is the real kg × the line's price/kg, the
--   cost the same kg × the lot's cost/kg, both rounded per production order
--   and issue day.
-- - v1's test data is closed out through the v1 RPCs before the switch
--   (scripts/fish-v1-closeout.sql, run by the owner), not deleted: the stock
--   ledger and the audit log stay append-only.
--
-- Redefines v56's fn_set_fish_flow_version: re-run v63 after any re-run of
-- v56. Depends on v13, v27–v33, v56–v62. Idempotent. No v1 table or function
-- changed.
-- ============================================================================

BEGIN;

-- ── 1. Open work of a flow ──────────────────────────────────────────────────
-- One row per kind of open work, with how many. Nothing returned = nothing
-- open. v1 lots are the ones with no weight-class groups; v2 lots have them.
--   v1: lot (auctioned, or in the pool with stock), price_request (pending),
--       demand (open), allocation (allocated and not yet expired, or
--       confirmed), sales_order (not delivered or cancelled), delivery
--       (planned, dispatched or in transit)
--   v2: lot (auctioned, or with pieces in the pool), price_round (pending),
--       booking (open), sales_order (not delivered or cancelled), delivery
--       (planned, dispatched or in transit)

CREATE OR REPLACE FUNCTION public.fn_fish_open_work(p_company UUID, p_flow TEXT)
RETURNS TABLE (kind TEXT, n INTEGER)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF p_flow IS NULL OR p_flow NOT IN ('v1', 'v2') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
  END IF;

  IF p_flow = 'v1' THEN
    RETURN QUERY
    SELECT x.kind, x.n FROM (
      SELECT 'lot'::TEXT AS kind, count(*)::INTEGER AS n
        FROM public.auction_lots l
       WHERE l.company_id = p_company
         AND NOT EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.lot_id = l.id)
         AND (l.status = 'AUCTIONED'
              OR (l.status = 'IN_POOL'
                  AND COALESCE((SELECT SUM(pl.qty_kg) FROM public.pool_ledger pl
                                 WHERE pl.lot_id = l.id AND pl.lot_group_id IS NULL), 0) <> 0))
      UNION ALL
      SELECT 'price_request', count(*)::INTEGER FROM public.price_requests
       WHERE company_id = p_company AND status = 'PENDING'
      UNION ALL
      SELECT 'demand', count(*)::INTEGER FROM public.fish_demands
       WHERE company_id = p_company AND status = 'OPEN'
      UNION ALL
      SELECT 'allocation', count(*)::INTEGER FROM public.allocations
       WHERE company_id = p_company
         AND (status = 'CONFIRMED'
              OR (status = 'ALLOCATED' AND (expires_at IS NULL OR expires_at > now())))
      UNION ALL
      SELECT 'sales_order', count(*)::INTEGER FROM public.sales_orders
       WHERE company_id = p_company AND flow_version IS DISTINCT FROM 'v2'
         AND status NOT IN ('DELIVERED', 'CANCELLED')
      UNION ALL
      SELECT 'delivery', count(*)::INTEGER FROM public.deliveries
       WHERE company_id = p_company AND status IN ('PLANNED', 'DISPATCHED', 'IN_TRANSIT')
    ) x WHERE x.n > 0;
  ELSE
    RETURN QUERY
    SELECT x.kind, x.n FROM (
      SELECT 'lot'::TEXT AS kind, count(*)::INTEGER AS n
        FROM public.auction_lots l
       WHERE l.company_id = p_company
         AND EXISTS (SELECT 1 FROM public.fish_lot_groups g WHERE g.lot_id = l.id)
         AND (l.status = 'AUCTIONED'
              OR (l.status = 'IN_POOL'
                  AND COALESCE((SELECT SUM(pl.qty_pcs) FROM public.pool_ledger pl
                                 WHERE pl.lot_id = l.id AND pl.lot_group_id IS NOT NULL), 0) <> 0))
      UNION ALL
      SELECT 'price_round', count(*)::INTEGER FROM public.fish_price_rounds
       WHERE company_id = p_company AND status = 'PENDING'
      UNION ALL
      SELECT 'booking', count(*)::INTEGER FROM public.fish_bookings
       WHERE company_id = p_company AND status = 'OPEN'
      UNION ALL
      SELECT 'sales_order', count(*)::INTEGER FROM public.sales_orders
       WHERE company_id = p_company AND flow_version = 'v2'
         AND status NOT IN ('DELIVERED', 'CANCELLED')
      UNION ALL
      SELECT 'delivery', count(*)::INTEGER FROM public.fish_deliveries
       WHERE company_id = p_company AND status IN ('PLANNED', 'DISPATCHED', 'IN_TRANSIT')
    ) x WHERE x.n > 0;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_fish_open_work(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- What the settings page shows before an admin switches.
CREATE OR REPLACE FUNCTION public.fn_fish_flow_open_work(p_flow TEXT)
RETURNS TABLE (kind TEXT, n INTEGER)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
BEGIN
  RETURN QUERY SELECT w.kind, w.n FROM public.fn_fish_open_work(v_company, p_flow) w ORDER BY w.kind;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_fish_flow_open_work(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_fish_flow_open_work(TEXT) TO authenticated;

-- ── 2. The switch (FR2-0.9) ─────────────────────────────────────────────────
-- Same signature and result as v56. Setting the version the company already
-- runs is a no-op that still succeeds; a change is refused with
-- E_INVALID_STATE while the flow being left has open work (DETAIL lists it).
-- The company's settings row is locked first so two admins cannot race.

CREATE OR REPLACE FUNCTION public.fn_set_fish_flow_version(p_version TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
  v_current TEXT;
  v_open    TEXT;
BEGIN
  IF p_version IS NULL OR p_version NOT IN ('v1', 'v2') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fish_flow_version'), hashtext(v_company::TEXT));
  SELECT CASE WHEN s.value = to_jsonb('v2'::TEXT) THEN 'v2' ELSE 'v1' END INTO v_current
    FROM public.app_settings s
   WHERE s.company_id = v_company AND s.key = 'fish_flow_version';
  v_current := COALESCE(v_current, 'v1');

  IF v_current <> p_version THEN
    SELECT string_agg(w.kind || '=' || w.n, ',' ORDER BY w.kind) INTO v_open
      FROM public.fn_fish_open_work(v_company, v_current) w;
    IF v_open IS NOT NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'open work: ' || v_open;
    END IF;
  END IF;

  INSERT INTO public.app_settings (company_id, key, value, updated_by, updated_at)
  VALUES (v_company, 'fish_flow_version', to_jsonb(p_version), auth.uid(), now())
  ON CONFLICT (company_id, key)
  DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  RETURN p_version;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_set_fish_flow_version(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_fish_flow_version(TEXT) TO authenticated;

-- ── 3. FR2-7.1 rpt2_pool_summary ────────────────────────────────────────────
-- One row per group with pieces on hand. The UI totals it by species.

CREATE OR REPLACE FUNCTION public.rpt2_pool_summary()
RETURNS TABLE (
  lot_group_id  UUID,
  lot_id        UUID,
  lot_no        TEXT,
  species_id    UUID,
  species       TEXT,
  weight_class  TEXT,
  class_sort    INTEGER,
  on_hand_pcs   INTEGER,
  held_pcs      INTEGER,
  available_pcs INTEGER,
  on_hand_kg    NUMERIC,
  cost_per_kg   NUMERIC,
  stock_value   NUMERIC,
  received_at   TIMESTAMPTZ,
  age_days      INTEGER
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT b.lot_group_id, b.lot_id, b.lot_no, b.species_id, b.species, b.weight_class, b.class_sort,
         b.on_hand_pcs, b.held_pcs, b.available_pcs, b.on_hand_kg::NUMERIC,
         l.cost_per_kg::NUMERIC,
         round(b.on_hand_kg * l.cost_per_kg, 2),
         b.received_at,
         GREATEST(0, (now() AT TIME ZONE 'Asia/Bangkok')::DATE
                     - (b.received_at AT TIME ZONE 'Asia/Bangkok')::DATE)::INTEGER
    FROM public.fn2_pool_balance_rows() b
    JOIN public.auction_lots l ON l.id = b.lot_id
   WHERE b.company_id = v_company AND b.on_hand_pcs <> 0;
END;
$$;

-- ── 4. FR2-7.2 rpt2_price_rounds ────────────────────────────────────────────
-- One row per approved round (current or superseded) decided in the range.
-- booked_pcs: pieces still booked at this round's price. A group is sold out
-- when every received piece is booked; sold_out_at is then the time of its
-- latest booking line, and days_to_sell_out counts from its first round.

CREATE OR REPLACE FUNCTION public.rpt2_price_rounds(p_from DATE DEFAULT NULL, p_to DATE DEFAULT NULL)
RETURNS TABLE (
  round_id         UUID,
  lot_group_id     UUID,
  lot_no           TEXT,
  species          TEXT,
  weight_class     TEXT,
  round_no         INTEGER,
  source           TEXT,
  price_per_kg     NUMERIC,
  decided_at       TIMESTAMPTZ,
  ended_at         TIMESTAMPTZ,
  booked_pcs       INTEGER,
  received_pcs     INTEGER,
  group_booked_pcs INTEGER,
  first_round_at   TIMESTAMPTZ,
  sold_out_at      TIMESTAMPTZ,
  days_to_sell_out NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  WITH r AS (
    SELECT pr.*,
           lead(pr.decided_at) OVER (PARTITION BY pr.lot_group_id ORDER BY pr.round_no) AS next_at,
           min(pr.decided_at)  OVER (PARTITION BY pr.lot_group_id)                     AS first_at
      FROM public.fish_price_rounds pr
     WHERE pr.company_id = v_company AND pr.round_no IS NOT NULL
  ),
  per_round AS (
    SELECT bl.price_round_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id = v_company
     GROUP BY bl.price_round_id
  ),
  per_group AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs, max(bl.created_at) AS last_at
      FROM public.fish_booking_lines bl
     WHERE bl.company_id = v_company AND bl.pcs > bl.released_pcs
     GROUP BY bl.lot_group_id
  ),
  x AS (
    SELECT r.id, r.lot_group_id, l.lot_no, s.name_th, w.name AS wc, r.round_no, r.source,
           r.approved_price_per_kg, r.decided_at, r.next_at,
           COALESCE(pr.pcs, 0) AS round_pcs, g.received_pcs AS rcv,
           COALESCE(pg.pcs, 0) AS group_pcs, r.first_at,
           CASE WHEN COALESCE(g.received_pcs, 0) > 0 AND COALESCE(pg.pcs, 0) >= g.received_pcs
                THEN pg.last_at END AS sold_at
      FROM r
      JOIN public.fish_lot_groups g     ON g.id = r.lot_group_id
      JOIN public.auction_lots l        ON l.id = g.lot_id
      JOIN public.fish_species s        ON s.id = l.species_id
      JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
      LEFT JOIN per_round pr ON pr.price_round_id = r.id
      LEFT JOIN per_group pg ON pg.lot_group_id = r.lot_group_id
     WHERE (p_from IS NULL OR (r.decided_at AT TIME ZONE 'Asia/Bangkok')::DATE >= p_from)
       AND (p_to   IS NULL OR (r.decided_at AT TIME ZONE 'Asia/Bangkok')::DATE <= p_to)
  )
  SELECT x.id, x.lot_group_id, x.lot_no, x.name_th, x.wc, x.round_no, x.source,
         x.approved_price_per_kg::NUMERIC, x.decided_at, x.next_at,
         x.round_pcs::INTEGER, x.rcv, x.group_pcs::INTEGER, x.first_at, x.sold_at,
         CASE WHEN x.sold_at IS NOT NULL
              THEN round((EXTRACT(EPOCH FROM (x.sold_at - x.first_at)) / 86400)::NUMERIC, 1) END
    FROM x;
END;
$$;

-- ── 5. FR2-7.3 rpt2_margin ──────────────────────────────────────────────────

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
           round(i.kg * COALESCE(lot.cost_per_kg, 0), 2)    AS cost,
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
        SELECT string_agg(o.option_id::TEXT, ',' ORDER BY o.tier) AS k,
               string_agg(co.name, ' · ' ORDER BY o.tier)        AS lbl
          FROM public.fish_so_line_options o
          JOIN public.fish_cut_options co ON co.id = o.option_id
         WHERE o.so_line_id = sl.id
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

-- ── 6. FR2-7.4 rpt2_fulfilment ──────────────────────────────────────────────
-- One row per delivery schedule that is still live: a schedule of an open
-- booking (not yet on a sales order), or of a sales order that is not
-- cancelled. stage: BOOKED (on a booking or a draft order), PRODUCTION,
-- READY (produced, no delivery yet), SHIPPING (a delivery is planned or on
-- its way), DELIVERED. Late = not delivered by its date (today counts for
-- an open one).

CREATE OR REPLACE FUNCTION public.rpt2_fulfilment(p_from DATE DEFAULT NULL, p_to DATE DEFAULT NULL)
RETURNS TABLE (
  schedule_id     UUID,
  doc_id          UUID,
  doc_no          TEXT,
  customer_name   TEXT,
  site_name       TEXT,
  delivery_date   DATE,
  pcs             INTEGER,
  stage           TEXT,
  po_no           TEXT,
  delivery_no     TEXT,
  delivery_status TEXT,
  delivered_on    DATE,
  is_late         BOOLEAN,
  days_late       INTEGER
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
  v_today   DATE := (now() AT TIME ZONE 'Asia/Bangkok')::DATE;
BEGIN
  RETURN QUERY
  WITH x AS (
    SELECT sc.id AS sid, COALESCE(so.id, b.id) AS did, COALESCE(so.so_no, b.booking_no) AS dno,
           c.name AS cname, cs.name AS site, sc.delivery_date AS due, sc.pcs AS n,
           po.po_no AS pno, po.status AS pst,
           d.delivery_no AS dlno, d.status AS dst,
           (d.delivered_at AT TIME ZONE 'Asia/Bangkok')::DATE AS done_on,
           (sc.so_line_id IS NULL OR so.status = 'DRAFT') AS booked
      FROM public.fish_schedules sc
      -- A schedule hangs off a booking line or an SO line (v60), never both.
      LEFT JOIN public.fish_so_lines sl   ON sl.id = sc.so_line_id
      LEFT JOIN public.sales_orders so    ON so.id = sl.so_id
      JOIN public.fish_booking_lines bl   ON bl.id = COALESCE(sc.booking_line_id, sl.booking_line_id)
      JOIN public.fish_bookings b         ON b.id = bl.booking_id
      JOIN public.customers c             ON c.id = b.customer_id
      JOIN public.fish_customer_sites cs  ON cs.id = sc.site_id
      LEFT JOIN public.fish_production_orders po ON po.schedule_id = sc.id
      LEFT JOIN LATERAL (
        SELECT fd.delivery_no, fd.status, fd.delivered_at
          FROM public.fish_deliveries fd
         WHERE fd.schedule_id = sc.id
         ORDER BY (fd.status <> 'FAILED') DESC, fd.created_at DESC
         LIMIT 1
      ) d ON true
     WHERE sc.company_id = v_company
       AND ((sc.so_line_id IS NULL AND b.status = 'OPEN')
            OR (sc.so_line_id IS NOT NULL AND so.status <> 'CANCELLED'
                AND (po.id IS NULL OR po.status <> 'CANCELLED')))
       AND (p_from IS NULL OR sc.delivery_date >= p_from)
       AND (p_to   IS NULL OR sc.delivery_date <= p_to)
  )
  SELECT x.sid, x.did, x.dno, x.cname, x.site, x.due, x.n,
         CASE WHEN x.booked                                         THEN 'BOOKED'
              WHEN x.dst = 'DELIVERED'                              THEN 'DELIVERED'
              WHEN x.dst IN ('PLANNED', 'DISPATCHED', 'IN_TRANSIT') THEN 'SHIPPING'
              WHEN x.pst = 'COMPLETED'                              THEN 'READY'
              ELSE 'PRODUCTION' END,
         x.pno, x.dlno, x.dst::TEXT,
         CASE WHEN x.dst = 'DELIVERED' THEN x.done_on END,
         CASE WHEN x.dst = 'DELIVERED' THEN x.done_on > x.due ELSE v_today > x.due END,
         GREATEST(0, CASE WHEN x.dst = 'DELIVERED' THEN x.done_on ELSE v_today END - x.due)::INTEGER
    FROM x;
END;
$$;

-- ── 7. Grants (CLAUDE.md "After every migration that adds a function") ──────

REVOKE ALL ON FUNCTION public.rpt2_pool_summary()                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt2_price_rounds(DATE, DATE)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt2_margin(DATE, DATE, TEXT)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt2_fulfilment(DATE, DATE)        FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpt2_pool_summary()             TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt2_price_rounds(DATE, DATE)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt2_margin(DATE, DATE, TEXT)   TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt2_fulfilment(DATE, DATE)     TO authenticated;

COMMIT;

-- ── Rollback (run by hand if v63 must be undone) ─────────────────────────────
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.rpt2_fulfilment(DATE, DATE);
-- DROP FUNCTION IF EXISTS public.rpt2_margin(DATE, DATE, TEXT);
-- DROP FUNCTION IF EXISTS public.rpt2_price_rounds(DATE, DATE);
-- DROP FUNCTION IF EXISTS public.rpt2_pool_summary();
-- DROP FUNCTION IF EXISTS public.fn_fish_flow_open_work(TEXT);
-- DROP FUNCTION IF EXISTS public.fn_fish_open_work(UUID, TEXT);
-- COMMIT;
-- then re-run v56 to restore its fn_set_fish_flow_version.
