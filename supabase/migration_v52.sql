-- ============================================================================
-- v52 — Fish MRP: processing split per sales order (several methods, each kg)
--
-- Agreed with the owner on 2026-12-02 (replaces the one-method-per-line of
-- v51 in the UI):
--   * a sales order names any number of processing methods, each with a kg;
--   * the split belongs to the whole order, not to a lot: its kg together may
--     not exceed what the order sells (all its lines, every lot);
--   * kg not split is "not specified" — the order confirms with a remainder;
--   * set while the order is DRAFT; production sees the split.
--
-- 1. sales_order_processing (so_id, method_id, qty_kg), one row per method
-- 2. fn_set_so_processing(so, items jsonb) — replaces the whole split at once
-- 3. guard on sales_orders: an order leaves DRAFT only if its split still
--    fits (a line removed after the split was saved would make it too big)
-- 4. v_production_order_processing — the split per production order, for the
--    roles that read the production order
-- 5. carries v51 per-line methods over, as each order's kg per method
--
-- Depends on v30, v31, v33, v51. Idempotent. Additive: one new table, one
-- trigger on a Fish table, no existing function changed. The v51 column and
-- functions stay (unused by the client from here on).
-- ============================================================================

BEGIN;

-- ── 1. The split ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.sales_order_processing (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES public.companies(id) ON DELETE CASCADE,
  so_id      UUID NOT NULL REFERENCES public.sales_orders(id) ON DELETE CASCADE,
  method_id  UUID NOT NULL REFERENCES public.fish_processing_methods(id) ON DELETE RESTRICT,
  qty_kg     NUMERIC(12,3) NOT NULL CHECK (qty_kg > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (so_id, method_id)
);
CREATE INDEX IF NOT EXISTS sales_order_processing_method_idx
  ON public.sales_order_processing(method_id);

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.sales_order_processing;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.sales_order_processing
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.sales_order_processing;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.sales_order_processing
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.sales_order_processing ENABLE ROW LEVEL SECURITY;

-- Same readers as sales_order_lines (v33): sales its own orders; ho_sales,
-- executive, admin the company's. No write policy — RPC only.
DROP POLICY IF EXISTS sales_order_processing_select ON public.sales_order_processing;
CREATE POLICY sales_order_processing_select ON public.sales_order_processing
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT public.app_visible_companies())
    AND ((SELECT public.app_current_role()) IN ('ho_sales', 'executive', 'admin')
         OR ((SELECT public.app_current_role()) = 'sales'
             AND EXISTS (SELECT 1 FROM public.sales_orders so
                          WHERE so.id = sales_order_processing.so_id
                            AND so.sales_user_id = (SELECT auth.uid()))))
  );

REVOKE ALL ON TABLE public.sales_order_processing FROM anon, authenticated;
GRANT SELECT ON TABLE public.sales_order_processing TO authenticated;

-- ── 2. RPC: replace the split ───────────────────────────────────────────────
-- p_items: [{"method_id": uuid, "qty_kg": number}, ...]; [] or NULL clears it.

