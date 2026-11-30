-- ============================================================
-- NSL-IIP Migration v28: Fish MRP — Phase P3, Module 2.0
-- SRS: docs/SRS_Fish_MRP.md section 9.2 (P3), FR-2.1–2.6, BR-14, A-16, A-17
--   D3 price_rules, price_requests, v_lot_current_price, v_sellable_lots,
--   fn_request_price / fn_decide_price / fn_set_lot_price,
--   cost-free Realtime Broadcast for price changes (FR-2.4).
-- ============================================================
--
-- Depends on v12, v13, v14, v27.
--
-- Decisions taken for this phase (agreed with the project owner 2026-11-28):
--
--   1. Rule choice (A-16). When several active rules match a lot, the most
--      specific wins: a rule for the lot's species beats an all-species rule;
--      then the latest valid_from; then the most recently created. Validity is
--      checked against today in Asia/Bangkok. The chosen rule_id is stored.
--   2. Sales sees approved prices on a new read-only page, /fish/sellable,
--      backed by v_sellable_lots. The SRS lists no P3 route for sales.
--   3. FR-2.4 "Realtime". postgres_changes follows table RLS, and sales may not
--      read price_requests (cost snapshot), so it would never fire for sales.
--      Instead a trigger sends a private Broadcast on topic
--      'fish:prices:<company_id>' whose payload is the lot id only — no price,
--      no cost. The client refetches v_sellable_lots on it, and polls every
--      60 s in case the socket drops. One SELECT policy is added on
--      realtime.messages for that topic; there is no INSERT policy, so only the
--      database can send on it.
--   4. purchase reads price_rules (not writes), and reads every price_request
--      of its company, DIRECT ones included (FR-2.5 read over SRS 3.1's
--      "R (own)"; purchase already sees cost in D1).
--
-- Schema addition to SRS 6.2: price_requests.decision_note. fn_set_lot_price
-- and fn_decide_price both take a reason, but 6.2 only has reject_reason.
-- decision_note holds the reason for a DIRECT price or an approval;
-- reject_reason keeps its SRS meaning.
--
-- v_sellable_lots computes the balance from pool_ledger itself rather than
-- through fn_pool_balance_rows(), which filters to the pool roles and so
-- excludes sales. P4 must subtract held stock in both functions.
--
-- Notification text (SRS 5.8) is written here in Thai: it is stored as data in
-- notifications.title/body, not rendered from th.ts.
--
-- Additive only. The realtime.messages policy is new on a Supabase-managed
-- table that had none; nothing else outside the Fish MRP tables is touched.
--
-- Run in Supabase SQL Editor. Idempotent.
-- ============================================================

-- ── 1. D3 price_rules (SRS 6.2, FR-2.2) ───────────────────────────────────────
-- A master table: ho_sales, executive and admin write it directly (SRS 6.7).

