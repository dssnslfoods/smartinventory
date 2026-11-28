-- ============================================================
-- NSL-IIP Migration v22: per-company latest snapshot via index (partial fix)
-- ============================================================
--
-- This file is what is LIVE on the inventory project. It is correct but did
-- NOT remove the slowdown v20 introduced; the root-cause fix is v24.
--
-- v20 made "latest snapshot" per company with
--     SELECT company_id, max(snapshot_date) FROM inventory_lots GROUP BY company_id
-- Production, supervisor, best of 3, full fetch:
--     v_stock_onhand    50 ms -> 302 ms
--     v_stock_position  51 ms -> 301 ms
--     v_stock_alerts     3 ms -> 301 ms
--
-- This migration adds idx_lots_company_snapshot and takes the max per company
-- with a correlated sub-query that reads one index entry. EXPLAIN confirms the
-- lookup now costs ~0.03 ms — but the views stayed at ~300 ms, because the
-- planner still seq-scans all 24,416 lots to match them to that date and
-- evaluates the RLS policy on every row. Each policy calls get_my_company_id()
-- and get_my_role(), SECURITY DEFINER SQL functions that cannot be inlined,
-- once per row, and every table has two permissive SELECT policies
-- (_select + _write), so the calls are doubled. That per-row cost is the real
-- ~250 ms; the old view escaped it only because a single global date became
-- an index condition. See v24.
--
-- Two view rewrites were tried and NOT kept:
--   * CROSS JOIN LATERAL per company: hit the statement timeout on production;
--     live for a few minutes, then reverted.
--   * An ANY(ARRAY(...)) date prefilter plus a correlated group_name lookup:
--     v_stock_onhand fell to 92 ms, but v_reorder_suggestions rose to 18.5 s
--     and v_stock_alerts to 2.4 s. Caught in a rolled-back trial; never applied.
--
-- The company list is limited to companies the caller can see; it only
-- prunes, RLS still decides visibility. `auth.uid() IS NULL` keeps every
-- company for JWT-less callers (service role, SQL editor, SECURITY DEFINER
-- functions), which bypass RLS and saw every company before. Caught on the
-- test cluster: without it these views returned nothing for postgres.
--
-- Column lists unchanged; results verified identical. Idempotent.
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_lots_company_snapshot
  ON public.inventory_lots (company_id, snapshot_date DESC);

CREATE OR REPLACE VIEW public.v_item_wac WITH (security_invoker = on) AS
WITH ls AS (
  SELECT c.id AS company_id,
         (SELECT max(x.snapshot_date) FROM inventory_lots x WHERE x.company_id = c.id) AS d
    FROM companies c
   WHERE auth.uid() IS NULL OR c.id = public.get_my_company_id() OR public.get_my_role() = 'super_admin'
), lot AS (
  SELECT l.company_id, l.item_code, sum(l.amount) AS amt, sum(l.qty) AS qty
    FROM inventory_lots l
    JOIN ls ON ls.company_id = l.company_id AND l.snapshot_date = ls.d
   GROUP BY l.company_id, l.item_code
)
SELECT i.item_code,
       CASE
         WHEN COALESCE(lot.qty, 0::numeric) > 0::numeric THEN round(lot.amt / lot.qty, 4)
         ELSE i.moving_avg
       END AS moving_avg,
       COALESCE(lot.qty, 0::numeric) > 0::numeric AS wac_computed,
       round(COALESCE(lot.amt, 0::numeric), 2) AS recv_amount,
       round(COALESCE(lot.qty, 0::numeric), 4) AS recv_qty,
       i.moving_avg AS master_moving_avg,
       i.company_id
  FROM items i
  LEFT JOIN lot ON lot.company_id = i.company_id AND lot.item_code = i.item_code;

CREATE OR REPLACE VIEW public.v_stock_onhand WITH (security_invoker = on) AS
WITH latest_snapshot AS (
  SELECT c.id AS company_id,
         (SELECT max(x.snapshot_date) FROM inventory_lots x WHERE x.company_id = c.id) AS d
    FROM companies c
   WHERE auth.uid() IS NULL OR c.id = public.get_my_company_id() OR public.get_my_role() = 'super_admin'
), lot_agg AS (
  SELECT l.company_id, l.item_code, l.warehouse,
         sum(l.qty) AS current_stock,
         sum(l.amount) AS lot_value,
         min(l.expire_date) FILTER (WHERE l.qty > 0::numeric AND l.expire_date IS NOT NULL) AS earliest_expire
    FROM inventory_lots l
    JOIN latest_snapshot s ON s.company_id = l.company_id AND l.snapshot_date = s.d
   GROUP BY l.company_id, l.item_code, l.warehouse
)
SELECT a.item_code,
       i.itemname,
       a.warehouse,
       w.whs_name,
       w.whs_type,
       i.group_code,
       g.group_name,
       a.current_stock,
       i.uom,
       wac.moving_avg::numeric(18,2) AS moving_avg,
       i.std_cost,
       a.current_stock * wac.moving_avg AS stock_value,
       i.is_active,
       COALESCE(a.earliest_expire, i.expire_date) AS expire_date,
       i.fs_category,
       a.lot_value,
       a.company_id
  FROM lot_agg a
  JOIN items i          ON i.company_id = a.company_id AND i.item_code = a.item_code
  JOIN v_item_wac wac   ON wac.company_id = a.company_id AND wac.item_code = a.item_code
  JOIN warehouses w     ON w.company_id = a.company_id AND w.code = a.warehouse
  JOIN item_groups g    ON g.company_id = i.company_id AND g.group_code = i.group_code;

