-- v56 tests (SmartFishFlow v2, R1): weight classes, SAP codes, customer
-- sites, cut options, origin codes, label formats, the flow switch, the
-- customer import and the text-clue search. Run through run.sh after p15.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set OTHER '''00000000-0000-0000-0000-000000000002'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''
\set TUNA '''20000000-0000-0000-0000-000000000002'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v56.sql
\ir ../../migration_v56.sql
RESET client_min_messages;

-- ── Grants ──
SELECT t_ok('V56 anon has no access',
  NOT has_table_privilege('anon', 'public.fish_weight_classes', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_customer_sites', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_cut_options', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.fish_label_formats', 'SELECT')
  AND NOT has_function_privilege('anon', 'public.fn2_import_customers(jsonb)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_search_customers(text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn_set_fish_flow_version(text)', 'EXECUTE'));
SELECT t_ok('V56 internal helpers are not callable by clients',
  NOT has_function_privilege('authenticated', 'public.fn2_flow_version(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_weight_class_guard()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_customer_site_guard()', 'EXECUTE'));

-- ── Seeds (both test tenants have Fish MRP) ──
SELECT t_ok('V56 seeds ten cut options per company, run twice',
  count(*) = 20, count(*)::text) FROM fish_cut_options;
SELECT t_ok('V56 seeds every tier',
  count(DISTINCT tier) = 4) FROM fish_cut_options WHERE company_id = :NSL;
SELECT t_ok('V56 seeds one default 100 × 75 label per company',
  count(*) = 2 AND bool_and(is_default AND width_mm = 100 AND height_mm = 75)) FROM fish_label_formats;
SELECT t_ok('V56 every company starts on v1',
  count(*) = 2 AND bool_and(value = '"v1"'::jsonb)) FROM app_settings WHERE key = 'fish_flow_version';
SELECT t_ok('V56 flow version reads v1 without a row',
  public.fn2_flow_version('00000000-0000-0000-0000-0000000000ff') = 'v1');

SET ROLE authenticated;

-- ── Weight classes (FR2-0.1) ──
SELECT t_as('sales');
SELECT t_err('V56 sales cannot write weight classes',
  format('INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg) VALUES (%L, %L, 1, 2)', :SNAPPER, 'S'),
  'row-level security');
SELECT t_as('admin');
INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg, sort_order) VALUES
  (:SNAPPER, '1–2 กก.', 1, 2, 10),
  (:SNAPPER, '2–3 กก.', 2, 3, 20);
SELECT t_ok('V56 adjacent ranges sit side by side',
  count(*) = 2) FROM fish_weight_classes WHERE species_id = :SNAPPER;
SELECT t_err('V56 an overlapping range is refused',
  format('INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg) VALUES (%L, %L, 2.5, 4)', :SNAPPER, 'x'),
  'E_QTY_INVALID');
SELECT t_err('V56 a range inside another is refused',
  format('INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg) VALUES (%L, %L, 1.2, 1.5)', :SNAPPER, 'y'),
  'E_QTY_INVALID');
SELECT t_err('V56 editing a class into overlap is refused',
  $$UPDATE fish_weight_classes SET max_kg = 2.5 WHERE name = '1–2 กก.'$$, 'E_QTY_INVALID');
SELECT t_err('V56 max must exceed min',
  format('INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg) VALUES (%L, %L, 5, 5)', :SNAPPER, 'z'),
  'fish_weight_classes_range_check');
UPDATE fish_weight_classes SET is_active = false WHERE name = '2–3 กก.';
INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg) VALUES (:SNAPPER, '2–4 กก.', 2, 4);
SELECT t_ok('V56 an inactive class does not block a new range',
  count(*) = 3) FROM fish_weight_classes WHERE species_id = :SNAPPER;
SELECT t_err('V56 reactivating an overlapping class is refused',
  $$UPDATE fish_weight_classes SET is_active = true WHERE name = '2–3 กก.'$$, 'E_QTY_INVALID');
SELECT t_err('V56 a class cannot use another tenant''s species',
  format('INSERT INTO fish_weight_classes (species_id, name, min_kg, max_kg) VALUES (%L, %L, 1, 2)', :TUNA, 'tuna'),
  'E_NOT_FOUND');
