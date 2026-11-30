-- ============================================================
-- NSL-IIP Migration v33: Fish MRP — Phase P8, Module 7.0 + close-out
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P8), FR-7.1–7.5, NFR section 8
--   rpt_pool_summary / rpt_pipeline_summary / rpt_pipeline_documents /
--   rpt_margin / rpt_delivery_status; company scope evaluated once per query.
-- ============================================================
--
-- Depends on v12–v14, v27–v32.
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-29):
--
--   1. Sales and gross profit (FR-7.3) count an SO when it is DELIVERED, on the
--      delivery's date in Asia/Bangkok. Cost = cost_per_kg × issued quantity.
--   2. The pipeline range (FR-7.2) filters every document by its creation date
--      in Asia/Bangkok. rpt_pipeline_documents is ADDED so that opening a figure
--      lists exactly the documents it counted.
--
-- Late (FR-7.4): delivered after the SO's delivery_date, or not delivered and
-- that date has passed. The range filters on the SO's delivery_date.
--
-- FR-7.5: every rpt_* checks the role itself (executive, ho_sales, admin) and
-- raises E_FORBIDDEN for anyone else. NULL bounds mean "no limit".
--
-- Performance (NFR: lists < 1 s, dashboard < 2 s at 10,000 lots). Measured on
-- 10,000 lots, every list took 1.0–2.1 s in the database because
-- app_in_scope(company_id) ran once per row. app_visible_companies() applies
-- the same app_in_scope() once per company, and the SELECT policies and row
-- functions test `company_id IN (SELECT app_visible_companies())`. company_id
-- is a NOT NULL foreign key to companies, so the result is the same set of
-- rows. Section 2 rewrites the live definitions in place and fails if any
-- per-row call is left. The P1 tables are small and are left alone.
--
-- Section 2 edits functions and policies of v27–v32 only; nothing outside the
-- Fish MRP module is touched. Re-running v27–v32 afterwards restores the slower
-- (still correct) form: re-run v33 after them.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. Company scope, once per query ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.app_visible_companies()
RETURNS SETOF UUID
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT c.id FROM companies c WHERE public.app_in_scope(c.id);
$$;

REVOKE ALL ON FUNCTION public.app_visible_companies() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_visible_companies() TO authenticated;

-- ── 2. Use it in the v27–v32 row functions and SELECT policies ────────────────
-- MATERIALIZED keeps app_current_role() / auth.uid() to one call as well.

DO $$
DECLARE
  r       RECORD;
  v_funcs TEXT[] := ARRAY['fn_pool_balance_rows', 'fn_sellable_lots_rows', 'fn_allocation_rows',
                          'fn_so_for_production_rows', 'fn_so_for_delivery_rows', 'fn_user_directory_rows'];
  v_tabs  TEXT[] := ARRAY['auction_lots', 'pool_ledger', 'price_rules', 'price_requests', 'fish_demands',
                          'allocations', 'sales_orders', 'sales_order_lines', 'production_orders',
                          'production_order_lines', 'deliveries'];
  v_left  INT;
BEGIN
  FOR r IN SELECT p.oid FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (v_funcs) LOOP
    EXECUTE regexp_replace(
      regexp_replace(pg_get_functiondef(r.oid),
        'public\.app_in_scope\((\w+)\.company_id\)',
        '\1.company_id IN (SELECT public.app_visible_companies())', 'g'),
      'WITH me AS \(', 'WITH me AS MATERIALIZED (');
  END LOOP;

  FOR r IN SELECT tablename, policyname, qual FROM pg_policies
            WHERE schemaname = 'public' AND cmd = 'SELECT' AND tablename = ANY (v_tabs)
              AND qual LIKE '%app_in_scope(company_id)%' LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', r.policyname, r.tablename,
      regexp_replace(r.qual, '(public\.)?app_in_scope\(company_id\)',
                     'company_id IN (SELECT public.app_visible_companies())', 'g'));
  END LOOP;

  SELECT (SELECT count(*) FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY (v_funcs)
             AND p.prosrc LIKE '%app_in_scope(%')
       + (SELECT count(*) FROM pg_policies
           WHERE schemaname = 'public' AND cmd = 'SELECT' AND tablename = ANY (v_tabs)
             AND qual LIKE '%app_in_scope(%')
    INTO v_left;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'v33: % definition(s) still call app_in_scope per row', v_left;
  END IF;
