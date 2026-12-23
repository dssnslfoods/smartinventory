-- ============================================================================
-- SmartFishFlow — clear every transaction, keep the master data, so the
-- revised flow can be tested from an empty start (owner, 2026-12-23).
--
-- DESTRUCTIVE. Run by the owner in the Supabase SQL Editor (as postgres),
-- while nobody is using SmartFishFlow. All or nothing: any error changes
-- nothing. The last result lists each table, rows backed up and rows left.
--
-- Clears (flow v1 and v2): lots, stock ledger, price rounds and requests,
--   the selling price per size (purchasing sets round 1 again), demands, allocations, bookings, sales orders, production, weights,
--   deliveries, invoices, SmartFishFlow notifications, and the document
--   counters, so numbers start again at 001.
-- Keeps: customers and their sites, species, weight classes, price rules, cut options,
--   processing methods, depots, label sizes, settings, users and roles, and
--   the audit log (append-only; one line is added saying what was cleared).
-- Never touches Smart Inventory.
--
-- Safety:
--   * every cleared row is first copied to a schema fish_backup_<time>, which
--     the API does not expose. Drop that schema by hand once it is not needed.
--   * it stops if any company other than the one below has rows, because
--     TRUNCATE takes every company's.
--   * TRUNCATE has no CASCADE: a table outside the list that points at these
--     rows stops it.
--   * pool_ledger refuses TRUNCATE by trigger. That one trigger is off only
--     inside this transaction, and is checked to be on again at the end.
-- ============================================================================

BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TEMP TABLE fish_clear_result (table_name TEXT, backed_up BIGINT, rows_left BIGINT) ON COMMIT PRESERVE ROWS;

DO $clear$
DECLARE
  v_slug    TEXT := 'nsl-food-service';   -- the only company to clear
  v_tables  TEXT[] := ARRAY[
    'auction_lots', 'fish_lot_groups', 'pool_ledger', 'price_requests', 'fish_price_rounds', 'fish_species_prices',
    'fish_demands', 'allocations', 'fish_bookings', 'fish_booking_lines', 'fish_schedules',
    'sales_orders', 'sales_order_lines', 'sales_order_processing', 'fish_so_lines', 'fish_so_line_options',
    'production_orders', 'production_order_lines', 'fish_production_orders', 'fish_piece_weights',
    'deliveries', 'delivery_events', 'fish_deliveries', 'fish_delivery_events', 'fish_invoices'];
  v_prefixes TEXT[] := ARRAY['LOT', 'DMD', 'ALC', 'BKG', 'SO', 'PO', 'DL', 'INV'];
  v_backup  TEXT := 'fish_backup_' || to_char(clock_timestamp() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD_HH24MISS');
  v_company UUID;
  v_t       TEXT;
  v_n       BIGINT;
  v_total   BIGINT := 0;
BEGIN
  SELECT id INTO v_company FROM public.companies WHERE slug = v_slug;
  IF v_company IS NULL THEN
    RAISE EXCEPTION 'no company with slug %', v_slug;
  END IF;

  -- Nobody writes between the copy and the clear.
  EXECUTE 'LOCK TABLE ' || (SELECT string_agg(format('public.%I', t), ', ') FROM unnest(v_tables) t)
       || ' IN ACCESS EXCLUSIVE MODE';

  FOREACH v_t IN ARRAY v_tables LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE company_id IS DISTINCT FROM $1', v_t) INTO v_n USING v_company;
    IF v_n > 0 THEN
      RAISE EXCEPTION '% has % rows of another company: nothing was cleared', v_t, v_n;
    END IF;
  END LOOP;

  EXECUTE format('CREATE SCHEMA %I', v_backup);
  EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC, anon, authenticated', v_backup);
  FOREACH v_t IN ARRAY v_tables LOOP
    EXECUTE format('CREATE TABLE %I.%I AS TABLE public.%I', v_backup, v_t, v_t);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
    INSERT INTO fish_clear_result VALUES (v_t, v_n, NULL);
  END LOOP;

  ALTER TABLE public.pool_ledger DISABLE TRIGGER trg_pool_ledger_immutable_truncate;
  EXECUTE 'TRUNCATE ' || (SELECT string_agg(format('public.%I', t), ', ') FROM unnest(v_tables) t);
  ALTER TABLE public.pool_ledger ENABLE TRIGGER trg_pool_ledger_immutable_truncate;

  EXECUTE format('CREATE TABLE %I.notifications AS SELECT * FROM public.notifications
                   WHERE company_id = $1 AND link LIKE ''/fish/%%''', v_backup) USING v_company;
  DELETE FROM public.notifications WHERE company_id = v_company AND link LIKE '/fish/%';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_total := v_total + v_n;
  INSERT INTO fish_clear_result VALUES ('notifications', v_n, NULL);

  EXECUTE format('CREATE TABLE %I.doc_sequences AS SELECT * FROM public.doc_sequences
                   WHERE company_id = $1 AND prefix = ANY ($2)', v_backup) USING v_company, v_prefixes;
  DELETE FROM public.doc_sequences WHERE company_id = v_company AND prefix = ANY (v_prefixes);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_total := v_total + v_n;
  INSERT INTO fish_clear_result VALUES ('doc_sequences', v_n, NULL);

  FOREACH v_t IN ARRAY v_tables LOOP
    EXECUTE format('SELECT count(*) FROM public.%I', v_t) INTO v_n;
    UPDATE fish_clear_result SET rows_left = v_n WHERE table_name = v_t;
  END LOOP;
  UPDATE fish_clear_result SET rows_left = (SELECT count(*) FROM public.notifications
    WHERE company_id = v_company AND link LIKE '/fish/%') WHERE table_name = 'notifications';
  UPDATE fish_clear_result SET rows_left = (SELECT count(*) FROM public.doc_sequences
    WHERE company_id = v_company AND prefix = ANY (v_prefixes)) WHERE table_name = 'doc_sequences';
  IF EXISTS (SELECT 1 FROM fish_clear_result WHERE rows_left IS DISTINCT FROM 0) THEN
    RAISE EXCEPTION 'some rows are left: nothing was cleared';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.pool_ledger'::regclass AND NOT tgisinternal AND tgenabled <> 'O') THEN
    RAISE EXCEPTION 'a pool_ledger trigger is off: nothing was cleared';
  END IF;

  INSERT INTO public.fish_audit_log (company_id, table_name, action, new_data, user_id)
  VALUES (v_company, 'fish_transactions', 'DELETE',
          jsonb_build_object('cleared_rows', v_total, 'backup_schema', v_backup), NULL);
  INSERT INTO fish_clear_result VALUES ('(backup: ' || v_backup || ')', v_total, 0);
END;
$clear$;

COMMIT;

SELECT * FROM fish_clear_result ORDER BY table_name;