SELECT t_as('purchase2');
SELECT t_ok('V56 another tenant sees none of these classes',
  NOT EXISTS (SELECT 1 FROM fish_weight_classes));

-- ── SAP code and sites (FR2-0.2, FR2-0.5) ──
SELECT t_as('sales');
INSERT INTO customers (company_id, code, name, sap_code) VALUES (:NSL, 'S-A', 'ร้าน เอ', '100001');
SELECT t_err('V56 a SAP code is unique per company',
  format('INSERT INTO customers (company_id, code, name, sap_code) VALUES (%L, %L, %L, %L)', :NSL, 'S-B', 'ร้าน บี', '100001'),
  'customers_company_sap_code_key');
SELECT t_err('V56 a blank SAP code is refused',
  format('INSERT INTO customers (company_id, code, name, sap_code) VALUES (%L, %L, %L, %L)', :NSL, 'S-C', 'ร้าน ซี', ' '),
  'customers_sap_code_check');
INSERT INTO fish_customer_sites (customer_id, name, address, is_primary)
SELECT id, 'สาขาหลัก', 'บางนา', true FROM customers WHERE code = 'S-A';
INSERT INTO fish_customer_sites (customer_id, name, address)
SELECT id, 'สาขา 2', 'ลาดพร้าว' FROM customers WHERE code = 'S-A';
SELECT t_ok('V56 sales adds sites to a customer',
  count(*) = 2) FROM fish_customer_sites s JOIN customers c ON c.id = s.customer_id WHERE c.code = 'S-A';
SELECT t_err('V56 a customer has one primary site',
  $$UPDATE fish_customer_sites SET is_primary = true WHERE name = 'สาขา 2'$$, 'fish_customer_sites_one_primary');
SELECT t_err('V56 a site point needs both lat and lng',
  $$UPDATE fish_customer_sites SET lat = 13.7 WHERE name = 'สาขา 2'$$, 'fish_customer_sites_geo_check');
SELECT t_as('logistics');
SELECT t_err('V56 logistics cannot write sites',
  $$INSERT INTO fish_customer_sites (customer_id, name) SELECT id, 'x' FROM customers WHERE code = 'S-A'$$,
  'row-level security');
SELECT t_as('sales');
SELECT id AS sa_id FROM customers WHERE code = 'S-A' \gset
SELECT t_as('purchase2');
SELECT t_ok('V56 another tenant sees none of the sites',
  NOT EXISTS (SELECT 1 FROM fish_customer_sites));
RESET ROLE;
-- Even past RLS (as the table owner), a site cannot point across tenants.
SELECT t_err('V56 a site cannot hang on another tenant''s customer',
  format('INSERT INTO fish_customer_sites (company_id, customer_id, name) VALUES (%L, %L, %L)', :OTHER, :'sa_id', 'x'),
  'E_NOT_FOUND');
SET ROLE authenticated;

-- ── Cut options, depots, labels (FR2-0.6–0.8) ──
SELECT t_as('admin');
INSERT INTO fish_cut_options (tier, name, price_adj_per_kg, sort_order) VALUES ('TIER2_PORTION', 'แบ่ง 2 ชิ้น', 5.50, 20);
SELECT t_ok('V56 a cut option may carry a price adjustment, or none',
  (SELECT price_adj_per_kg = 5.50 FROM fish_cut_options WHERE name = 'แบ่ง 2 ชิ้น')
  AND (SELECT price_adj_per_kg IS NULL FROM fish_cut_options WHERE company_id = :NSL AND name = 'ขอดเกล็ด'));
SELECT t_err('V56 a cut option name is unique per tier',
  $$INSERT INTO fish_cut_options (tier, name) VALUES ('PACKING', 'ลังโฟม')$$, 'fish_cut_options_company_id_tier_name_key');
SELECT t_as('sales');
SELECT t_err('V56 sales cannot write cut options',
  $$INSERT INTO fish_cut_options (tier, name) VALUES ('PACKING', 'ถุง')$$, 'row-level security');
