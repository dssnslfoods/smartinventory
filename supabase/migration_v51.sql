-- ============================================================================
-- v51 — Fish MRP: processing method (รูปแบบการแปรรูป) per sales order line
--
-- Agreed with the owner on 2026-12-02:
--   * a master list of processing methods per company, kept by admin, the
--     same way as fish_species;
--   * each sales order line may name one (optional), chosen while the order
--     is DRAFT; production sees it on the production order;
--   * every company that has Fish MRP starts with six methods (whole fish,
--     fillet, butterfly fillet, steak, three-piece, cubes), which admin may
--     rename or switch off.
--
-- 1. fish_processing_methods (master)
-- 2. sales_order_lines.processing_method_id (nullable — old lines stay as is)
-- 3. fn_set_so_line_processing(line, method) — owner of a DRAFT SO only;
--    fn_add_so_line_processed(so, allocation, qty, method) — adds the line
--    and sets its method in one transaction, so a refused method leaves
--    nothing behind (fn_add_so_line alone already hands unsold kg back)
-- 4. v_production_processing — the method per production line, for the
--    roles that read the production order (production cannot read
--    sales_order_lines)
-- 5. seed the six methods for every company with fish_mrp
--
-- Depends on v13, v30, v31, v33. Idempotent. Additive: one nullable column on
-- a Fish table, nothing on Smart Inventory, no existing function changed.
-- ============================================================================

BEGIN;

-- ── 1. Master table ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_processing_methods (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES public.companies(id) ON DELETE CASCADE,
  code       TEXT NOT NULL CHECK (btrim(code) <> ''),
  name_th    TEXT NOT NULL CHECK (btrim(name_th) <> ''),
  sort_order INT  NOT NULL DEFAULT 0,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, code)
);

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_processing_methods;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_processing_methods
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_processing_methods;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_processing_methods
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_processing_methods ENABLE ROW LEVEL SECURITY;

-- Every Fish MRP role reads; admin writes (same as fish_species).
DROP POLICY IF EXISTS fish_processing_methods_select ON public.fish_processing_methods;
CREATE POLICY fish_processing_methods_select ON public.fish_processing_methods
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_processing_methods_write ON public.fish_processing_methods;
CREATE POLICY fish_processing_methods_write ON public.fish_processing_methods
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

REVOKE ALL ON TABLE public.fish_processing_methods FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fish_processing_methods TO authenticated;

-- ── 2. The method on a sales order line ─────────────────────────────────────

