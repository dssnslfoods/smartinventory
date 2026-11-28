-- ============================================================
-- NSL-IIP Migration v23: drop the transitional single-code keys (contract)
-- ============================================================
--
-- Applied 2026-11-28, after the frontend deploy.
--
-- ⚠ RUN ONLY AFTER the frontend with company-scoped upserts is deployed
--    (importService.ts / AlertsPage.tsx / seed-transactions.js using
--    onConflict 'company_id,…'). The old frontend upserts with
--    ON CONFLICT (item_code) etc.; once these keys are gone those upserts
--    fail with "no unique or exclusion constraint matching the ON CONFLICT
--    specification".
--
-- v20 kept single-code unique keys next to the new company-scoped ones so the
-- old and new frontend could both work during the deploy. This removes them.
-- After this, two companies can hold the same item, warehouse and group codes
-- and the same (trans_num, item_code, doc_line_num).
--
-- Rollback (only while no company shares a code with another): re-run the
-- ADD CONSTRAINT / CREATE UNIQUE INDEX lines from v20 step 2 and 4.
-- ============================================================

ALTER TABLE public.items       DROP CONSTRAINT IF EXISTS items_item_code_transitional_key;
ALTER TABLE public.warehouses  DROP CONSTRAINT IF EXISTS warehouses_code_transitional_key;
ALTER TABLE public.item_groups DROP CONSTRAINT IF EXISTS item_groups_group_code_transitional_key;

ALTER TABLE public.stock_thresholds DROP CONSTRAINT IF EXISTS stock_thresholds_item_code_warehouse_key;

-- Swap the transactions key only while the company-scoped index still has its
-- v20 name. Unconditional "DROP INDEX idx_transactions_unique" would, on a
-- second run, drop the company-scoped index that the first run renamed to
-- that name — caught by re-running this file on the test cluster.
DO $$
BEGIN
  IF to_regclass('public.idx_transactions_unique_company') IS NOT NULL THEN
    DROP INDEX IF EXISTS public.idx_transactions_unique;
    ALTER INDEX public.idx_transactions_unique_company RENAME TO idx_transactions_unique;
  END IF;
END $$;
