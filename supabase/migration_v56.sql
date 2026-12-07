-- ============================================================================
-- v56 — SmartFishFlow v2, phase R1: master data and the flow switch
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-0.1 to FR2-0.9 (agreed with
-- the owner on 2026-12-07). Flow v2 runs beside v1; nothing here changes how
-- v1 behaves.
--
-- 1. cut_tier enum
-- 2. fish_weight_classes (D11) — weight classes per species; the ranges of one
--    species never overlap (E_QTY_INVALID)
-- 3. customers.sap_code (D8) — unique per company; v2 booking needs one
-- 4. fish_customer_sites (D8) — where a customer takes delivery; one primary
-- 5. fish_cut_options (D10) — Tier 1 to 3 and packing, each with an optional
--    price adjustment in baht/kg; seeded with the owner's examples
-- 6. fish_depots.origin_code (D12) — printed on box labels
-- 7. fish_label_formats (D13) — sticker sizes; one default per company
-- 8. fish_flow_version — app_settings key, v1 by default; fn2_flow_version
--    (internal) and fn_set_fish_flow_version (admin)
-- 9. fn2_import_customers(rows) — Excel import, all or nothing (admin)
-- 10. fn2_search_customers(q) — text-clue customer search (every Fish role)
-- 11. Seeds for companies that already have Fish MRP
--
-- Depends on v13, v27, v54. Idempotent. Additive: new tables, two nullable
-- columns on existing Fish tables (customers, fish_depots), no existing
-- function changed.
-- ============================================================================

BEGIN;

-- ── 1. cut_tier ─────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE public.cut_tier AS ENUM ('TIER1_CUT', 'TIER2_PORTION', 'TIER3_BYPRODUCT', 'PACKING');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. Weight classes (FR2-0.1) ─────────────────────────────────────────────
-- A class covers pieces from min_kg (inclusive) up to max_kg (exclusive), so
-- 1–2 and 2–3 sit side by side without overlapping.

CREATE TABLE IF NOT EXISTS public.fish_weight_classes (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES public.companies(id) ON DELETE CASCADE,
  species_id UUID NOT NULL REFERENCES public.fish_species(id) ON DELETE RESTRICT,
  name       TEXT NOT NULL CHECK (btrim(name) <> ''),
  min_kg     NUMERIC(12,3) NOT NULL CHECK (min_kg >= 0),
  max_kg     NUMERIC(12,3) NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, species_id, name),
  CONSTRAINT fish_weight_classes_range_check CHECK (max_kg > min_kg)
);
CREATE INDEX IF NOT EXISTS fish_weight_classes_species_idx ON public.fish_weight_classes(species_id);

-- The species must belong to the row's company, and an active class may not
-- overlap another active class of the same species. Inactive classes are
-- ignored, so an old range can be retired and replaced. A per-species
-- advisory lock stops two concurrent writes from each passing the check.
CREATE OR REPLACE FUNCTION public.fn_weight_class_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fish_species s
                  WHERE s.id = NEW.species_id AND s.company_id = NEW.company_id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF NEW.is_active THEN
    PERFORM pg_advisory_xact_lock(hashtext('fish_weight_classes:' || NEW.species_id::text));
    IF EXISTS (SELECT 1 FROM public.fish_weight_classes w
                WHERE w.species_id = NEW.species_id
                  AND w.id <> NEW.id
                  AND w.is_active
                  AND w.min_kg < NEW.max_kg
                  AND NEW.min_kg < w.max_kg) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_weight_class_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_weight_class_guard ON public.fish_weight_classes;
CREATE TRIGGER trg_weight_class_guard BEFORE INSERT OR UPDATE ON public.fish_weight_classes
  FOR EACH ROW EXECUTE FUNCTION public.fn_weight_class_guard();

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_weight_classes;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_weight_classes
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_weight_classes;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_weight_classes
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_weight_classes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fish_weight_classes_select ON public.fish_weight_classes;
CREATE POLICY fish_weight_classes_select ON public.fish_weight_classes
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_weight_classes_write ON public.fish_weight_classes;
CREATE POLICY fish_weight_classes_write ON public.fish_weight_classes
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

REVOKE ALL ON TABLE public.fish_weight_classes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fish_weight_classes TO authenticated;

-- ── 3. SAP code on customers (FR2-0.2) ──────────────────────────────────────
-- Nullable: v1 customers without a code keep working. v2 booking (R4)
-- requires one.

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS sap_code TEXT;
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_sap_code_check;
ALTER TABLE public.customers ADD CONSTRAINT customers_sap_code_check
  CHECK (sap_code IS NULL OR (sap_code = btrim(sap_code) AND sap_code <> ''));
