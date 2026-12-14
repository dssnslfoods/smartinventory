-- ============================================================================
-- v68 — SmartFishFlow v2, phase R12: an invoice per delivery, priced on the
-- weighed fish
--
-- Source of truth: docs/SRS_Fish_MRP_v2.md, FR2-6.7 and appendix B #23. The
-- owner (2026-12-14): logistics issues an invoice (ใบแจ้งหนี้) at the
-- delivery step, priced from the real weight of the fish, and chose:
--   * one invoice per delivery (one schedule: one date × one customer site)
--   * its own running number, kept in the system (INV-YYYYMMDD-NNN through
--     the v13 fn_next_doc_no, like DL / BKG)
--   * VAT 7 % added on top of the price per kg
--   * logistics, sales (their own orders) and admin may issue
--
-- 1. fish_invoices — a snapshot of what was billed: pieces and kg weighed for
--    the delivery's production order, the line's price per kg, subtotal =
--    round(kg × price, 2) (BR2-09), VAT and total, plus the customer, site,
--    address and item text as they were. ISSUED or VOID; one ISSUED invoice
--    per delivery. Readable exactly when its delivery is (v62 policy).
-- 2. fn2_issue_invoice(delivery_id) — logistics / sales (own SO) / admin;
--    refused for a FAILED delivery, a production order with no weighed piece,
--    or a delivery that already has an ISSUED invoice.
-- 3. fn2_void_invoice(invoice_id, reason) — admin only, reason required; the
--    delivery can then be invoiced again.
-- 4. A weighed piece of an invoiced delivery cannot be changed or removed
--    (fn2_update_weight, v66, lets admin correct a weight after the close):
--    void the invoice first, so a printed invoice always matches the weights.
--
-- Additive: one new table, two RPCs, one trigger. Nothing existing changes.
-- Idempotent.
-- ============================================================================

BEGIN;

-- ── 1. fish_invoices ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_invoices (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID NOT NULL DEFAULT public.get_my_company_id()
                  REFERENCES public.companies(id) ON DELETE CASCADE,
  invoice_no    TEXT NOT NULL,
  delivery_id   UUID NOT NULL REFERENCES public.fish_deliveries(id) ON DELETE RESTRICT,
  so_id         UUID NOT NULL REFERENCES public.sales_orders(id) ON DELETE RESTRICT,
  issue_date    DATE NOT NULL,
  customer_name TEXT NOT NULL,
  sap_code      TEXT,
  site_name     TEXT,
  bill_address  TEXT,
  item_text     TEXT NOT NULL,
  spec_text     TEXT,
  pcs           INTEGER NOT NULL CHECK (pcs > 0),
  weight_kg     NUMERIC(12,3) NOT NULL CHECK (weight_kg > 0),
  price_per_kg  NUMERIC(12,2) NOT NULL CHECK (price_per_kg >= 0),
  subtotal      NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
  vat_rate      NUMERIC(5,2)  NOT NULL CHECK (vat_rate >= 0),
  vat_amount    NUMERIC(14,2) NOT NULL CHECK (vat_amount >= 0),
  total         NUMERIC(14,2) NOT NULL CHECK (total >= 0),
  status        TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'VOID')),
  void_reason   TEXT,
  voided_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  voided_at     TIMESTAMPTZ,
  created_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, invoice_no),
  CONSTRAINT fish_invoices_void_ck CHECK (
    status <> 'VOID' OR (voided_at IS NOT NULL AND NULLIF(btrim(void_reason), '') IS NOT NULL)),
  CONSTRAINT fish_invoices_total_ck CHECK (total = subtotal + vat_amount)
);

CREATE UNIQUE INDEX IF NOT EXISTS fish_invoices_one_live_idx
  ON public.fish_invoices(delivery_id) WHERE status = 'ISSUED';
