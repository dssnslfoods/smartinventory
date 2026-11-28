-- ============================================================
-- NSL-IIP Migration v13: Fish MRP — Phase P1 Foundation
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P1)
--   Auth + role guard, master data, doc_sequences, audit, notifications.
-- ============================================================
--
-- SRS deviations (deliberate, agreed with the project owner):
--   1. Multi-tenant. The SRS is single-tenant (A-10); this app is not, so every
--      Fish MRP table carries company_id and every policy is scoped to it.
--   2. `profiles` is not created. The platform already has user_profiles with a
--      handle_new_user trigger (v9/v11). The SRS app_role lives in
--      user_module_roles (v12) instead of widening user_profiles.role.
--   3. `audit_log` is named fish_audit_log. A table called audit_log already
--      exists for platform login/action auditing with an incompatible shape.
--   4. Migrations stay in supabase/migration_vNN.sql, the convention this repo
--      already uses, not supabase/migrations/.
--
-- Everything else follows the SRS exactly: enum names, table names, column
-- names, RPC names and error codes.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. Enums (SRS 4.2) ────────────────────────────────────────────────────────
-- Created up front so later phases (P2+) can use them without re-running this.

DO $$ BEGIN
  CREATE TYPE app_role AS ENUM
    ('admin', 'purchase', 'ho_sales', 'sales', 'production', 'logistics', 'executive');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE lot_status AS ENUM ('AUCTIONED', 'IN_POOL', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE alloc_status AS ENUM ('ALLOCATED', 'CONFIRMED', 'CONSUMED', 'CANCELLED', 'EXPIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE price_req_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE demand_status AS ENUM ('OPEN', 'FULFILLED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE so_status AS ENUM
    ('DRAFT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'IN_DELIVERY', 'DELIVERED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE prod_status AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE delivery_status AS ENUM
    ('PLANNED', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE pool_movement AS ENUM ('RECEIVE', 'CONSUME', 'ADJUST');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE price_method AS ENUM ('markup_pct', 'margin_per_kg');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. Role guard (SRS 6.7) ───────────────────────────────────────────────────
-- The Fish MRP role of the current user, or NULL when they cannot use the
-- module at all. Every Fish MRP policy and RPC goes through this.

CREATE OR REPLACE FUNCTION public.app_current_role()
RETURNS app_role
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT CASE
           WHEN NOT public.can_access_module('fish_mrp') THEN NULL
           ELSE public.get_my_module_role('fish_mrp')::app_role
         END;
$$;

-- Company scope for Fish MRP rows. super_admin reads across companies.
CREATE OR REPLACE FUNCTION public.app_is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_profiles
    WHERE id = auth.uid() AND is_active AND role = 'super_admin'
  );
$$;

-- TRUE when the current user may read a Fish MRP row of this company.
-- Both branches are wrapped in COALESCE so the result is never NULL: these are
-- called from RLS USING clauses and from the client, where a NULL would read as
-- "unknown" rather than a clear deny.
CREATE OR REPLACE FUNCTION public.app_in_scope(p_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT public.app_current_role() IS NOT NULL
     AND COALESCE(
           public.app_is_super_admin()
           OR p_company_id = public.get_my_company_id(),
           false
         );
$$;

-- Roles allowed to see cost figures (SRS 3.1, A-05).
CREATE OR REPLACE FUNCTION public.app_can_see_cost()
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  SELECT COALESCE(
           public.app_current_role() IN ('purchase', 'ho_sales', 'executive', 'admin'),
           false
         );
$$;

-- ── 3. Master data (SRS FR-0.3) ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS fish_species (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code       TEXT NOT NULL,
  name_th    TEXT NOT NULL,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS customers (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  code         TEXT NOT NULL,
  name         TEXT NOT NULL,
  address      TEXT,
  contact_name TEXT,
  phone        TEXT,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, code)
);

-- SRS: app_settings(key PK, value jsonb). Multi-tenant -> PK (company_id, key).
CREATE TABLE IF NOT EXISTS app_settings (
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  key        TEXT NOT NULL,
  value      JSONB,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, key)
);

-- ── 4. Document numbering (SRS BR-01) ─────────────────────────────────────────

CREATE TABLE IF NOT EXISTS doc_sequences (
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  prefix     TEXT NOT NULL,
  period     TEXT NOT NULL,          -- 'YYYYMMDD' or 'YYYYMM', per prefix
  last_no    INT  NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, prefix, period)
);

-- Next document number for the caller's company.
-- Daily prefixes: LOT, DMD, ALC, DL -> LOT-YYYYMMDD-NNN
-- Monthly prefixes: SO, PO          -> SO-YYYYMM-NNNN
-- Period and date use Asia/Bangkok (SRS section 2).
CREATE OR REPLACE FUNCTION public.fn_next_doc_no(p_prefix TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID;
  v_monthly BOOLEAN := p_prefix IN ('SO', 'PO');
  v_period  TEXT;
  v_next    INT;
  v_width   INT;
BEGIN
  IF public.app_current_role() IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  v_company := public.get_my_company_id();
  IF v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  v_period := to_char((NOW() AT TIME ZONE 'Asia/Bangkok'),
                      CASE WHEN v_monthly THEN 'YYYYMM' ELSE 'YYYYMMDD' END);
  v_width  := CASE WHEN v_monthly THEN 4 ELSE 3 END;

  INSERT INTO doc_sequences (company_id, prefix, period, last_no)
  VALUES (v_company, p_prefix, v_period, 1)
  ON CONFLICT (company_id, prefix, period)
  DO UPDATE SET last_no = doc_sequences.last_no + 1
  RETURNING last_no INTO v_next;

  RETURN p_prefix || '-' || v_period || '-' || lpad(v_next::TEXT, v_width, '0');
END;
$$;

-- ── 5. Audit trail (SRS FR-0.4, BR-12) ────────────────────────────────────────
-- Named fish_audit_log: public.audit_log already exists with a different shape.

CREATE TABLE IF NOT EXISTS fish_audit_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id UUID,
  table_name TEXT NOT NULL,
  record_id  UUID,
  action     TEXT NOT NULL,          -- INSERT | UPDATE | DELETE
  old_data   JSONB,
  new_data   JSONB,
  user_id    UUID,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS fish_audit_log_table_idx  ON fish_audit_log(table_name, record_id);
CREATE INDEX IF NOT EXISTS fish_audit_log_at_idx     ON fish_audit_log(at DESC);

-- Attach with: CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON <t>
--                FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();
CREATE OR REPLACE FUNCTION public.fn_trg_audit()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old JSONB := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  v_new JSONB := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
BEGIN
  INSERT INTO fish_audit_log (company_id, table_name, record_id, action, old_data, new_data, user_id)
  VALUES (
    COALESCE((v_new->>'company_id')::UUID, (v_old->>'company_id')::UUID),
    TG_TABLE_NAME,
    COALESCE((v_new->>'id')::UUID, (v_old->>'id')::UUID),
    TG_OP,
    v_old,
    v_new,
    auth.uid()
  );
  RETURN NULL;   -- AFTER trigger
END;
$$;

-- Shared updated_at trigger function under the SRS name.
CREATE OR REPLACE FUNCTION public.trg_set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ── 6. Notifications (SRS FR-0.5, 5.8) ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications(user_id, read_at);

-- Fan a notification out to every active holder of a Fish MRP role in a company.
-- Used by later phases (P2+) from inside the state-changing RPCs.
CREATE OR REPLACE FUNCTION public.fn_notify_roles(
  p_company_id UUID,
  p_roles      TEXT[],
  p_title      TEXT,
  p_body       TEXT,
  p_link       TEXT
)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO notifications (company_id, user_id, title, body, link)
  SELECT p_company_id, umr.user_id, p_title, p_body, p_link
  FROM user_module_roles umr
  JOIN user_profiles up ON up.id = umr.user_id AND up.is_active
  WHERE umr.module_key = 'fish_mrp'
    AND umr.company_id = p_company_id
    AND umr.module_role = ANY (p_roles);
$$;

CREATE OR REPLACE FUNCTION public.fn_notify_user(
  p_user_id UUID,
  p_title   TEXT,
  p_body    TEXT,
  p_link    TEXT
)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO notifications (company_id, user_id, title, body, link)
  SELECT up.company_id, up.id, p_title, p_body, p_link
  FROM user_profiles up
  WHERE up.id = p_user_id AND up.company_id IS NOT NULL;
$$;

-- ── 7. updated_at + audit triggers on the P1 tables ───────────────────────────

DROP TRIGGER IF EXISTS trg_set_updated_at ON fish_species;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON fish_species
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at ON customers;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON fish_species;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON fish_species
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

DROP TRIGGER IF EXISTS trg_audit ON customers;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

-- ── 8. Row Level Security (SRS 6.7) ───────────────────────────────────────────
-- Master tables are writable directly by the roles listed in SRS 6.7.
-- Transaction tables (P2+) will get SELECT-only policies.

ALTER TABLE fish_species   ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers      ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings   ENABLE ROW LEVEL SECURITY;
ALTER TABLE doc_sequences  ENABLE ROW LEVEL SECURITY;
ALTER TABLE fish_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications  ENABLE ROW LEVEL SECURITY;

-- fish_species: every Fish MRP role reads; admin writes.
DROP POLICY IF EXISTS fish_species_select ON fish_species;
CREATE POLICY fish_species_select ON fish_species
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_species_write ON fish_species;
CREATE POLICY fish_species_write ON fish_species
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

-- customers: every Fish MRP role reads; sales and admin write.
DROP POLICY IF EXISTS customers_select ON customers;
CREATE POLICY customers_select ON customers
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS customers_write ON customers;
CREATE POLICY customers_write ON customers
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'))
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'));

-- app_settings: every Fish MRP role reads (allocator_roles drives the UI); admin writes.
DROP POLICY IF EXISTS app_settings_select ON app_settings;
CREATE POLICY app_settings_select ON app_settings
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS app_settings_write ON app_settings;
CREATE POLICY app_settings_write ON app_settings
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

-- doc_sequences: internal. No policy for authenticated users; only the
-- SECURITY DEFINER fn_next_doc_no touches it.

-- fish_audit_log: admin only (SRS 3.1).
DROP POLICY IF EXISTS fish_audit_log_select ON fish_audit_log;
CREATE POLICY fish_audit_log_select ON fish_audit_log
  FOR SELECT TO authenticated
  USING (public.app_current_role() = 'admin' AND public.app_in_scope(company_id));

-- notifications: a user sees and marks their own as read.
DROP POLICY IF EXISTS notifications_select ON notifications;
CREATE POLICY notifications_select ON notifications
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS notifications_update_own ON notifications;
CREATE POLICY notifications_update_own ON notifications
  FOR UPDATE TO authenticated
  USING      (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- ── 9. Settings defaults (SRS appendix C) ─────────────────────────────────────
-- A-03: allocation_hold_hours = null (allocations never expire)
-- A-01: allocator_roles = ho_sales, purchase

INSERT INTO app_settings (company_id, key, value)
SELECT c.id, s.key, s.value
FROM companies c
CROSS JOIN (VALUES
  ('allocation_hold_hours', 'null'::JSONB),
  ('allocator_roles',       '["ho_sales","purchase"]'::JSONB)
) AS s(key, value)
WHERE EXISTS (
  SELECT 1 FROM company_modules cm
  WHERE cm.company_id = c.id AND cm.module_key = 'fish_mrp' AND cm.is_enabled
)
ON CONFLICT (company_id, key) DO NOTHING;

-- ── 10. Grants ────────────────────────────────────────────────────────────────

GRANT EXECUTE ON FUNCTION public.app_current_role()                            TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_is_super_admin()                          TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_in_scope(UUID)                            TO authenticated;
GRANT EXECUTE ON FUNCTION public.app_can_see_cost()                            TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_next_doc_no(TEXT)                          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_notify_roles(UUID, TEXT[], TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_notify_user(UUID, TEXT, TEXT, TEXT)        TO authenticated;

-- ============================================================
-- Done. v13 (P1 Foundation) adds:
--   ✓ All SRS enums (so P2–P8 need no enum churn)
--   ✓ app_current_role() / app_in_scope() / app_can_see_cost() role guard
--   ✓ fish_species, customers, app_settings master data
--   ✓ doc_sequences + fn_next_doc_no (BR-01, Asia/Bangkok)
--   ✓ fish_audit_log + fn_trg_audit (BR-12)
--   ✓ notifications + fan-out helpers (FR-0.5)
--   ✓ RLS on every table; writes to transaction tables stay RPC-only
--
-- NOT in this phase (P2+): auction_lots, pool_ledger, price_*, fish_demands,
-- allocations, sales_orders, production_orders, deliveries and their RPCs.
-- ============================================================
