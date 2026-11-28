-- ============================================================
-- NSL-IIP Migration v17: inventory_lots tenant isolation
-- ============================================================
--
-- Prerequisite for converting the SECURITY DEFINER views (v18).
--
-- What was wrong
--   * Every one of the 24,416 rows in inventory_lots had company_id = NULL.
--     The lot import (src/services/importService.ts) inserts rows without a
--     company_id, and unlike items / inventory_transactions / warehouses /
--     item_groups the column had no default.
--   * lots_select worked around that with `OR company_id IS NULL`, which makes
--     every unassigned lot readable by every tenant. Harmless with one
--     company; a full cross-tenant leak of lot quantities and costs the day a
--     second company is onboarded.
--   * lots_modify (ALL) checked the caller's role but not their company, so an
--     admin or supervisor of one tenant could update or delete another's lots
--     — including through the import's `delete().eq('snapshot_date', ...)`.
--
-- What this does
--   1. Backfills company_id from the company that owns each lot's item. The
--      item_code foreign key guarantees every lot has exactly one item, and no
--      item has a NULL company_id, so this is a lookup, not a guess.
--   2. Applies the same rule to future rows with a BEFORE INSERT trigger, so
--      the import keeps working unchanged and a service-role insert from the
--      SQL editor gets the right company too.
--   3. Makes company_id NOT NULL.
--   4. Rewrites both policies in the same shape as items / transactions: own
--      company, or super_admin. lots_modify keeps its existing role list
--      (super_admin, admin, supervisor) — only the company scope is added.
--
-- The updated_at trigger is disabled for the duration of the backfill, so a
-- metadata fix does not make 24,416 rows look edited today.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. Backfill ───────────────────────────────────────────────────────────────

ALTER TABLE public.inventory_lots DISABLE TRIGGER trg_inventory_lots_updated_at;

UPDATE public.inventory_lots l
SET    company_id = i.company_id
FROM   public.items i
WHERE  l.item_code  = i.item_code
  AND  l.company_id IS NULL;

ALTER TABLE public.inventory_lots ENABLE TRIGGER trg_inventory_lots_updated_at;

-- Refuse to continue if anything is still unassigned, rather than let
-- SET NOT NULL fail with a less obvious message.
DO $$
DECLARE v_left BIGINT;
BEGIN
  SELECT count(*) INTO v_left FROM public.inventory_lots WHERE company_id IS NULL;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'v17: % inventory_lots rows still have no company_id', v_left;
  END IF;
END $$;

-- ── 2. Same rule for new rows ─────────────────────────────────────────────────
-- SECURITY INVOKER on purpose: the items lookup runs under the inserting
-- user's RLS, so a user can only resolve items of their own company. An
-- attempt to insert a lot for another tenant's item resolves to NULL and is
-- refused — by lots_modify WITH CHECK in practice (it is evaluated first), and
-- by NOT NULL below if that policy were ever loosened.

CREATE OR REPLACE FUNCTION public.fn_inventory_lots_company()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.company_id IS NULL THEN
    SELECT i.company_id INTO NEW.company_id
    FROM items i
    WHERE i.item_code = NEW.item_code;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_inventory_lots_company() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_inventory_lots_company ON public.inventory_lots;
CREATE TRIGGER trg_inventory_lots_company
  BEFORE INSERT ON public.inventory_lots
  FOR EACH ROW EXECUTE FUNCTION public.fn_inventory_lots_company();

-- ── 3. No more unassigned lots ────────────────────────────────────────────────

ALTER TABLE public.inventory_lots ALTER COLUMN company_id SET NOT NULL;

-- ── 4. Policies: own company, or super_admin ──────────────────────────────────

DROP POLICY IF EXISTS lots_select ON public.inventory_lots;
CREATE POLICY lots_select ON public.inventory_lots
  FOR SELECT TO authenticated
  USING (
    company_id = public.get_my_company_id()
    OR public.get_my_role() = 'super_admin'
  );

DROP POLICY IF EXISTS lots_modify ON public.inventory_lots;
CREATE POLICY lots_modify ON public.inventory_lots
  FOR ALL TO authenticated
  USING (
    public.get_my_role() = 'super_admin'
    OR (
      public.get_my_role() IN ('admin', 'supervisor')
      AND company_id = public.get_my_company_id()
    )
  )
  WITH CHECK (
    public.get_my_role() = 'super_admin'
    OR (
      public.get_my_role() IN ('admin', 'supervisor')
      AND company_id = public.get_my_company_id()
    )
  );

-- ============================================================
-- Done. v17:
--   ✓ 24,416 lots assigned to the company that owns their item
--   ✓ new lots get the same assignment automatically; import code unchanged
--   ✓ company_id NOT NULL
--   ✓ lots_select no longer exposes unassigned rows to every tenant
--   ✓ lots_modify scoped to the caller's company
-- ============================================================