CREATE INDEX IF NOT EXISTS fish_invoices_company_idx ON public.fish_invoices(company_id);
CREATE INDEX IF NOT EXISTS fish_invoices_so_idx      ON public.fish_invoices(so_id);

ALTER TABLE public.fish_invoices ENABLE ROW LEVEL SECURITY;

-- An invoice is visible exactly when its delivery is: logistics, ho_sales,
-- executive and admin see every delivery of the company, sales their own
-- orders' (v62). It carries the selling price only, never a cost.
DROP POLICY IF EXISTS fish_invoices_select ON public.fish_invoices;
CREATE POLICY fish_invoices_select ON public.fish_invoices
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT public.app_visible_companies())
    AND delivery_id IN (SELECT d.id FROM public.fish_deliveries d)
  );

REVOKE ALL ON TABLE public.fish_invoices FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.fish_invoices FROM authenticated;
GRANT SELECT ON TABLE public.fish_invoices TO authenticated;

-- ── 2. fn2_issue_invoice ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_issue_invoice(p_delivery_id UUID)
RETURNS public.fish_invoices
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['logistics', 'sales', 'admin']::app_role[]);
  v_d       public.fish_deliveries;
  v_sales   UUID;
  v_pcs     INTEGER;
  v_kg      NUMERIC(12,3);
  v_price   NUMERIC(12,2);
  v_sub     NUMERIC(14,2);
  v_vat     NUMERIC(14,2);
  v_inv     public.fish_invoices;
  v_vat_rate CONSTANT NUMERIC(5,2) := 7.00;
