-- ============================================================================
-- v54 — Fish MRP: delivery routing, nearest stop first, from a depot
--
-- Agreed with the owner on 2026-12-02:
--   * master data holds the delivery origin (ต้นทางจัดส่ง): name, address and
--     a point on the map; one depot per company is the default;
--   * a customer may carry a point on the map (lat/lng), picked on a map or
--     typed in;
--   * logistics orders one day's planned deliveries from the depot, nearest
--     stop first, by straight-line distance — no outside routing service;
--   * stops whose customer has no point go last, in their current order.
--
-- 1. fish_depots (master; admin writes, every Fish role reads)
-- 2. customers.lat / customers.lng (nullable, both or neither)
-- 3. fn_geo_km — great-circle distance in km (internal)
-- 4. fn_delivery_stops(date) — one day's deliveries with their customer's
--    point, for logistics and admin (they cannot read sales_orders)
-- 5. fn_route_deliveries(date, route) — sets stop_seq on that day's PLANNED
--    deliveries, nearest first; returns each stop with its leg in km
--
-- Depends on v13, v32, v33. Idempotent. Additive: one new table, two nullable
-- columns on a Fish table, no existing function changed.
-- ============================================================================

BEGIN;

-- ── 1. Depots ───────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.fish_depots (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL DEFAULT public.get_my_company_id()
               REFERENCES public.companies(id) ON DELETE CASCADE,
  code       TEXT NOT NULL CHECK (btrim(code) <> ''),
  name       TEXT NOT NULL CHECK (btrim(name) <> ''),
  address    TEXT,
  lat        NUMERIC(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng        NUMERIC(9,6) NOT NULL CHECK (lng BETWEEN -180 AND 180),
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, code),
  CHECK (NOT is_default OR is_active)
);
-- At most one default depot per company.
CREATE UNIQUE INDEX IF NOT EXISTS fish_depots_one_default
  ON public.fish_depots(company_id) WHERE is_default;

DROP TRIGGER IF EXISTS trg_set_updated_at ON public.fish_depots;
CREATE TRIGGER trg_set_updated_at BEFORE UPDATE ON public.fish_depots
  FOR EACH ROW EXECUTE FUNCTION public.trg_set_updated_at();

DROP TRIGGER IF EXISTS trg_audit ON public.fish_depots;
CREATE TRIGGER trg_audit AFTER INSERT OR UPDATE OR DELETE ON public.fish_depots
  FOR EACH ROW EXECUTE FUNCTION public.fn_trg_audit();

ALTER TABLE public.fish_depots ENABLE ROW LEVEL SECURITY;

-- Every Fish MRP role reads; admin writes (same as fish_processing_methods).
DROP POLICY IF EXISTS fish_depots_select ON public.fish_depots;
CREATE POLICY fish_depots_select ON public.fish_depots
  FOR SELECT TO authenticated USING (public.app_in_scope(company_id));

DROP POLICY IF EXISTS fish_depots_write ON public.fish_depots;
CREATE POLICY fish_depots_write ON public.fish_depots
  FOR ALL TO authenticated
  USING      (public.app_in_scope(company_id) AND public.app_current_role() = 'admin')
  WITH CHECK (public.app_in_scope(company_id) AND public.app_current_role() = 'admin');

REVOKE ALL ON TABLE public.fish_depots FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fish_depots TO authenticated;

-- ── 2. A customer's point on the map ────────────────────────────────────────

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lat NUMERIC(9,6);
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS lng NUMERIC(9,6);
ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_geo_check;
ALTER TABLE public.customers ADD CONSTRAINT customers_geo_check CHECK (
  (lat IS NULL) = (lng IS NULL)
  AND (lat IS NULL OR lat BETWEEN -90 AND 90)
  AND (lng IS NULL OR lng BETWEEN -180 AND 180));

-- ── 3. Distance (internal) ──────────────────────────────────────────────────
-- Haversine on a 6371 km sphere. Pure arithmetic; only the routing RPC uses it.

CREATE OR REPLACE FUNCTION public.fn_geo_km(a_lat NUMERIC, a_lng NUMERIC, b_lat NUMERIC, b_lng NUMERIC)
RETURNS NUMERIC
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT (2 * 6371 * asin(sqrt(
           power(sin(radians((b_lat - a_lat)::float8) / 2), 2)
           + cos(radians(a_lat::float8)) * cos(radians(b_lat::float8))
             * power(sin(radians((b_lng - a_lng)::float8) / 2), 2))))::numeric;