CREATE OR REPLACE VIEW public.v_slow_moving WITH (security_invoker = on) AS
WITH last_out AS (
  SELECT inventory_transactions.company_id,
         inventory_transactions.item_code,
         inventory_transactions.warehouse,
         max(inventory_transactions.doc_date) AS last_out_date,
         sum(inventory_transactions.out_qty) AS total_out_qty
    FROM inventory_transactions
   WHERE inventory_transactions.direction = 'Out'::text
   GROUP BY inventory_transactions.company_id, inventory_transactions.item_code, inventory_transactions.warehouse
), latest_snap AS (
  SELECT c.id AS company_id,
         (SELECT max(x.snapshot_date) FROM inventory_lots x WHERE x.company_id = c.id) AS d
    FROM companies c
   WHERE auth.uid() IS NULL OR c.id = public.get_my_company_id() OR public.get_my_role() = 'super_admin'
), lot_stats AS (
  SELECT l.company_id, l.item_code, l.warehouse,
         min(l.in_date) AS oldest_lot_in_date,
         max(l.in_date) AS newest_lot_in_date,
         count(*) AS lot_count
    FROM inventory_lots l
    JOIN latest_snap s_1 ON s_1.company_id = l.company_id AND l.snapshot_date = s_1.d
   WHERE l.qty > 0::numeric AND l.in_date IS NOT NULL
   GROUP BY l.company_id, l.item_code, l.warehouse
), lot_item_total AS (
  SELECT l.company_id, l.item_code,
         count(*) AS lot_count_all_wh,
         count(DISTINCT l.warehouse) AS wh_count_all
    FROM inventory_lots l
    JOIN latest_snap s_1 ON s_1.company_id = l.company_id AND l.snapshot_date = s_1.d
   WHERE l.qty > 0::numeric AND l.in_date IS NOT NULL
   GROUP BY l.company_id, l.item_code
)
SELECT s.item_code,
       s.itemname,
       s.group_name,
       s.warehouse,
       s.whs_name,
       s.current_stock,
       s.uom,
       s.stock_value,
       lo.last_out_date,
       CURRENT_DATE - lo.last_out_date AS days_since_last_out,
       COALESCE(lo.total_out_qty, 0::numeric) AS total_out_qty,
       CASE
         WHEN lo.last_out_date IS NULL THEN 'dead_stock'::text
         WHEN (CURRENT_DATE - lo.last_out_date) >= 180 THEN 'dead_stock'::text
         WHEN (CURRENT_DATE - lo.last_out_date) >= 90 THEN 'slow_moving'::text
         ELSE 'normal'::text
       END AS movement_status,
       ls.oldest_lot_in_date,
       CASE
         WHEN ls.oldest_lot_in_date IS NULL THEN NULL::integer
         ELSE CURRENT_DATE - ls.oldest_lot_in_date
       END AS oldest_lot_age_days,
       COALESCE(ls.lot_count, 0::bigint)::integer AS lot_count,
       CASE
         WHEN ls.oldest_lot_in_date IS NULL THEN false
         WHEN (CURRENT_DATE - ls.oldest_lot_in_date) < 180 THEN false
         WHEN ls.newest_lot_in_date = ls.oldest_lot_in_date THEN false
         ELSE true
       END AS fefo_violation,
       ls.warehouse IS NULL AND lit.item_code IS NOT NULL AS lot_in_other_wh,
       COALESCE(lit.lot_count_all_wh, 0::bigint)::integer AS lot_count_all_wh,
       COALESCE(lit.wh_count_all, 0::bigint)::integer AS wh_count_all,
       s.company_id
  FROM v_stock_onhand s
  LEFT JOIN last_out lo        ON lo.company_id = s.company_id AND lo.item_code = s.item_code AND lo.warehouse = s.warehouse
  LEFT JOIN lot_stats ls       ON ls.company_id = s.company_id AND ls.item_code = s.item_code AND ls.warehouse = s.warehouse
  LEFT JOIN lot_item_total lit ON lit.company_id = s.company_id AND lit.item_code = s.item_code
 WHERE s.is_active = true AND s.current_stock > 0::numeric
 ORDER BY (CURRENT_DATE - lo.last_out_date) DESC;