CREATE OR REPLACE FUNCTION public.fn_set_so_processing(p_so_id UUID, p_items JSONB)
RETURNS SETOF public.sales_order_processing
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so      public.sales_orders;
  v_item    JSONB;
  v_method  UUID;
  v_qty     NUMERIC;
  v_seen    UUID[] := '{}';
  v_qtys    NUMERIC[] := '{}';
  v_total   NUMERIC := 0;
  v_ordered NUMERIC;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  -- Role, company and ownership (sales only its own SO); locks the SO.
  v_so := public.fn_so_for_write(p_so_id);
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  p_items := COALESCE(p_items, '[]'::jsonb);
  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'items';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    BEGIN
      v_method := (v_item->>'method_id')::uuid;
      v_qty    := (v_item->>'qty_kg')::numeric;
    EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'item';
    END;
    IF v_method IS NULL OR v_qty IS NULL OR v_qty <= 0 OR v_qty <> round(v_qty, 3) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'item';
    END IF;
    IF v_method = ANY (v_seen) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'a method appears twice';
    END IF;
    -- Active and of this company; a method switched off since may stay on an
    -- order that already has it.
    IF NOT EXISTS (
      SELECT 1 FROM public.fish_processing_methods m
       WHERE m.id = v_method AND m.company_id = v_so.company_id
         AND (m.is_active OR EXISTS (SELECT 1 FROM public.sales_order_processing p
                                      WHERE p.so_id = p_so_id AND p.method_id = v_method))
    ) THEN
      RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'processing method';
    END IF;
    v_seen  := v_seen || v_method;
    v_qtys  := v_qtys || v_qty;
    v_total := v_total + v_qty;
  END LOOP;

  SELECT COALESCE(SUM(l.qty_kg), 0) INTO v_ordered
    FROM public.sales_order_lines l WHERE l.so_id = p_so_id;
  IF v_total > v_ordered THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'processing exceeds ordered';
  END IF;

  DELETE FROM public.sales_order_processing WHERE so_id = p_so_id;
  INSERT INTO public.sales_order_processing (company_id, so_id, method_id, qty_kg)
  SELECT v_so.company_id, p_so_id, i.method_id, i.qty_kg
    FROM unnest(v_seen, v_qtys) AS i(method_id, qty_kg);
  -- The v51 per-line method is superseded by the split; clearing it keeps a
  -- re-run of step 5 from bringing back a method the user took off.
  UPDATE public.sales_order_lines SET processing_method_id = NULL
   WHERE so_id = p_so_id AND processing_method_id IS NOT NULL;

  RETURN QUERY SELECT * FROM public.sales_order_processing WHERE so_id = p_so_id;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_set_so_processing(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_so_processing(UUID, JSONB) TO authenticated;

-- ── 3. Guard: an order leaves DRAFT only with a split that still fits ───────

CREATE OR REPLACE FUNCTION public.fn_trg_so_processing_fits()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (SELECT COALESCE(SUM(p.qty_kg), 0) FROM public.sales_order_processing p WHERE p.so_id = NEW.id)
     > (SELECT COALESCE(SUM(l.qty_kg), 0) FROM public.sales_order_lines l WHERE l.so_id = NEW.id) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_QTY_INVALID', DETAIL = 'processing exceeds ordered';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_trg_so_processing_fits() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_so_processing_fits ON public.sales_orders;
CREATE TRIGGER trg_so_processing_fits
  BEFORE UPDATE OF status ON public.sales_orders
  FOR EACH ROW
  WHEN (OLD.status = 'DRAFT' AND NEW.status NOT IN ('DRAFT', 'CANCELLED'))
  EXECUTE FUNCTION public.fn_trg_so_processing_fits();

-- ── 4. What production sees ─────────────────────────────────────────────────
-- Same roles and orders as v51's fn_production_processing_rows.

CREATE OR REPLACE FUNCTION public.fn_production_order_processing_rows()
RETURNS TABLE (
  po_id           UUID,
  company_id      UUID,
  processing_code TEXT,
  processing_name TEXT,
  qty_kg          NUMERIC,
  sort_order      INT
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role)
  SELECT po.id, po.company_id, m.code, m.name_th, p.qty_kg, m.sort_order
  FROM public.production_orders po
  JOIN public.sales_orders so              ON so.id = po.so_id
  JOIN public.sales_order_processing p     ON p.so_id = so.id
  JOIN public.fish_processing_methods m    ON m.id = p.method_id
  CROSS JOIN me
  WHERE so.status NOT IN ('DRAFT', 'CANCELLED')
    AND me.role IN ('production', 'ho_sales', 'executive', 'admin')
    AND po.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn_production_order_processing_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_production_order_processing_rows() TO authenticated;

CREATE OR REPLACE VIEW public.v_production_order_processing WITH (security_invoker = on) AS
  SELECT * FROM public.fn_production_order_processing_rows();
REVOKE ALL ON TABLE public.v_production_order_processing FROM anon;
GRANT SELECT ON TABLE public.v_production_order_processing TO authenticated;

-- ── 5. Carry v51 per-line methods over ──────────────────────────────────────

INSERT INTO public.sales_order_processing (company_id, so_id, method_id, qty_kg)
SELECT l.company_id, l.so_id, l.processing_method_id, SUM(l.qty_kg)
  FROM public.sales_order_lines l
 WHERE l.processing_method_id IS NOT NULL
 GROUP BY l.company_id, l.so_id, l.processing_method_id
ON CONFLICT (so_id, method_id) DO NOTHING;

COMMIT;

-- Rollback:
--   DROP VIEW IF EXISTS public.v_production_order_processing;
--   DROP FUNCTION IF EXISTS public.fn_production_order_processing_rows();
--   DROP TRIGGER IF EXISTS trg_so_processing_fits ON public.sales_orders;
--   DROP FUNCTION IF EXISTS public.fn_trg_so_processing_fits();
--   DROP FUNCTION IF EXISTS public.fn_set_so_processing(UUID, JSONB);
--   DROP TABLE IF EXISTS public.sales_order_processing;
