-- scripts/fish-clear-transactions.sql, run by run.sh on a copy of the finished
-- test database that holds the first tenant only.
\set ON_ERROR_STOP 1
\set NSL '''00000000-0000-0000-0000-000000000001'''

-- Everything outside the cleared tables, hashed: master data, users, settings
-- and every other table must come out byte for byte the same.
CREATE FUNCTION pg_temp.others() RETURNS TABLE (t TEXT, h TEXT) LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname IN ('public', 'auth') AND c.relkind = 'r'
              AND c.relname NOT IN ('auction_lots', 'fish_lot_groups', 'pool_ledger', 'price_requests', 'fish_price_rounds',
                'fish_demands', 'allocations', 'fish_bookings', 'fish_booking_lines', 'fish_schedules',
                'sales_orders', 'sales_order_lines', 'sales_order_processing', 'fish_so_lines', 'fish_so_line_options',
                'production_orders', 'production_order_lines', 'fish_production_orders', 'fish_piece_weights',
                'deliveries', 'delivery_events', 'fish_deliveries', 'fish_delivery_events', 'fish_invoices',
                'notifications', 'doc_sequences', 'fish_audit_log', 't_results') LOOP
    t := r.nspname || '.' || r.relname;
    EXECUTE format('SELECT md5(COALESCE(string_agg(x::text, ''|'' ORDER BY x::text), '''')) FROM %I.%I x', r.nspname, r.relname) INTO h;
    RETURN NEXT;
  END LOOP;
END $$;
CREATE TEMP TABLE before AS SELECT * FROM pg_temp.others();
SELECT count(*) AS lots0 FROM auction_lots \gset
SELECT count(*) AS led0 FROM pool_ledger \gset
SELECT count(*) AS log0 FROM fish_audit_log \gset
INSERT INTO notifications (company_id, user_id, title, link)
SELECT :NSL, id, 'not fish', '/inventory' FROM auth.users ORDER BY id LIMIT 1;
SELECT count(*) AS other_notes FROM notifications WHERE link IS NULL OR link NOT LIKE '/fish/%' \gset

\ir ../../../scripts/fish-clear-transactions.sql

SELECT t_ok('CLEAR there was something to clear', :lots0 > 0 AND :led0 > 0, format('%s %s', :lots0, :led0));
SELECT t_ok('CLEAR nothing is left in any listed table', count(*) = 27 AND bool_and(rows_left = 0), count(*)::TEXT) FROM fish_clear_result;
SELECT t_ok('CLEAR every other table is unchanged',
  NOT EXISTS (SELECT 1 FROM before b FULL JOIN pg_temp.others() a USING (t) WHERE a.h IS DISTINCT FROM b.h),
  (SELECT string_agg(t, ',') FROM before b FULL JOIN pg_temp.others() a USING (t) WHERE a.h IS DISTINCT FROM b.h));
SELECT t_ok('CLEAR notifications of anything else stay', count(*) = :other_notes) FROM notifications;
SELECT t_ok('CLEAR the audit log keeps its history and gains one line', count(*) = :log0 + 1) FROM fish_audit_log;
SELECT n.nspname AS bk FROM pg_namespace n WHERE n.nspname LIKE 'fish_backup_%' \gset
SELECT t_ok('CLEAR the backup holds the rows, out of reach of the API',
  (SELECT count(*) FROM :"bk".auction_lots) = :lots0 AND (SELECT count(*) FROM :"bk".pool_ledger) = :led0
  AND NOT has_schema_privilege('anon', :'bk', 'USAGE') AND NOT has_schema_privilege('authenticated', :'bk', 'USAGE'));

-- The ledger is append-only again, and the flow starts from 001.
SELECT id AS cls, species_id AS sp FROM fish_weight_classes WHERE company_id = :NSL AND is_active ORDER BY id LIMIT 1 \gset
SET ROLE authenticated;
SELECT t_as('purchase');
CREATE TEMP TABLE nl AS SELECT * FROM fn2_create_lot(current_date, :'sp', 'หลังล้าง', 0, NULL,
  jsonb_build_array(jsonb_build_object('weight_class_id', :'cls', 'pcs', 5, 'price_per_kg', 100)));
SELECT fn2_receive_lot((SELECT id FROM nl), (SELECT jsonb_agg(jsonb_build_object('lot_group_id', g.id, 'pcs', 5, 'kg', 7))
  FROM fish_lot_groups g WHERE g.lot_id = (SELECT id FROM nl)));
RESET ROLE;
SELECT t_ok('CLEAR a new lot is numbered 001 and can be received', lot_no LIKE 'LOT-%-001' AND status = 'IN_POOL', lot_no) FROM auction_lots;
SELECT t_err('CLEAR the ledger still refuses TRUNCATE', 'TRUNCATE pool_ledger', 'E_FORBIDDEN');
SELECT t_err('CLEAR the ledger still refuses DELETE', 'DELETE FROM pool_ledger', 'E_FORBIDDEN');
