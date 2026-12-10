-- v64 tests (SmartFishFlow v2, R9): SAP product code per weight class, the
-- documents and special-process groups, multi-select packing, and the detail
-- an "อื่นๆ (ระบุ)" option asks for. Run through run.sh after p23 (which
-- leaves NSL on flow v2 with the BK-1 customer and its sites from p19).
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set OTHER '''00000000-0000-0000-0000-000000000002'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v64.sql
\ir ../../migration_v64.sql
RESET client_min_messages;

SELECT t_ok('V64 anon cannot read a spec',
  NOT has_function_privilege('anon', 'public.fn2_po_spec_rows(uuid[])', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_po_spec_rows(uuid[])', 'EXECUTE'));
SELECT t_ok('V64 every replaced function pins its search_path',
  (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
    WHERE p.proname IN ('fn2_po_spec_rows', 'fn2_set_so_line', 'fn2_confirm_so', 'fn2_production_orders_rows',
                        'fn2_ship_schedules_rows', 'fn2_deliveries_rows', 'rpt2_margin')));
SELECT t_ok('V64 grants survive the replaced functions',
  has_function_privilege('authenticated', 'public.fn2_production_orders_rows()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_ship_schedules_rows()', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_deliveries_rows()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_deliveries_rows()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_margin(date,date,text)', 'EXECUTE'));
SELECT t_ok('V64 cut_tier has the two new groups',
  enum_range(NULL::cut_tier)::TEXT[] @> ARRAY['DOCUMENT', 'SPECIAL_PROCESS']);
SELECT t_ok('V64 v60''s one-option-per-tier key is gone',
  NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.fish_so_line_options'::regclass
               AND contype = 'u' AND pg_get_constraintdef(oid) = 'UNIQUE (so_line_id, tier)'));

-- ── SAP product code per weight class ──
SELECT id AS c12 FROM fish_weight_classes WHERE species_id = :SNAPPER AND name = '1–2 กก.' \gset
UPDATE fish_weight_classes SET sap_item_code = 'F10100002' WHERE id = :'c12';
DO $$ BEGIN
  INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg, sap_item_code)
  VALUES ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'R9 ซ้ำ', 50, 60, 'F10100002');
  PERFORM t_ok('V64 an active code is unique per company', false, 'insert went through');
EXCEPTION WHEN unique_violation THEN PERFORM t_ok('V64 an active code is unique per company', true);
END $$;
DO $$ BEGIN
  UPDATE fish_weight_classes SET sap_item_code = ' F1 ' WHERE name = '1–2 กก.'
     AND species_id = '20000000-0000-0000-0000-000000000001';
  PERFORM t_ok('V64 a code carries no outer spaces', false, 'update went through');
EXCEPTION WHEN check_violation THEN PERFORM t_ok('V64 a code carries no outer spaces', true);
END $$;
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg, sap_item_code, is_active)
VALUES (:NSL, :SNAPPER, 'R9 เลิกใช้', 50, 60, 'F10100002', false);
SELECT t_ok('V64 a retired class may keep a code now in use', count(*) = 2)
  FROM fish_weight_classes WHERE sap_item_code = 'F10100002';
INSERT INTO fish_species (id, company_id, code, name_th)
VALUES ('20000000-0000-0000-0000-000000000099', :OTHER, 'R9SP', 'R9 ปลา') ON CONFLICT DO NOTHING;
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg, sap_item_code)
VALUES (:OTHER, '20000000-0000-0000-0000-000000000099', '1–2', 1, 2, 'F10100002');
SELECT t_ok('V64 another company may use the same code', count(*) = 1)
  FROM fish_weight_classes WHERE company_id = :OTHER AND sap_item_code = 'F10100002';

-- ── Options ──
INSERT INTO fish_cut_options (company_id, tier, name, price_adj_per_kg, sort_order, requires_detail) VALUES
  (:NSL, 'TIER1_CUT',       'R9 แล่อื่นๆ (ระบุ)', 4,    950, true),
  (:NSL, 'TIER1_CUT',       'R9 ไม่แล่',          NULL, 951, false),
  (:NSL, 'PACKING',         'R9 ถุงรายตัว',       1,    950, false),
  (:NSL, 'PACKING',         'R9 น้ำแข็งเต็มลัง',   2,    951, false),
  (:NSL, 'DOCUMENT',        'R9 COA',             NULL, 950, false),
  (:NSL, 'DOCUMENT',        'R9 เอกสารอื่นๆ (ระบุ)', NULL, 951, true),
  (:NSL, 'SPECIAL_PROCESS', 'R9 ถ่ายภาพน้ำหนัก',   NULL, 950, false);
SELECT id AS o_t1x  FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 แล่อื่นๆ (ระบุ)' \gset
SELECT id AS o_t1   FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 ไม่แล่' \gset
SELECT id AS o_bag  FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 ถุงรายตัว' \gset
SELECT id AS o_ice  FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 น้ำแข็งเต็มลัง' \gset
SELECT id AS o_coa  FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 COA' \gset
SELECT id AS o_docx FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 เอกสารอื่นๆ (ระบุ)' \gset
SELECT id AS o_pic  FROM fish_cut_options WHERE company_id = :NSL AND name = 'R9 ถ่ายภาพน้ำหนัก' \gset
SELECT t_ok('V64 an option asks for no detail unless set',
  NOT requires_detail) FROM fish_cut_options WHERE id = :'o_t1';

-- ── Fixture: a lot, a price, a booking of 4 pieces for BK-1 ──
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT (current_date + 1)::TEXT AS d1 \gset

SET ROLE authenticated;
SELECT t_as('purchase');
CREATE TEMP TABLE r9lot AS SELECT * FROM fn2_create_lot(current_date, :SNAPPER, 'R9', 4, 6, 100, 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'c12', 'pcs', 4, 'kg', 6)));
SELECT id AS g FROM fish_lot_groups WHERE lot_id = (SELECT id FROM r9lot) \gset
SELECT fn2_receive_lot((SELECT id FROM r9lot),
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 4, 'kg', 6)));
SELECT t_as('executive');
SELECT fn2_set_group_price(:'g', 100, NULL);
SELECT t_as('sales');
CREATE TEMP TABLE r9bk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g', 'pcs', 4, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 4)))), NULL);
SELECT id AS bl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM r9bk) \gset
CREATE TEMP TABLE r9so AS SELECT * FROM fn2_create_so((SELECT id FROM r9bk));
SELECT id AS so FROM r9so \gset
SELECT jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 4))::TEXT AS plan \gset

-- ── The option rules ──
SELECT t_err('V64 an "other" option needs its detail',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so', :'bl', jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1x', 'detail', '   '),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag')), :'plan'), 'E_QTY_INVALID');
SELECT t_err('V64 a detail is at most 500 characters',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so', :'bl', jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1x', 'detail', repeat('ก', 501)),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag')), :'plan'), 'E_QTY_INVALID');
SELECT t_err('V64 a detail is text',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so', :'bl', jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1x', 'detail', 5),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag')), :'plan'), 'E_QTY_INVALID');
SELECT t_err('V64 Tier 1 still takes one option',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so', :'bl', jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1'),
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1x', 'detail', 'x'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag')), :'plan'), 'E_QTY_INVALID');
SELECT t_err('V64 no option twice',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so', :'bl', jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag')), :'plan'), 'E_QTY_INVALID');
SELECT t_err('V64 a document option sits in its own group',
  format('SELECT fn2_set_so_line(%L, %L, 4, %L, %L)', :'so', :'bl', jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_coa')), :'plan'), 'E_QTY_INVALID');
SELECT t_ok('V64 a refused line leaves nothing behind', count(*) = 0)
  FROM fish_so_lines WHERE so_id = :'so';

-- Every group: Tier 1 "other" with detail, two packings (one given a stray
-- detail, dropped), a document, a document "other", a special process.
SELECT fn2_set_so_line(:'so', :'bl', 4, jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1x', 'detail', '  ตัดตามรูปที่ส่งให้  '),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_ice', 'detail', 'ไม่ควรเก็บ'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag'),
    jsonb_build_object('tier', 'DOCUMENT', 'option_id', :'o_coa'),
    jsonb_build_object('tier', 'DOCUMENT', 'option_id', :'o_docx', 'detail', 'ใบขน'),
    jsonb_build_object('tier', 'SPECIAL_PROCESS', 'option_id', :'o_pic')), :'plan'::jsonb) IS NOT NULL AS set_ok \gset
SELECT id AS sl FROM fish_so_lines WHERE so_id = :'so' \gset
SELECT t_ok('V64 the line keeps every option', count(*) = 6, count(*)::TEXT)
  FROM fish_so_line_options WHERE so_line_id = :'sl';
SELECT t_ok('V64 a detail is trimmed and kept only where asked for',
  (SELECT detail FROM fish_so_line_options WHERE so_line_id = :'sl' AND option_id = :'o_t1x') = 'ตัดตามรูปที่ส่งให้'
  AND (SELECT detail FROM fish_so_line_options WHERE so_line_id = :'sl' AND option_id = :'o_ice') IS NULL
  AND (SELECT detail FROM fish_so_line_options WHERE so_line_id = :'sl' AND option_id = :'o_docx') = 'ใบขน');

-- Setting the line again replaces the options.
SELECT fn2_set_so_line(:'so', :'bl', 4, jsonb_build_array(
    jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'o_t1x', 'detail', 'ตัดตามรูปที่ส่งให้'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_ice'),
    jsonb_build_object('tier', 'PACKING', 'option_id', :'o_bag'),
    jsonb_build_object('tier', 'DOCUMENT', 'option_id', :'o_coa'),
    jsonb_build_object('tier', 'SPECIAL_PROCESS', 'option_id', :'o_pic')), :'plan'::jsonb) IS NOT NULL AS set_ok \gset
SELECT id AS sl FROM fish_so_lines WHERE so_id = :'so' \gset
SELECT t_ok('V64 setting the line again replaces its options', count(*) = 5, count(*)::TEXT)
  FROM fish_so_line_options WHERE so_line_id = :'sl';

-- An option switched to ask for a detail after the line was saved stops the
-- confirm until sales saves the line again with one.
RESET ROLE;
UPDATE fish_cut_options SET requires_detail = true WHERE id = :'o_pic';
SET ROLE authenticated;
SELECT t_as('sales');
SELECT t_err('V64 confirm wants every detail an option asks for',
  format('SELECT fn2_confirm_so(%L)', :'so'), 'E_QTY_INVALID');
SELECT t_ok('V64 the refused order stays a draft', status = 'DRAFT') FROM sales_orders WHERE id = :'so';
RESET ROLE;
UPDATE fish_cut_options SET requires_detail = false WHERE id = :'o_pic';
SET ROLE authenticated;
SELECT t_as('sales');

-- Confirm: price/kg = booked 100 + every option's adjustment (4 + 1 + 2).
SELECT fn2_confirm_so(:'so') IS NOT NULL AS conf_ok \gset
SELECT t_ok('V64 every option adds its adjustment on confirm', price_per_kg = 107, price_per_kg::TEXT)
  FROM fish_so_lines WHERE id = :'sl';

-- ── Who reads the spec ──
RESET ROLE;
SELECT id AS po FROM fish_production_orders WHERE so_line_id = :'sl' \gset
SELECT set_config('t.po', :'po', false) IS NOT NULL AS cfg_ok \gset
SET ROLE authenticated;
DO $$ DECLARE r TEXT; n INT; BEGIN
  FOREACH r IN ARRAY ARRAY['sales', 'production', 'ho_sales', 'executive', 'admin'] LOOP
    PERFORM t_as(r);
    SELECT count(*) INTO n FROM fn2_po_spec_rows(ARRAY[current_setting('t.po')::uuid]);
    PERFORM t_ok('V64 ' || r || ' reads the spec', n = 5, n::TEXT);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['sales2', 'purchase', 'inactive', 'logistics'] LOOP
    PERFORM t_as(r);
    SELECT count(*) INTO n FROM fn2_po_spec_rows(ARRAY[current_setting('t.po')::uuid]);
    PERFORM t_ok('V64 ' || r || ' reads no spec of a planned order', n = 0, n::TEXT);
  END LOOP;
END $$;
RESET ROLE;
UPDATE fish_production_orders SET status = 'COMPLETED', completed_at = now(), output_kg = 5 WHERE id = :'po';
SET ROLE authenticated;
SELECT t_as('logistics');
SELECT t_ok('V64 logistics reads the spec of a completed order', count(*) = 5, count(*)::TEXT)
  FROM fn2_po_spec_rows(ARRAY[:'po'::uuid]);
RESET ROLE;
UPDATE fish_production_orders SET status = 'PLANNED', completed_at = NULL, output_kg = NULL WHERE id = :'po';
SET ROLE authenticated;
SELECT t_as('production');
SELECT t_ok('V64 the spec comes in group order with the new groups as text',
  string_agg(tier || ':' || name || COALESCE('=' || detail, ''), '|') =
  'TIER1_CUT:R9 แล่อื่นๆ (ระบุ)=ตัดตามรูปที่ส่งให้|PACKING:R9 ถุงรายตัว|PACKING:R9 น้ำแข็งเต็มลัง|DOCUMENT:R9 COA|SPECIAL_PROCESS:R9 ถ่ายภาพน้ำหนัก',
  string_agg(tier || ':' || name || COALESCE('=' || detail, ''), '|'))
  FROM fn2_po_spec_rows(ARRAY[:'po'::uuid]);
SELECT t_ok('V64 production sees every packing and the detail',
  tier1 = 'R9 แล่อื่นๆ (ระบุ): ตัดตามรูปที่ส่งให้' AND packing = 'R9 ถุงรายตัว, R9 น้ำแข็งเต็มลัง' AND tier2 IS NULL,
  concat_ws(' / ', tier1, packing))
  FROM fn2_production_orders_rows() WHERE so_id = :'so';
RESET ROLE;
