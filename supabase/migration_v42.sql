-- ============================================================
-- NSL-IIP Migration v42: all-or-nothing import
-- ============================================================
--
-- Until now the importer deleted the old rows in one request and inserted the
-- new ones in many others. A bad row, a lost connection or a closed tab left a
-- company with part of its transactions, or none.
--
-- The file is now uploaded to a staging table first, checked as a whole, and
-- written by one function call, so in one transaction:
--
--   fn_import_begin   opens an import for the caller's company
--   fn_import_stage   stores one batch of rows; sending a batch again is safe
--   fn_import_check   reports every bad row (limit 100 shown); writes nothing
--   fn_import_commit  checks again, then replaces or appends transactions and
--                     replaces the lot snapshots, all or nothing
--   fn_import_cancel  drops the staged rows. Also the way to learn the result
--                     when the answer to a commit was lost: it returns
--                     committed, cancelled or running
--
-- Every function needs action.import.execute, works on the caller's own company
-- (also for a super_admin, as the importer does), and on an import the caller
-- opened. A company has one open import at a time; one that has been silent for
-- 10 minutes can be taken over. An advisory lock keeps begin, commit and cancel
-- of one company apart; a call that cannot get it is refused, it does not wait.
--
-- Replace writes the difference: rows that are not in the file are deleted, new
-- and changed ones are written, equal ones are left alone (id and created_at
-- stay). The outcome is the same as delete-all plus insert.
--
-- Check and commit carry their own statement_timeout: a full load takes longer
-- than the 30 s of the authenticated role. PostgREST applies it per call.
--
-- Staged rows go on commit and cancel. What a closed tab left behind goes 24
-- hours later, at the next fn_import_begin of any company.
--
-- Errors: E_FORBIDDEN, E_IMPORT_BUSY (DETAIL: who), E_IMPORT_CLOSED,
-- E_IMPORT_INCOMPLETE, E_IMPORT_INVALID.
--
-- Unchanged: every existing table, policy and function. An old browser tab
-- still imports the old way. Needs v35. Independent of v39 to v44.
-- Apply before deploying the frontend that calls it. Applied 2026-12-02.
--
-- Run in Supabase SQL Editor. Idempotent. All or nothing.
--
-- Rollback (deploy the previous frontend first):
--   BEGIN;
--   DROP FUNCTION IF EXISTS public.fn_import_begin(TEXT, INT, INT);
--   DROP FUNCTION IF EXISTS public.fn_import_stage(UUID, TEXT, INT, JSONB);
--   DROP FUNCTION IF EXISTS public.fn_import_check(UUID);
--   DROP FUNCTION IF EXISTS public.fn_import_commit(UUID);
--   DROP FUNCTION IF EXISTS public.fn_import_cancel(UUID);
--   DROP FUNCTION IF EXISTS public.fn_import_problems(UUID, UUID, BOOLEAN);
--   DROP FUNCTION IF EXISTS public.fn_import_company();
--   DROP FUNCTION IF EXISTS public.fn_import_lock(UUID);
--   DROP TABLE IF EXISTS public.import_chunks;
--   DROP TABLE IF EXISTS public.import_sessions;
--   COMMIT;
-- ============================================================

BEGIN;

-- ── 1. Tables ────────────────────────────────────────────────────────────────
-- Reached through the functions only: RLS is on and there is no policy.

