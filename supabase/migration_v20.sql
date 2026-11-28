-- ============================================================
-- NSL-IIP Migration v20: item / warehouse / group codes per company
-- ============================================================
--
-- items.item_code, warehouses.code and item_groups.group_code were primary
-- keys on their own, so two companies could never hold the same item, warehouse
-- or group code. SAP exports reuse codes like warehouse "01" or group "101"
-- across companies, so a second tenant's import would hit duplicate keys —
-- and the import swallows 23505, so those rows vanished without an error.
--
-- What changes
--   1. The three keys become (company_id, code).
--   2. The nine foreign keys that pointed at them become composite
--      (company_id, code). Besides allowing per-company codes, this makes the
--      database enforce that a lot / transaction / threshold / PO line belongs
--      to the same company as its item and warehouse, and an item to the same
--      company as its group. Added NOT VALID here; validated in v21 so the
--      288k-row scan does not run inside this transaction.
--   3. Unique keys that contained a code gain company_id:
--      inventory_lots_unique, stock_thresholds (item_code, warehouse) and the
--      unique index idx_transactions_unique (trans_num, item_code, doc_line_num).
--      purchase_order_lines (po_number, item_code, warehouse) is left as is:
--      po_number is still globally unique, so the key is already per company.
--   4. Two trigger functions that looked a code up without company_id now use
--      the row's company: fn_auto_expire_date (group shelf life) and
--      fn_inventory_lots_company (lot owner).
--   5. Views. Under RLS an ordinary user only sees their own company on both
--      sides of every join, so their results were already right. super_admin
--      sees every company, and for them the views were wrong in three ways:
--        * joins on a bare code would pair company A's lots with company B's
--          item of the same code, multiplying rows
--        * aggregates grouped by a bare code would merge two companies' items
--        * v_item_wac, v_stock_onhand and v_slow_moving took max(snapshot_date)
--          across ALL lots, so a company whose latest snapshot is older than
--          another's would show zero stock — even with no colliding codes
--      Every join, GROUP BY, window and "latest snapshot" is now per company,
--      and views keyed by a code get company_id as a new LAST column (existing
--      columns keep their names, order and types, as CREATE OR REPLACE VIEW
--      requires). v_lot_detail already exposed company_id; v_login_public_stats
--      is unchanged (platform-wide counts for the login page).
--
-- Out of scope: suppliers.supplier_code, purchase_orders.po_number and
-- system_config.key stay globally unique.
--
-- Run in Supabase SQL Editor, then v21. Idempotent only as a whole — run once.
-- ============================================================

-- ── 0. Refuse to start if any child row disagrees with its parent's company ──
-- With composite keys these rows could never be validated; say which first.

