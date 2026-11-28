-- ============================================================
-- NSL-IIP Migration v21: validate v20's composite foreign keys
-- ============================================================
--
-- v20 added the nine composite foreign keys NOT VALID, so the scan of every
-- existing child row (288k in inventory_transactions) did not run inside
-- v20's transaction while it held locks on items / warehouses / item_groups.
-- New rows were checked from the moment v20 committed; this checks the old
-- ones. VALIDATE CONSTRAINT takes SHARE UPDATE EXCLUSIVE, which does not
-- block reads or writes.
--
-- v20's step 0 already proved every row matches, so this should not fail. If
-- it ever does, the constraint stays NOT VALID and the error names it.
-- ============================================================

ALTER TABLE public.items                  VALIDATE CONSTRAINT fk_items_group_code;
ALTER TABLE public.inventory_lots         VALIDATE CONSTRAINT inventory_lots_item_code_fkey;
ALTER TABLE public.inventory_lots         VALIDATE CONSTRAINT inventory_lots_warehouse_fkey;
ALTER TABLE public.inventory_transactions VALIDATE CONSTRAINT inventory_transactions_item_code_fkey;
ALTER TABLE public.inventory_transactions VALIDATE CONSTRAINT fk_transactions_warehouse;
ALTER TABLE public.purchase_order_lines   VALIDATE CONSTRAINT purchase_order_lines_item_code_fkey;
ALTER TABLE public.purchase_order_lines   VALIDATE CONSTRAINT purchase_order_lines_warehouse_fkey;
ALTER TABLE public.stock_thresholds       VALIDATE CONSTRAINT stock_thresholds_item_code_fkey;
ALTER TABLE public.stock_thresholds       VALIDATE CONSTRAINT fk_thresholds_warehouse;