CREATE TABLE IF NOT EXISTS public.import_sessions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL DEFAULT public.get_my_company_id() REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode             TEXT NOT NULL CHECK (mode IN ('replace', 'append')),
  tx_rows          INT  NOT NULL CHECK (tx_rows >= 0),
  lot_rows         INT  NOT NULL CHECK (lot_rows >= 0),
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'committed', 'cancelled')),
  started_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at      TIMESTAMPTZ,
  result           JSONB
);
CREATE UNIQUE INDEX IF NOT EXISTS import_sessions_one_open
  ON public.import_sessions (company_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_import_sessions_user ON public.import_sessions (user_id);

CREATE TABLE IF NOT EXISTS public.import_chunks (
  session_id UUID NOT NULL REFERENCES public.import_sessions(id) ON DELETE CASCADE,
  sheet      TEXT NOT NULL CHECK (sheet IN ('inventory_transactions', 'inventory_lots')),
  seq        INT  NOT NULL CHECK (seq BETWEEN 0 AND 9999),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id() REFERENCES public.companies(id) ON DELETE CASCADE,
  rows       JSONB NOT NULL CHECK (jsonb_typeof(rows) = 'array'),
  PRIMARY KEY (session_id, sheet, seq)
);
CREATE INDEX IF NOT EXISTS idx_import_chunks_company ON public.import_chunks (company_id);

ALTER TABLE public.import_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_chunks   ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_sessions, public.import_chunks FROM PUBLIC, anon, authenticated;

-- ── 2. Internal helpers (no grant: called by the functions below) ────────────

-- Company of a caller who may import. Raises otherwise.
CREATE OR REPLACE FUNCTION public.fn_import_company()
RETURNS UUID
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID;
BEGIN
  IF current_user IN ('anon', 'authenticated') OR auth.uid() IS NULL
     OR NOT public.user_has_permission('action.import.execute') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  SELECT company_id INTO v_company
  FROM public.user_profiles WHERE id = auth.uid() AND is_active;
  IF v_company IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN v_company;
END $$;

-- The company's import lock, held to the end of the transaction. Never waits.
CREATE OR REPLACE FUNCTION public.fn_import_lock(p_company UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN pg_try_advisory_xact_lock(hashtextextended('smart_import:' || p_company::text, 0));
END $$;

-- Unpacks the staged rows into temporary tables imp_tx and imp_lots and lists
-- the bad ones. p_final adds the checks that only hold once the importer has
-- added missing warehouses and items. Values stay text here, so a bad one is
-- reported rather than raised.
CREATE OR REPLACE FUNCTION public.fn_import_problems(p_id UUID, p_company UUID, p_final BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_int  CONSTANT TEXT := '^-?\d+$';
  c_num  CONSTANT TEXT := '^-?\d+(\.\d+)?$';
  c_date CONSTANT TEXT := '^\d{4}-\d{2}-\d{2}$';
  v_tx    INT;
  v_lots  INT;
  v_s     public.import_sessions;
  v_out   JSONB;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  -- A caller's own temporary table of the same name must not be used.
  IF to_regclass('pg_temp.imp_tx')   IS NOT NULL THEN DROP TABLE pg_temp.imp_tx;   END IF;
  IF to_regclass('pg_temp.imp_lots') IS NOT NULL THEN DROP TABLE pg_temp.imp_lots; END IF;

  CREATE TEMP TABLE imp_tx ON COMMIT DROP AS
  SELECT r ->> '_row' AS row_no, r ->> 'trans_num' AS trans_num, r ->> 'doc_date' AS doc_date,
         r ->> 'trans_type' AS trans_type, r ->> 'warehouse' AS warehouse,
         r ->> 'doc_line_num' AS doc_line_num, r ->> 'item_code' AS item_code,
         r ->> 'in_qty' AS in_qty, r ->> 'out_qty' AS out_qty, r ->> 'amount' AS amount,
         r ->> 'direction' AS direction
  FROM public.import_chunks c, jsonb_array_elements(c.rows) r
  WHERE c.session_id = p_id AND c.sheet = 'inventory_transactions';

  CREATE TEMP TABLE imp_lots ON COMMIT DROP AS
  SELECT r ->> '_row' AS row_no, r ->> 'item_code' AS item_code, r ->> 'warehouse' AS warehouse,
         r ->> 'batch_num' AS batch_num, r ->> 'qty' AS qty, r ->> 'amount' AS amount,
         r ->> 'in_date' AS in_date, r ->> 'production_date' AS production_date,
         r ->> 'expire_date' AS expire_date, r ->> 'snapshot_date' AS snapshot_date
  FROM public.import_chunks c, jsonb_array_elements(c.rows) r
  WHERE c.session_id = p_id AND c.sheet = 'inventory_lots';

  ANALYZE pg_temp.imp_tx;
  ANALYZE pg_temp.imp_lots;

  -- Every batch must have arrived.
  SELECT * INTO v_s FROM public.import_sessions WHERE id = p_id;
  SELECT count(*) INTO v_tx   FROM pg_temp.imp_tx;
  SELECT count(*) INTO v_lots FROM pg_temp.imp_lots;
  IF v_tx IS DISTINCT FROM v_s.tx_rows OR v_lots IS DISTINCT FROM v_s.lot_rows THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_INCOMPLETE';
  END IF;

  -- One pass over each sheet: the rules a row breaks, as field/reason. A rule on
  -- a missing value is NULL, so "IS NOT TRUE" counts it as broken.
  WITH broken AS (
    SELECT 1 AS sh, t.row_no, to_jsonb(t) AS cell, unnest(t.rules) AS rule
    FROM (SELECT x.*, array_remove(ARRAY[
        CASE WHEN (x.trans_num ~ c_int AND pg_input_is_valid(x.trans_num, 'bigint')) IS NOT TRUE THEN 'trans_num/invalid' END,
        CASE WHEN (x.doc_date ~ c_date AND pg_input_is_valid(x.doc_date, 'date')) IS NOT TRUE THEN 'doc_date/invalid' END,
        CASE WHEN (x.trans_type ~ c_int AND pg_input_is_valid(x.trans_type, 'int')) IS NOT TRUE THEN 'trans_type/invalid'
             WHEN (x.trans_type IN (SELECT y.trans_type::text FROM public.transaction_types y)) IS NOT TRUE THEN 'trans_type/unknown' END,
        CASE WHEN (btrim(x.warehouse) <> '') IS NOT TRUE THEN 'warehouse/blank'
             WHEN p_final AND (x.warehouse IN (SELECT w.code FROM public.warehouses w WHERE w.company_id = p_company)) IS NOT TRUE THEN 'warehouse/unknown' END,
        CASE WHEN (x.doc_line_num ~ c_int AND pg_input_is_valid(x.doc_line_num, 'int')) IS NOT TRUE THEN 'doc_line_num/invalid' END,
        CASE WHEN (btrim(x.item_code) <> '') IS NOT TRUE THEN 'item_code/blank'
             WHEN p_final AND (x.item_code IN (SELECT i.item_code FROM public.items i WHERE i.company_id = p_company)) IS NOT TRUE THEN 'item_code/unknown' END,
        CASE WHEN (x.in_qty  ~ c_num AND pg_input_is_valid(x.in_qty,  'numeric(18,4)')) IS NOT TRUE THEN 'in_qty/invalid' END,
        CASE WHEN (x.out_qty ~ c_num AND pg_input_is_valid(x.out_qty, 'numeric(18,4)')) IS NOT TRUE THEN 'out_qty/invalid' END,
        CASE WHEN (x.amount  ~ c_num AND pg_input_is_valid(x.amount,  'numeric(18,2)')) IS NOT TRUE THEN 'amount/invalid' END,
        CASE WHEN (btrim(x.direction) <> '') IS NOT TRUE THEN 'direction/blank' END
      ], NULL) AS rules FROM pg_temp.imp_tx x) t
    WHERE t.rules <> '{}'
    UNION ALL
    SELECT 2, t.row_no, to_jsonb(t), unnest(t.rules)
    FROM (SELECT x.*, array_remove(ARRAY[
        CASE WHEN (btrim(x.item_code) <> '') IS NOT TRUE THEN 'item_code/blank'
             WHEN p_final AND (x.item_code IN (SELECT i.item_code FROM public.items i WHERE i.company_id = p_company)) IS NOT TRUE THEN 'item_code/unknown' END,
        CASE WHEN (btrim(x.warehouse) <> '') IS NOT TRUE THEN 'warehouse/blank'
             WHEN p_final AND (x.warehouse IN (SELECT w.code FROM public.warehouses w WHERE w.company_id = p_company)) IS NOT TRUE THEN 'warehouse/unknown' END,
        CASE WHEN (btrim(x.batch_num) <> '') IS NOT TRUE THEN 'batch_num/blank' END,
        CASE WHEN (x.qty    ~ c_num AND pg_input_is_valid(x.qty,    'numeric')) IS NOT TRUE THEN 'qty/invalid' END,
        CASE WHEN (x.amount ~ c_num AND pg_input_is_valid(x.amount, 'numeric')) IS NOT TRUE THEN 'amount/invalid' END,
        CASE WHEN x.in_date         IS NOT NULL AND NOT (x.in_date         ~ c_date AND pg_input_is_valid(x.in_date,         'date')) THEN 'in_date/invalid' END,
        CASE WHEN x.production_date IS NOT NULL AND NOT (x.production_date ~ c_date AND pg_input_is_valid(x.production_date, 'date')) THEN 'production_date/invalid' END,
        CASE WHEN x.expire_date     IS NOT NULL AND NOT (x.expire_date     ~ c_date AND pg_input_is_valid(x.expire_date,     'date')) THEN 'expire_date/invalid' END,
        CASE WHEN (x.snapshot_date ~ c_date AND pg_input_is_valid(x.snapshot_date, 'date')) IS NOT TRUE THEN 'snapshot_date/invalid' END
      ], NULL) AS rules FROM pg_temp.imp_lots x) t
    WHERE t.rules <> '{}'
    UNION ALL
    -- Every row of a repeated key but one.
    SELECT 1, d.row_no, to_jsonb(d), 'trans_num/duplicate'
    FROM (SELECT x.row_no, x.trans_num, row_number() OVER (PARTITION BY x.trans_num, x.item_code, x.doc_line_num) AS n
          FROM pg_temp.imp_tx x JOIN (
            SELECT trans_num, item_code, doc_line_num FROM pg_temp.imp_tx
            GROUP BY 1, 2, 3 HAVING count(*) > 1) k USING (trans_num, item_code, doc_line_num)) d
    WHERE d.n > 1
    UNION ALL
    SELECT 2, d.row_no, to_jsonb(d), 'batch_num/duplicate'
    FROM (SELECT x.row_no, x.batch_num, row_number() OVER (PARTITION BY x.item_code, x.warehouse, x.batch_num, x.snapshot_date) AS n
          FROM pg_temp.imp_lots x JOIN (
            SELECT item_code, warehouse, batch_num, snapshot_date FROM pg_temp.imp_lots
            GROUP BY 1, 2, 3, 4 HAVING count(*) > 1) k USING (item_code, warehouse, batch_num, snapshot_date)) d
    WHERE d.n > 1
  ), cells AS (
    SELECT sh, row_no, split_part(rule, '/', 1) AS field, cell ->> split_part(rule, '/', 1) AS value,
           CASE WHEN COALESCE(btrim(cell ->> split_part(rule, '/', 1)), '') = '' THEN 'blank'
                ELSE split_part(rule, '/', 2) END AS reason
    FROM broken
  ), problems AS (
    SELECT sh, row_no, field, left(value, 60) AS value, reason,
           CASE WHEN row_no ~ '^\d{1,9}$' THEN row_no::int END AS n
    FROM cells
  ), counts AS (
    SELECT COALESCE(sum(1), 0) AS total,
           COALESCE(sum(1) FILTER (WHERE sh = 1), 0) AS tx,
           COALESCE(sum(1) FILTER (WHERE sh = 2), 0) AS lots FROM problems
  ), first_rows AS (
    SELECT * FROM problems ORDER BY sh, n NULLS LAST, field, reason LIMIT 100
  )
  SELECT jsonb_build_object(
    'total', c.total, 'transactions', c.tx, 'lots', c.lots,
    'unknown_types', COALESCE((SELECT jsonb_agg(v ORDER BY v) FROM (
      SELECT DISTINCT value::int AS v FROM problems
      WHERE sh = 1 AND field = 'trans_type' AND reason = 'unknown' ORDER BY 1 LIMIT 20) u), '[]'),
    'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'sheet', CASE sh WHEN 1 THEN 'inventory_transactions' ELSE 'inventory_lots' END,
        'row', n, 'field', field, 'value', value, 'reason', reason) ORDER BY sh, n NULLS LAST, field, reason)
      FROM first_rows), '[]'))
  INTO v_out FROM counts c;
  RETURN v_out;
