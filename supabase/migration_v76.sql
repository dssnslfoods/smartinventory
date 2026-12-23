-- ============================================================================
-- v76 — SmartFishFlow v2, phase R22: printing the weigh sheet closes the order
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, appendix B #33. The owner
-- (2026-12-23): production ticks production orders and prints a sheet with one
-- box per piece to write the weights on by hand. The first phase of the system
-- ends there, so printing
--   * records who printed it and when (printed_at, printed_by, printed_by_name),
--   * takes the ordered pieces out of the pool (one CONSUME per order) and off
--     the held count, once: printing again changes nothing,
--   * closes the production order (COMPLETED) without an output weight,
--   * sells the pieces at the average kg they were received at (rpt2_margin:
--     cost and sales), since nobody types the real weights in.
-- Pieces weighed in the system before keep their real weight; only the rest
-- (avg_issued_pcs) go at the average. No row is invented in fish_piece_weights.
--
-- Additive: four nullable or defaulted columns, one new RPC, one view gains
-- columns at its end. The functions replaced are v2's own and return the same
-- columns. Weighing, issuing, delivery and invoice functions stay for a later
-- phase. Needs v75. Works with the client before it. Idempotent. Re-run after
-- any re-run of v59, v63, v64, v66, v71 or v75. Never re-run v61 once a sheet is
-- printed: its check on closed orders wants an output weight, so it stops and
-- changes nothing.
-- ============================================================================

BEGIN;

-- ── 1. What a print leaves behind ───────────────────────────────────────────

ALTER TABLE public.fish_production_orders
  ADD COLUMN IF NOT EXISTS printed_at      TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS printed_by      UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS printed_by_name TEXT,
  ADD COLUMN IF NOT EXISTS avg_issued_pcs  INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS fish_production_orders_printed_by_idx ON public.fish_production_orders(printed_by);

ALTER TABLE public.fish_production_orders DROP CONSTRAINT IF EXISTS fish_production_orders_printed_ck;
ALTER TABLE public.fish_production_orders ADD CONSTRAINT fish_production_orders_printed_ck
  CHECK (avg_issued_pcs BETWEEN 0 AND pcs AND (avg_issued_pcs = 0 OR printed_at IS NOT NULL));
-- A printed order closes without an output weight.
ALTER TABLE public.fish_production_orders DROP CONSTRAINT IF EXISTS fish_production_orders_complete_ck;
ALTER TABLE public.fish_production_orders ADD CONSTRAINT fish_production_orders_complete_ck
  CHECK (status <> 'COMPLETED'
         OR (completed_at IS NOT NULL AND (output_kg IS NOT NULL OR printed_at IS NOT NULL)));

-- ── 2. fn2_print_weigh_sheets ───────────────────────────────────────────────
-- Production / admin, 1 to 200 orders, all or nothing. Returns how many were
-- printed for the first time; the rest of the list is a reprint. DETAIL names
-- the order that refuses. Same lock order as fn2_issue_many (v70).

