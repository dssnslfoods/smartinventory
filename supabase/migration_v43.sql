-- ============================================================================
-- v43 — Settings per company (1 of 2), and values a form must not store
--
-- Apply BEFORE deploying the frontend that sends
-- onConflict 'company_id,key' for system_config. The frontend that is live
-- keeps working: the primary key stays (key) until v44.
--
--   1. system_config gets UNIQUE (company_id, key), next to its primary key.
--   2. fn_auto_expire_date reads the item's own company's fallback, and a value
--      that is not a whole number of days no longer fails every item write.
--   3. CHECKs: the global shelf life is 1 to 36500 whole days, thresholds are
--      not negative, an allocation is held 1 to 8760 hours or for ever.
--
-- Idempotent. Needs v20, v33 and v37. Do not re-run v8 or v20 after it: both
-- restore the older fn_auto_expire_date.
-- ============================================================================

BEGIN;

-- ── 1. One row per company and key ───────────────────────────────────────────

DO $$
BEGIN
  -- Also there when v44 has already made it the primary key.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.system_config'::regclass AND contype IN ('p','u')
      AND pg_get_constraintdef(oid) LIKE '%(company_id, key)'
  ) THEN
    ALTER TABLE public.system_config
      ADD CONSTRAINT system_config_company_key UNIQUE (company_id, key);
  END IF;
END $$;

-- ── 2. Shelf life fallback ───────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_auto_expire_date()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shelf_life INTEGER;
  v_value      TEXT;
BEGIN
  IF NEW.expire_date IS NULL THEN
    SELECT g.shelf_life_days INTO v_shelf_life
      FROM public.item_groups g
     WHERE g.group_code = NEW.group_code AND g.company_id = NEW.company_id;

    IF v_shelf_life IS NULL THEN
      SELECT c.value INTO v_value
        FROM public.system_config c
       WHERE c.key = 'default_shelf_life_days' AND c.company_id = NEW.company_id;
      v_shelf_life := CASE WHEN v_value ~ '^[1-9][0-9]{0,4}$' THEN v_value::INTEGER ELSE 365 END;
    END IF;

    NEW.expire_date := CURRENT_DATE + (v_shelf_life * INTERVAL '1 day');
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_auto_expire_date() FROM PUBLIC, anon, authenticated;

-- ── 3. Values ────────────────────────────────────────────────────────────────

ALTER TABLE public.system_config DROP CONSTRAINT IF EXISTS system_config_shelf_life_check;
ALTER TABLE public.system_config ADD CONSTRAINT system_config_shelf_life_check CHECK (
  key <> 'default_shelf_life_days'
  OR CASE WHEN value ~ '^[1-9][0-9]{0,4}$' THEN value::INTEGER <= 36500 ELSE false END);

ALTER TABLE public.stock_thresholds DROP CONSTRAINT IF EXISTS stock_thresholds_not_negative;
ALTER TABLE public.stock_thresholds ADD CONSTRAINT stock_thresholds_not_negative CHECK (
  min_level >= 0 AND reorder_point >= 0 AND max_level >= 0);

ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_hold_hours_check;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_hold_hours_check CHECK (
  key <> 'allocation_hold_hours' OR value IS NULL OR value = 'null'::JSONB
  OR CASE WHEN jsonb_typeof(value) = 'number'
          THEN value::NUMERIC BETWEEN 1 AND 8760 AND value::NUMERIC = trunc(value::NUMERIC)
          ELSE false END);

COMMIT;

-- Rollback (the function: section 5 of v20).
--   BEGIN;
--   ALTER TABLE public.system_config DROP CONSTRAINT IF EXISTS system_config_shelf_life_check;
--   ALTER TABLE public.system_config DROP CONSTRAINT IF EXISTS system_config_company_key;
--   ALTER TABLE public.stock_thresholds DROP CONSTRAINT IF EXISTS stock_thresholds_not_negative;
--   ALTER TABLE public.app_settings DROP CONSTRAINT IF EXISTS app_settings_hold_hours_check;
--   COMMIT;