$$;
REVOKE ALL ON FUNCTION public.fn_geo_km(NUMERIC, NUMERIC, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;

-- ── 4. One day's stops, with the customer's point ───────────────────────────

CREATE OR REPLACE FUNCTION public.fn_delivery_stops(p_date DATE)
RETURNS TABLE (
  delivery_id      UUID,
  delivery_no      TEXT,
  so_no            TEXT,
  status           delivery_status,
  route_name       TEXT,
  stop_seq         INT,
  customer_name    TEXT,
  delivery_address TEXT,
  lat              NUMERIC,
  lng              NUMERIC
)
LANGUAGE plpgsql SECURITY DEFINER STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['logistics', 'admin']::app_role[]);
BEGIN
  RETURN QUERY
  SELECT d.id, d.delivery_no, so.so_no, d.status, d.route_name, d.stop_seq,
         c.name, COALESCE(NULLIF(btrim(so.delivery_address), ''), c.address), c.lat, c.lng
    FROM public.deliveries d
    JOIN public.sales_orders so ON so.id = d.so_id
    JOIN public.customers c     ON c.id = so.customer_id
   WHERE d.company_id = v_company
     AND d.planned_date = p_date
     AND d.status <> 'FAILED'
   ORDER BY d.route_name NULLS FIRST, d.stop_seq NULLS LAST, d.delivery_no;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_delivery_stops(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_delivery_stops(DATE) TO authenticated;

-- ── 5. Route a day: nearest stop first ──────────────────────────────────────
-- p_route_name NULL routes every PLANNED delivery of the day together;
-- otherwise only those on that route. Locks the SOs, then the deliveries,
-- in id order — the order fn_delivery_for_write takes them in.

CREATE OR REPLACE FUNCTION public.fn_route_deliveries(p_date DATE, p_route_name TEXT DEFAULT NULL)
RETURNS TABLE (delivery_id UUID, stop_seq INT, leg_km NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_company UUID := public.fn_fish_require_role(ARRAY['logistics', 'admin']::app_role[]);
  v_route   TEXT := NULLIF(btrim(p_route_name), '');
  v_dlat    NUMERIC;
  v_dlng    NUMERIC;
  v_ids     UUID[];
  v_lats    NUMERIC[];
  v_lngs    NUMERIC[];
  v_used    BOOLEAN[];
  v_n       INT;
  v_seq     INT := 0;
  v_best    INT;
  v_best_km NUMERIC;
  v_km      NUMERIC;
  i         INT;
BEGIN
  IF p_date IS NULL THEN
    RAISE EXCEPTION USING MESSAGE = 'E_INVALID_STATE', DETAIL = 'date is required';
  END IF;
  SELECT dp.lat, dp.lng INTO v_dlat, v_dlng
    FROM public.fish_depots dp
   WHERE dp.company_id = v_company AND dp.is_default AND dp.is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING MESSAGE = 'E_NOT_FOUND', DETAIL = 'no default depot';
  END IF;

  PERFORM 1 FROM public.sales_orders so
   WHERE so.id IN (SELECT d.so_id FROM public.deliveries d
                    WHERE d.company_id = v_company AND d.planned_date = p_date
                      AND d.status = 'PLANNED'
                      AND (v_route IS NULL OR d.route_name = v_route))
   ORDER BY so.id FOR UPDATE;
  PERFORM 1 FROM public.deliveries d
   WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status = 'PLANNED'
     AND (v_route IS NULL OR d.route_name = v_route)
   ORDER BY d.id FOR UPDATE;

  SELECT array_agg(d.id  ORDER BY d.stop_seq NULLS LAST, d.delivery_no),
         array_agg(c.lat ORDER BY d.stop_seq NULLS LAST, d.delivery_no),
         array_agg(c.lng ORDER BY d.stop_seq NULLS LAST, d.delivery_no)
    INTO v_ids, v_lats, v_lngs
    FROM public.deliveries d
    JOIN public.sales_orders so ON so.id = d.so_id
    JOIN public.customers c     ON c.id = so.customer_id
   WHERE d.company_id = v_company AND d.planned_date = p_date AND d.status = 'PLANNED'
     AND (v_route IS NULL OR d.route_name = v_route);

  v_n := COALESCE(array_length(v_ids, 1), 0);
  IF v_n = 0 THEN
    RETURN;
  END IF;
  v_used := array_fill(false, ARRAY[v_n]);

  -- Nearest stop first, from where the van is now. Ties keep the earlier stop.
  LOOP
    v_best := NULL;
    FOR i IN 1 .. v_n LOOP
      CONTINUE WHEN v_used[i] OR v_lats[i] IS NULL;
      v_km := public.fn_geo_km(v_dlat, v_dlng, v_lats[i], v_lngs[i]);
      IF v_best IS NULL OR v_km < v_best_km THEN
        v_best := i;
        v_best_km := v_km;
      END IF;
    END LOOP;
    EXIT WHEN v_best IS NULL;
    v_used[v_best] := true;
    v_seq := v_seq + 1;
    UPDATE public.deliveries SET stop_seq = v_seq WHERE id = v_ids[v_best];
    delivery_id := v_ids[v_best]; stop_seq := v_seq; leg_km := round(v_best_km, 2);
    RETURN NEXT;
    v_dlat := v_lats[v_best];
    v_dlng := v_lngs[v_best];
  END LOOP;

  -- Stops with no point on the map: last, in the order they had.
  FOR i IN 1 .. v_n LOOP
    CONTINUE WHEN v_used[i];
    v_seq := v_seq + 1;
    UPDATE public.deliveries SET stop_seq = v_seq WHERE id = v_ids[i];
    delivery_id := v_ids[i]; stop_seq := v_seq; leg_km := NULL;
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.fn_route_deliveries(DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_route_deliveries(DATE, TEXT) TO authenticated;

COMMIT;

-- Rollback:
--   DROP FUNCTION IF EXISTS public.fn_route_deliveries(DATE, TEXT);
--   DROP FUNCTION IF EXISTS public.fn_delivery_stops(DATE);
--   DROP FUNCTION IF EXISTS public.fn_geo_km(NUMERIC, NUMERIC, NUMERIC, NUMERIC);
--   ALTER TABLE public.customers DROP CONSTRAINT IF EXISTS customers_geo_check;
--   ALTER TABLE public.customers DROP COLUMN IF EXISTS lat, DROP COLUMN IF EXISTS lng;
--   DROP TABLE IF EXISTS public.fish_depots;