DO $$
DECLARE v_n BIGINT; v_msg TEXT := '';
BEGIN
  SELECT count(*) INTO v_n FROM inventory_lots l
   WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.company_id = l.company_id AND i.item_code = l.item_code);
  IF v_n > 0 THEN v_msg := v_msg || format(' inventory_lots->items:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM inventory_lots l
   WHERE NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.company_id = l.company_id AND w.code = l.warehouse);
  IF v_n > 0 THEN v_msg := v_msg || format(' inventory_lots->warehouses:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM inventory_transactions t
   WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.company_id = t.company_id AND i.item_code = t.item_code);
  IF v_n > 0 THEN v_msg := v_msg || format(' inventory_transactions->items:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM inventory_transactions t
   WHERE NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.company_id = t.company_id AND w.code = t.warehouse);
  IF v_n > 0 THEN v_msg := v_msg || format(' inventory_transactions->warehouses:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM purchase_order_lines p
   WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.company_id = p.company_id AND i.item_code = p.item_code);
  IF v_n > 0 THEN v_msg := v_msg || format(' purchase_order_lines->items:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM purchase_order_lines p
   WHERE NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.company_id = p.company_id AND w.code = p.warehouse);
  IF v_n > 0 THEN v_msg := v_msg || format(' purchase_order_lines->warehouses:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM stock_thresholds s
   WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.company_id = s.company_id AND i.item_code = s.item_code);
  IF v_n > 0 THEN v_msg := v_msg || format(' stock_thresholds->items:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM stock_thresholds s
   WHERE NOT EXISTS (SELECT 1 FROM warehouses w WHERE w.company_id = s.company_id AND w.code = s.warehouse);
  IF v_n > 0 THEN v_msg := v_msg || format(' stock_thresholds->warehouses:%s', v_n); END IF;
  SELECT count(*) INTO v_n FROM items i
   WHERE NOT EXISTS (SELECT 1 FROM item_groups g WHERE g.company_id = i.company_id AND g.group_code = i.group_code);
  IF v_n > 0 THEN v_msg := v_msg || format(' items->item_groups:%s', v_n); END IF;
  IF v_msg <> '' THEN
    RAISE EXCEPTION 'v20: rows whose company does not match their parent:%', v_msg;
  END IF;
END $$;

-- ── 1. Drop the foreign keys that point at single-column codes ───────────────

ALTER TABLE public.inventory_lots         DROP CONSTRAINT inventory_lots_item_code_fkey;
ALTER TABLE public.inventory_lots         DROP CONSTRAINT inventory_lots_warehouse_fkey;
ALTER TABLE public.inventory_transactions DROP CONSTRAINT inventory_transactions_item_code_fkey;
ALTER TABLE public.inventory_transactions DROP CONSTRAINT fk_transactions_warehouse;
ALTER TABLE public.purchase_order_lines   DROP CONSTRAINT purchase_order_lines_item_code_fkey;
ALTER TABLE public.purchase_order_lines   DROP CONSTRAINT purchase_order_lines_warehouse_fkey;
ALTER TABLE public.stock_thresholds       DROP CONSTRAINT stock_thresholds_item_code_fkey;
ALTER TABLE public.stock_thresholds       DROP CONSTRAINT fk_thresholds_warehouse;
ALTER TABLE public.items                  DROP CONSTRAINT fk_items_group_code;

-- ── 2. Re-key the three parents ───────────────────────────────────────────────
-- Expand / contract. The frontend that is live while this runs still upserts
-- with ON CONFLICT (item_code), (code), (group_code), (item_code, warehouse)
-- and (trans_num, item_code, doc_line_num); the new frontend uses the
-- company-scoped versions. Postgres needs a unique index matching the conflict
-- target exactly, so BOTH sets exist until v23. The single-code ones are
-- "_transitional" and still forbid duplicate codes across companies — so a
-- second tenant cannot share codes until v23 runs, after the new frontend is
-- deployed.

ALTER TABLE public.items       DROP CONSTRAINT items_pkey;
ALTER TABLE public.items       ADD  CONSTRAINT items_pkey       PRIMARY KEY (company_id, item_code);
ALTER TABLE public.items       ADD  CONSTRAINT items_item_code_transitional_key UNIQUE (item_code);
ALTER TABLE public.warehouses  DROP CONSTRAINT warehouses_pkey;
ALTER TABLE public.warehouses  ADD  CONSTRAINT warehouses_pkey  PRIMARY KEY (company_id, code);
ALTER TABLE public.warehouses  ADD  CONSTRAINT warehouses_code_transitional_key UNIQUE (code);
ALTER TABLE public.item_groups DROP CONSTRAINT item_groups_pkey;
ALTER TABLE public.item_groups ADD  CONSTRAINT item_groups_pkey PRIMARY KEY (company_id, group_code);
ALTER TABLE public.item_groups ADD  CONSTRAINT item_groups_group_code_transitional_key UNIQUE (group_code);

-- ── 3. Composite foreign keys, same names and actions as before ──────────────

ALTER TABLE public.items ADD CONSTRAINT fk_items_group_code
  FOREIGN KEY (company_id, group_code) REFERENCES public.item_groups(company_id, group_code)
  ON UPDATE CASCADE NOT VALID;
ALTER TABLE public.inventory_lots ADD CONSTRAINT inventory_lots_item_code_fkey
  FOREIGN KEY (company_id, item_code) REFERENCES public.items(company_id, item_code)
  ON DELETE CASCADE NOT VALID;
ALTER TABLE public.inventory_lots ADD CONSTRAINT inventory_lots_warehouse_fkey
  FOREIGN KEY (company_id, warehouse) REFERENCES public.warehouses(company_id, code)
  ON DELETE CASCADE NOT VALID;
ALTER TABLE public.inventory_transactions ADD CONSTRAINT inventory_transactions_item_code_fkey
  FOREIGN KEY (company_id, item_code) REFERENCES public.items(company_id, item_code) NOT VALID;
ALTER TABLE public.inventory_transactions ADD CONSTRAINT fk_transactions_warehouse
  FOREIGN KEY (company_id, warehouse) REFERENCES public.warehouses(company_id, code)
  ON UPDATE CASCADE NOT VALID;
ALTER TABLE public.purchase_order_lines ADD CONSTRAINT purchase_order_lines_item_code_fkey
  FOREIGN KEY (company_id, item_code) REFERENCES public.items(company_id, item_code) NOT VALID;
ALTER TABLE public.purchase_order_lines ADD CONSTRAINT purchase_order_lines_warehouse_fkey
  FOREIGN KEY (company_id, warehouse) REFERENCES public.warehouses(company_id, code) NOT VALID;
ALTER TABLE public.stock_thresholds ADD CONSTRAINT stock_thresholds_item_code_fkey
  FOREIGN KEY (company_id, item_code) REFERENCES public.items(company_id, item_code) NOT VALID;
ALTER TABLE public.stock_thresholds ADD CONSTRAINT fk_thresholds_warehouse
  FOREIGN KEY (company_id, warehouse) REFERENCES public.warehouses(company_id, code)
  ON UPDATE CASCADE NOT VALID;

-- ── 4. Unique keys that contained a code ──────────────────────────────────────
-- inventory_lots is written with plain INSERT (no conflict target), so its key
-- is replaced outright. The other two are client ON CONFLICT targets: the
-- company-scoped key is added alongside the old one, which v23 drops.

ALTER TABLE public.inventory_lots DROP CONSTRAINT inventory_lots_unique;
ALTER TABLE public.inventory_lots ADD  CONSTRAINT inventory_lots_unique
  UNIQUE (company_id, item_code, warehouse, batch_num, snapshot_date);

ALTER TABLE public.stock_thresholds ADD CONSTRAINT stock_thresholds_company_item_warehouse_key
  UNIQUE (company_id, item_code, warehouse);
-- (old stock_thresholds_item_code_warehouse_key kept until v23)

CREATE UNIQUE INDEX idx_transactions_unique_company
  ON public.inventory_transactions (company_id, trans_num, item_code, doc_line_num);
-- (old idx_transactions_unique kept until v23)

-- ── 5. Trigger functions that looked a code up without company_id ────────────

-- Shelf life comes from the item's OWN company's group. Previously any group
-- with the same code could answer. search_path pinned while here.
CREATE OR REPLACE FUNCTION public.fn_auto_expire_date()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_shelf_life INTEGER;
  v_global     INTEGER;
BEGIN
  IF NEW.expire_date IS NULL THEN
    SELECT shelf_life_days
      INTO v_shelf_life
      FROM item_groups
     WHERE group_code = NEW.group_code
       AND company_id = NEW.company_id;

    IF v_shelf_life IS NULL THEN
      -- system_config is still keyed by `key` alone (single-tenant).
      SELECT COALESCE(NULLIF(value, ''), '365')::INTEGER
        INTO v_global
        FROM system_config
       WHERE key = 'default_shelf_life_days'
       LIMIT 1;
      v_shelf_life := COALESCE(v_global, 365);
    END IF;

    NEW.expire_date := CURRENT_DATE + (v_shelf_life * INTERVAL '1 day');
  END IF;
  RETURN NEW;
END;
$$;

-- A lot belongs to the caller's company, the same rule every other table uses
-- since v19. A caller without a company (service role) falls back to the
-- item's owner, but only when exactly one company holds that item code.
CREATE OR REPLACE FUNCTION public.fn_inventory_lots_company()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.company_id IS NULL THEN
    NEW.company_id := public.get_my_company_id();
  END IF;
  IF NEW.company_id IS NULL THEN
    SELECT CASE WHEN count(DISTINCT i.company_id) = 1
                THEN min(i.company_id::text)::uuid END
      INTO NEW.company_id
      FROM items i
     WHERE i.item_code = NEW.item_code;
  END IF;
  RETURN NEW;
END;
$$;

-- ── 6. Views: every join, group and "latest snapshot" per company ────────────
-- Order matters only in that a view is replaced before views built on it
-- reference its new column.

CREATE OR REPLACE VIEW public.v_item_wac WITH (security_invoker = on) AS
WITH ls AS (
  SELECT inventory_lots.company_id, max(inventory_lots.snapshot_date) AS d
    FROM inventory_lots
   GROUP BY inventory_lots.company_id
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

CREATE OR REPLACE VIEW public.v_goods_in_transit WITH (security_invoker = on) AS
SELECT pol.id AS line_id,
       po.po_number,
       po.supplier_code,
       s.supplier_name,
       s.country AS origin_country,
       po.order_date,
       po.expected_arrival,
       po.actual_arrival,
       po.status AS po_status,
       po.shipping_method,
       po.tracking_number,
       pol.item_code,
       i.itemname,
       i.uom,
       pol.warehouse,
       w.whs_name,
       pol.ordered_qty,
       pol.received_qty,
       pol.ordered_qty - pol.received_qty AS pending_qty,
       pol.unit_price,
       (pol.ordered_qty - pol.received_qty) * pol.unit_price AS pending_value,
       pol.status AS line_status,
       CASE
         WHEN po.expected_arrival IS NULL THEN NULL::integer
         ELSE po.expected_arrival - CURRENT_DATE
       END AS days_until_arrival,
       CASE
         WHEN po.expected_arrival IS NULL THEN 'unknown'::text
         WHEN po.expected_arrival < CURRENT_DATE THEN 'overdue'::text
         WHEN po.expected_arrival = CURRENT_DATE THEN 'arriving_today'::text
         WHEN po.expected_arrival <= (CURRENT_DATE + 7) THEN 'arriving_soon'::text
         ELSE 'on_schedule'::text
       END AS arrival_status,
       pol.company_id
  FROM purchase_order_lines pol
  JOIN purchase_orders po ON po.po_number = pol.po_number
  JOIN suppliers s        ON s.supplier_code = po.supplier_code
  JOIN items i            ON i.company_id = pol.company_id AND i.item_code = pol.item_code
  JOIN warehouses w       ON w.company_id = pol.company_id AND w.code = pol.warehouse
 WHERE (po.status = ANY (ARRAY['confirmed'::text, 'shipped'::text, 'in_transit'::text, 'customs'::text]))
   AND (pol.status = ANY (ARRAY['pending'::text, 'partial'::text]));

CREATE OR REPLACE VIEW public.v_stock_onhand WITH (security_invoker = on) AS
WITH latest_snapshot AS (
  SELECT inventory_lots.company_id, max(inventory_lots.snapshot_date) AS d
    FROM inventory_lots
   GROUP BY inventory_lots.company_id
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

CREATE OR REPLACE VIEW public.v_lot_detail WITH (security_invoker = on) AS
SELECT l.id,
       l.item_code,
       l.warehouse,
       l.batch_num,
       l.qty,
       l.amount,
       l.unit_cost,
       l.in_date,
       l.production_date,
       l.expire_date,
       l.snapshot_date,
       l.company_id,
       l.created_at,
       l.updated_at,
       i.itemname,
       i.uom,
       i.group_code,
       i.std_cost,
       wac.moving_avg::numeric(18,2) AS moving_avg,
       i.is_active,
       i.fs_category,
       g.group_name,
       w.whs_name,
       w.whs_type,
       CASE
         WHEN l.expire_date IS NULL THEN NULL::integer
         ELSE l.expire_date - CURRENT_DATE
       END AS days_remaining
  FROM inventory_lots l
  JOIN items i            ON i.company_id = l.company_id AND i.item_code = l.item_code
  JOIN v_item_wac wac     ON wac.company_id = l.company_id AND wac.item_code = l.item_code
  JOIN warehouses w       ON w.company_id = l.company_id AND w.code = l.warehouse
  LEFT JOIN item_groups g ON g.company_id = i.company_id AND g.group_code = i.group_code;

CREATE OR REPLACE VIEW public.v_stock_position WITH (security_invoker = on) AS
WITH transit AS (
  SELECT v_goods_in_transit.company_id,
         v_goods_in_transit.item_code,
         v_goods_in_transit.warehouse,
         sum(v_goods_in_transit.pending_qty) AS transit_qty,
         sum(v_goods_in_transit.pending_value) AS transit_value,
         min(v_goods_in_transit.expected_arrival) AS nearest_arrival
    FROM v_goods_in_transit
   GROUP BY v_goods_in_transit.company_id, v_goods_in_transit.item_code, v_goods_in_transit.warehouse
)
SELECT s.item_code,
       s.itemname,
       s.warehouse,
       s.whs_name,
       s.whs_type,
       s.group_code,
       s.group_name,
       s.current_stock,
       s.uom,
       s.moving_avg,
       s.std_cost,
       s.stock_value,
       COALESCE(t.transit_qty, 0::numeric) AS transit_qty,
       COALESCE(t.transit_value, 0::numeric) AS transit_value,
       t.nearest_arrival,
       s.current_stock + COALESCE(t.transit_qty, 0::numeric) AS projected_stock,
       s.stock_value + COALESCE(t.transit_value, 0::numeric) AS projected_value,
       s.is_active,
       s.expire_date,
       s.company_id
  FROM v_stock_onhand s
  LEFT JOIN transit t ON t.company_id = s.company_id AND t.item_code = s.item_code AND t.warehouse = s.warehouse;

CREATE OR REPLACE VIEW public.v_stock_alerts WITH (security_invoker = on) AS
WITH daily_avg AS (
  SELECT inventory_transactions.company_id,
         inventory_transactions.item_code,
         inventory_transactions.warehouse,
         COALESCE(sum(inventory_transactions.out_qty) / NULLIF(GREATEST(CURRENT_DATE - min(inventory_transactions.doc_date), 1), 0)::numeric, 0::numeric) AS daily_avg_out
    FROM inventory_transactions
   WHERE inventory_transactions.doc_date >= (CURRENT_DATE - '90 days'::interval)
     AND inventory_transactions.direction = 'Out'::text
   GROUP BY inventory_transactions.company_id, inventory_transactions.item_code, inventory_transactions.warehouse
), transit AS (
  SELECT v_goods_in_transit.company_id,
         v_goods_in_transit.item_code,
         v_goods_in_transit.warehouse,
         sum(v_goods_in_transit.pending_qty) AS transit_qty,
         min(v_goods_in_transit.expected_arrival) AS nearest_arrival
    FROM v_goods_in_transit
   GROUP BY v_goods_in_transit.company_id, v_goods_in_transit.item_code, v_goods_in_transit.warehouse
)
SELECT s.item_code,
       s.itemname,
       s.warehouse,
       s.whs_name,
       s.group_name,
       s.current_stock,
       s.uom,
       s.stock_value,
       st.min_level,
       st.reorder_point,
       st.max_level,
       COALESCE(da.daily_avg_out, 0::numeric) AS daily_avg_out,
       CASE
         WHEN COALESCE(da.daily_avg_out, 0::numeric) > 0::numeric THEN round(s.current_stock / da.daily_avg_out)::integer
         ELSE NULL::integer
       END AS days_remaining,
       COALESCE(t.transit_qty, 0::numeric) AS transit_qty,
       t.nearest_arrival,
       CASE
         WHEN s.current_stock < st.min_level THEN 'critical'::text
         WHEN s.current_stock < st.reorder_point THEN 'warning'::text
         WHEN st.max_level IS NOT NULL AND s.current_stock > st.max_level THEN 'overstock'::text
         ELSE 'normal'::text
       END AS status,
       s.company_id
  FROM v_stock_onhand s
  JOIN stock_thresholds st ON st.company_id = s.company_id AND st.item_code = s.item_code AND st.warehouse = s.warehouse
  LEFT JOIN daily_avg da   ON da.company_id = s.company_id AND da.item_code = s.item_code AND da.warehouse = s.warehouse
  LEFT JOIN transit t      ON t.company_id = s.company_id AND t.item_code = s.item_code AND t.warehouse = s.warehouse
 WHERE s.is_active = true;

CREATE OR REPLACE VIEW public.v_reorder_suggestions WITH (security_invoker = on) AS
WITH daily_out AS (
  SELECT inventory_transactions.company_id,
         inventory_transactions.item_code,
         inventory_transactions.warehouse,
         COALESCE(sum(inventory_transactions.out_qty) / NULLIF(90, 0)::numeric, 0::numeric) AS daily_avg_90d
    FROM inventory_transactions
   WHERE inventory_transactions.direction = 'Out'::text
     AND inventory_transactions.doc_date >= (CURRENT_DATE - '90 days'::interval)
   GROUP BY inventory_transactions.company_id, inventory_transactions.item_code, inventory_transactions.warehouse
), transit AS (
  SELECT v_goods_in_transit.company_id,
         v_goods_in_transit.item_code,
         v_goods_in_transit.warehouse,
         sum(v_goods_in_transit.pending_qty) AS transit_qty
    FROM v_goods_in_transit
   GROUP BY v_goods_in_transit.company_id, v_goods_in_transit.item_code, v_goods_in_transit.warehouse
)
SELECT s.item_code,
       s.itemname,
       s.group_name,
       s.warehouse,
       s.whs_name,
       s.current_stock,
       s.uom,
       st.min_level,
       st.reorder_point,
       st.max_level,
       round(COALESCE(d.daily_avg_90d, 0::numeric), 4) AS daily_avg_out,
       CASE
         WHEN COALESCE(d.daily_avg_90d, 0::numeric) > 0::numeric THEN round(s.current_stock / d.daily_avg_90d)::integer
         ELSE NULL::integer
       END AS days_remaining,
       COALESCE(t.transit_qty, 0::numeric) AS transit_qty,
       GREATEST(COALESCE(st.max_level, st.reorder_point * 2::numeric) - s.current_stock - COALESCE(t.transit_qty, 0::numeric), 0::numeric) AS suggested_order_qty,
       round(s.stock_value, 2) AS stock_value,
       wac.moving_avg::numeric(18,2) AS moving_avg,
       GREATEST(COALESCE(st.max_level, st.reorder_point * 2::numeric) - s.current_stock - COALESCE(t.transit_qty, 0::numeric), 0::numeric) * wac.moving_avg AS suggested_order_value,
       s.company_id
  FROM v_stock_onhand s
  JOIN items i             ON i.company_id = s.company_id AND i.item_code = s.item_code
  JOIN v_item_wac wac      ON wac.company_id = s.company_id AND wac.item_code = s.item_code
  JOIN stock_thresholds st ON st.company_id = s.company_id AND st.item_code = s.item_code AND st.warehouse = s.warehouse
  LEFT JOIN daily_out d    ON d.company_id = s.company_id AND d.item_code = s.item_code AND d.warehouse = s.warehouse
  LEFT JOIN transit t      ON t.company_id = s.company_id AND t.item_code = s.item_code AND t.warehouse = s.warehouse
 WHERE s.is_active = true AND s.current_stock <= st.reorder_point
 ORDER BY (s.current_stock / NULLIF(st.min_level, 0::numeric)) NULLS FIRST;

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
  SELECT inventory_lots.company_id, max(inventory_lots.snapshot_date) AS d
    FROM inventory_lots
   GROUP BY inventory_lots.company_id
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

CREATE OR REPLACE VIEW public.v_inventory_turnover WITH (security_invoker = on) AS
WITH cogs AS (
  SELECT inventory_transactions.company_id,
         inventory_transactions.item_code,
         sum(abs(inventory_transactions.amount)) AS annual_cogs,
         sum(inventory_transactions.out_qty) AS annual_out_qty,
         count(DISTINCT date_trunc('month'::text, inventory_transactions.doc_date::timestamp with time zone)) AS active_months
    FROM inventory_transactions
   WHERE inventory_transactions.direction = 'Out'::text
     AND inventory_transactions.doc_date >= (CURRENT_DATE - '365 days'::interval)
   GROUP BY inventory_transactions.company_id, inventory_transactions.item_code
), stock_total AS (
  SELECT v_stock_onhand.company_id,
         v_stock_onhand.item_code,
         sum(v_stock_onhand.current_stock) AS total_stock_qty,
         sum(v_stock_onhand.stock_value) AS total_stock_value
    FROM v_stock_onhand
   GROUP BY v_stock_onhand.company_id, v_stock_onhand.item_code
)
SELECT c.item_code,
       i.itemname,
       g.group_name,
       i.uom,
       round(c.annual_cogs, 2) AS annual_cogs,
       round(c.annual_out_qty, 2) AS annual_out_qty,
       round(st.total_stock_value, 2) AS current_stock_value,
       round(st.total_stock_qty, 2) AS current_stock_qty,
       CASE
         WHEN st.total_stock_value > 0::numeric THEN round(c.annual_cogs / st.total_stock_value, 2)
         ELSE NULL::numeric
       END AS turnover_ratio,
       CASE
         WHEN st.total_stock_value > 0::numeric AND c.annual_cogs > 0::numeric THEN round(365::numeric / (c.annual_cogs / st.total_stock_value), 0)::integer
         ELSE NULL::integer
       END AS days_on_hand,
       c.active_months,
       c.company_id
  FROM cogs c
  JOIN items i          ON i.company_id = c.company_id AND i.item_code = c.item_code
  JOIN item_groups g    ON g.company_id = i.company_id AND g.group_code = i.group_code
  JOIN stock_total st   ON st.company_id = c.company_id AND st.item_code = c.item_code
 WHERE i.is_active = true;

CREATE OR REPLACE VIEW public.v_abc_analysis WITH (security_invoker = on) AS
WITH item_value AS (
  SELECT t.company_id,
         t.item_code,
         i.itemname,
         g.group_name,
         i.uom,
         sum(t.out_qty) AS total_out_qty,
         sum(abs(t.amount)) AS total_out_value,
         count(DISTINCT t.doc_date) AS active_days,
         max(t.doc_date) AS last_movement_date
    FROM inventory_transactions t
    JOIN items i       ON i.company_id = t.company_id AND i.item_code = t.item_code
    JOIN item_groups g ON g.company_id = i.company_id AND g.group_code = i.group_code
   WHERE t.direction = 'Out'::text AND i.is_active = true
   GROUP BY t.company_id, t.item_code, i.itemname, g.group_name, i.uom
), ranked AS (
  SELECT item_value.company_id,
         item_value.item_code,
         item_value.itemname,
         item_value.group_name,
         item_value.uom,
         item_value.total_out_qty,
         item_value.total_out_value,
         item_value.active_days,
         item_value.last_movement_date,
         sum(item_value.total_out_value) OVER (PARTITION BY item_value.company_id) AS grand_total,
         sum(item_value.total_out_value) OVER (PARTITION BY item_value.company_id ORDER BY item_value.total_out_value DESC ROWS UNBOUNDED PRECEDING) AS cumulative_value,
         row_number() OVER (PARTITION BY item_value.company_id ORDER BY item_value.total_out_value DESC) AS rank
    FROM item_value
   WHERE item_value.total_out_value > 0::numeric
)
SELECT rank,
       item_code,
       itemname,
       group_name,
       uom,
       round(total_out_qty, 2) AS total_out_qty,
       round(total_out_value, 2) AS total_out_value,
       round(total_out_value / NULLIF(grand_total, 0::numeric) * 100::numeric, 2) AS value_pct,
       round(cumulative_value / NULLIF(grand_total, 0::numeric) * 100::numeric, 2) AS cumulative_pct,
       CASE
         WHEN (cumulative_value / NULLIF(grand_total, 0::numeric)) <= 0.80 THEN 'A'::text
         WHEN (cumulative_value / NULLIF(grand_total, 0::numeric)) <= 0.95 THEN 'B'::text
         ELSE 'C'::text
       END AS abc_class,
       active_days,
       last_movement_date,
       company_id
  FROM ranked;

CREATE OR REPLACE VIEW public.v_monthly_summary WITH (security_invoker = on) AS
SELECT date_trunc('month'::text, t.doc_date::timestamp without time zone)::date AS month,
       COALESCE(g.group_code, 0) AS group_code,
       COALESCE(g.group_name, 'Unknown'::text) AS group_name,
       sum(CASE WHEN t.direction = 'In'::text THEN t.amount ELSE 0::numeric END) AS in_value,
       sum(CASE WHEN t.direction = 'Out'::text THEN abs(t.amount) ELSE 0::numeric END) AS out_value,
       sum(CASE WHEN t.direction = 'In'::text THEN t.in_qty ELSE 0::numeric END) AS in_qty,
       sum(CASE WHEN t.direction = 'Out'::text THEN t.out_qty ELSE 0::numeric END) AS out_qty,
       sum(CASE WHEN t.direction = 'Transfers'::text THEN t.amount ELSE 0::numeric END) AS transfer_value,
       count(*) AS tx_count,
       count(DISTINCT t.item_code) AS unique_items,
       t.company_id
  FROM inventory_transactions t
  JOIN items i            ON i.company_id = t.company_id AND i.item_code = t.item_code
  LEFT JOIN item_groups g ON g.company_id = i.company_id AND g.group_code = i.group_code
 GROUP BY (date_trunc('month'::text, t.doc_date::timestamp without time zone)::date),
          (COALESCE(g.group_code, 0)), (COALESCE(g.group_name, 'Unknown'::text)), t.company_id;

CREATE OR REPLACE VIEW public.v_monthly_total WITH (security_invoker = on) AS
SELECT month,
       sum(in_value) AS in_value,
       sum(out_value) AS out_value,
       sum(in_qty) AS in_qty,
       sum(out_qty) AS out_qty,
       sum(transfer_value) AS transfer_value,
       sum(tx_count) AS tx_count,
       sum(unique_items) AS unique_items_sum,
       company_id
  FROM v_monthly_summary
 GROUP BY month, company_id;

CREATE OR REPLACE VIEW public.v_movement_monthly WITH (security_invoker = on) AS
SELECT date_trunc('month'::text, t.doc_date::timestamp with time zone)::date AS month,
       t.warehouse,
       t.direction,
       i.group_code,
       g.group_name,
       sum(t.in_qty) AS total_in,
       sum(t.out_qty) AS total_out,
       sum(t.amount) AS total_amount,
       count(*) AS transaction_count,
       t.company_id
  FROM inventory_transactions t
  JOIN items i            ON i.company_id = t.company_id AND i.item_code = t.item_code
  LEFT JOIN item_groups g ON g.company_id = i.company_id AND g.group_code = i.group_code
 GROUP BY (date_trunc('month'::text, t.doc_date::timestamp with time zone)::date),
          t.warehouse, t.direction, i.group_code, g.group_name, t.company_id;

CREATE OR REPLACE VIEW public.v_transactions WITH (security_invoker = on) AS
SELECT t.id,
       t.trans_num,
       t.doc_date,
       t.trans_type,
       tt.trans_name,
       t.warehouse,
       w.whs_name,
       i.group_code,
       g.group_name,
       t.doc_line_num,
       t.item_code,
       i.itemname,
       t.in_qty,
       t.out_qty,
       t.amount,
       t.direction,
       t.created_at,
       t.company_id
  FROM inventory_transactions t
  JOIN items i              ON i.company_id = t.company_id AND i.item_code = t.item_code
  JOIN warehouses w         ON w.company_id = t.company_id AND w.code = t.warehouse
  JOIN item_groups g        ON g.company_id = i.company_id AND g.group_code = i.group_code
  JOIN transaction_types tt ON tt.trans_type = t.trans_type;

CREATE OR REPLACE VIEW public.v_transfer_imbalance WITH (security_invoker = on) AS
WITH t AS (
  SELECT inventory_transactions.company_id,
         inventory_transactions.item_code,
         sum(inventory_transactions.in_qty) AS transfer_in,
         sum(inventory_transactions.out_qty) AS transfer_out,
         count(*) AS transfer_tx,
         count(DISTINCT inventory_transactions.warehouse) AS warehouses,
         min(inventory_transactions.doc_date) AS first_transfer,
         max(inventory_transactions.doc_date) AS last_transfer
    FROM inventory_transactions
   WHERE inventory_transactions.direction = 'Transfers'::text
   GROUP BY inventory_transactions.company_id, inventory_transactions.item_code
)
SELECT t.item_code,
       i.itemname,
       g.group_name,
       i.uom,
       wac.moving_avg::numeric(18,2) AS moving_avg,
       round(t.transfer_in, 2) AS transfer_in_qty,
       round(t.transfer_out, 2) AS transfer_out_qty,
       round(t.transfer_in - t.transfer_out, 2) AS imbalance_qty,
       round((t.transfer_in - t.transfer_out) * COALESCE(wac.moving_avg, 0::numeric), 2) AS imbalance_value,
       t.transfer_tx,
       t.warehouses,
       t.first_transfer,
       t.last_transfer,
       t.company_id
  FROM t
  JOIN items i            ON i.company_id = t.company_id AND i.item_code = t.item_code
  JOIN v_item_wac wac     ON wac.company_id = t.company_id AND wac.item_code = t.item_code
  LEFT JOIN item_groups g ON g.company_id = i.company_id AND g.group_code = i.group_code;

CREATE OR REPLACE VIEW public.v_stock_provenance WITH (security_invoker = on) AS
SELECT t.item_code,
       t.warehouse,
       w.whs_name,
       count(*) AS tx_count,
       sum(t.in_qty) AS total_in,
       sum(t.out_qty) AS total_out,
       sum(t.in_qty - t.out_qty) AS current_stock,
       min(t.doc_date) AS first_tx_date,
       max(t.doc_date) AS last_tx_date,
       max(t.doc_date) FILTER (WHERE t.direction = 'Out'::text) AS last_out_date,
       t.company_id
  FROM inventory_transactions t
  LEFT JOIN warehouses w ON w.company_id = t.company_id AND w.code = t.warehouse
 GROUP BY t.item_code, t.warehouse, w.whs_name, t.company_id;

CREATE OR REPLACE VIEW public.v_lot_aging WITH (security_invoker = on) AS
SELECT snapshot_date,
       group_name,
       fs_category,
       warehouse,
       whs_name,
       CASE
         WHEN days_remaining IS NULL THEN 'unknown'::text
         WHEN days_remaining < 0 THEN 'expired'::text
         WHEN days_remaining <= 30 THEN '0-30'::text
         WHEN days_remaining <= 60 THEN '31-60'::text
         WHEN days_remaining <= 90 THEN '61-90'::text
         WHEN days_remaining <= 180 THEN '91-180'::text
         ELSE '180+'::text
       END AS aging_bucket,
       count(*) AS lot_count,
       sum(qty) AS total_qty,
       sum(amount) AS total_value,
       company_id
  FROM v_lot_detail v
 WHERE qty > 0::numeric
 GROUP BY snapshot_date, group_name, fs_category, warehouse, whs_name,
          (CASE
             WHEN days_remaining IS NULL THEN 'unknown'::text
             WHEN days_remaining < 0 THEN 'expired'::text
             WHEN days_remaining <= 30 THEN '0-30'::text
             WHEN days_remaining <= 60 THEN '31-60'::text
             WHEN days_remaining <= 90 THEN '61-90'::text
             WHEN days_remaining <= 180 THEN '91-180'::text
             ELSE '180+'::text
           END),
          company_id;

CREATE OR REPLACE VIEW public.v_vv_lots WITH (security_invoker = on) AS
SELECT item_code,
       warehouse,
       batch_num,
       itemname,
       uom,
       group_name,
       fs_category,
       whs_name,
       snapshot_date,
       qty,
       amount AS stock_value,
       unit_cost,
       expire_date,
       days_remaining,
       is_active,
       company_id
  FROM v_lot_detail v
 WHERE qty > 0::numeric;

CREATE OR REPLACE VIEW public.v_item_lot_summary WITH (security_invoker = on) AS
SELECT item_code,
       warehouse,
       snapshot_date,
       count(*) AS lot_count,
       min(expire_date) AS earliest_expire,
       max(expire_date) AS latest_expire,
       sum(qty) AS total_qty,
       sum(amount) AS total_value,
       company_id
  FROM inventory_lots l
 WHERE qty > 0::numeric
 GROUP BY item_code, warehouse, snapshot_date, company_id;

-- One-row KPI: count an item once per company, not once per code.
CREATE OR REPLACE VIEW public.v_active_item_count WITH (security_invoker = on) AS
SELECT (SELECT count(DISTINCT (inventory_transactions.company_id, inventory_transactions.item_code)) AS count
          FROM inventory_transactions
         WHERE inventory_transactions.doc_date >= (CURRENT_DATE - '90 days'::interval)) AS active_count,
       (SELECT count(*) AS count FROM items) AS total_count;

-- ============================================================
-- Done. v20 — run v21 next to validate the composite foreign keys.
-- ============================================================