END $$;

-- ── 3. Called by the importer ────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_import_begin(p_mode TEXT, p_tx_rows INT, p_lot_rows INT)
RETURNS UUID
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_import_company();
  v_open    public.import_sessions;
  v_id      UUID;
BEGIN
  IF p_mode IS NULL OR p_mode NOT IN ('replace', 'append')
     OR p_tx_rows IS NULL OR p_lot_rows IS NULL OR p_tx_rows < 0 OR p_lot_rows < 0
     OR p_tx_rows + p_lot_rows = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_INVALID';
  END IF;
  IF NOT public.fn_import_lock(v_company) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_BUSY';
  END IF;

  SELECT * INTO v_open FROM public.import_sessions
  WHERE company_id = v_company AND status = 'open' FOR UPDATE;
  IF FOUND THEN
    IF v_open.user_id <> auth.uid() AND v_open.last_activity_at > now() - interval '10 minutes' THEN
      RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_BUSY',
        DETAIL = COALESCE((SELECT full_name FROM public.user_profiles WHERE id = v_open.user_id), '');
    END IF;
    UPDATE public.import_sessions SET status = 'cancelled', finished_at = now() WHERE id = v_open.id;
  END IF;

  -- What closed tabs left behind, in every company. A row somebody else holds
  -- is left for the next time.
  UPDATE public.import_sessions SET status = 'cancelled', finished_at = now()
  WHERE id IN (SELECT id FROM public.import_sessions
               WHERE status = 'open' AND last_activity_at < now() - interval '24 hours'
               FOR UPDATE SKIP LOCKED);
  DELETE FROM public.import_chunks c USING public.import_sessions s
  WHERE s.id = c.session_id AND s.status <> 'open'
    AND (s.company_id = v_company OR s.last_activity_at < now() - interval '24 hours');

  INSERT INTO public.import_sessions (company_id, user_id, mode, tx_rows, lot_rows)
  VALUES (v_company, auth.uid(), p_mode, p_tx_rows, p_lot_rows)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.fn_import_stage(p_id UUID, p_sheet TEXT, p_seq INT, p_rows JSONB)
