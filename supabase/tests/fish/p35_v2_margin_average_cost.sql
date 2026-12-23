-- v75 tests (SmartFishFlow v2, R20): the cost of a sale is pieces × the average
-- kg received × cost per kg. Run through run.sh after p34. p31 left one lot
-- bought by the kg with 2 pieces issued: 8 pieces came as 12 kg (1.5 kg each)
-- at 110 baht/kg, and production weighed the two at 3.2 kg.
\set ON_ERROR_STOP 1

RESET ROLE;
SET ROLE authenticated;
SELECT t_as('executive');
CREATE TEMP TABLE m0 AS SELECT * FROM rpt2_margin(NULL, NULL, 'species');
RESET ROLE;

SET client_min_messages = warning;
\ir ../../migration_v75.sql
\ir ../../migration_v75.sql
RESET client_min_messages;

SELECT t_ok('V75 the report keeps its grants and pins its search_path',
  has_function_privilege('authenticated', 'public.rpt2_margin(date,date,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.rpt2_margin(date,date,text)', 'EXECUTE')
  AND (SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=public, pg_temp'] FROM pg_proc p
        WHERE p.oid = 'public.rpt2_margin(date,date,text)'::regprocedure));
SELECT t_ok('V75 the fixture: 2 issued pieces of a per-kg lot, weighing 3.2 kg',
  count(*) = 2 AND SUM(w.weight_kg) = 3.2, format('%s %s', count(*), SUM(w.weight_kg)))
  FROM fish_piece_weights w
  JOIN fish_production_orders po ON po.id = w.po_id
  JOIN fish_so_lines sl          ON sl.id = po.so_line_id
  JOIN fish_booking_lines bl     ON bl.id = sl.booking_line_id
  JOIN fish_lot_groups g         ON g.id = bl.lot_group_id
 WHERE w.issued_at IS NOT NULL AND g.cost_per_kg IS NOT NULL
   AND w.company_id = '00000000-0000-0000-0000-000000000001';

SET ROLE authenticated;
SELECT t_as('executive');
CREATE TEMP TABLE m1 AS SELECT * FROM rpt2_margin(NULL, NULL, 'species');
-- 3.2 kg × 110 = 352 before, 2 × 1.5 kg × 110 = 330 now; per-piece lots do not move.
SELECT t_ok('V75 cost = pieces × average kg × cost per kg, and nothing else moves the cost',
  (SELECT SUM(cost_amount) FROM m0) - (SELECT SUM(cost_amount) FROM m1) = 22.00,
  ((SELECT SUM(cost_amount) FROM m0) - (SELECT SUM(cost_amount) FROM m1))::TEXT);
SELECT t_ok('V75 the customer side is untouched: sales, kg and pieces stay as weighed',
  NOT EXISTS (SELECT 1 FROM m0 FULL JOIN m1 USING (group_key)
               WHERE (m0.sales_amount, m0.issued_kg, m0.pcs, m0.so_count)
                     IS DISTINCT FROM (m1.sales_amount, m1.issued_kg, m1.pcs, m1.so_count)));
SELECT t_ok('V75 gross profit = sales - cost', bool_and(gross_profit = sales_amount - cost_amount)) FROM m1;
SELECT t_ok('V75 every grouping totals the same cost',
  (SELECT count(DISTINCT t) = 1 FROM (
     SELECT (SELECT SUM(cost_amount) FROM rpt2_margin(NULL, NULL, k)) AS t
       FROM unnest(ARRAY['species', 'customer', 'spec', 'day', 'week', 'month']) k) x));
SELECT t_as('sales');
SELECT t_err('V75 sales still cannot read cost', 'SELECT * FROM rpt2_margin()', 'E_FORBIDDEN');
RESET ROLE;
