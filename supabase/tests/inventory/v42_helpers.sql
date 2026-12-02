-- The columns and keys v42 relies on, as on production (read 2026-11-30), and
-- what the import tests start from.
DELETE FROM purchase_order_lines; DELETE FROM inventory_lots; DELETE FROM inventory_transactions;
DELETE FROM stock_thresholds; DELETE FROM items; DELETE FROM warehouses;
ALTER TABLE inventory_transactions
  ALTER COLUMN in_qty TYPE NUMERIC(18,4), ALTER COLUMN out_qty TYPE NUMERIC(18,4), ALTER COLUMN amount TYPE NUMERIC(18,2),
  ADD COLUMN created_at TIMESTAMPTZ DEFAULT clock_timestamp(),
  ADD FOREIGN KEY (trans_type) REFERENCES transaction_types (trans_type) ON UPDATE CASCADE,
  ADD FOREIGN KEY (company_id, warehouse) REFERENCES warehouses (company_id, code) ON UPDATE CASCADE;
ALTER TABLE inventory_lots
  ADD COLUMN warehouse TEXT NOT NULL, ADD COLUMN batch_num TEXT NOT NULL,
  ADD COLUMN amount NUMERIC NOT NULL DEFAULT 0, ADD COLUMN in_date DATE, ADD COLUMN production_date DATE, ADD COLUMN expire_date DATE,
  ADD COLUMN unit_cost NUMERIC GENERATED ALWAYS AS (CASE WHEN qty > 0 THEN amount / qty ELSE 0 END) STORED,
  ADD CONSTRAINT inventory_lots_unique UNIQUE (company_id, item_code, warehouse, batch_num, snapshot_date),
  ADD FOREIGN KEY (company_id, warehouse) REFERENCES warehouses (company_id, code) ON DELETE CASCADE;
INSERT INTO transaction_types VALUES (0, 'Opening', 'Opening') ON CONFLICT DO NOTHING;
-- A second person who may import for A.
SET session_replication_role = replica;
DO $$
DECLARE v UUID := gen_random_uuid();
BEGIN
  INSERT INTO t_users VALUES ('a_supervisor2', v);
  INSERT INTO auth.users (id) VALUES (v);
  INSERT INTO user_profiles (id, company_id, role, is_active, full_name)
  VALUES (v, '00000000-0000-0000-0000-00000000000a', 'supervisor', true, 'Second')
  ON CONFLICT (id) DO UPDATE SET company_id = EXCLUDED.company_id, role = EXCLUDED.role, is_active = true, full_name = EXCLUDED.full_name;
END $$;
RESET session_replication_role;

-- Two old transactions and lots on two dates per company.
CREATE FUNCTION public.t_reset42() RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM import_sessions;
  DELETE FROM inventory_lots; DELETE FROM inventory_transactions; DELETE FROM items; DELETE FROM warehouses;
  INSERT INTO warehouses (company_id, code) SELECT id, w FROM companies, unnest(ARRAY['W1','W2']) w;
  INSERT INTO items (company_id, item_code) SELECT id, i FROM companies, unnest(ARRAY['I1','I2']) i;
  INSERT INTO inventory_transactions (company_id, trans_num, item_code, doc_date, in_qty, amount)
    SELECT id, n, 'I1', '2025-01-01', 5, 50 FROM companies, unnest(ARRAY[1,2]) n;
  INSERT INTO inventory_lots (company_id, item_code, warehouse, batch_num, snapshot_date, qty, amount)
    SELECT id, 'I1', 'W1', 'OLD', d, 5, 50 FROM companies, unnest(ARRAY['2026-01-31','2026-02-28']::date[]) d;
END $$;