RETURNS INT
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_import_company();
BEGIN
  IF p_sheet IS NULL OR p_sheet NOT IN ('inventory_transactions', 'inventory_lots')
     OR p_seq IS NULL OR p_seq NOT BETWEEN 0 AND 9999
     OR p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_INVALID';
  END IF;
  IF jsonb_array_length(p_rows) > 5000 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_INVALID';
  END IF;
  -- Takes the row lock: a batch cannot slip in while a commit runs.
  UPDATE public.import_sessions SET last_activity_at = now()
  WHERE id = p_id AND company_id = v_company AND user_id = auth.uid() AND status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_CLOSED';
  END IF;
  INSERT INTO public.import_chunks (session_id, sheet, seq, company_id, rows)
  VALUES (p_id, p_sheet, p_seq, v_company, p_rows)
  ON CONFLICT (session_id, sheet, seq) DO UPDATE SET rows = EXCLUDED.rows;
  RETURN jsonb_array_length(p_rows);
END $$;

CREATE OR REPLACE FUNCTION public.fn_import_check(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout = '300s'
SET work_mem = '64MB'
AS $$
DECLARE
  v_company UUID := public.fn_import_company();
BEGIN
  UPDATE public.import_sessions SET last_activity_at = now()
  WHERE id = p_id AND company_id = v_company AND user_id = auth.uid() AND status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_CLOSED';
  END IF;
  RETURN public.fn_import_problems(p_id, v_company, false);
END $$;

-- Returns {ok: true, ...counts} or {ok: false, problems}. Nothing is written in
-- the second case. Calling it again after a success returns the same result.
CREATE OR REPLACE FUNCTION public.fn_import_commit(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout = '300s'
SET work_mem = '64MB'
AS $$
DECLARE
  v_company  UUID := public.fn_import_company();
  v_s        public.import_sessions;
  v_problems JSONB;
  v_tx_del   BIGINT := 0;
  v_tx_put   BIGINT := 0;
  v_lot_del  BIGINT := 0;
  v_lot_put  BIGINT := 0;
  v_result   JSONB;
BEGIN
  IF NOT public.fn_import_lock(v_company) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_BUSY';
  END IF;
  SELECT * INTO v_s FROM public.import_sessions
  WHERE id = p_id AND company_id = v_company AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_CLOSED';
  END IF;
  IF v_s.status = 'committed' THEN
    RETURN v_s.result;
  END IF;
  IF v_s.status <> 'open' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_CLOSED';
  END IF;

  v_problems := public.fn_import_problems(p_id, v_company, true);
  IF (v_problems ->> 'total')::bigint > 0 THEN
    RETURN jsonb_build_object('ok', false, 'problems', v_problems);
  END IF;

  -- A file without transactions never clears them.
  IF v_s.tx_rows > 0 THEN
    ALTER TABLE pg_temp.imp_tx
      ALTER trans_num TYPE BIGINT USING trans_num::bigint,
      ALTER doc_date TYPE DATE USING doc_date::date,
      ALTER trans_type TYPE INT USING trans_type::int,
      ALTER doc_line_num TYPE INT USING doc_line_num::int,
      ALTER in_qty TYPE NUMERIC(18,4) USING in_qty::numeric(18,4),
      ALTER out_qty TYPE NUMERIC(18,4) USING out_qty::numeric(18,4),
      ALTER amount TYPE NUMERIC(18,2) USING amount::numeric(18,2);
    ANALYZE pg_temp.imp_tx;

    IF v_s.mode = 'replace' THEN
      DELETE FROM public.inventory_transactions t
      WHERE t.company_id = v_company
        AND NOT EXISTS (SELECT 1 FROM pg_temp.imp_tx s
                        WHERE s.trans_num = t.trans_num AND s.item_code = t.item_code
                          AND s.doc_line_num = t.doc_line_num);
      GET DIAGNOSTICS v_tx_del = ROW_COUNT;
    END IF;

    INSERT INTO public.inventory_transactions
      (company_id, trans_num, doc_date, trans_type, warehouse, doc_line_num, item_code,
       in_qty, out_qty, amount, direction)
    SELECT v_company, s.trans_num, s.doc_date, s.trans_type, s.warehouse, s.doc_line_num, s.item_code,
           s.in_qty, s.out_qty, s.amount, s.direction
    FROM pg_temp.imp_tx s
    LEFT JOIN public.inventory_transactions t
      ON t.company_id = v_company AND t.trans_num = s.trans_num
     AND t.item_code = s.item_code AND t.doc_line_num = s.doc_line_num
    WHERE t.id IS NULL
       OR (t.doc_date, t.trans_type, t.warehouse, t.in_qty, t.out_qty, t.amount, t.direction)
          IS DISTINCT FROM
          (s.doc_date, s.trans_type, s.warehouse, s.in_qty, s.out_qty, s.amount, s.direction)
    ON CONFLICT (company_id, trans_num, item_code, doc_line_num) DO UPDATE SET
      doc_date = EXCLUDED.doc_date, trans_type = EXCLUDED.trans_type, warehouse = EXCLUDED.warehouse,
      in_qty = EXCLUDED.in_qty, out_qty = EXCLUDED.out_qty, amount = EXCLUDED.amount,
      direction = EXCLUDED.direction;
    GET DIAGNOSTICS v_tx_put = ROW_COUNT;
  END IF;

  -- Lots always replace the snapshot dates the file carries, in either mode.
  IF v_s.lot_rows > 0 THEN
    ALTER TABLE pg_temp.imp_lots
      ALTER qty TYPE NUMERIC USING qty::numeric,
      ALTER amount TYPE NUMERIC USING amount::numeric,
      ALTER in_date TYPE DATE USING in_date::date,
      ALTER production_date TYPE DATE USING production_date::date,
      ALTER expire_date TYPE DATE USING expire_date::date,
      ALTER snapshot_date TYPE DATE USING snapshot_date::date;
    ANALYZE pg_temp.imp_lots;

    DELETE FROM public.inventory_lots l
    WHERE l.company_id = v_company
      AND l.snapshot_date IN (SELECT snapshot_date FROM pg_temp.imp_lots)
      AND NOT EXISTS (SELECT 1 FROM pg_temp.imp_lots s
                      WHERE s.item_code = l.item_code AND s.warehouse = l.warehouse
                        AND s.batch_num = l.batch_num AND s.snapshot_date = l.snapshot_date);
    GET DIAGNOSTICS v_lot_del = ROW_COUNT;

    INSERT INTO public.inventory_lots
      (company_id, item_code, warehouse, batch_num, qty, amount, in_date, production_date,
       expire_date, snapshot_date)
    SELECT v_company, s.item_code, s.warehouse, s.batch_num, s.qty, s.amount, s.in_date,
           s.production_date, s.expire_date, s.snapshot_date
    FROM pg_temp.imp_lots s
    LEFT JOIN public.inventory_lots l
      ON l.company_id = v_company AND l.item_code = s.item_code AND l.warehouse = s.warehouse
     AND l.batch_num = s.batch_num AND l.snapshot_date = s.snapshot_date
    WHERE l.id IS NULL
       OR (l.qty, l.amount, l.in_date, l.production_date, l.expire_date)
          IS DISTINCT FROM (s.qty, s.amount, s.in_date, s.production_date, s.expire_date)
    ON CONFLICT (company_id, item_code, warehouse, batch_num, snapshot_date) DO UPDATE SET
      qty = EXCLUDED.qty, amount = EXCLUDED.amount, in_date = EXCLUDED.in_date,
      production_date = EXCLUDED.production_date, expire_date = EXCLUDED.expire_date;
    GET DIAGNOSTICS v_lot_put = ROW_COUNT;
  END IF;

  v_result := jsonb_build_object('ok', true,
    'transactions', jsonb_build_object('rows', v_s.tx_rows,  'written', v_tx_put,  'deleted', v_tx_del),
    'lots',         jsonb_build_object('rows', v_s.lot_rows, 'written', v_lot_put, 'deleted', v_lot_del));
  DELETE FROM public.import_chunks WHERE session_id = p_id;
  UPDATE public.import_sessions
  SET status = 'committed', finished_at = now(), last_activity_at = now(), result = v_result
  WHERE id = p_id;
  RETURN v_result;
END $$;

CREATE OR REPLACE FUNCTION public.fn_import_cancel(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_import_company();
  v_s       public.import_sessions;
BEGIN
  -- Held: a commit (or a begin) of this company is running.
  IF NOT public.fn_import_lock(v_company) THEN
    RETURN jsonb_build_object('status', 'running');
  END IF;
  SELECT * INTO v_s FROM public.import_sessions
  WHERE id = p_id AND company_id = v_company AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_IMPORT_CLOSED';
  END IF;
  IF v_s.status = 'committed' THEN
    RETURN jsonb_build_object('status', 'committed', 'result', v_s.result);
  END IF;
  DELETE FROM public.import_chunks WHERE session_id = p_id;
  UPDATE public.import_sessions SET status = 'cancelled', finished_at = COALESCE(finished_at, now())
  WHERE id = p_id;
  RETURN jsonb_build_object('status', 'cancelled');
END $$;

-- ── 4. Grants ────────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.fn_import_company()                             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_import_lock(UUID)                            FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_import_problems(UUID, UUID, BOOLEAN)         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_import_begin(TEXT, INT, INT)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_import_stage(UUID, TEXT, INT, JSONB)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_import_check(UUID)                           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_import_commit(UUID)                          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_import_cancel(UUID)                          FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_import_begin(TEXT, INT, INT)         TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_import_stage(UUID, TEXT, INT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_import_check(UUID)                   TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_import_commit(UUID)                  TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_import_cancel(UUID)                  TO authenticated;

COMMIT;

NOTIFY pgrst, 'reload schema';
