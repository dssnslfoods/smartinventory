-- ============================================================================
-- v44 — Settings per company (2 of 2)
--
-- Apply AFTER v43 AND after the frontend that sends onConflict 'company_id,key'
-- is deployed. An old browser tab cannot save Settings until it is reloaded.
--
--   1. The primary key of system_config becomes (company_id, key), so a second
--      company can have its own settings.
--   2. clear_all_data() resets last_sync_at on that key. Nothing else in it
--      changes; this is the v39 body.
--
-- Idempotent. Do not re-run v15, v37 or v39 after it: their clear_all_data
-- needs the old key.
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conrelid = 'public.system_config'::regclass AND contype = 'p'))
     <> 'PRIMARY KEY (company_id, key)' THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.system_config'::regclass AND conname = 'system_config_company_key') THEN
      RAISE EXCEPTION 'v44: apply v43 first';
    END IF;
    ALTER TABLE public.system_config
      DROP CONSTRAINT system_config_pkey,
      DROP CONSTRAINT system_config_company_key,
      ADD CONSTRAINT system_config_pkey PRIMARY KEY (company_id, key);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.clear_all_data()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID;
BEGIN
  -- Signed in, active and allowed to wipe data (v35 resolves all three).
  IF NOT public.user_has_permission('action.import.clear') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- A user with no company has no scope to wipe.
  SELECT company_id INTO v_company FROM public.user_profiles WHERE id = auth.uid();
  IF v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- The caller's company only. Reference data (warehouses, item_groups,
  -- transaction_types, suppliers) is left alone, as before.
  DELETE FROM public.inventory_lots         WHERE company_id = v_company;
  DELETE FROM public.inventory_transactions WHERE company_id = v_company;
  DELETE FROM public.stock_thresholds       WHERE company_id = v_company;
  -- Lines before items: they refer to them. An order that still has a line is
  -- another company's business and stays.
  DELETE FROM public.purchase_order_lines   WHERE company_id = v_company;
  DELETE FROM public.purchase_orders o      WHERE o.company_id = v_company
    AND NOT EXISTS (SELECT 1 FROM public.purchase_order_lines l WHERE l.po_number = o.po_number);
  DELETE FROM public.items                  WHERE company_id = v_company;
  DELETE FROM public.import_logs            WHERE company_id = v_company;

  INSERT INTO public.system_config (company_id, key, value)
  VALUES (v_company, 'last_sync_at', '')
  ON CONFLICT (company_id, key) DO UPDATE SET value = '';
END;
$$;

REVOKE ALL ON FUNCTION public.clear_all_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_all_data() TO authenticated;

COMMIT;

-- Rollback (only while no key is held by two companies). For clear_all_data run
-- section 4 of v39.
--   BEGIN;
--   ALTER TABLE public.system_config
--     DROP CONSTRAINT system_config_pkey,
--     ADD CONSTRAINT system_config_pkey PRIMARY KEY (key),
--     ADD CONSTRAINT system_config_company_key UNIQUE (company_id, key);
--   COMMIT;