SELECT t_as('admin');
INSERT INTO fish_depots (code, name, lat, lng, origin_code) VALUES ('BS', 'บางซื่อ', 13.81, 100.53, 'NSL-BKK');
SELECT t_ok('V56 a depot carries an origin code',
  origin_code = 'NSL-BKK') FROM fish_depots WHERE code = 'BS';
SELECT t_err('V56 an origin code is unique per company',
  $$INSERT INTO fish_depots (code, name, lat, lng, origin_code) VALUES ('BS2', 'สอง', 13.8, 100.5, 'NSL-BKK')$$,
  'fish_depots_company_origin_code_key');
SELECT t_err('V56 a second default label is refused',
  $$INSERT INTO fish_label_formats (name, width_mm, height_mm, is_default) VALUES ('เล็ก', 50, 30, true)$$,
  'fish_label_formats_one_default');
SELECT t_err('V56 a label size must be positive',
  $$INSERT INTO fish_label_formats (name, width_mm, height_mm) VALUES ('ศูนย์', 0, 30)$$, 'check');

-- ── Flow switch (FR2-0.9) ──
SELECT t_as('sales');
SELECT t_err('V56 only admin switches the flow', $$SELECT fn_set_fish_flow_version('v2')$$, 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_err('V56 an unknown version is refused', $$SELECT fn_set_fish_flow_version('v3')$$, 'E_FLOW_VERSION');
SELECT fn_set_fish_flow_version('v2');
RESET ROLE;
SELECT t_ok('V56 admin switches the own company to v2 only',
  public.fn2_flow_version(:NSL) = 'v2' AND public.fn2_flow_version(:OTHER) = 'v1');
SET ROLE authenticated;
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v1');
RESET ROLE;
SELECT t_ok('V56 and back to v1', public.fn2_flow_version(:NSL) = 'v1');
SET ROLE authenticated;

-- ── Import (FR2-0.3) ──
SELECT t_as('admin');
INSERT INTO customers (company_id, code, name, phone) VALUES (:NSL, '200001', 'ลูกค้าเก่า v1', '021111111');
SELECT t_as('sales');
SELECT t_err('V56 only admin imports',
  $$SELECT fn2_import_customers('[{"sap_code":"1","name":"x"}]')$$, 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_err('V56 an empty import is refused', $$SELECT fn2_import_customers('[]')$$, 'E_IMPORT_INVALID');
SELECT t_err('V56 one bad row refuses the whole file',
  $$SELECT fn2_import_customers('[{"sap_code":"300001","name":"ดี"},{"sap_code":"300002","name":""}]')$$,
  'E_IMPORT_INVALID');
SELECT t_ok('V56 nothing was saved from the refused file',
  NOT EXISTS (SELECT 1 FROM customers WHERE sap_code = '300001'));
SELECT t_err('V56 a repeated SAP code in the file is refused',
  $$SELECT fn2_import_customers('[{"sap_code":"300001","name":"a"},{"sap_code":"300001","name":"b"}]')$$,
  'E_IMPORT_INVALID');
SELECT t_err('V56 half a point is refused',
  $$SELECT fn2_import_customers('[{"sap_code":"300001","name":"a","lat":"13.7"}]')$$, 'E_IMPORT_INVALID');
SELECT t_err('V56 a point off the globe is refused',
  $$SELECT fn2_import_customers('[{"sap_code":"300001","name":"a","lat":"95","lng":"100"}]')$$, 'E_IMPORT_INVALID');
SELECT t_err('V56 a code held by a customer with another SAP code is refused',
  $$SELECT fn2_import_customers('[{"sap_code":"S-A","name":"a"}]')$$, 'E_IMPORT_INVALID');

CREATE TEMP TABLE imp AS SELECT fn2_import_customers($$[
  {"sap_code":"300001","name":"ร้านใหม่ หนึ่ง","address":"สีลม","contact_name":"คุณเอ","phone":"0810000001","lat":"13.7286","lng":"100.534"},
  {"sap_code":"300002","name":"ร้านใหม่ สอง","address":"","lat":"","lng":""},
  {"sap_code":"100001","name":"ร้าน เอ (ชื่อใหม่)","address":"บางนา ซอย 1"},
  {"sap_code":"200001","name":"ลูกค้าเก่า v1 มีรหัสแล้ว"}
]$$::jsonb) AS r;
SELECT t_ok('V56 import counts inserted and updated',
  r = '{"inserted":2,"updated":2}'::jsonb, r::text) FROM imp;
SELECT t_ok('V56 a new customer is coded by its SAP code',
  code = '300001' AND contact_name = 'คุณเอ' AND lat = 13.7286) FROM customers WHERE sap_code = '300001';
SELECT t_ok('V56 the file address becomes the primary site',
  s.is_primary AND s.address = 'สีลม' AND s.lng = 100.534)
  FROM fish_customer_sites s JOIN customers c ON c.id = s.customer_id WHERE c.sap_code = '300001';
SELECT t_ok('V56 no address and no point, no site',
  NOT EXISTS (SELECT 1 FROM fish_customer_sites s JOIN customers c ON c.id = s.customer_id WHERE c.sap_code = '300002'));
SELECT t_ok('V56 an existing SAP code updates the name and the primary site',
  c.name = 'ร้าน เอ (ชื่อใหม่)' AND s.address = 'บางนา ซอย 1'
  AND (SELECT count(*) FROM fish_customer_sites WHERE customer_id = c.id) = 2)
  FROM customers c JOIN fish_customer_sites s ON s.customer_id = c.id AND s.is_primary WHERE c.sap_code = '100001';
SELECT t_ok('V56 a v1 customer coded like the SAP code is adopted; blanks keep old values',
  c.sap_code = '200001' AND c.phone = '021111111' AND c.name = 'ลูกค้าเก่า v1 มีรหัสแล้ว')
  FROM customers c WHERE c.code = '200001';
SELECT t_ok('V56 re-importing the same file creates nothing new',
  fn2_import_customers('[{"sap_code":"300001","name":"ร้านใหม่ หนึ่ง"}]') = '{"inserted":0,"updated":1}'::jsonb);

-- ── Search (FR2-0.4) ──
SELECT t_as('sales');
SELECT t_ok('V56 search needs two characters',
  NOT EXISTS (SELECT 1 FROM fn2_search_customers('3')) AND NOT EXISTS (SELECT 1 FROM fn2_search_customers(' ')));
SELECT t_ok('V56 search matches the SAP code, exact first',
  (array_agg(sap_code ORDER BY ordinality))[1] = '300001')
  FROM fn2_search_customers('300001') WITH ORDINALITY;
SELECT t_ok('V56 search matches part of the name',
  string_agg(sap_code, ',' ORDER BY sap_code) = '300001,300002', string_agg(sap_code, ',' ORDER BY sap_code))
  FROM fn2_search_customers('ร้านใหม่');
SELECT t_ok('V56 search skips customers with no SAP code',
  NOT EXISTS (SELECT 1 FROM fn2_search_customers('R-ARI')) AND NOT EXISTS (SELECT 1 FROM fn2_search_customers('อารีย์')));
SELECT t_ok('V56 a typed percent sign is literal',
  NOT EXISTS (SELECT 1 FROM fn2_search_customers('%%')));
SELECT t_as('admin');
UPDATE customers SET is_active = false WHERE sap_code = '300002';
SELECT t_as('sales');
SELECT t_ok('V56 search skips inactive customers',
  NOT EXISTS (SELECT 1 FROM fn2_search_customers('ร้านใหม่ สอง')));
SELECT t_as('logistics');
SELECT t_ok('V56 every Fish role may search',
  EXISTS (SELECT 1 FROM fn2_search_customers('300001')));
SELECT t_as('purchase2');
SELECT t_ok('V56 another tenant finds none of these customers',
  NOT EXISTS (SELECT 1 FROM fn2_search_customers('300001')));
SELECT set_config('request.jwt.claim.sub', '', false);
SELECT t_err('V56 search needs a signed-in Fish user', $$SELECT * FROM fn2_search_customers('300001')$$, 'E_FORBIDDEN');

RESET ROLE;