CREATE UNIQUE INDEX IF NOT EXISTS customers_company_sap_code_key
  ON public.customers(company_id, sap_code) WHERE sap_code IS NOT NULL;

-- ── 4. Customer sites (FR2-0.5) ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_customer_sites (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL DEFAULT public.get_my_company_id()
                REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (btrim(name) <> ''),
  address     TEXT,
  lat         NUMERIC(9,6),
  lng         NUMERIC(9,6),
  is_primary  BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fish_customer_sites_geo_check CHECK (
    (lat IS NULL) = (lng IS NULL)
    AND (lat IS NULL OR lat BETWEEN -90 AND 90)
    AND (lng IS NULL OR lng BETWEEN -180 AND 180)),
  CONSTRAINT fish_customer_sites_primary_active CHECK (NOT is_primary OR is_active)
);
CREATE INDEX IF NOT EXISTS fish_customer_sites_customer_idx ON public.fish_customer_sites(customer_id);
-- At most one primary site per customer.
CREATE UNIQUE INDEX IF NOT EXISTS fish_customer_sites_one_primary
  ON public.fish_customer_sites(customer_id) WHERE is_primary;

-- The customer must belong to the row's company.
CREATE OR REPLACE FUNCTION public.fn_customer_site_guard()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customers c
                  WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_customer_site_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_customer_site_guard ON public.fish_customer_sites;
CREATE TRIGGER trg_customer_site_guard BEFORE INSERT OR UPDATE ON public.fish_customer_sites
  FOR EACH ROW EXECUTE FUNCTION public.fn_customer_site_guard();

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_customer_sites;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_customer_sites
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_customer_sites;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_customer_sites
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_customer_sites ENABLE ROW LEVEL SECURITY;

-- Same as customers: every Fish role reads; sales and admin write.
DROP POLICY IF EXISTS fish_customer_sites_select ON public.fish_customer_sites;
CREATE POLICY fish_customer_sites_select ON public.fish_customer_sites
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_customer_sites_write ON public.fish_customer_sites;
CREATE POLICY fish_customer_sites_write ON public.fish_customer_sites
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'))
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() IN ('sales', 'admin'));

REVOKE ALL ON TABLE public.fish_customer_sites FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fish_customer_sites TO authenticated;

-- ── 5. Cut and packing options (FR2-0.6) ────────────────────────────────────
-- price_adj_per_kg is optional on every tier (owner, 2026-12-07): blank means
-- the option does not change the price. It may be negative.

CREATE TABLE IF NOT EXISTS public.fish_cut_options (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL DEFAULT public.get_my_company_id()
                     REFERENCES public.companies(id) ON DELETE CASCADE,
  tier             public.cut_tier NOT NULL,
  name             TEXT NOT NULL CHECK (btrim(name) <> ''),
  price_adj_per_kg NUMERIC(12,2),
  sort_order       INTEGER NOT NULL DEFAULT 0,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, tier, name)
);

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_cut_options;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_cut_options
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_cut_options;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_cut_options
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_cut_options ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fish_cut_options_select ON public.fish_cut_options;
CREATE POLICY fish_cut_options_select ON public.fish_cut_options
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_cut_options_write ON public.fish_cut_options;
CREATE POLICY fish_cut_options_write ON public.fish_cut_options
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

REVOKE ALL ON TABLE public.fish_cut_options FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fish_cut_options TO authenticated;

-- ── 6. Origin code on depots (FR2-0.7) ──────────────────────────────────────
-- Printed on box labels (R7); the default depot needs one before labels print.

ALTER TABLE public.fish_depots ADD COLUMN IF NOT EXISTS origin_code TEXT;
ALTER TABLE public.fish_depots DROP CONSTRAINT IF EXISTS fish_depots_origin_code_check;
ALTER TABLE public.fish_depots ADD CONSTRAINT fish_depots_origin_code_check
  CHECK (origin_code IS NULL OR (origin_code = btrim(origin_code) AND origin_code <> ''));
CREATE UNIQUE INDEX IF NOT EXISTS fish_depots_company_origin_code_key
  ON public.fish_depots(company_id, origin_code) WHERE origin_code IS NOT NULL;

-- ── 7. Label formats (FR2-0.8) ──────────────────────────────────────────────
-- With no default row, labels print at 100 × 75 mm (SRS v2 A2-07).

