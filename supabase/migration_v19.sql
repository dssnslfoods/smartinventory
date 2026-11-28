-- ============================================================
-- NSL-IIP Migration v19: company_id defaults to the caller's company
-- ============================================================
--
-- Eleven tables defaulted company_id to the hard-coded id of NSL Food Service
-- ('00000000-0000-0000-0000-000000000001'), set back in v9 when NSL was the
-- only tenant:
--
--   audit_log, import_logs, inventory_transactions, item_groups, items,
--   purchase_order_lines, purchase_orders, stock_thresholds, suppliers,
--   system_config, warehouses
--
-- The app never sends company_id on these inserts, so the default decided
-- the owner of every row. What that did for a second tenant:
--
--   * a regular user (admin / supervisor) of company B got NSL's id, which
--     every write policy then rejects (WITH CHECK company_id =
--     get_my_company_id()) — company B could not import or save anything
--   * super_admin passes that check, so anything super_admin created on
--     company B's behalf would have been filed under NSL
--
-- Now the default is the caller's own company, get_my_company_id(), which is
-- the same value those policies require — so a write by an ordinary user
-- always lands in, and passes the check for, their own company.
--
-- company_id also becomes NOT NULL on ten of the tables (every row already
-- has one; verified before applying). A caller with no company — the service
-- role, the SQL editor — must now say which company a row belongs to instead
-- of silently getting NSL. scripts/seed-transactions.js was the only such
-- writer and now stamps company_id itself (SEED_COMPANY_SLUG).
--
-- audit_log keeps company_id nullable on purpose. recordAudit() sends
-- company_id explicitly (null when the profile is not loaded), and losing an
-- audit row to a NOT NULL error is worse than keeping one without a company.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. Default: the caller's company ──────────────────────────────────────────

ALTER TABLE public.audit_log              ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.import_logs            ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.inventory_transactions ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.item_groups            ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.items                  ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.purchase_order_lines   ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.purchase_orders        ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.stock_thresholds       ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.suppliers              ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.system_config          ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();
ALTER TABLE public.warehouses             ALTER COLUMN company_id SET DEFAULT public.get_my_company_id();

-- ── 2. No unowned rows (audit_log excepted, see header) ───────────────────────
-- Refuse to continue if any row has slipped in without a company, so the
-- failure names the table instead of surfacing as a bare constraint error.

DO $$
DECLARE r RECORD; v_n BIGINT;
BEGIN
  FOR r IN SELECT unnest(ARRAY[
    'import_logs','inventory_transactions','item_groups','items',
    'purchase_order_lines','purchase_orders','stock_thresholds',
    'suppliers','system_config','warehouses'
  ]) AS t
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE company_id IS NULL', r.t) INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'v19: %.company_id has % NULL rows — assign them first', r.t, v_n;
    END IF;
  END LOOP;
END $$;

ALTER TABLE public.import_logs            ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.inventory_transactions ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.item_groups            ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.items                  ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.purchase_order_lines   ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.purchase_orders        ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.stock_thresholds       ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.suppliers              ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.system_config          ALTER COLUMN company_id SET NOT NULL;
ALTER TABLE public.warehouses             ALTER COLUMN company_id SET NOT NULL;

-- ============================================================
-- Done. v19:
--   ✓ no table defaults company_id to NSL any more
--   ✓ an ordinary user's insert lands in — and passes RLS for — their company
--   ✓ company_id NOT NULL on 10 tables; audit_log stays nullable by design
-- ============================================================