ALTER TABLE public.sales_order_lines
  ADD COLUMN IF NOT EXISTS processing_method_id UUID
    REFERENCES public.fish_processing_methods(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS sales_order_lines_processing_idx
  ON public.sales_order_lines(processing_method_id);

-- ── 3. RPC: set or clear the method of a line ───────────────────────────────

CREATE OR REPLACE FUNCTION public.fn_set_so_line_processing(p_line_id UUID, p_method_id UUID)
RETURNS public.sales_order_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_line public.sales_order_lines;
  v_so   public.sales_orders;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;

  SELECT * INTO v_line FROM public.sales_order_lines WHERE id = p_line_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND';
  END IF;
  -- Role, company and ownership (sales only its own SO); locks the SO.
  v_so := public.fn_so_for_write(v_line.so_id);
  IF v_so.status <> 'DRAFT' THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE';
  END IF;

  IF p_method_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fish_processing_methods m
     WHERE m.id = p_method_id AND m.company_id = v_so.company_id AND m.is_active
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'processing method';
  END IF;

  UPDATE public.sales_order_lines
     SET processing_method_id = p_method_id
   WHERE id = p_line_id
  RETURNING * INTO v_line;
  RETURN v_line;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_set_so_line_processing(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_set_so_line_processing(UUID, UUID) TO authenticated;

-- Add a line with its method in one call. The method is checked before
-- fn_add_so_line runs, and both writes share the caller's transaction, so a
-- refused method (switched off, another company's) adds no line and returns
-- no kg to the pool.
CREATE OR REPLACE FUNCTION public.fn_add_so_line_processed(
  p_so_id         UUID,
  p_allocation_id UUID,
  p_qty_kg        NUMERIC,
  p_method_id     UUID
)
RETURNS public.sales_order_lines
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_so   public.sales_orders;
  v_line public.sales_order_lines;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_FORBIDDEN';
  END IF;
  -- Role, company and ownership; locks the SO.
  v_so := public.fn_so_for_write(p_so_id);

  IF p_method_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fish_processing_methods m
     WHERE m.id = p_method_id AND m.company_id = v_so.company_id AND m.is_active
  ) THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'processing method';
  END IF;

  v_line := public.fn_add_so_line(p_so_id, p_allocation_id, p_qty_kg);

  IF p_method_id IS NOT NULL THEN
    UPDATE public.sales_order_lines
       SET processing_method_id = p_method_id
     WHERE id = v_line.id
    RETURNING * INTO v_line;
  END IF;
  RETURN v_line;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_add_so_line_processed(UUID, UUID, NUMERIC, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_add_so_line_processed(UUID, UUID, NUMERIC, UUID) TO authenticated;

-- ── 4. What production sees ─────────────────────────────────────────────────
-- Same roles and rows as fn_so_for_production_rows (v31/v33), one row per
-- production line that names a method.

CREATE OR REPLACE FUNCTION public.fn_production_processing_rows()
RETURNS TABLE (
  po_line_id      UUID,
  company_id      UUID,
  processing_code TEXT,
  processing_name TEXT
)
LANGUAGE sql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
  WITH me AS MATERIALIZED (SELECT public.app_current_role() AS role)
  SELECT pol.id, pol.company_id, m.code, m.name_th
  FROM public.production_order_lines pol
  JOIN public.production_orders po        ON po.id = pol.po_id
  JOIN public.sales_orders so             ON so.id = po.so_id
  JOIN public.sales_order_lines sol       ON sol.id = pol.so_line_id
  JOIN public.fish_processing_methods m   ON m.id = sol.processing_method_id
  CROSS JOIN me
  WHERE so.status NOT IN ('DRAFT', 'CANCELLED')
    AND me.role IN ('production', 'ho_sales', 'executive', 'admin')
    AND pol.company_id IN (SELECT public.app_visible_companies());
$$;
REVOKE ALL ON FUNCTION public.fn_production_processing_rows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_production_processing_rows() TO authenticated;

CREATE OR REPLACE VIEW public.v_production_processing WITH (security_invoker = on) AS
  SELECT * FROM public.fn_production_processing_rows();
REVOKE ALL ON TABLE public.v_production_processing FROM anon;
GRANT SELECT ON TABLE public.v_production_processing TO authenticated;

-- ── 5. Starting list for every company with Fish MRP ────────────────────────

INSERT INTO public.fish_processing_methods (company_id, code, name_th, sort_order)
SELECT cm.company_id, v.code, v.name_th, v.sort_order
  FROM public.company_modules cm
 CROSS JOIN (VALUES
   ('WHOLE',     'ทั้งตัว (ไม่แปรรูป)',            10),
   ('FILLET',    'แล่ฟิเล่ (Fillet)',              20),
   ('BUTTERFLY', 'แล่ผีเสื้อ (Butterfly Fillet)',  30),
   ('STEAK',     'หั่นท่อน/สเต๊กติดกระดูก',         40),
   ('SANMAI',    'แล่แบบญี่ปุ่น (สามชิ้น)',         50),
   ('CUBE',      'หั่นเต๋า',                       60)
 ) AS v(code, name_th, sort_order)
 WHERE cm.module_key = 'fish_mrp'
ON CONFLICT (company_id, code) DO NOTHING;

COMMIT;

-- Rollback (only while no line names a method):
--   DROP VIEW IF EXISTS public.v_production_processing;
--   DROP FUNCTION IF EXISTS public.fn_production_processing_rows();
--   DROP FUNCTION IF EXISTS public.fn_add_so_line_processed(UUID, UUID, NUMERIC, UUID);
--   DROP FUNCTION IF EXISTS public.fn_set_so_line_processing(UUID, UUID);
--   ALTER TABLE public.sales_order_lines DROP COLUMN IF EXISTS processing_method_id;
--   DROP TABLE IF EXISTS public.fish_processing_methods;
