-- v68 tests (SmartFishFlow v2, R12): an invoice per delivery, priced on the
-- weighed fish with VAT 7 %. Run through run.sh after p27, whose lot "R10"
-- it reuses: group 1–2 กก. has 5 free pieces and an approved round of
-- 300 baht/kg (p26); the R5 options add 5 baht/kg, so the line sells at 305.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''
\set SNAPPER '''20000000-0000-0000-0000-000000000001'''

RESET ROLE;
SET client_min_messages = warning;
\ir ../../migration_v68.sql
\ir ../../migration_v68.sql
RESET client_min_messages;

SELECT t_ok('V68 the invoice RPCs are for signed-in users only and pin their search_path',
  has_function_privilege('authenticated', 'public.fn2_issue_invoice(uuid)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.fn2_void_invoice(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_issue_invoice(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.fn2_void_invoice(uuid,text)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.fn_trg_piece_weight_invoiced()', 'EXECUTE')
  AND (SELECT bool_and(p.proconfig @> ARRAY['search_path=public, pg_temp']) FROM pg_proc p
        WHERE p.proname IN ('fn2_issue_invoice', 'fn2_void_invoice', 'fn_trg_piece_weight_invoiced')));
SELECT t_ok('V68 clients cannot write fish_invoices and anon cannot read it',
  NOT has_table_privilege('authenticated', 'public.fish_invoices', 'INSERT')
  AND NOT has_table_privilege('authenticated', 'public.fish_invoices', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.fish_invoices', 'DELETE')
  AND NOT has_table_privilege('anon', 'public.fish_invoices', 'SELECT')
  AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.fish_invoices'::regclass));

SELECT id AS lot1 FROM auction_lots WHERE source_name = 'R10' AND total_pcs IS NOT NULL \gset
SELECT g.id AS g12 FROM fish_lot_groups g JOIN fish_weight_classes w ON w.id = g.weight_class_id
 WHERE g.lot_id = :'lot1' AND w.name = '1–2 กก.' \gset
SELECT id AS k1 FROM customers WHERE code = 'BK-1' \gset
SELECT id AS s1 FROM fish_customer_sites WHERE customer_id = :'k1' AND name = 'หน้าร้าน' \gset
SELECT id AS ot1 FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 แล่' \gset
SELECT id AS opk FROM fish_cut_options WHERE company_id = :NSL AND name = 'R5 ลัง' \gset
SELECT (current_date + 2)::TEXT AS d1 \gset

SET ROLE authenticated;

-- ── A sold, weighed and closed order with a delivery ──
SELECT t_as('sales');
CREATE TEMP TABLE ibk AS SELECT * FROM fn2_book(:'k1',
  jsonb_build_array(jsonb_build_object('lot_group_id', :'g12', 'pcs', 2, 'schedules', jsonb_build_array(
    jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)))), NULL);
SELECT id AS ibl FROM fish_booking_lines WHERE booking_id = (SELECT id FROM ibk) \gset
CREATE TEMP TABLE iso AS SELECT * FROM fn2_create_so((SELECT id FROM ibk));
SELECT id AS so FROM iso \gset
SELECT fn2_set_so_line(:'so', :'ibl', 2,
  jsonb_build_array(jsonb_build_object('tier', 'TIER1_CUT', 'option_id', :'ot1'),
                    jsonb_build_object('tier', 'PACKING', 'option_id', :'opk')),
  jsonb_build_array(jsonb_build_object('delivery_date', :'d1', 'site_id', :'s1', 'pcs', 2)));
SELECT fn2_confirm_so(:'so');
SELECT p.id AS po FROM fish_production_orders p WHERE p.so_id = :'so' \gset

SELECT t_as('production');
SELECT fn2_weigh(:'po', 1.234);
SELECT fn2_weigh(:'po', 1.5);
SELECT fn2_issue(:'po');
SELECT fn2_record_output(:'po', 2.0, 0.7, NULL);
SELECT fn2_complete_production(:'po');

SELECT t_as('logistics');
CREATE TEMP TABLE idl AS SELECT * FROM fn2_plan_delivery(:'po', :'d1', 1);
SELECT id AS dl FROM idl \gset

-- ── Who may issue ──
SELECT t_as('production');
SELECT t_err('V68 production cannot issue an invoice', format('SELECT fn2_issue_invoice(%L)', :'dl'), 'E_FORBIDDEN');
SELECT t_as('sales2');
SELECT t_err('V68 sales cannot invoice another salesperson''s order',
  format('SELECT fn2_issue_invoice(%L)', :'dl'), 'E_FORBIDDEN');
SELECT t_ok('V68 nor see its invoices', (SELECT count(*) FROM fish_invoices) = 0);
SELECT t_as('logistics');
SELECT t_err('V68 an unknown delivery is not found', format('SELECT fn2_issue_invoice(%L)', gen_random_uuid()), 'E_NOT_FOUND');

-- ── Issue: weighed kg × price/kg, VAT 7 % on top ──
CREATE TEMP TABLE inv1 AS SELECT * FROM fn2_issue_invoice(:'dl');
SELECT id AS inv1 FROM inv1 \gset
SELECT t_ok('V68 the invoice is priced on the weighed kg with VAT 7 %',
  pcs = 2 AND weight_kg = 2.734 AND price_per_kg = 305 AND subtotal = 833.87
  AND vat_rate = 7 AND vat_amount = 58.37 AND total = 892.24 AND status = 'ISSUED',
  format('%s %s %s %s %s %s', pcs, weight_kg, price_per_kg, subtotal, vat_amount, total))
  FROM inv1;
SELECT t_ok('V68 it is numbered INV and keeps the customer, site and item as they were',
  invoice_no ~ '^INV-\d{8}-\d{3}$' AND customer_name IS NOT NULL AND site_name = 'หน้าร้าน'
  AND item_text LIKE '%1–2 กก.%' AND spec_text LIKE '%R5 แล่%' AND created_by IS NOT NULL
  AND issue_date IS NOT NULL, format('%s | %s | %s', invoice_no, item_text, spec_text))
  FROM inv1;
RESET ROLE;
SELECT t_ok('V68 the subtotal is the order''s weighed amount',
  (SELECT subtotal FROM inv1) = (SELECT total_amount FROM sales_orders WHERE id = :'so'),
  (SELECT total_amount::TEXT FROM sales_orders WHERE id = :'so'));
SET ROLE authenticated;
SELECT t_as('logistics');
SELECT t_err('V68 a delivery is invoiced once', format('SELECT fn2_issue_invoice(%L)', :'dl'), 'E_ALREADY_PROCESSED');

SELECT t_as('sales');
SELECT t_ok('V68 the order''s salesperson sees the invoice', (SELECT count(*) FROM fish_invoices WHERE id = :'inv1') = 1);
SELECT t_as('production');
SELECT t_ok('V68 production does not see invoices', (SELECT count(*) FROM fish_invoices) = 0);

-- ── Weights stay as billed ──
SELECT t_as('admin');
SELECT id AS w1 FROM fish_piece_weights WHERE po_id = :'po' AND weight_kg = 1.234 \gset
SELECT t_err('V68 a billed weight cannot be corrected',
  format('SELECT fn2_update_weight(%L, 1.3)', :'w1'), 'E_INVALID_STATE');

-- ── Void, then issue again ──
SELECT t_as('logistics');
SELECT t_err('V68 logistics cannot void an invoice',
  format('SELECT fn2_void_invoice(%L, %L)', :'inv1', 'ผิด'), 'E_FORBIDDEN');
SELECT t_as('admin');
SELECT t_err('V68 a void needs a reason',
  format('SELECT fn2_void_invoice(%L, %L)', :'inv1', ' '), 'E_INVALID_STATE');
SELECT fn2_void_invoice(:'inv1', 'น้ำหนักตัวแรกผิด');
SELECT t_ok('V68 the void keeps the invoice with its reason and who',
  status = 'VOID' AND void_reason = 'น้ำหนักตัวแรกผิด' AND voided_by IS NOT NULL AND voided_at IS NOT NULL)
  FROM fish_invoices WHERE id = :'inv1';
SELECT t_err('V68 a void invoice cannot be voided again',
  format('SELECT fn2_void_invoice(%L, %L)', :'inv1', 'x'), 'E_ALREADY_PROCESSED');
SELECT fn2_update_weight(:'w1', 1.3);
SELECT t_as('sales');
CREATE TEMP TABLE inv2 AS SELECT * FROM fn2_issue_invoice(:'dl');
SELECT t_ok('V68 the order''s salesperson re-invoices at the corrected weight with a new number',
  weight_kg = 2.8 AND subtotal = 854.00 AND vat_amount = 59.78 AND total = 913.78
  AND invoice_no <> (SELECT invoice_no FROM fish_invoices WHERE id = :'inv1'),
  format('%s %s %s %s', weight_kg, subtotal, vat_amount, total))
  FROM inv2;

RESET ROLE;
SELECT t_ok('V68 the table refuses a second live invoice for one delivery',
  (SELECT count(*) FROM fish_invoices WHERE delivery_id = :'dl' AND status = 'ISSUED') = 1);

-- ── A failed delivery's invoice blocks the replacement until voided ──
SET ROLE authenticated;
SELECT t_as('logistics');
SELECT fn2_update_delivery_status(:'dl', 'DISPATCHED', NULL);
SELECT fn2_fail_delivery(:'dl', 'ลูกค้าปิดร้าน');
CREATE TEMP TABLE idl2 AS SELECT * FROM fn2_plan_delivery(:'po', :'d1', 1);
SELECT id AS dl2 FROM idl2 \gset
SELECT t_err('V68 a replacement delivery is not invoiced while the failed one''s invoice stands',
  format('SELECT fn2_issue_invoice(%L)', :'dl2'), 'E_ALREADY_PROCESSED');
SELECT t_as('admin');
SELECT fn2_void_invoice((SELECT id FROM inv2), 'ส่งใหม่ ออกใบใหม่');
SELECT t_as('logistics');
CREATE TEMP TABLE inv3 AS SELECT * FROM fn2_issue_invoice(:'dl2');
SELECT t_ok('V68 after the void the replacement delivery is invoiced at the same amount',
  delivery_id = :'dl2' AND weight_kg = 2.8 AND total = 913.78, format('%s %s', weight_kg, total))
  FROM inv3;
RESET ROLE;
SELECT t_ok('V68 one live invoice for the production order',
  (SELECT count(*) FROM fish_invoices i JOIN fish_deliveries d ON d.id = i.delivery_id
    WHERE d.po_id = :'po' AND i.status = 'ISSUED') = 1);
RESET ROLE;