-- Calls p_sql (an expression) as p_user, keeping what it wrote; the raised
-- message, with its detail, comes back as {"error": ...}.
CREATE FUNCTION public.t_call(p_user TEXT, p_sql TEXT) RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE r JSONB; d TEXT;
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', COALESCE((SELECT id::text FROM t_users WHERE name = p_user), ''), true);
  EXECUTE 'SET LOCAL ROLE ' || CASE WHEN p_user = 'anon' THEN 'anon' ELSE 'authenticated' END;
  BEGIN
    EXECUTE 'SELECT to_jsonb(' || p_sql || ')' INTO r;
  EXCEPTION WHEN insufficient_privilege THEN r := '{"error": "42501"}';
    WHEN raise_exception THEN
      GET STACKED DIAGNOSTICS d = PG_EXCEPTION_DETAIL;
      r := jsonb_build_object('error', SQLERRM || CASE WHEN d <> '' THEN ':' || d ELSE '' END);
  END;
  RESET ROLE;
  RETURN r;
END $$;

-- A good transaction or lot row, with p overwriting its fields.
CREATE FUNCTION public.t_tx(p JSONB DEFAULT '{}') RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT '{"_row": 7, "trans_num": 10, "doc_date": "2026-03-01", "trans_type": 20, "warehouse": "W1", "doc_line_num": 0,
           "item_code": "I2", "in_qty": 1.5, "out_qty": 0, "amount": 12.25, "direction": "In"}'::jsonb || p $$;
CREATE FUNCTION public.t_lot(p JSONB DEFAULT '{}') RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT '{"_row": 8, "item_code": "I1", "warehouse": "W1", "batch_num": "NEW", "qty": 2, "amount": 10, "in_date": null,
           "production_date": null, "expire_date": "2027-01-01", "snapshot_date": "2026-01-31"}'::jsonb || p $$;

-- begin + stage, as the importer does it: one batch per row. Returns the id.
CREATE FUNCTION public.t_stage(p_user TEXT, p_mode TEXT, p_tx JSONB, p_lots JSONB DEFAULT '[]') RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r JSONB; v_id TEXT; s TEXT; rows JSONB; e RECORD;
BEGIN
  r := t_call(p_user, format('fn_import_begin(%L, %s, %s)', p_mode, jsonb_array_length(p_tx), jsonb_array_length(p_lots)));
  IF jsonb_typeof(r) = 'object' THEN RETURN r ->> 'error'; END IF;
  v_id := r #>> '{}';
  FOR s, rows IN VALUES ('inventory_transactions', p_tx), ('inventory_lots', p_lots) LOOP
    FOR e IN SELECT value, ordinality FROM jsonb_array_elements(rows) WITH ORDINALITY LOOP
      r := t_call(p_user, format('fn_import_stage(%L, %L, %s, %L)', v_id, s, e.ordinality - 1, jsonb_build_array(e.value)));
      IF r <> '1'::jsonb THEN RAISE EXCEPTION 'stage: %', r; END IF;
    END LOOP;
  END LOOP;
  RETURN v_id;
END $$;

-- What the company holds, to compare before and after.
CREATE FUNCTION public.t_state(p_co TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT concat_ws(' ',
    (SELECT string_agg(concat_ws(',', id, trans_num, item_code, doc_date, warehouse, in_qty, amount), ' ' ORDER BY id) FROM inventory_transactions WHERE company_id::text LIKE '%' || p_co),
    (SELECT string_agg(concat_ws(',', id, batch_num, snapshot_date, qty, amount), ' ' ORDER BY id) FROM inventory_lots WHERE company_id::text LIKE '%' || p_co)) $$;
-- The same without ids.
CREATE FUNCTION public.t_nums(p_co TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(trans_num || ':' || item_code || ':' || in_qty, ' ' ORDER BY trans_num, item_code), '-') FROM inventory_transactions WHERE company_id::text LIKE '%' || p_co $$;
CREATE FUNCTION public.t_lots(p_co TEXT) RETURNS TEXT LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(to_char(snapshot_date, 'MMDD') || ':' || batch_num || ':' || qty, ' ' ORDER BY snapshot_date, batch_num), '-') FROM inventory_lots WHERE company_id::text LIKE '%' || p_co $$;