CREATE TABLE IF NOT EXISTS public.fish_label_formats (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES public.companies(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (btrim(name) <> ''),
  width_mm   NUMERIC(6,1) NOT NULL CHECK (width_mm  > 0 AND width_mm  <= 500),
  height_mm  NUMERIC(6,1) NOT NULL CHECK (height_mm > 0 AND height_mm <= 500),
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS fish_label_formats_one_default
  ON public.fish_label_formats(company_id) WHERE is_default;

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_label_formats;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_label_formats
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_label_formats;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_label_formats
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_label_formats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fish_label_formats_select ON public.fish_label_formats;
CREATE POLICY fish_label_formats_select ON public.fish_label_formats
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_label_formats_write ON public.fish_label_formats;
CREATE POLICY fish_label_formats_write ON public.fish_label_formats
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

REVOKE ALL ON TABLE public.fish_label_formats FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fish_label_formats TO authenticated;

-- ── 8. Flow version (FR2-0.9) ───────────────────────────────────────────────
-- app_settings key fish_flow_version: "v1" (default) or "v2". A missing row
-- or any other value reads as v1, so v1 stays in force unless v2 is set.

-- Internal: the flow a company runs. Later fn2_* RPCs check it.
CREATE OR REPLACE FUNCTION public.fn2_flow_version(p_company UUID)
RETURNS TEXT
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN (SELECT s.value #>> '{}' FROM public.app_settings s
                     WHERE s.company_id = p_company AND s.key = 'fish_flow_version') = 'v2'
              THEN 'v2' ELSE 'v1' END;
$$;
REVOKE ALL ON FUNCTION public.fn2_flow_version(UUID) FROM PUBLIC, anon, authenticated;

-- admin switches the caller's company. The check that the outgoing flow has
-- no open work (SRS v2 section 10) is added in R8, with the v1 cleanup
-- script; until then nothing reads v2, so a switch has no effect on v1.
CREATE OR REPLACE FUNCTION public.fn_set_fish_flow_version(p_version TEXT)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
BEGIN
  IF p_version IS NULL OR p_version NOT IN ('v1', 'v2') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FLOW_VERSION';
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

-- ── 9. Customer import (FR2-0.3) ────────────────────────────────────────────
-- p_rows: a JSON array of {sap_code, name, address, contact_name, phone, lat,
-- lng}; the client has already parsed the .xlsx and shown the admin a preview.
-- The server checks every row again. One bad row and nothing is saved:
-- E_IMPORT_INVALID, with the row numbers (1-based) and reasons in DETAIL.
--
-- A row matches a customer by sap_code; failing that, a v1 customer whose
-- code equals the SAP code and who has no SAP code yet is adopted. Otherwise
-- a new customer is created with code = sap_code. A matched customer gets the
-- file's name; blank cells keep what is there. The address and point become
-- (or update) the customer's primary site.

CREATE OR REPLACE FUNCTION public.fn2_import_customers(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company  UUID := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
  v_row      JSONB;
  v_n        INTEGER := 0;
  v_errors   TEXT[] := '{}';
  v_seen     TEXT[] := '{}';
  v_sap      TEXT;
  v_name     TEXT;
  v_address  TEXT;
  v_contact  TEXT;
  v_phone    TEXT;
  v_lat_txt  TEXT;
  v_lng_txt  TEXT;
  v_lat      NUMERIC;
  v_lng      NUMERIC;
  v_id       UUID;
  v_site     UUID;
  v_inserted INTEGER := 0;
  v_updated  INTEGER := 0;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array'
     OR jsonb_array_length(p_rows) = 0 OR jsonb_array_length(p_rows) > 5000 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_INVALID', DETAIL = 'rows: expected 1 to 5000';
  END IF;

  -- One import per company at a time.
  PERFORM pg_advisory_xact_lock(hashtext('fn2_import_customers:' || v_company::text));

  FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    v_n := v_n + 1;
    IF jsonb_typeof(v_row) <> 'object' THEN
      v_errors := v_errors || (v_n || ': row');
      CONTINUE;
    END IF;
    v_sap     := NULLIF(btrim(v_row->>'sap_code'), '');
    v_name    := NULLIF(btrim(v_row->>'name'), '');
    v_address := NULLIF(btrim(v_row->>'address'), '');
    v_contact := NULLIF(btrim(v_row->>'contact_name'), '');
    v_phone   := NULLIF(btrim(v_row->>'phone'), '');
    v_lat_txt := NULLIF(btrim(v_row->>'lat'), '');
    v_lng_txt := NULLIF(btrim(v_row->>'lng'), '');

    IF v_sap IS NULL OR length(v_sap) > 50 THEN
      v_errors := v_errors || (v_n || ': sap_code');
      CONTINUE;
    END IF;
    IF v_sap = ANY (v_seen) THEN
      v_errors := v_errors || (v_n || ': sap_code repeated');
      CONTINUE;
    END IF;
    v_seen := v_seen || v_sap;
    IF v_name IS NULL THEN
      v_errors := v_errors || (v_n || ': name');
      CONTINUE;
    END IF;
    IF (v_lat_txt IS NULL) <> (v_lng_txt IS NULL)
       OR (v_lat_txt IS NOT NULL AND (v_lat_txt !~ '^-?[0-9]+(\.[0-9]+)?$' OR v_lng_txt !~ '^-?[0-9]+(\.[0-9]+)?$')) THEN
      v_errors := v_errors || (v_n || ': lat/lng');
      CONTINUE;
    END IF;
    v_lat := round(v_lat_txt::numeric, 6);
    v_lng := round(v_lng_txt::numeric, 6);
    IF v_lat IS NOT NULL AND (v_lat NOT BETWEEN -90 AND 90 OR v_lng NOT BETWEEN -180 AND 180) THEN
      v_errors := v_errors || (v_n || ': lat/lng');
      CONTINUE;
    END IF;

    -- Match: SAP code, then a v1 customer coded the same with no SAP code.
    SELECT c.id INTO v_id FROM public.customers c
     WHERE c.company_id = v_company AND c.sap_code = v_sap;
    IF v_id IS NULL THEN
      SELECT c.id INTO v_id FROM public.customers c
       WHERE c.company_id = v_company AND c.code = v_sap AND c.sap_code IS NULL;
      IF v_id IS NULL AND EXISTS (SELECT 1 FROM public.customers c
                                   WHERE c.company_id = v_company AND c.code = v_sap) THEN
        -- The code is taken by a customer with another SAP code.
        v_errors := v_errors || (v_n || ': code taken');
        CONTINUE;
      END IF;
    END IF;

    -- Once a row has failed nothing will be kept, so stop writing.
    IF cardinality(v_errors) > 0 THEN
      CONTINUE;
    END IF;

    IF v_id IS NULL THEN
      INSERT INTO public.customers (company_id, code, sap_code, name, address, contact_name, phone, lat, lng)
      VALUES (v_company, v_sap, v_sap, v_name, v_address, v_contact, v_phone, v_lat, v_lng)
      RETURNING id INTO v_id;
      v_inserted := v_inserted + 1;
    ELSE
      UPDATE public.customers c SET
        sap_code     = v_sap,
        name         = v_name,
        address      = COALESCE(v_address, c.address),
        contact_name = COALESCE(v_contact, c.contact_name),
        phone        = COALESCE(v_phone, c.phone),
        lat          = CASE WHEN v_lat IS NULL THEN c.lat ELSE v_lat END,
        lng          = CASE WHEN v_lat IS NULL THEN c.lng ELSE v_lng END
      WHERE c.id = v_id;
      v_updated := v_updated + 1;
    END IF;

    IF v_address IS NOT NULL OR v_lat IS NOT NULL THEN
      SELECT s.id INTO v_site FROM public.fish_customer_sites s
       WHERE s.customer_id = v_id AND s.is_primary;
      IF v_site IS NULL THEN
        INSERT INTO public.fish_customer_sites (company_id, customer_id, name, address, lat, lng, is_primary)
        VALUES (v_company, v_id, 'ที่อยู่หลัก', v_address, v_lat, v_lng, true);
      ELSE
        UPDATE public.fish_customer_sites s SET
          address = COALESCE(v_address, s.address),
          lat     = CASE WHEN v_lat IS NULL THEN s.lat ELSE v_lat END,
          lng     = CASE WHEN v_lat IS NULL THEN s.lng ELSE v_lng END
        WHERE s.id = v_site;
      END IF;
    END IF;
  END LOOP;

  IF cardinality(v_errors) > 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_INVALID',
      DETAIL = array_to_string(v_errors[1:20], '; ');
  END IF;

  RETURN jsonb_build_object('inserted', v_inserted, 'updated', v_updated);
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_import_customers(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_import_customers(JSONB) TO authenticated;

-- ── 10. Customer search (FR2-0.4) ───────────────────────────────────────────
-- Two characters or more; active customers with a SAP code whose name or SAP
-- code contains the text; at most 20, exact and leading SAP matches first.

CREATE OR REPLACE FUNCTION public.fn2_search_customers(p_q TEXT)
RETURNS TABLE (id UUID, sap_code TEXT, code TEXT, name TEXT, address TEXT)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(
    ARRAY['admin','purchase','ho_sales','sales','production','logistics','executive']::app_role[]);
  v_q       TEXT := btrim(COALESCE(p_q, ''));
  v_like    TEXT;
BEGIN
  IF char_length(v_q) < 2 THEN
    RETURN;
  END IF;
  -- Typed % and _ are literal text, not wildcards.
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  RETURN QUERY
    SELECT c.id, c.sap_code, c.code, c.name, c.address
      FROM public.customers c
     WHERE c.company_id = v_company
       AND c.is_active
       AND c.sap_code IS NOT NULL
       AND (c.sap_code ILIKE v_like OR c.name ILIKE v_like)
     ORDER BY (lower(c.sap_code) = lower(v_q)) DESC,
              starts_with(lower(c.sap_code), lower(v_q)) DESC,
              c.name, c.sap_code
     LIMIT 20;
END;
$$;
REVOKE ALL ON FUNCTION public.fn2_search_customers(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_search_customers(TEXT) TO authenticated;

-- ── 11. Seeds for companies that already have Fish MRP ──────────────────────
-- A company granted Fish MRP later starts with empty lists (admin adds, or
-- re-run this migration), and reads as v1 without the settings row.

INSERT INTO public.app_settings (company_id, key, value)
SELECT cm.company_id, 'fish_flow_version', '"v1"'::jsonb
  FROM public.company_modules cm
 WHERE cm.module_key = 'fish_mrp'
ON CONFLICT (company_id, key) DO NOTHING;

INSERT INTO public.fish_cut_options (company_id, tier, name, sort_order)
SELECT cm.company_id, v.tier::public.cut_tier, v.name, v.sort_order
  FROM public.company_modules cm
 CROSS JOIN (VALUES
   ('TIER1_CUT',       'ขอดเกล็ด',                     10),
   ('TIER1_CUT',       'ไม่แล่',                       20),
   ('TIER1_CUT',       'C-trim',                       30),
   ('TIER1_CUT',       'E-trim',                       40),
   ('TIER1_CUT',       'A-trim',                       50),
   ('TIER2_PORTION',   'แบ่ง 4 ชิ้นต่อฟิเล',             10),
   ('TIER3_BYPRODUCT', 'ไม่รับหัวหางก้าง',               10),
   ('TIER3_BYPRODUCT', 'รับหัวหางก้าง',                 20),
   ('PACKING',         'ลังโฟม',                       10),
   ('PACKING',         'ถุงรายตัวมัดปากใส่ลังโฟม',        20)
 ) AS v(tier, name, sort_order)
 WHERE cm.module_key = 'fish_mrp'
ON CONFLICT (company_id, tier, name) DO NOTHING;

-- The default sticker, unless the company already has a default.
INSERT INTO public.fish_label_formats (company_id, name, width_mm, height_mm, is_default)
SELECT cm.company_id, 'มาตรฐาน 100 × 75 มม.', 100, 75,
       NOT EXISTS (SELECT 1 FROM public.fish_label_formats f
                    WHERE f.company_id = cm.company_id AND f.is_default)
  FROM public.company_modules cm
 WHERE cm.module_key = 'fish_mrp'
ON CONFLICT (company_id, name) DO NOTHING;

COMMIT;

-- Rollback (only before v2 is in use; R2 onwards reference these tables):
--   DROP FUNCTION IF EXISTS public.fn2_search_customers(TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_import_customers(JSONB);
--   DROP FUNCTION IF EXISTS public.fn_set_fish_flow_version(TEXT);
--   DROP FUNCTION IF EXISTS public.fn2_flow_version(UUID);
--   DELETE FROM public.app_settings WHERE key = 'fish_flow_version';
--   DROP TABLE IF EXISTS public.fish_label_formats;
--   DROP INDEX IF EXISTS public.fish_depots_company_origin_code_key;
--   ALTER TABLE public.fish_depots DROP CONSTRAINT IF EXISTS fish_depots_origin_code_check;
--   ALTER TABLE public.fish_depots DROP COLUMN IF EXISTS origin_code;
--   DROP TABLE IF EXISTS public.fish_cut_options;
--   DROP TABLE IF EXISTS public.fish_customer_sites;
--   DROP FUNCTION IF EXISTS public.fn_customer_site_guard();
--   DROP INDEX IF EXISTS public.customers_company_sap_code_key;
--   ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_sap_code_check;
--   ALTER TABLE public.customers DROP COLUMN IF EXISTS sap_code;
--   DROP TABLE IF EXISTS public.fish_weight_classes;
--   DROP FUNCTION IF EXISTS public.fn_weight_class_guard();
--   DROP TYPE IF EXISTS public.cut_tier;