END $$;

-- ── 3. FR-7.1 rpt_pool_summary ────────────────────────────────────────────────
-- One row per lot with stock. The UI totals it by species.

CREATE OR REPLACE FUNCTION public.rpt_pool_summary()
RETURNS TABLE (
  lot_id       UUID,
  lot_no       TEXT,
  species_id   UUID,
  species      TEXT,
  on_hand_kg   NUMERIC,
  held_kg      NUMERIC,
  available_kg NUMERIC,
  cost_per_kg  NUMERIC,
  stock_value  NUMERIC,
  received_at  TIMESTAMPTZ,
  age_days     INT
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT b.lot_id, b.lot_no, b.species_id, b.species,
         b.on_hand_kg::NUMERIC, b.held_kg::NUMERIC, b.available_kg::NUMERIC,
         l.cost_per_kg::NUMERIC,
         round(b.on_hand_kg * l.cost_per_kg, 2),
         b.received_at,
         GREATEST(0, (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE
                     - (b.received_at AT TIME ZONE 'Asia/Bangkok')::DATE)
  FROM public.fn_pool_balance_rows() b
  JOIN auction_lots l ON l.id = b.lot_id
  WHERE b.company_id = v_company AND b.on_hand_kg <> 0;
END;
$$;

-- ── 4. FR-7.2 pipeline ────────────────────────────────────────────────────────
-- Internal: every pipeline document of one company, so that the counts and the
-- list behind them cannot disagree. No grant.

CREATE OR REPLACE FUNCTION public.fn_pipeline_docs(p_company_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE (
  kind       TEXT,
  status     TEXT,
  doc_id     UUID,
  doc_no     TEXT,
  party      TEXT,
  qty_kg     NUMERIC,
  amount     NUMERIC,
  created_on DATE
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH docs AS (
    SELECT 'demand'::TEXT AS kind, d.status::TEXT AS status, d.id AS doc_id, d.demand_no AS doc_no,
           COALESCE(c.name, s.name_th) AS party, d.qty_kg::NUMERIC AS qty_kg,
           NULL::NUMERIC AS amount, (d.created_at AT TIME ZONE 'Asia/Bangkok')::DATE AS created_on
    FROM fish_demands d
    JOIN fish_species s ON s.id = d.species_id
    LEFT JOIN customers c ON c.id = d.customer_id
    WHERE d.company_id = p_company_id
    UNION ALL
    SELECT 'allocation',
           CASE WHEN a.status = 'ALLOCATED' AND a.expires_at <= NOW() THEN 'EXPIRED' ELSE a.status::TEXT END,
           a.id, a.allocation_no, COALESCE(NULLIF(btrim(u.full_name), ''), u.email),
           a.qty_kg, NULL, (a.created_at AT TIME ZONE 'Asia/Bangkok')::DATE
    FROM allocations a LEFT JOIN user_profiles u ON u.id = a.sales_user_id
    WHERE a.company_id = p_company_id
    UNION ALL
    SELECT 'sales_order', so.status::TEXT, so.id, so.so_no, c.name,
           (SELECT SUM(l.qty_kg) FROM sales_order_lines l WHERE l.so_id = so.id), so.total_amount,
           (so.created_at AT TIME ZONE 'Asia/Bangkok')::DATE
    FROM sales_orders so JOIN customers c ON c.id = so.customer_id
    WHERE so.company_id = p_company_id
    UNION ALL
    SELECT 'production_order', po.status::TEXT, po.id, po.po_no, c.name,
           (SELECT SUM(l.planned_qty_kg) FROM production_order_lines l WHERE l.po_id = po.id), NULL,
           (po.created_at AT TIME ZONE 'Asia/Bangkok')::DATE
    FROM production_orders po
    JOIN sales_orders so ON so.id = po.so_id
    JOIN customers c ON c.id = so.customer_id
    WHERE po.company_id = p_company_id
    UNION ALL
    SELECT 'delivery', d.status::TEXT, d.id, d.delivery_no, c.name,
           (SELECT SUM(l.output_qty_kg) FROM production_order_lines l
             JOIN production_orders po ON po.id = l.po_id WHERE po.so_id = d.so_id), NULL,
           (d.created_at AT TIME ZONE 'Asia/Bangkok')::DATE
    FROM deliveries d
    JOIN sales_orders so ON so.id = d.so_id
    JOIN customers c ON c.id = so.customer_id
    WHERE d.company_id = p_company_id
  )
  SELECT * FROM docs
  WHERE current_user NOT IN ('anon', 'authenticated')
    AND (p_from IS NULL OR created_on >= p_from)
    AND (p_to   IS NULL OR created_on <= p_to);
$$;

CREATE OR REPLACE FUNCTION public.rpt_pipeline_summary(p_from DATE DEFAULT NULL, p_to DATE DEFAULT NULL)
RETURNS TABLE (kind TEXT, status TEXT, doc_count BIGINT, qty_kg NUMERIC, amount NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT d.kind, d.status, count(*), COALESCE(SUM(d.qty_kg), 0), SUM(d.amount)
  FROM public.fn_pipeline_docs(v_company, p_from, p_to) d
  GROUP BY d.kind, d.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpt_pipeline_documents(
  p_from   DATE,
  p_to     DATE,
  p_kind   TEXT,
  p_status TEXT
)
RETURNS TABLE (doc_id UUID, doc_no TEXT, party TEXT, qty_kg NUMERIC, amount NUMERIC, created_on DATE)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT d.doc_id, d.doc_no, d.party, d.qty_kg, d.amount, d.created_on
  FROM public.fn_pipeline_docs(v_company, p_from, p_to) d
  WHERE d.kind = p_kind AND d.status = p_status
  ORDER BY d.created_on DESC, d.doc_no DESC;
END;
$$;

-- ── 5. FR-7.3 rpt_margin (decision 1) ─────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.rpt_margin(
  p_from     DATE DEFAULT NULL,
  p_to       DATE DEFAULT NULL,
  p_group_by TEXT DEFAULT 'species'
)
RETURNS TABLE (
  group_key    TEXT,
  group_label  TEXT,
  so_count     BIGINT,
  sold_kg      NUMERIC,
  issued_kg    NUMERIC,
  sales_amount NUMERIC,
  cost_amount  NUMERIC,
  gross_profit NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
BEGIN
  IF p_group_by IS NULL OR p_group_by NOT IN ('species', 'customer', 'day', 'week', 'month') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'group_by';
  END IF;

  RETURN QUERY
  WITH sold AS (
    SELECT so.id AS so_id, so.customer_id, c.name AS customer_name,
           (d.delivered_at AT TIME ZONE 'Asia/Bangkok')::DATE AS sold_on
    FROM deliveries d
    JOIN sales_orders so ON so.id = d.so_id
    JOIN customers c     ON c.id = so.customer_id
    WHERE d.company_id = v_company AND d.status = 'DELIVERED' AND so.status = 'DELIVERED'
  ),
  lines AS (
    SELECT x.*, sol.species_id, s.name_th, sol.qty_kg, sol.line_amount,
           COALESCE(pol.issued_qty_kg, 0) AS issued,
           COALESCE(pol.issued_qty_kg, 0) * l.cost_per_kg AS cost
    FROM sold x
    JOIN sales_order_lines sol ON sol.so_id = x.so_id
    JOIN fish_species s        ON s.id = sol.species_id
    JOIN auction_lots l        ON l.id = sol.lot_id
    LEFT JOIN production_order_lines pol ON pol.so_line_id = sol.id
    WHERE (p_from IS NULL OR x.sold_on >= p_from) AND (p_to IS NULL OR x.sold_on <= p_to)
  ),
  keyed AS (
    SELECT n.*,
      CASE p_group_by
        WHEN 'species'  THEN n.species_id::TEXT
        WHEN 'customer' THEN n.customer_id::TEXT
        ELSE to_char(date_trunc(p_group_by, n.sold_on::TIMESTAMP), 'YYYY-MM-DD')
      END AS k,
      CASE p_group_by WHEN 'species' THEN n.name_th WHEN 'customer' THEN n.customer_name END AS lbl
    FROM lines n
  )
  SELECT k, COALESCE(lbl, k), count(DISTINCT so_id), SUM(keyed.qty_kg), SUM(issued),
         SUM(line_amount), round(SUM(cost), 2), SUM(line_amount) - round(SUM(cost), 2)
  FROM keyed
  GROUP BY k, COALESCE(lbl, k);
END;
$$;

-- ── 6. FR-7.4 rpt_delivery_status ─────────────────────────────────────────────
-- One row per delivery, plus one for an SO that has none yet. is_current marks
-- the SO's latest row, so late SOs are counted once.

CREATE OR REPLACE FUNCTION public.rpt_delivery_status(p_from DATE DEFAULT NULL, p_to DATE DEFAULT NULL)
RETURNS TABLE (
  so_id           UUID,
  so_no           TEXT,
  customer_name   TEXT,
  delivery_date   DATE,
  so_status       TEXT,
  delivery_id     UUID,
  delivery_no     TEXT,
  delivery_status TEXT,
  delivered_on    DATE,
  is_current      BOOLEAN,
  is_late         BOOLEAN,
  days_late       INT
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'ho_sales', 'admin']::app_role[]);
  v_today   DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
BEGIN
  RETURN QUERY
  WITH x AS (
    SELECT so.id AS sid, so.so_no AS sno, c.name AS cname, so.delivery_date AS due, so.status::TEXT AS sst,
           d.id AS did, d.delivery_no AS dno, d.status::TEXT AS dst,
           (d.delivered_at AT TIME ZONE 'Asia/Bangkok')::DATE AS done_on,
           row_number() OVER (PARTITION BY so.id ORDER BY (d.status <> 'FAILED') DESC NULLS LAST, d.created_at DESC) = 1 AS cur
    FROM sales_orders so
    JOIN customers c ON c.id = so.customer_id
    LEFT JOIN deliveries d ON d.so_id = so.id
    WHERE so.company_id = v_company AND so.status NOT IN ('DRAFT', 'CANCELLED')
      AND (p_from IS NULL OR so.delivery_date >= p_from)
      AND (p_to   IS NULL OR so.delivery_date <= p_to)
  )
  SELECT sid, sno, cname, due, sst, did, dno, dst, done_on, cur,
         cur AND COALESCE(done_on, v_today) > due,
         CASE WHEN cur THEN GREATEST(0, COALESCE(done_on, v_today) - due) ELSE 0 END
  FROM x;
END;
$$;

-- ── 7. Function grants (CLAUDE.md "After every migration that adds a function")

REVOKE ALL ON FUNCTION public.fn_pipeline_docs(UUID, DATE, DATE)              FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpt_pool_summary()                              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt_pipeline_summary(DATE, DATE)                FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt_pipeline_documents(DATE, DATE, TEXT, TEXT)  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt_margin(DATE, DATE, TEXT)                    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rpt_delivery_status(DATE, DATE)                 FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpt_pool_summary()                             TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt_pipeline_summary(DATE, DATE)               TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt_pipeline_documents(DATE, DATE, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt_margin(DATE, DATE, TEXT)                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpt_delivery_status(DATE, DATE)                TO authenticated;

-- ============================================================
-- Done. v33 (P8, Module 7.0) adds:
--   ✓ rpt_* reports, role-checked inside (FR-7.5)
--   ✓ company scope once per query on every P2–P7 list (NFR)
-- ============================================================