CREATE OR REPLACE FUNCTION public.fn2_print_weigh_sheets(p_po_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company  UUID := public.fn2_require_v2(ARRAY['production', 'admin']::app_role[]);
  v_ids      UUID[];
  v_po       RECORD;
  v_name     TEXT;
  v_weighed  INTEGER;
  v_unissued INTEGER;
  v_out      INTEGER;
  v_left_pcs BIGINT;
  v_left_kg  NUMERIC;
  v_kg       NUMERIC(12,3);
  v_n        INTEGER := 0;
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

  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), p.email) INTO v_name
    FROM public.user_profiles p WHERE p.id = auth.uid();

  FOR v_po IN
    SELECT po.*, bl.lot_group_id, g.lot_id
      FROM public.fish_production_orders po
      JOIN public.fish_so_lines sl      ON sl.id = po.so_line_id
      JOIN public.fish_booking_lines bl ON bl.id = sl.booking_line_id
      JOIN public.fish_lot_groups g     ON g.id = bl.lot_group_id
     WHERE po.id = ANY (v_ids)
     ORDER BY po.po_no
  LOOP
    IF v_po.status = 'CANCELLED' THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = v_po.po_no;
    END IF;
    CONTINUE WHEN v_po.printed_at IS NOT NULL;

    -- Pieces weighed in the system leave at their own weight, the rest at the
    -- average. An order closed the old way has none left: only the mark is set.
    v_weighed := 0; v_unissued := 0; v_out := 0;
    IF v_po.status <> 'COMPLETED' THEN
      SELECT count(*), count(*) FILTER (WHERE issued_at IS NULL) INTO v_weighed, v_unissued
        FROM public.fish_piece_weights WHERE po_id = v_po.id;
      v_out := v_po.pcs - (v_weighed - v_unissued);
    END IF;
    IF v_out > 0 THEN
      -- As fn2_issue (v66): the pieces take their share of the kg the group
      -- still holds, all of it with the last piece.
      SELECT COALESCE(SUM(pl.qty_pcs), 0), COALESCE(SUM(pl.qty_kg), 0) INTO v_left_pcs, v_left_kg
        FROM public.pool_ledger pl WHERE pl.lot_group_id = v_po.lot_group_id;
      IF v_left_pcs < v_out OR v_left_kg <= 0 THEN
        RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK', DETAIL = v_po.po_no;
      END IF;
      v_kg := CASE WHEN v_left_pcs = v_out THEN v_left_kg
                   ELSE GREATEST(0.001, LEAST(v_left_kg, round(v_left_kg * v_out / v_left_pcs, 3))) END;
      INSERT INTO public.pool_ledger (company_id, lot_id, lot_group_id, movement, qty_pcs, qty_kg,
                                      ref_type, ref_id, note, created_by)
      VALUES (v_company, v_po.lot_id, v_po.lot_group_id, 'CONSUME', -v_out, -v_kg,
              'fish_production_order', v_po.id, v_po.po_no, auth.uid());
      UPDATE public.fish_piece_weights SET issued_at = NOW() WHERE po_id = v_po.id AND issued_at IS NULL;
    END IF;

    UPDATE public.fish_production_orders
       SET printed_at = NOW(), printed_by = auth.uid(), printed_by_name = v_name,
           avg_issued_pcs = v_out - v_unissued,
           status = 'COMPLETED',
           started_at   = COALESCE(started_at, NOW()),
           completed_at = COALESCE(completed_at, NOW()),
           completed_by = CASE WHEN completed_at IS NULL THEN auth.uid() ELSE completed_by END
     WHERE id = v_po.id;
    v_n := v_n + 1;
  END LOOP;

  -- The order is done with its last sheet, in production before that.
  PERFORM set_config('fish.v2_rpc', 'on', true);
  UPDATE public.sales_orders so
     SET status = CASE WHEN EXISTS (SELECT 1 FROM public.fish_production_orders po
                                     WHERE po.so_id = so.id AND po.status IN ('PLANNED', 'IN_PROGRESS'))
                       THEN 'IN_PRODUCTION' ELSE 'READY_TO_SHIP' END::so_status
   WHERE so.id IN (SELECT so_id FROM public.fish_production_orders WHERE id = ANY (v_ids))
     AND so.status IN ('CONFIRMED', 'IN_PRODUCTION');
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_print_weigh_sheets(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_print_weigh_sheets(UUID[]) TO authenticated;

-- ── 3. The print mark on the production list ────────────────────────────────
-- Joined under the reader's own RLS: the same readers as the row function.

CREATE OR REPLACE VIEW public.v2_production_orders WITH (security_invoker = on) AS
  SELECT r.*, po.printed_at, po.printed_by_name
    FROM public.fn2_production_orders_rows() r
    JOIN public.fish_production_orders po ON po.id = r.po_id;
REVOKE ALL ON TABLE public.v2_production_orders FROM PUBLIC, anon;
GRANT SELECT ON TABLE public.v2_production_orders TO authenticated;

-- ── 4. Held and available pieces (v61): printed pieces have left ────────────

CREATE OR REPLACE FUNCTION public.fn2_group_held(p_group_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN (SELECT COALESCE(SUM(l.pcs - l.released_pcs), 0)::INTEGER
            FROM public.fish_booking_lines l WHERE l.lot_group_id = p_group_id)
       - (SELECT count(*)::INTEGER
            FROM public.fish_piece_weights w
            JOIN public.fish_production_orders po ON po.id = w.po_id
            JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
            JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
           WHERE bl.lot_group_id = p_group_id AND w.issued_at IS NOT NULL)
       -- v76: pieces a printed weigh sheet took out without a weight
       - (SELECT COALESCE(SUM(po.avg_issued_pcs), 0)::INTEGER
            FROM public.fish_production_orders po
            JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
            JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
           WHERE bl.lot_group_id = p_group_id AND po.avg_issued_pcs > 0);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_group_held(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn2_pool_balance_rows()
RETURNS TABLE (
  lot_group_id    UUID,
  company_id      UUID,
  lot_id          UUID,
  lot_no          TEXT,
  auction_date    DATE,
  received_at     TIMESTAMPTZ,
  species_id      UUID,
  species         TEXT,
  weight_class_id UUID,
  weight_class    TEXT,
  min_kg          NUMERIC(12,3),
  max_kg          NUMERIC(12,3),
  class_sort      INTEGER,
  on_hand_pcs     INTEGER,
  held_pcs        INTEGER,
  available_pcs   INTEGER,
  on_hand_kg      NUMERIC(12,3),
  avg_kg          NUMERIC(12,3)
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role),
  bal AS (
    SELECT pl.lot_group_id, SUM(pl.qty_pcs) AS pcs, SUM(pl.qty_kg) AS kg
      FROM public.pool_ledger pl
     WHERE pl.lot_group_id IS NOT NULL
       AND pl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY pl.lot_group_id
  ),
  booked AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  ),
  issued AS (
    -- v76: weighed pieces, plus the pieces a printed weigh sheet took out.
    SELECT q.lot_group_id, SUM(q.pcs) AS pcs
      FROM (SELECT bl.lot_group_id, count(*) AS pcs
              FROM public.fish_piece_weights w
              JOIN public.fish_production_orders po ON po.id = w.po_id
              JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
              JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
             WHERE w.issued_at IS NOT NULL
               AND w.company_id IN (SELECT public.app_visible_companies())
             GROUP BY bl.lot_group_id
            UNION ALL
            SELECT bl.lot_group_id, SUM(po.avg_issued_pcs)
              FROM public.fish_production_orders po
              JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
              JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
             WHERE po.avg_issued_pcs > 0
               AND po.company_id IN (SELECT public.app_visible_companies())
             GROUP BY bl.lot_group_id) q
     GROUP BY q.lot_group_id
  ),
  held AS (
    SELECT bk.lot_group_id, bk.pcs - COALESCE(i.pcs, 0) AS pcs
      FROM booked bk LEFT JOIN issued i ON i.lot_group_id = bk.lot_group_id
  )
  SELECT g.id, g.company_id, l.id, l.lot_no, l.auction_date, l.received_at,
         l.species_id, s.name_th, w.id, w.name, w.min_kg, w.max_kg, w.sort_order,
         COALESCE(b.pcs, 0)::INTEGER,
         COALESCE(h.pcs, 0)::INTEGER,
         (COALESCE(b.pcs, 0) - COALESCE(h.pcs, 0))::INTEGER,
         COALESCE(b.kg, 0)::NUMERIC(12,3),
         CASE WHEN COALESCE(b.pcs, 0) > 0 THEN round(b.kg / b.pcs, 3) END::NUMERIC(12,3)
    FROM public.fish_lot_groups g
    JOIN public.auction_lots l        ON l.id = g.lot_id
    JOIN public.fish_species s        ON s.id = l.species_id
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
    LEFT JOIN bal b                   ON b.lot_group_id = g.id
    LEFT JOIN held h                  ON h.lot_group_id = g.id
   CROSS JOIN me
   WHERE l.status = 'IN_POOL'
     AND me.role IN ('purchase', 'ho_sales', 'production', 'executive', 'admin')
     AND g.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn2_pool_balance_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_pool_balance_rows() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn2_sellable_groups_rows()
RETURNS TABLE (
  lot_group_id      UUID,
  company_id        UUID,
  lot_id            UUID,
  lot_no            TEXT,
  received_at       TIMESTAMPTZ,
  species_id        UUID,
  species           TEXT,
  weight_class_id   UUID,
  weight_class      TEXT,
  min_kg            NUMERIC(12,3),
  max_kg            NUMERIC(12,3),
  class_sort        INTEGER,
  available_pcs     INTEGER,
  on_hand_kg        NUMERIC(12,3),
  avg_kg            NUMERIC(12,3),
  price_per_kg      NUMERIC(12,2),
  round_no          INTEGER,
  price_approved_at TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role),
  bal AS (
    SELECT pl.lot_group_id, SUM(pl.qty_pcs) AS pcs, SUM(pl.qty_kg) AS kg
      FROM public.pool_ledger pl
     WHERE pl.lot_group_id IS NOT NULL
       AND pl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY pl.lot_group_id
  ),
  booked AS (
    SELECT bl.lot_group_id, SUM(bl.pcs - bl.released_pcs) AS pcs
      FROM public.fish_booking_lines bl
     WHERE bl.company_id IN (SELECT public.app_visible_companies())
     GROUP BY bl.lot_group_id
  ),
  issued AS (
    -- v76: weighed pieces, plus the pieces a printed weigh sheet took out.
    SELECT q.lot_group_id, SUM(q.pcs) AS pcs
      FROM (SELECT bl.lot_group_id, count(*) AS pcs
              FROM public.fish_piece_weights w
              JOIN public.fish_production_orders po ON po.id = w.po_id
              JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
              JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
             WHERE w.issued_at IS NOT NULL
               AND w.company_id IN (SELECT public.app_visible_companies())
             GROUP BY bl.lot_group_id
            UNION ALL
            SELECT bl.lot_group_id, SUM(po.avg_issued_pcs)
              FROM public.fish_production_orders po
              JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
              JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
             WHERE po.avg_issued_pcs > 0
               AND po.company_id IN (SELECT public.app_visible_companies())
             GROUP BY bl.lot_group_id) q
     GROUP BY q.lot_group_id
  ),
  held AS (
    SELECT bk.lot_group_id, bk.pcs - COALESCE(i.pcs, 0) AS pcs
      FROM booked bk LEFT JOIN issued i ON i.lot_group_id = bk.lot_group_id
  )
  SELECT g.id, g.company_id, l.id, l.lot_no, l.received_at,
         l.species_id, s.name_th, w.id, w.name, w.min_kg, w.max_kg, w.sort_order,
         (b.pcs - COALESCE(h.pcs, 0))::INTEGER,
         b.kg::NUMERIC(12,3),
         round(b.kg / b.pcs, 3)::NUMERIC(12,3),
         r.approved_price_per_kg, r.round_no, r.decided_at
    FROM public.fish_lot_groups g
    JOIN public.auction_lots l        ON l.id = g.lot_id
    JOIN public.fish_species s        ON s.id = l.species_id
    JOIN public.fish_weight_classes w ON w.id = g.weight_class_id
    JOIN public.fish_price_rounds r   ON r.lot_group_id = g.id AND r.status = 'APPROVED'
    JOIN bal b                        ON b.lot_group_id = g.id
    LEFT JOIN held h                  ON h.lot_group_id = g.id
   CROSS JOIN me
   WHERE l.status = 'IN_POOL'
     AND b.pcs > 0
     AND b.pcs - COALESCE(h.pcs, 0) > 0
     AND me.role IN ('purchase', 'ho_sales', 'sales', 'executive', 'admin')
     AND g.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn2_sellable_groups_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_sellable_groups_rows() TO authenticated;

-- ── 5. rpt2_margin (v75): printed pieces at the average kg ──────────────────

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
    SELECT q.po_id, q.sold_on, SUM(q.n) AS n, SUM(q.kg) AS kg
      FROM (SELECT w.po_id, (w.issued_at AT TIME ZONE 'Asia/Bangkok')::DATE AS sold_on,
                   count(*) AS n, SUM(w.weight_kg) AS kg
              FROM public.fish_piece_weights w
             WHERE w.company_id = v_company AND w.issued_at IS NOT NULL
             GROUP BY w.po_id, (w.issued_at AT TIME ZONE 'Asia/Bangkok')::DATE
            UNION ALL
            -- v76: a printed weigh sheet sells its pieces at the average kg
            -- they were received at, until real weights come back.
            SELECT po.id, (po.printed_at AT TIME ZONE 'Asia/Bangkok')::DATE,
                   po.avg_issued_pcs, po.avg_issued_pcs * g.received_kg / g.received_pcs
              FROM public.fish_production_orders po
              JOIN public.fish_so_lines sl      ON sl.id = po.so_line_id
              JOIN public.fish_booking_lines bl ON bl.id = sl.booking_line_id
              JOIN public.fish_lot_groups g     ON g.id = bl.lot_group_id
             WHERE po.company_id = v_company AND po.avg_issued_pcs > 0) q
     GROUP BY q.po_id, q.sold_on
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
         round(SUM(keyed.kg), 3), SUM(keyed.amount), SUM(keyed.cost), SUM(keyed.amount) - SUM(keyed.cost)
    FROM keyed
   GROUP BY keyed.k, COALESCE(keyed.lbl, keyed.k);
END;
$$;
REVOKE ALL ON FUNCTION public.rpt2_margin(DATE, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpt2_margin(DATE, DATE, TEXT) TO authenticated;

-- ── 6. rpt2_fulfilment (v63): a printed schedule is no longer running late ──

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
           (po.printed_at AT TIME ZONE 'Asia/Bangkok')::DATE AS printed_on,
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
         -- v76: printing the weigh sheet ends the work, so the lateness stops there
         CASE WHEN x.dst = 'DELIVERED' THEN x.done_on
              WHEN x.dst IS NULL THEN COALESCE(x.printed_on, v_today) ELSE v_today END > x.due,
         GREATEST(0, CASE WHEN x.dst = 'DELIVERED' THEN x.done_on
                          WHEN x.dst IS NULL THEN COALESCE(x.printed_on, v_today) ELSE v_today END - x.due)::INTEGER
    FROM x;
END;
$$;
REVOKE ALL ON FUNCTION public.rpt2_fulfilment(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpt2_fulfilment(DATE, DATE) TO authenticated;

-- ── 7. fn_fish_open_work (v63): a printed order does not hold the flow switch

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
      -- v76: an order whose weigh sheets are all printed is finished work
      SELECT 'sales_order', count(*)::INTEGER FROM public.sales_orders so
       WHERE so.company_id = p_company AND so.flow_version = 'v2'
         AND so.status NOT IN ('DELIVERED', 'CANCELLED')
         AND (NOT EXISTS (SELECT 1 FROM public.fish_production_orders po
                           WHERE po.so_id = so.id AND po.status <> 'CANCELLED')
              OR EXISTS (SELECT 1 FROM public.fish_production_orders po
                          WHERE po.so_id = so.id AND po.status <> 'CANCELLED' AND po.printed_at IS NULL))
      UNION ALL
      SELECT 'delivery', count(*)::INTEGER FROM public.fish_deliveries
       WHERE company_id = p_company AND status IN ('PLANNED', 'DISPATCHED', 'IN_TRANSIT')
    ) x WHERE x.n > 0;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_fish_open_work(UUID, TEXT) FROM PUBLIC, anon, authenticated;

COMMIT;

-- Rollback, before any sheet is printed: DROP FUNCTION fn2_print_weigh_sheets,
-- re-run v61's fn2_group_held, fn2_pool_balance_rows and
-- fn2_sellable_groups_rows, v75, and v63's rpt2_fulfilment and
-- fn_fish_open_work. The columns may stay.
