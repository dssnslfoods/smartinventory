-- v50 tests: an executive sets a lot's price directly with no reason. Run
-- through run.sh after p10_booking.sql.
\set ON_ERROR_STOP 1
\set SN '''20000000-0000-0000-0000-000000000001'''

SET ROLE authenticated;

SELECT t_as('purchase');
CREATE TEMP TABLE q1 AS SELECT * FROM fn_create_lot(current_date, :SN, 'p11', 40, 50, 0);
SELECT fn_receive_lot((SELECT id FROM q1), 40);

SELECT t_as('executive');
CREATE TEMP TABLE q_empty AS SELECT * FROM fn_set_lot_price((SELECT id FROM q1), 70, '');
SELECT t_ok('v50 empty reason accepted, stored as NULL',
  status = 'APPROVED' AND source = 'DIRECT' AND approved_price_per_kg = 70 AND decision_note IS NULL) FROM q_empty;
CREATE TEMP TABLE q_blank AS SELECT * FROM fn_set_lot_price((SELECT id FROM q1), 72, '   ');
SELECT t_ok('v50 blank reason stored as NULL', decision_note IS NULL AND approved_price_per_kg = 72) FROM q_blank;
SELECT t_ok('v50 previous direct price SUPERSEDED', status = 'SUPERSEDED') FROM price_requests WHERE id = (SELECT id FROM q_empty);
CREATE TEMP TABLE q_null AS SELECT * FROM fn_set_lot_price((SELECT id FROM q1), 74, NULL);
SELECT t_ok('v50 NULL reason accepted', decision_note IS NULL AND approved_price_per_kg = 74) FROM q_null;
CREATE TEMP TABLE q_given AS SELECT * FROM fn_set_lot_price((SELECT id FROM q1), 75, '  ตามตลาด ');
SELECT t_ok('v50 a given reason is still kept, trimmed', decision_note = 'ตามตลาด') FROM q_given;
SELECT t_ok('v50 one APPROVED price per lot', count(*) = 1)
  FROM price_requests WHERE lot_id = (SELECT id FROM q1) AND status = 'APPROVED';
SELECT t_err('v50 negative price still refused', format($$SELECT fn_set_lot_price(%L, -1, '')$$, (SELECT id FROM q1)), 'E_QTY_INVALID');

SELECT t_as('ho_sales');
SELECT t_err('v50 ho_sales still cannot set price', format($$SELECT fn_set_lot_price(%L, 60, '')$$, (SELECT id FROM q1)), 'E_FORBIDDEN');

RESET ROLE;
SELECT t_ok('v50 anon cannot execute', NOT has_function_privilege('anon', 'public.fn_set_lot_price(uuid,numeric,text)', 'EXECUTE'));