CREATE TABLE IF NOT EXISTS price_rules (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES companies(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (btrim(name) <> ''),
  species_id UUID REFERENCES fish_species(id) ON DELETE RESTRICT,   -- NULL = every species
  method     price_method NOT NULL,
  -- Both methods "add on top" (markup / margin), so a negative value is not a rule.
  value      NUMERIC(12,4) NOT NULL CHECK (value >= 0),
  is_active  BOOLEAN NOT NULL DEFAULT true,
  valid_from DATE NOT NULL,
  valid_to   DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT price_rules_dates_ck CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE INDEX IF NOT EXISTS price_rules_company_idx ON price_rules(company_id, is_active);
CREATE INDEX IF NOT EXISTS price_rules_species_idx ON price_rules(species_id);

-- ── 2. D3 price_requests (SRS 6.2, FR-2.1, 2.3, 2.6, BR-14) ───────────────────

CREATE TABLE IF NOT EXISTS price_requests (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             UUID NOT NULL DEFAULT public.get_my_company_id()
                           REFERENCES companies(id) ON DELETE CASCADE,
  lot_id                 UUID NOT NULL REFERENCES auction_lots(id) ON DELETE RESTRICT,
  requested_by           UUID REFERENCES auth.users(id) ON DELETE SET NULL,  -- NULL when DIRECT
  source                 TEXT NOT NULL DEFAULT 'REQUEST' CHECK (source IN ('REQUEST', 'DIRECT')),
  cost_per_kg_snapshot   NUMERIC(12,4) NOT NULL,
  rule_id                UUID REFERENCES price_rules(id) ON DELETE SET NULL,
  suggested_price_per_kg NUMERIC(12,2) CHECK (suggested_price_per_kg >= 0),
  status                 price_req_status NOT NULL DEFAULT 'PENDING',
  approved_price_per_kg  NUMERIC(12,2) CHECK (approved_price_per_kg >= 0),
  decided_by             UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at             TIMESTAMPTZ,
  reject_reason          TEXT,
  decision_note          TEXT,                 -- see header: schema addition
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- A DIRECT price is never pending and never has a requester.
  CONSTRAINT price_requests_direct_ck CHECK (
    source = 'REQUEST' OR (status <> 'PENDING' AND requested_by IS NULL)
  ),
  -- An approved price has its price and its decider.
  CONSTRAINT price_requests_approved_ck CHECK (
    status <> 'APPROVED'
    OR (approved_price_per_kg IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT price_requests_rejected_ck CHECK (
    status <> 'REJECTED' OR NULLIF(btrim(reject_reason), '') IS NOT NULL
  )
);

-- BR-14: one open request per lot, and one current price per lot.
CREATE UNIQUE INDEX IF NOT EXISTS price_requests_one_pending
  ON price_requests(lot_id) WHERE status = 'PENDING';
CREATE UNIQUE INDEX IF NOT EXISTS price_requests_one_approved
  ON price_requests(lot_id) WHERE status = 'APPROVED';

CREATE INDEX IF NOT EXISTS price_requests_company_status_idx ON price_requests(company_id, status);
CREATE INDEX IF NOT EXISTS price_requests_lot_idx            ON price_requests(lot_id);
CREATE INDEX IF NOT EXISTS price_requests_rule_idx           ON price_requests(rule_id);
CREATE INDEX IF NOT EXISTS price_requests_requested_by_idx   ON price_requests(requested_by);
CREATE INDEX IF NOT EXISTS price_requests_decided_by_idx     ON price_requests(decided_by);

-- ── 3. updated_at + audit (BR-12) ─────────────────────────────────────────────

DROP TRIGGER IF EXISTS trg_set_updated_at ON price_rules;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON price_rules
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_set_updated_at ON price_requests;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON price_requests
  FOR EACH ROW EXECUTE FUNCTION trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON price_rules;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON price_rules
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

DROP TRIGGER IF EXISTS trg_audit ON price_requests;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON price_requests
  FOR EACH ROW EXECUTE FUNCTION fn_trg_audit();

-- ── 4. Cost-free price broadcast (FR-2.4, decision 3) ─────────────────────────
-- Fires when a lot gains or loses its APPROVED price. A failure to broadcast
-- must never undo a price decision, so it is downgraded to a warning.

CREATE OR REPLACE FUNCTION public.fn_trg_price_broadcast()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NEW.status = 'APPROVED')
     OR (TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status
         AND (NEW.status = 'APPROVED' OR OLD.status = 'APPROVED')) THEN
    BEGIN
      PERFORM realtime.send(
        jsonb_build_object('lot_id', NEW.lot_id),
        'price_changed',
        'fish:prices:' || NEW.company_id::TEXT,
        true
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'fish price broadcast failed: %', SQLERRM;
    END;
  END IF;
  RETURN NULL;   -- AFTER trigger
END;
$$;

DROP TRIGGER IF EXISTS trg_price_broadcast ON price_requests;
CREATE TRIGGER trg_price_broadcast AFTER INSERT OR UPDATE OF status ON price_requests
  FOR EACH ROW EXECUTE FUNCTION fn_trg_price_broadcast();

-- Who may receive it: every role that may read v_sellable_lots, own company only.
DROP POLICY IF EXISTS fish_prices_broadcast_read ON realtime.messages;
CREATE POLICY fish_prices_broadcast_read ON realtime.messages
  FOR SELECT TO authenticated
  USING (
    realtime.messages.extension = 'broadcast'
    AND (SELECT realtime.topic()) = 'fish:prices:' || (SELECT public.get_my_company_id())::TEXT
    AND (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'sales', 'executive', 'admin')
  );

-- ── 5. Views (SRS 6.3) ────────────────────────────────────────────────────────

-- v_lot_current_price: latest APPROVED price per lot. Internal; carries no cost,
-- but reads price_requests under the caller's RLS, so only the D3 roles see it.
CREATE OR REPLACE VIEW v_lot_current_price WITH (security_invoker = on) AS
  SELECT pr.lot_id,
         pr.company_id,
         pr.id                    AS request_id,
         pr.approved_price_per_kg AS price_per_kg,
         pr.source,
         pr.decided_by,
         pr.decided_at
  FROM price_requests pr
  WHERE pr.status = 'APPROVED';

-- v_sellable_lots: lots in the pool with an approved price and stock left.
-- No cost. Readable by purchase, ho_sales, sales, executive, admin (SRS 3.1).
CREATE OR REPLACE FUNCTION public.fn_sellable_lots_rows()
RETURNS TABLE (
  lot_id                UUID,
  company_id            UUID,
  lot_no                TEXT,
  species_id            UUID,
  species_code          TEXT,
  species               TEXT,
  available_kg          NUMERIC(12,3),
  approved_price_per_kg NUMERIC(12,2),
  price_approved_at     TIMESTAMPTZ,
  received_at           TIMESTAMPTZ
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
    (COALESCE(b.on_hand, 0) - 0)::NUMERIC(12,3),   -- minus held_kg from P4
    pr.approved_price_per_kg,
    pr.decided_at,
    l.received_at
  FROM auction_lots l
  JOIN fish_species s    ON s.id = l.species_id
  JOIN price_requests pr ON pr.lot_id = l.id AND pr.status = 'APPROVED'
  LEFT JOIN bal b        ON b.lot_id = l.id
  CROSS JOIN me
  WHERE l.status = 'IN_POOL'
    AND COALESCE(b.on_hand, 0) - 0 > 0
    AND me.role IN ('purchase', 'ho_sales', 'sales', 'executive', 'admin')
    AND public.app_in_scope(l.company_id);
$$;

CREATE OR REPLACE VIEW v_sellable_lots WITH (security_invoker = on) AS
  SELECT * FROM public.fn_sellable_lots_rows();

-- ── 6. Suggested price (FR-2.1, FR-2.2, decision 1) ───────────────────────────
-- Internal. Returns the chosen rule and its suggestion for one lot, or NULLs.

CREATE OR REPLACE FUNCTION public.fn_price_suggestion(
  p_company_id  UUID,
  p_species_id  UUID,
  p_cost_per_kg NUMERIC,
  OUT rule_id   UUID,
  OUT suggested NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE;
  v_rule  price_rules;
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  SELECT * INTO v_rule
  FROM price_rules r
  WHERE r.company_id = p_company_id
    AND r.is_active
    AND (r.species_id = p_species_id OR r.species_id IS NULL)
    AND r.valid_from <= v_today
    AND (r.valid_to IS NULL OR r.valid_to >= v_today)
  ORDER BY (r.species_id IS NOT NULL) DESC, r.valid_from DESC, r.created_at DESC, r.id
  LIMIT 1;

  IF NOT FOUND OR p_cost_per_kg IS NULL THEN
    rule_id := NULL; suggested := NULL;
    RETURN;
  END IF;

  rule_id   := v_rule.id;
  suggested := round(
    CASE v_rule.method
      WHEN 'markup_pct'    THEN p_cost_per_kg * (1 + v_rule.value / 100)
      WHEN 'margin_per_kg' THEN p_cost_per_kg + v_rule.value
    END, 2);
END;
$$;

-- ── 7. RPC FR-2.1 fn_request_price ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_request_price(p_lot_id UUID)
RETURNS price_requests
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['purchase', 'admin']::app_role[]);
  v_lot     auction_lots;
  v_sugg    RECORD;
  v_row     price_requests;
BEGIN
  -- Lock the lot so two requests for it are decided one after the other.
  SELECT * INTO v_lot FROM auction_lots
  WHERE id = p_lot_id AND company_id = v_company
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_lot.status <> 'IN_POOL' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;
  IF EXISTS (SELECT 1 FROM price_requests WHERE lot_id = p_lot_id AND status = 'PENDING') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_DUPLICATE_OPEN_REQUEST';
  END IF;

  SELECT * INTO v_sugg FROM public.fn_price_suggestion(v_company, v_lot.species_id, v_lot.cost_per_kg);

  INSERT INTO price_requests (
    company_id, lot_id, requested_by, source, cost_per_kg_snapshot,
    rule_id, suggested_price_per_kg
  ) VALUES (
    v_company, p_lot_id, auth.uid(), 'REQUEST', v_lot.cost_per_kg,
    v_sugg.rule_id, v_sugg.suggested
  )
  RETURNING * INTO v_row;

  PERFORM public.fn_notify_roles(
    v_company, ARRAY['ho_sales', 'executive'],
    'มีคำขอราคาใหม่',
    'ล็อต ' || v_lot.lot_no || ' รออนุมัติราคาขาย',
    '/fish/pricing'
  );

  RETURN v_row;
EXCEPTION
  -- The partial unique index is the last word if two requests still race.
  WHEN unique_violation THEN
    RAISE EXCEPTION USING MESSAGE = 'E_DUPLICATE_OPEN_REQUEST';
END;
$$;

-- ── 8. RPC FR-2.3 fn_decide_price ─────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_decide_price(
  p_request_id   UUID,
  p_approve      BOOLEAN,
  p_price_per_kg NUMERIC,
  p_reason       TEXT
)
RETURNS price_requests
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['ho_sales', 'executive', 'admin']::app_role[]);
  v_lot_id  UUID;
  v_lot     auction_lots;
  v_req     price_requests;
BEGIN
  SELECT lot_id INTO v_lot_id FROM price_requests
  WHERE id = p_request_id AND company_id = v_company;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;

  -- Same lock order as fn_request_price and fn_set_lot_price: lot, then request.
  SELECT * INTO v_lot FROM auction_lots WHERE id = v_lot_id FOR UPDATE;
  SELECT * INTO v_req FROM price_requests WHERE id = p_request_id FOR UPDATE;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF p_approve IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  IF p_approve THEN
    IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
    END IF;

    UPDATE price_requests SET status = 'SUPERSEDED'
     WHERE lot_id = v_lot_id AND status = 'APPROVED';

    UPDATE price_requests SET
      status                = 'APPROVED',
      approved_price_per_kg = p_price_per_kg,
      decided_by            = auth.uid(),
      decided_at            = NOW(),
      decision_note         = NULLIF(btrim(p_reason), '')
    WHERE id = p_request_id
    RETURNING * INTO v_req;
  ELSE
    IF NULLIF(btrim(p_reason), '') IS NULL THEN
      RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
    END IF;

    UPDATE price_requests SET
      status        = 'REJECTED',
      reject_reason = btrim(p_reason),
      decided_by    = auth.uid(),
      decided_at    = NOW()
    WHERE id = p_request_id
    RETURNING * INTO v_req;
  END IF;

  IF v_req.requested_by IS NOT NULL THEN
    PERFORM public.fn_notify_user(
      v_req.requested_by,
      CASE WHEN p_approve THEN 'ราคาได้รับการอนุมัติ' ELSE 'คำขอราคาถูกปฏิเสธ' END,
      'ล็อต ' || v_lot.lot_no
        || CASE WHEN p_approve
                THEN ' ราคา ' || to_char(p_price_per_kg, 'FM999,999,990.00') || ' บาท/กก.'
                ELSE ' เหตุผล: ' || btrim(p_reason) END,
      '/fish/pricing'
    );
  END IF;

  RETURN v_req;
END;
$$;

-- ── 9. RPC FR-2.6 fn_set_lot_price ────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_set_lot_price(
  p_lot_id       UUID,
  p_price_per_kg NUMERIC,
  p_reason       TEXT
)
RETURNS price_requests
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['executive', 'admin']::app_role[]);
  v_lot     auction_lots;
  v_row     price_requests;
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
  IF p_price_per_kg IS NULL OR p_price_per_kg < 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;

  -- BR-14: the open request and the current price both give way.
  UPDATE price_requests SET status = 'SUPERSEDED'
   WHERE lot_id = p_lot_id AND status IN ('PENDING', 'APPROVED');

  INSERT INTO price_requests (
    company_id, lot_id, requested_by, source, cost_per_kg_snapshot,
    status, approved_price_per_kg, decided_by, decided_at, decision_note
  ) VALUES (
    v_company, p_lot_id, NULL, 'DIRECT', v_lot.cost_per_kg,
    'APPROVED', p_price_per_kg, auth.uid(), NOW(), btrim(p_reason)
  )
  RETURNING * INTO v_row;

  PERFORM public.fn_notify_roles(
    v_company, ARRAY['purchase', 'ho_sales'],
    'ผู้บริหารกำหนดราคาขาย',
    'ล็อต ' || v_lot.lot_no || ' ราคา ' || to_char(p_price_per_kg, 'FM999,999,990.00') || ' บาท/กก.',
    '/fish/pricing'
  );

  RETURN v_row;
END;
$$;

-- ── 10. Row Level Security (SRS 3.1, 6.7) ─────────────────────────────────────

ALTER TABLE price_rules    ENABLE ROW LEVEL SECURITY;
ALTER TABLE price_requests ENABLE ROW LEVEL SECURITY;

-- price_rules: purchase reads (decision 4); ho_sales, executive, admin write.
DROP POLICY IF EXISTS price_rules_select ON price_rules;
CREATE POLICY price_rules_select ON price_rules
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  );

DROP POLICY IF EXISTS price_rules_write ON price_rules;
CREATE POLICY price_rules_write ON price_rules
  FOR ALL TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  )
  WITH CHECK (
    (SELECT public.app_current_role()) IN ('ho_sales', 'executive', 'admin')
    AND company_id = (SELECT public.get_my_company_id())
    AND (species_id IS NULL OR EXISTS (
          SELECT 1 FROM fish_species s
          WHERE s.id = price_rules.species_id AND s.company_id = price_rules.company_id))
  );

-- price_requests: the four cost roles read every row of their company
-- (decision 4). No write policy: RPC only.
DROP POLICY IF EXISTS price_requests_select ON price_requests;
CREATE POLICY price_requests_select ON price_requests
  FOR SELECT TO authenticated
  USING (
    (SELECT public.app_current_role()) IN ('purchase', 'ho_sales', 'executive', 'admin')
    AND public.app_in_scope(company_id)
  );

REVOKE ALL ON TABLE price_rules    FROM anon;
REVOKE ALL ON TABLE price_requests FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE price_rules FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE price_rules TO authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE price_requests FROM authenticated;
GRANT SELECT ON TABLE price_requests TO authenticated;

REVOKE ALL ON TABLE v_lot_current_price FROM anon;
REVOKE ALL ON TABLE v_sellable_lots     FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE v_lot_current_price FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE v_sellable_lots     FROM authenticated;
GRANT SELECT ON TABLE v_lot_current_price TO authenticated;
GRANT SELECT ON TABLE v_sellable_lots     TO authenticated;

-- ── 11. Function grants (CLAUDE.md "After every migration that adds a function")

REVOKE ALL ON FUNCTION public.fn_trg_price_broadcast()                   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_price_suggestion(UUID, UUID, NUMERIC)   FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fn_sellable_lots_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sellable_lots_rows() TO authenticated;

REVOKE ALL ON FUNCTION public.fn_request_price(UUID)                          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_decide_price(UUID, BOOLEAN, NUMERIC, TEXT)   FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_set_lot_price(UUID, NUMERIC, TEXT)           FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_request_price(UUID)                        TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_decide_price(UUID, BOOLEAN, NUMERIC, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_set_lot_price(UUID, NUMERIC, TEXT)         TO authenticated;

-- ============================================================
-- Done. v28 (P3, Module 2.0) adds:
--   ✓ price_rules (master, direct write by ho_sales/executive/admin)
--   ✓ price_requests with one PENDING and one APPROVED per lot (BR-14)
--   ✓ v_lot_current_price (invoker) and v_sellable_lots (cost-free)
--   ✓ fn_request_price / fn_decide_price / fn_set_lot_price + notifications
--   ✓ private Broadcast 'fish:prices:<company>' carrying lot ids only
-- ============================================================
