-- ============================================================
-- NSL-IIP Migration v27: Fish MRP — Phase P2, Module 1.0
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P2), FR-1.1–1.5, BR-02, BR-13
--   D1 auction_lots, D2 pool_ledger + v_pool_balance,
--   fn_create_lot / fn_update_lot / fn_cancel_lot / fn_receive_lot,
--   fn_adjust_pool.
-- ============================================================
--
-- Depends on v12 (module platform), v13 (P1 foundation), v14 (grants).
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-28):
--
--   1. fn_adjust_pool(lot_id, qty_kg, reason) is ADDED. FR-1.4 says a lot that
--      is already in the pool "uses an ADJUST ledger entry by admin" instead of
--      being cancelled, but SRS 6.4 lists no RPC for it, and the client may not
--      write pool_ledger. Admin only; the lot's on-hand may not go below what
--      is held.
--   2. fn_receive_lot accepts a received weight above the auctioned weight
--      (scale variance). It only requires > 0. The UI warns when the two
--      differ by more than 10 %.
--
-- Multi-tenant (CLAUDE.md deviation 1): lot_no is unique per company, because
-- doc_sequences numbers each company separately.
--
-- v_pool_balance must be readable by `production`, which may read neither
-- auction_lots (cost) nor pool_ledger (SRS 3.1). Every view here is
-- security_invoker, so the view selects from fn_pool_balance_rows(), a
-- SECURITY DEFINER function that applies the role and company filter itself.
--
-- held_kg is 0 in this phase: allocations arrive in P4, which redefines
-- fn_pool_balance_rows() to subtract them (BR-02). fn_adjust_pool already reads
-- available_kg from the view, so it picks up held stock in P4 with no change.
--
-- pool_ledger has no trg_audit: fn_trg_audit() keys rows by a UUID id and the
-- ledger's id is BIGINT. The ledger is append-only and carries created_by and
-- created_at, so it is its own audit trail.
--
-- Additive only: no DDL on any pre-existing table, no changed function body.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. D1 auction_lots (SRS 6.2) ──────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS auction_lots (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL DEFAULT public.get_my_company_id()
                     REFERENCES companies(id) ON DELETE CASCADE,
  lot_no           TEXT NOT NULL,
  auction_date     DATE NOT NULL,
  species_id       UUID NOT NULL REFERENCES fish_species(id) ON DELETE RESTRICT,
  source_name      TEXT,
  auctioned_qty_kg NUMERIC(12,3) NOT NULL CHECK (auctioned_qty_kg > 0),
  unit_price       NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  other_cost       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (other_cost >= 0),
  total_cost       NUMERIC(14,2)
                     GENERATED ALWAYS AS (auctioned_qty_kg * unit_price + other_cost) STORED,
  received_qty_kg  NUMERIC(12,3) CHECK (received_qty_kg > 0),
  received_at      TIMESTAMPTZ,
  cost_per_kg      NUMERIC(12,4),           -- BR-13: total_cost / received_qty_kg
  status           lot_status NOT NULL DEFAULT 'AUCTIONED',
  note             TEXT,
  cancel_reason    TEXT,
  created_by       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, lot_no),
  -- An IN_POOL lot always has its receipt; an AUCTIONED one never does.
  CONSTRAINT auction_lots_receipt_ck CHECK (
    (status = 'IN_POOL'
       AND received_qty_kg IS NOT NULL AND received_at IS NOT NULL AND cost_per_kg IS NOT NULL)
    OR (status <> 'IN_POOL'
       AND received_qty_kg IS NULL AND received_at IS NULL AND cost_per_kg IS NULL)
  ),
  CONSTRAINT auction_lots_cancel_ck CHECK (
    status <> 'CANCELLED' OR NULLIF(btrim(cancel_reason), '') IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS auction_lots_status_date_idx
  ON auction_lots(company_id, status, auction_date);
CREATE INDEX IF NOT EXISTS auction_lots_species_idx ON auction_lots(species_id);
CREATE INDEX IF NOT EXISTS auction_lots_created_by_idx ON auction_lots(created_by);

-- ── 2. D2 pool_ledger (SRS 6.2, BR-02) ────────────────────────────────────────
-- Append-only. qty_kg is signed: + into the pool, - out of it.

CREATE TABLE IF NOT EXISTS pool_ledger (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES companies(id) ON DELETE CASCADE,
  lot_id     UUID NOT NULL REFERENCES auction_lots(id) ON DELETE RESTRICT,
  movement   pool_movement NOT NULL,
  qty_kg     NUMERIC(12,3) NOT NULL CHECK (qty_kg <> 0),
  ref_type   TEXT,
  ref_id     UUID,
  note       TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- RECEIVE adds, CONSUME removes, ADJUST goes either way.
  CONSTRAINT pool_ledger_sign_ck CHECK (
    (movement = 'RECEIVE' AND qty_kg > 0)
    OR (movement = 'CONSUME' AND qty_kg < 0)
    OR movement = 'ADJUST'
  )
);

CREATE INDEX IF NOT EXISTS pool_ledger_lot_idx        ON pool_ledger(lot_id);
CREATE INDEX IF NOT EXISTS pool_ledger_company_idx    ON pool_ledger(company_id);
CREATE INDEX IF NOT EXISTS pool_ledger_created_by_idx ON pool_ledger(created_by);

-- ── 3. Ledger triggers (SRS 6.5) ──────────────────────────────────────────────

-- trg_pool_ledger_immutable: no UPDATE, DELETE or TRUNCATE, ever.
CREATE OR REPLACE FUNCTION public.fn_trg_pool_ledger_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN',
    DETAIL = 'pool_ledger is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_pool_ledger_immutable ON pool_ledger;
CREATE TRIGGER trg_pool_ledger_immutable
  BEFORE UPDATE OR DELETE ON pool_ledger
  FOR EACH ROW EXECUTE FUNCTION fn_trg_pool_ledger_immutable();

DROP TRIGGER IF EXISTS trg_pool_ledger_immutable_truncate ON pool_ledger;
CREATE TRIGGER trg_pool_ledger_immutable_truncate
  BEFORE TRUNCATE ON pool_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION fn_trg_pool_ledger_immutable();

-- trg_pool_ledger_nonneg: a lot's on-hand may never go below zero.
-- Takes the lot row lock first, so two concurrent inserts for one lot are
-- checked one after the other. The RPCs already hold this lock; the trigger
-- re-takes it so the rule holds for any future writer too.
-- Also refuses a row whose company differs from its lot's.
CREATE OR REPLACE FUNCTION public.fn_trg_pool_ledger_nonneg()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_company UUID;
  v_on_hand NUMERIC;
BEGIN
  SELECT company_id INTO v_company
  FROM auction_lots WHERE id = NEW.lot_id
  FOR UPDATE;

  IF v_company IS DISTINCT FROM NEW.company_id THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE',
      DETAIL = 'pool_ledger.company_id must match its lot';
  END IF;

  SELECT COALESCE(SUM(qty_kg), 0) INTO v_on_hand
  FROM pool_ledger WHERE lot_id = NEW.lot_id;

  IF v_on_hand < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
  END IF;
  RETURN NULL;   -- AFTER trigger
END;
$$;

DROP TRIGGER IF EXISTS trg_pool_ledger_nonneg ON pool_ledger;
CREATE TRIGGER trg_pool_ledger_nonneg
  AFTER INSERT ON pool_ledger
  FOR EACH ROW EXECUTE FUNCTION fn_trg_pool_ledger_nonneg();

-- ── 4. updated_at + audit on auction_lots (BR-12) ─────────────────────────────

DROP TRIGGER IF EXISTS trg_set_updated_at ON auction_lots;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON auction_lots
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON auction_lots;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON auction_lots
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

-- ── 5. v_pool_balance (SRS 6.3, BR-02) ────────────────────────────────────────
-- Cost-free. Readable by purchase, ho_sales, production, executive, admin.

CREATE OR REPLACE FUNCTION public.fn_pool_balance_rows()
RETURNS TABLE (
  lot_id        UUID,
  company_id    UUID,
  lot_no        TEXT,
  species_id    UUID,
  species_code  TEXT,
  species       TEXT,
  auction_date  DATE,
  on_hand_kg    NUMERIC(12,3),
  held_kg       NUMERIC(12,3),
  available_kg  NUMERIC(12,3),
  received_at   TIMESTAMPTZ
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public
AS $$
  WITH me AS (
    SELECT public.app_current_role() AS role
  ),
  bal AS (
    SELECT pl.lot_id, SUM(pl.qty_kg) AS on_hand
    FROM pool_ledger pl
    GROUP BY pl.lot_id
  )
  SELECT
    l.id,
    l.company_id,
    l.lot_no,
    l.species_id,
    s.code,
    s.name_th,
    l.auction_date,
    COALESCE(b.on_hand, 0)::NUMERIC(12,3),
    0::NUMERIC(12,3),                       -- held_kg: allocations land in P4
    (COALESCE(b.on_hand, 0) - 0)::NUMERIC(12,3),
    l.received_at
  FROM auction_lots l
  JOIN fish_species s ON s.id = l.species_id
  LEFT JOIN bal b ON b.lot_id = l.id
  CROSS JOIN me
  WHERE l.status = 'IN_POOL'
    AND me.role IN ('purchase', 'ho_sales', 'production', 'executive', 'admin')
    AND public.app_in_scope(l.company_id);
$$;

-- CREATE OR REPLACE (not DROP + CREATE) so a re-run does not trip over
-- dependants; P4 changes only the function body, never the column list.
CREATE OR REPLACE VIEW v_pool_balance WITH (security_invoker = on) AS
  SELECT * FROM public.fn_pool_balance_rows();

-- ── 6. Internal guards ────────────────────────────────────────────────────────

-- Raises E_FORBIDDEN unless the caller holds one of the roles and a company.
-- Returns the caller's company id.
CREATE OR REPLACE FUNCTION public.fn_fish_require_role(p_roles app_role[])
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_role    app_role := public.app_current_role();
  v_company UUID     := public.get_my_company_id();
BEGIN
  -- Internal helper: only other SECURITY DEFINER functions may call it.
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF auth.uid() IS NULL OR v_role IS NULL OR v_company IS NULL
     OR NOT (v_role = ANY (p_roles)) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  RETURN v_company;
END;
$$;

-- ── 7. RPC FR-1.1 fn_create_lot ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_create_lot(
  p_auction_date     DATE,
  p_species_id       UUID,
  p_source_name      TEXT,
  p_auctioned_qty_kg NUMERIC,
  p_unit_price       NUMERIC,
  p_other_cost       NUMERIC DEFAULT 0,
  p_note             TEXT    DEFAULT NULL
)
RETURNS auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['purchase', 'admin']::app_role[]);
  v_row     auction_lots;
BEGIN
  IF p_auction_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'auction_date is required';
  END IF;
  IF p_auctioned_qty_kg IS NULL OR p_auctioned_qty_kg <= 0
     OR p_unit_price IS NULL OR p_unit_price < 0
     OR COALESCE(p_other_cost, 0) < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM fish_species
    WHERE id = p_species_id AND company_id = v_company AND is_active
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'species';
  END IF;

  INSERT INTO auction_lots (
    company_id, lot_no, auction_date, species_id, source_name,
    auctioned_qty_kg, unit_price, other_cost, note, created_by
  ) VALUES (
    v_company, public.fn_next_doc_no('LOT'), p_auction_date, p_species_id,
    NULLIF(btrim(p_source_name), ''),
    p_auctioned_qty_kg, p_unit_price, COALESCE(p_other_cost, 0),
    NULLIF(btrim(p_note), ''), auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ── 8. RPC FR-1.2 fn_update_lot ───────────────────────────────────────────────
-- AUCTIONED: purchase or admin. IN_POOL: admin only, and cost_per_kg is
-- recomputed from the new total_cost (BR-13). CANCELLED: never.

CREATE OR REPLACE FUNCTION public.fn_update_lot(
  p_lot_id           UUID,
  p_auction_date     DATE,
  p_species_id       UUID,
  p_source_name      TEXT,
  p_auctioned_qty_kg NUMERIC,
  p_unit_price       NUMERIC,
  p_other_cost       NUMERIC,
  p_note             TEXT
)
RETURNS auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID     := public.fn_fish_require_role(ARRAY['purchase', 'admin']::app_role[]);
  v_role    app_role := public.app_current_role();
  v_lot     auction_lots;
BEGIN
  SELECT * INTO v_lot FROM auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF v_lot.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF v_lot.status = 'IN_POOL' AND v_role <> 'admin' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  IF p_auction_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'auction_date is required';
  END IF;
  IF p_auctioned_qty_kg IS NULL OR p_auctioned_qty_kg <= 0
     OR p_unit_price IS NULL OR p_unit_price < 0
     OR COALESCE(p_other_cost, 0) < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  -- An inactive species may stay on a lot that already uses it.
  IF NOT EXISTS (
    SELECT 1 FROM fish_species
    WHERE id = p_species_id AND company_id = v_company
      AND (is_active OR id = v_lot.species_id)
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'species';
  END IF;

  UPDATE auction_lots SET
    auction_date     = p_auction_date,
    species_id       = p_species_id,
    source_name      = NULLIF(btrim(p_source_name), ''),
    auctioned_qty_kg = p_auctioned_qty_kg,
    unit_price       = p_unit_price,
    other_cost       = COALESCE(p_other_cost, 0),
    note             = NULLIF(btrim(p_note), '')
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  IF v_lot.status = 'IN_POOL' THEN
    UPDATE auction_lots
       SET cost_per_kg = round(total_cost / received_qty_kg, 4)
     WHERE id = p_lot_id
    RETURNING * INTO v_lot;
  END IF;

  RETURN v_lot;
END;
$$;

-- ── 9. RPC FR-1.4 fn_cancel_lot ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_cancel_lot(p_lot_id UUID, p_reason TEXT)
RETURNS auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     auction_lots;
BEGIN
  SELECT * INTO v_lot FROM auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF v_lot.status = 'CANCELLED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_lot.status <> 'AUCTIONED' THEN
    -- In the pool already: correct it with fn_adjust_pool instead.
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  UPDATE auction_lots
     SET status = 'CANCELLED', cancel_reason = btrim(p_reason)
   WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  RETURN v_lot;
END;
$$;

-- ── 10. RPC FR-1.3 fn_receive_lot ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_receive_lot(p_lot_id UUID, p_received_qty_kg NUMERIC)
RETURNS auction_lots
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     auction_lots;
BEGIN
  SELECT * INTO v_lot FROM auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF v_lot.status = 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF v_lot.status <> 'AUCTIONED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_received_qty_kg IS NULL OR p_received_qty_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;

  UPDATE auction_lots SET
    status          = 'IN_POOL',
    received_qty_kg = p_received_qty_kg,
    received_at     = NOW(),
    cost_per_kg     = round(total_cost / p_received_qty_kg, 4)
  WHERE id = p_lot_id
  RETURNING * INTO v_lot;

  INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg, ref_type, ref_id, created_by)
  VALUES (v_company, p_lot_id, 'RECEIVE', p_received_qty_kg, 'auction_lots', p_lot_id, auth.uid());

  RETURN v_lot;
END;
$$;

-- ── 11. RPC fn_adjust_pool (FR-1.4 ADJUST; added, see header) ─────────────────
-- Admin only. Signed qty. A decrease may not exceed available_kg, so stock that
-- is held for an allocation (P4) cannot be adjusted away.

CREATE OR REPLACE FUNCTION public.fn_adjust_pool(
  p_lot_id UUID,
  p_qty_kg NUMERIC,
  p_reason TEXT
)
RETURNS pool_ledger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company   UUID := public.fn_fish_require_role(ARRAY['admin']::app_role[]);
  v_lot       auction_lots;
  v_available NUMERIC;
  v_row       pool_ledger;
BEGIN
  SELECT * INTO v_lot FROM auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  IF v_lot.status <> 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF p_qty_kg IS NULL OR p_qty_kg = 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  IF p_qty_kg < 0 THEN
    SELECT available_kg INTO v_available FROM v_pool_balance WHERE lot_id = p_lot_id;
    IF COALESCE(v_available, 0) < -p_qty_kg THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INSUFFICIENT_STOCK';
    END IF;
  END IF;

  INSERT INTO pool_ledger (company_id, lot_id, movement, qty_kg, ref_type, ref_id, note, created_by)
  VALUES (v_company, p_lot_id, 'ADJUST', p_qty_kg, 'auction_lots', p_lot_id, btrim(p_reason), auth.uid())
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ── 12. Row Level Security (SRS 3.1, 6.7) ─────────────────────────────────────
-- SELECT only. No INSERT/UPDATE/DELETE policy for authenticated: every write
-- goes through the RPCs above.

ALTER TABLE auction_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE pool_ledger  ENABLE ROW LEVEL SECURITY;

-- D1 holds cost: purchase, ho_sales, executive, admin.
DROP POLICY IF EXISTS auction_lots_select ON auction_lots;
CREATE POLICY auction_lots_select ON auction_lots
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  );

-- D2: same four roles (production reads v_pool_balance instead).
DROP POLICY IF EXISTS pool_ledger_select ON pool_ledger;
CREATE POLICY pool_ledger_select ON pool_ledger
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  );