BEGIN
  SELECT * INTO v_d FROM public.fish_deliveries
   WHERE id = p_delivery_id AND company_id = v_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  SELECT so.sales_user_id INTO v_sales FROM public.sales_orders so WHERE so.id = v_d.so_id;
  IF public.app_current_role() = 'sales' AND v_sales IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  IF v_d.status = 'FAILED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'delivery failed';
  END IF;

  -- Lock the weights so none changes between the sum and the insert. The lock
  -- also serialises two issues for the same production order, so the check
  -- below sees an invoice the other one just committed.
  PERFORM 1 FROM public.fish_piece_weights w WHERE w.po_id = v_d.po_id FOR UPDATE;

  -- One live invoice per production order, not only per delivery: a failed
  -- delivery keeps its invoice, and the replacement delivery for the same
  -- order (fn2_plan_delivery allows one) bills the same weighed fish. Void
  -- the first invoice before issuing on the replacement.
  IF EXISTS (SELECT 1 FROM public.fish_invoices i
               JOIN public.fish_deliveries d ON d.id = i.delivery_id
              WHERE d.po_id = v_d.po_id AND i.status = 'ISSUED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED',
      DETAIL = 'this production order is already invoiced: void that invoice first';
  END IF;
  SELECT count(*)::INTEGER, COALESCE(SUM(w.weight_kg), 0)
    INTO v_pcs, v_kg
    FROM public.fish_piece_weights w WHERE w.po_id = v_d.po_id;
  IF v_pcs = 0 OR v_kg <= 0 THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'nothing weighed';
  END IF;

  SELECT sl.price_per_kg INTO v_price
    FROM public.fish_production_orders po
    JOIN public.fish_so_lines sl ON sl.id = po.so_line_id
   WHERE po.id = v_d.po_id;
  IF v_price IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'line has no price';
  END IF;
  v_sub := round(v_kg * v_price, 2);
  v_vat := round(v_sub * v_vat_rate / 100, 2);

  INSERT INTO public.fish_invoices (
    company_id, invoice_no, delivery_id, so_id, issue_date,
    customer_name, sap_code, site_name, bill_address, item_text, spec_text,
    pcs, weight_kg, price_per_kg, subtotal, vat_rate, vat_amount, total, created_by)
  SELECT v_company, public.fn_next_doc_no('INV'), v_d.id, v_d.so_id,
         (NOW() AT TIME ZONE 'Asia/Bangkok')::DATE,
         cu.name, cu.sap_code, cs.name, COALESCE(NULLIF(btrim(cs.address), ''), cu.address),
         concat_ws(' ', NULLIF(wc.sap_item_code, ''), s.name_th, wc.name),
         (SELECT string_agg(c.name || COALESCE(': ' || o.detail, ''), ', ' ORDER BY o.tier, c.sort_order, c.name)
            FROM public.fish_so_line_options o
            JOIN public.fish_cut_options c ON c.id = o.option_id
           WHERE o.so_line_id = sl.id),
         v_pcs, v_kg, v_price, v_sub, v_vat_rate, v_vat, v_sub + v_vat, auth.uid()
    FROM public.sales_orders so
    JOIN public.customers cu              ON cu.id = so.customer_id
    JOIN public.fish_schedules sc         ON sc.id = v_d.schedule_id
    JOIN public.fish_customer_sites cs    ON cs.id = sc.site_id
    JOIN public.fish_production_orders po ON po.id = v_d.po_id
    JOIN public.fish_so_lines sl          ON sl.id = po.so_line_id
    JOIN public.fish_booking_lines bl     ON bl.id = sl.booking_line_id
    JOIN public.fish_lot_groups g         ON g.id = bl.lot_group_id
    JOIN public.auction_lots l            ON l.id = g.lot_id
    JOIN public.fish_species s            ON s.id = l.species_id
    JOIN public.fish_weight_classes wc    ON wc.id = g.weight_class_id
   WHERE so.id = v_d.so_id
  RETURNING * INTO v_inv;
  RETURN v_inv;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_issue_invoice(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_issue_invoice(UUID) TO authenticated;

-- ── 3. fn2_void_invoice ──────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.fn2_void_invoice(p_invoice_id UUID, p_reason TEXT)
RETURNS public.fish_invoices
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn2_require_v2(ARRAY['admin']::app_role[]);
  v_inv     public.fish_invoices;
BEGIN
  SELECT * INTO v_inv FROM public.fish_invoices
   WHERE id = p_invoice_id AND company_id = v_company
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  IF v_inv.status <> 'ISSUED' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_ALREADY_PROCESSED';
  END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'reason is required';
  END IF;
  UPDATE public.fish_invoices
     SET status = 'VOID', void_reason = btrim(p_reason), voided_by = auth.uid(), voided_at = NOW()
   WHERE id = p_invoice_id
  RETURNING * INTO v_inv;
  RETURN v_inv;
END;
$$;

REVOKE ALL ON FUNCTION public.fn2_void_invoice(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn2_void_invoice(UUID, TEXT) TO authenticated;

-- ── 4. Weights of an invoiced delivery stay as billed ───────────────────────

CREATE OR REPLACE FUNCTION public.fn_trg_piece_weight_invoiced()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.weight_kg IS NOT DISTINCT FROM OLD.weight_kg THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.fish_invoices i
               JOIN public.fish_deliveries d ON d.id = i.delivery_id
              WHERE d.po_id = OLD.po_id AND i.status = 'ISSUED') THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'invoiced: void the invoice first';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_piece_weight_invoiced() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_piece_weight_invoiced ON public.fish_piece_weights;
CREATE TRIGGER trg_piece_weight_invoiced
  BEFORE UPDATE OR DELETE ON public.fish_piece_weights
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_piece_weight_invoiced();

COMMIT;

-- ── Rollback (run by hand, only while no invoice should be kept) ────────────
-- DROP TRIGGER IF EXISTS trg_piece_weight_invoiced ON public.fish_piece_weights;
-- DROP FUNCTION IF EXISTS public.fn_trg_piece_weight_invoiced();
-- DROP FUNCTION IF EXISTS public.fn2_void_invoice(UUID, TEXT);
-- DROP FUNCTION IF EXISTS public.fn2_issue_invoice(UUID);
-- DROP TABLE IF EXISTS public.fish_invoices;