-- Belt and braces under RLS: the API roles hold no write privilege at all, and
-- anon cannot even read.
REVOKE ALL ON TABLE auction_lots FROM anon;
REVOKE ALL ON TABLE pool_ledger  FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE auction_lots FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE pool_ledger  FROM authenticated;
GRANT SELECT ON TABLE auction_lots TO authenticated;
GRANT SELECT ON TABLE pool_ledger  TO authenticated;

REVOKE ALL ON TABLE v_pool_balance FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE v_pool_balance FROM authenticated;
GRANT SELECT ON TABLE v_pool_balance TO authenticated;

-- ── 13. Function grants (CLAUDE.md "After every migration that adds a function")

-- Trigger functions: never callable over the API.
REVOKE ALL ON FUNCTION public.fn_trg_pool_ledger_immutable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_trg_pool_ledger_nonneg()    FROM PUBLIC, anon, authenticated;

-- Internal helper: no grant; callers run as the definer.
REVOKE ALL ON FUNCTION public.fn_fish_require_role(app_role[]) FROM PUBLIC, anon, authenticated;

-- Read path behind v_pool_balance: the view is security_invoker, so the caller
-- needs EXECUTE. The function filters role and company itself.
REVOKE ALL ON FUNCTION public.fn_pool_balance_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pool_balance_rows() TO authenticated;

-- Client RPCs.
REVOKE ALL ON FUNCTION public.fn_create_lot(DATE, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT)          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_update_lot(UUID, DATE, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT)    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_cancel_lot(UUID, TEXT)                                                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_receive_lot(UUID, NUMERIC)                                             FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_adjust_pool(UUID, NUMERIC, TEXT)                                       FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_create_lot(DATE, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT)       TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_update_lot(UUID, DATE, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_cancel_lot(UUID, TEXT)                                              TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_receive_lot(UUID, NUMERIC)                                          TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_adjust_pool(UUID, NUMERIC, TEXT)                                    TO authenticated;

-- ============================================================
-- Done. v27 (P2, Module 1.0) adds:
--   ✓ auction_lots (D1) with generated total_cost and receipt/cancel checks
--   ✓ pool_ledger (D2), append-only, non-negative per lot
--   ✓ v_pool_balance (cost-free; held_kg = 0 until P4)
--   ✓ fn_create_lot / fn_update_lot / fn_cancel_lot / fn_receive_lot
--   ✓ fn_adjust_pool (admin ADJUST, added per FR-1.4)
--   ✓ SELECT-only RLS; no API write privilege on either table
-- ============================================================
