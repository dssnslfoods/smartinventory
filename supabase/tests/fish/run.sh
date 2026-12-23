#!/usr/bin/env bash
# Fish MRP database tests on a throwaway local Postgres 17 cluster.
#
#   supabase/tests/fish/run.sh
#
# Stubs the Supabase pieces the migrations need (00_stub.sql), applies v12,
# v13, v14 and every phase migration (each twice, to prove it is
# idempotent), seeds two tenants with one user per Fish MRP role
# (01_seed.sql), then runs the phase tests.
# Each test records a row in t_results; the script fails if any row is false.
# Nothing here touches a real Supabase project.
#
# The cluster lives in a fresh mktemp directory and is stopped on exit; the
# directory itself is left for the OS to clean up.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
PORT="${PGTEST_PORT:-55432}"
WORK="$(mktemp -d -t fishmrp-test)"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

stop_cluster() { pg_ctl -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; }
trap stop_cluster EXIT

initdb -D "$WORK/data" -U postgres --auth=trust --locale=C --encoding=UTF8 >/dev/null
pg_ctl -D "$WORK/data" -o "-p $PORT -k $WORK -c wal_level=logical" -l "$WORK/log.txt" -w start >/dev/null
createdb -h "$WORK" -p "$PORT" -U postgres fish

P() { psql -h "$WORK" -p "$PORT" -U postgres -d fish -v ON_ERROR_STOP=1 -q "$@"; }

P -f "$HERE/00_stub.sql"
# NOTICEs are silenced, errors are not: a migration that fails stops the run.
for m in v12 v13 v14 v27 v27 v28 v28 v29 v29 v30 v30 v31 v31 v32 v32 v33 v33 v34 v34 v36 v45 v45 v46 v46 v47 v47 v48 v48 v49 v49 v50 v50 v51 v51 v52 v52 v53 v53 v54 v54; do
  PGOPTIONS='-c client_min_messages=warning' P -f "$ROOT/supabase/migration_$m.sql"
done
P -f "$HERE/01_seed.sql"
P -f "$HERE/../helper_names.sql"
CONTROL=$(P -At -c "SELECT count(*) > 0 FROM user_profiles WHERE t_helper_drift(id) LIKE '%app_is_super_admin%'")
for _ in 1 2; do PGOPTIONS='-c client_min_messages=warning' P -f "$ROOT/supabase/migration_v38.sql"; done
P -c "SELECT t_ok('v38 control', '$CONTROL' = 't')" >/dev/null
P -f "$HERE/helper_names.sql" >/dev/null
# P8 runs its golden path on a copy that no other phase has written to.
createdb -h "$WORK" -p "$PORT" -U postgres -T fish golden
createdb -h "$WORK" -p "$PORT" -U postgres -T fish lockrace
createdb -h "$WORK" -p "$PORT" -U postgres -T fish demo
P -f "$HERE/p2_lots.sql" >/dev/null

# Concurrency (P2 DoD "stock can never go negative"): two admin sessions each
# take 50 kg from a lot holding 90 kg. A holds the lot lock for 2 s; B must
# wait for it, then fail with E_INSUFFICIENT_STOCK.
LOT=$(P -At -c "SELECT id FROM auction_lots WHERE source_name = 'มหาชัย'")
P -At -c "SET ROLE authenticated" -c "SELECT t_as('admin')" \
  -c "BEGIN; SELECT fn_adjust_pool('$LOT', -50, 'A'); SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
B_OUT=$(P -At -c "SET ROLE authenticated" -c "SELECT t_as('admin')" \
  -c "SELECT fn_adjust_pool('$LOT', -50, 'B')" 2>&1 || true)
wait
if printf '%s' "$B_OUT" | grep -q E_INSUFFICIENT_STOCK; then B_OK=true; else B_OK=false; fi
P -c "SELECT t_ok('CONCURRENCY second -50 refused', $B_OK)" >/dev/null
P -c "SELECT t_ok('CONCURRENCY on_hand never negative', sum(qty_kg) = 40, sum(qty_kg)::text)
      FROM pool_ledger WHERE lot_id = '$LOT'" >/dev/null

P -f "$HERE/p3_pricing.sql" >/dev/null
P -f "$HERE/p4_allocations.sql" >/dev/null

# Concurrency (P4 DoD, BR-03): two allocators each allocate 60 kg of a lot
# holding 100 kg. A holds the lot lock for 2 s; B must wait, then fail with
# E_INSUFFICIENT_STOCK, so the two never exceed available_kg together.
CLOT=$(P -At -c "SELECT id FROM auction_lots WHERE source_name = 'p4-concurrency'")
SALES=10000000-0000-0000-0000-000000000003
# v49: an allocation needs a demand naming a customer. Temp tables do not
# cross sessions, so this one is carried in a shell variable.
CDMD=$(P -At -c "SET ROLE authenticated; SELECT t_as('sales'); \
  SELECT (fn_create_demand('20000000-0000-0000-0000-000000000001', 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'C001'))).id" | tail -1)
P -At -c "SET ROLE authenticated" -c "SELECT t_as('ho_sales')" \
  -c "BEGIN; SELECT fn_allocate('$CLOT', '$SALES', 60, '$CDMD'); SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
B_OUT=$(P -At -c "SET ROLE authenticated" -c "SELECT t_as('purchase')" \
  -c "SELECT fn_allocate('$CLOT', '$SALES', 60, '$CDMD')" 2>&1 || true)
wait
if printf '%s' "$B_OUT" | grep -q E_INSUFFICIENT_STOCK; then B_OK=true; else B_OK=false; fi
P -c "SELECT t_ok('CONCURRENCY second 60 kg allocation refused', $B_OK)" >/dev/null
P -c "SELECT t_as('admin')" \
  -c "SELECT t_ok('CONCURRENCY held never exceeds on-hand', held_kg = 60 AND available_kg = 40, held_kg || '/' || available_kg)
      FROM fn_pool_balance_rows() WHERE lot_id = '$CLOT'" >/dev/null

P -f "$HERE/p5_orders.sql" >/dev/null
P -f "$HERE/p6_production.sql" >/dev/null

# Concurrency (BR-09): two production sessions each issue 25 kg against one
# 40 kg line. A holds the locks for 2 s; B must wait, then fail with
# E_QTY_INVALID (only 15 kg left), so the line never exceeds its plan.
PLINE=$(P -At -c "SELECT pol.id FROM production_order_lines pol JOIN auction_lots l ON l.id = pol.lot_id WHERE l.source_name = 'p6-concurrency'")
P -At -c "SET ROLE authenticated" -c "SELECT t_as('production')" \
  -c "BEGIN; SELECT fn_issue_fish('$PLINE', 25); SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
B_OUT=$(P -At -c "SET ROLE authenticated" -c "SELECT t_as('admin')" \
  -c "SELECT fn_issue_fish('$PLINE', 25)" 2>&1 || true)
wait
if printf '%s' "$B_OUT" | grep -q E_QTY_INVALID; then B_OK=true; else B_OK=false; fi
P -c "SELECT t_ok('CONCURRENCY second 25 kg issue refused', $B_OK)" >/dev/null
P -c "SELECT t_ok('CONCURRENCY line issued 25, ledger −25 once',
        (SELECT issued_qty_kg = 25 FROM production_order_lines WHERE id = '$PLINE')
        AND (SELECT count(*) = 1 AND sum(qty_kg) = -25 FROM pool_ledger WHERE ref_id = '$PLINE'))" >/dev/null

P -f "$HERE/p7_deliveries.sql" >/dev/null

# Concurrency (BR-10): two dispatchers plan a delivery for one SO at once. A
# holds the SO lock for 2 s; B must wait, then fail with E_INVALID_STATE.
RSO=$(P -At -c "SELECT id FROM sales_orders WHERE status = 'READY_TO_SHIP'")
P -At -c "SET ROLE authenticated" -c "SELECT t_as('logistics')" \
  -c "BEGIN; SELECT fn_plan_delivery('$RSO', current_date); SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
B_OUT=$(P -At -c "SET ROLE authenticated" -c "SELECT t_as('admin')" \
  -c "SELECT fn_plan_delivery('$RSO', current_date)" 2>&1 || true)
wait
if printf '%s' "$B_OUT" | grep -q E_INVALID_STATE; then B_OK=true; else B_OK=false; fi
P -c "SELECT t_ok('CONCURRENCY second delivery plan refused', $B_OK)" >/dev/null
P -c "SELECT t_ok('CONCURRENCY one live delivery for the SO', count(*) = 1) FROM deliveries WHERE so_id = '$RSO' AND status <> 'FAILED'" >/dev/null

# v45: partial SO lines (after the BR-10 race, which expects one READY_TO_SHIP SO).
P -f "$HERE/p9_partial.sql" >/dev/null
P -f "$HERE/p10_booking.sql" >/dev/null
P -f "$HERE/p11_direct_price.sql" >/dev/null
P -f "$HERE/p12_processing.sql" >/dev/null
P -f "$HERE/p13_processing_split.sql" >/dev/null
P -f "$HERE/p14_routing.sql" >/dev/null
P -f "$HERE/p15_road_routing.sql" >/dev/null
P -f "$HERE/p16_v2_masters.sql" >/dev/null
P -f "$HERE/p17_v2_lots.sql" >/dev/null
P -f "$HERE/p18_v2_pricing.sql" >/dev/null
P -f "$HERE/p19_v2_bookings.sql" >/dev/null
P -f "$HERE/p20_v2_orders.sql" >/dev/null
P -f "$HERE/p21_v2_production.sql" >/dev/null
P -f "$HERE/p22_v2_deliveries.sql" >/dev/null
P -f "$HERE/p23_v2_dashboard_cutover.sql" >/dev/null
P -f "$HERE/p24_v2_spec.sql" >/dev/null
P -f "$HERE/p25_customer_delete.sql" >/dev/null
P -f "$HERE/p26_v2_pieces_cost.sql" >/dev/null
P -f "$HERE/p27_v2_adjust_pool.sql" >/dev/null
P -f "$HERE/p28_v2_invoice.sql" >/dev/null
P -f "$HERE/p29_v2_stop_order.sql" >/dev/null
P -f "$HERE/p30_v2_production_summary.sql" >/dev/null
P -f "$HERE/p32_v2_sale_price.sql" >/dev/null
P -f "$HERE/p31_v2_cost_per_kg.sql" >/dev/null
P -f "$HERE/p33_v2_species_price.sql" >/dev/null
P -f "$HERE/p34_v2_booking_sale_price.sql" >/dev/null
P -f "$HERE/p35_v2_margin_average_cost.sql" >/dev/null
P -f "$HERE/p36_v2_print_weigh_sheet.sql" >/dev/null

# v76: two sessions print the same order while a third holds it for 1 s. One
# print is the first, the other a reprint, and the pool loses the piece once.
PE=$(P -At -c "SELECT id FROM fish_production_orders WHERE printed_at IS NULL AND status = 'PLANNED' ORDER BY created_at DESC LIMIT 1")
P -c "BEGIN; SELECT 1 FROM fish_production_orders WHERE id = '$PE' FOR UPDATE; SELECT pg_sleep(1); COMMIT;" >/dev/null &
sleep 0.3
for u in production admin; do
  P -At -c "SET ROLE authenticated" -c "SELECT t_as('$u')" \
    -c "SELECT 'first=' || fn2_print_weigh_sheets(ARRAY['$PE']::uuid[])" >"$WORK/pr_$u.txt" 2>&1 &
done
wait || true
PR_OUT=$(cat "$WORK/pr_production.txt" "$WORK/pr_admin.txt" | grep first= | sort | tr '\n' ' ')
PR_LED=$(P -At -c "SELECT count(*) || '/' || sum(qty_pcs) FROM pool_ledger WHERE ref_id = '$PE'")
P -c "SELECT t_ok('CONCURRENCY v2 two prints of one order cut the pool once', '$PR_OUT' = 'first=0 first=1 ' AND '$PR_LED' = '1/-1', '$PR_OUT $PR_LED')" >/dev/null

# Lock order (v34), on a third copy: one order with output recorded, then a
# further issue and a close at once. A separate session holds the allocation so
# that the issue is already part-way when the close starts.
R() { psql -h "$WORK" -p "$PORT" -U postgres -d lockrace -v ON_ERROR_STOP=1 -q -At "$@"; }
R >/dev/null <<SQL
INSERT INTO customers (company_id, code, name) VALUES ('00000000-0000-0000-0000-000000000001', 'R1', 'race');
SET ROLE authenticated;
SELECT t_as('admin');
CREATE TEMP TABLE l AS SELECT * FROM fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'race', 50, 50, 0);
SELECT fn_receive_lot((SELECT id FROM l), 50);
SELECT fn_set_lot_price((SELECT id FROM l), 80, 'race');
SELECT t_as('sales');
CREATE TEMP TABLE rd AS SELECT * FROM fn_create_demand('20000000-0000-0000-0000-000000000001', 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'R1'));
SELECT t_as('admin');
CREATE TEMP TABLE a AS SELECT * FROM fn_allocate((SELECT id FROM l), '$SALES', 40, (SELECT id FROM rd));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM a));
CREATE TEMP TABLE s AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'R1'), current_date);
SELECT fn_add_so_line((SELECT id FROM s), (SELECT id FROM a));
SELECT t_cover((SELECT id FROM s));
SELECT fn_confirm_so((SELECT id FROM s));
SELECT t_as('production');
SELECT fn_issue_fish((SELECT po_line_id FROM v_so_for_production), 25);
SELECT fn_record_output((SELECT po_line_id FROM v_so_for_production), 20);
SQL
read -r RLINE RPO RALLOC <<<"$(R -F ' ' -c "SELECT id, po_id, allocation_id FROM production_order_lines")"
R -c "BEGIN; SELECT 1 FROM allocations WHERE id = '$RALLOC' FOR UPDATE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
R -c "SET ROLE authenticated" -c "SELECT t_as('production')" -c "SELECT fn_issue_fish('$RLINE', 5)" >"$WORK/issue.txt" 2>&1 &
sleep 0.5
R -c "SET ROLE authenticated" -c "SELECT t_as('admin')" -c "SELECT fn_complete_production('$RPO')" >"$WORK/close.txt" 2>&1 || true
wait || true
if grep -q deadlock "$WORK/issue.txt" "$WORK/close.txt"; then L_OK=false; else L_OK=true; fi
P -c "SELECT t_ok('CONCURRENCY issue and close do not deadlock', $L_OK)" >/dev/null
B_OUT=$(R -c "SELECT (SELECT issued_qty_kg FROM production_order_lines) || ' ' || (SELECT status FROM production_orders) || ' ' || (SELECT status FROM allocations)")
P -c "SELECT t_ok('CONCURRENCY issue then close both took effect', '$B_OUT' = '30.000 COMPLETED CONSUMED', '$B_OUT')" >/dev/null

# v45/v48: two SOs each hold two of the same lot's bookings, listed in
# opposite orders. A third session holds the lowest-id booking for 2 s while
# both confirm; without one lock order they deadlock when it lets go. (Before
# v48 the two SOs shared one booking; a partial line now hands the rest back,
# so one booking can only ever be on one open SO.)
R >/dev/null <<SQL
SET ROLE authenticated;
SELECT t_as('admin');
CREATE TEMP TABLE l2 AS SELECT * FROM fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'race2', 40, 50, 0);
SELECT fn_receive_lot((SELECT id FROM l2), 40);
SELECT fn_set_lot_price((SELECT id FROM l2), 80, 'race2');
SELECT t_as('sales');
CREATE TEMP TABLE rd2 AS SELECT * FROM fn_create_demand('20000000-0000-0000-0000-000000000001', 100000, current_date + 30, (SELECT id FROM customers WHERE code = 'R1'));
SELECT t_as('admin');
CREATE TEMP TABLE aa AS SELECT * FROM fn_allocate((SELECT id FROM l2), '$SALES', 10, (SELECT id FROM rd2));
CREATE TEMP TABLE ab AS SELECT * FROM fn_allocate((SELECT id FROM l2), '$SALES', 10, (SELECT id FROM rd2));
CREATE TEMP TABLE ac AS SELECT * FROM fn_allocate((SELECT id FROM l2), '$SALES', 10, (SELECT id FROM rd2));
CREATE TEMP TABLE ad AS SELECT * FROM fn_allocate((SELECT id FROM l2), '$SALES', 10, (SELECT id FROM rd2));
SELECT t_as('sales');
SELECT fn_confirm_allocation((SELECT id FROM aa));
SELECT fn_confirm_allocation((SELECT id FROM ab));
SELECT fn_confirm_allocation((SELECT id FROM ac));
SELECT fn_confirm_allocation((SELECT id FROM ad));
CREATE TEMP TABLE s1 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'R1'), current_date, 'race-s1');
CREATE TEMP TABLE s2 AS SELECT * FROM fn_create_so((SELECT id FROM customers WHERE code = 'R1'), current_date, 'race-s2');
SELECT fn_add_so_line((SELECT id FROM s1), (SELECT id FROM aa), 10);
SELECT fn_add_so_line((SELECT id FROM s1), (SELECT id FROM ab), 10);
SELECT fn_add_so_line((SELECT id FROM s2), (SELECT id FROM ad), 10);
SELECT fn_add_so_line((SELECT id FROM s2), (SELECT id FROM ac), 10);
SQL
S1=$(R -c "SELECT id FROM sales_orders WHERE delivery_address = 'race-s1'")
S2=$(R -c "SELECT id FROM sales_orders WHERE delivery_address = 'race-s2'")
LOCK_FIRST=$(R -c "SELECT id FROM allocations WHERE lot_id = (SELECT id FROM auction_lots WHERE source_name = 'race2') ORDER BY id LIMIT 1")
R -c "BEGIN; SELECT 1 FROM allocations WHERE id = '$LOCK_FIRST' FOR UPDATE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
R -c "SET ROLE authenticated" -c "SELECT t_as('sales')" -c "SELECT t_cover('$S1')" -c "SELECT fn_confirm_so('$S1')" >"$WORK/c1.txt" 2>&1 &
R -c "SET ROLE authenticated" -c "SELECT t_as('sales')" -c "SELECT t_cover('$S2')" -c "SELECT fn_confirm_so('$S2')" >"$WORK/c2.txt" 2>&1 &
wait || true
if grep -q deadlock "$WORK/c1.txt" "$WORK/c2.txt"; then D_OK=false; else D_OK=true; fi
P -c "SELECT t_ok('CONCURRENCY shared allocations: two confirms do not deadlock', $D_OK)" >/dev/null
C_OUT=$(R -c "SELECT count(*) FROM sales_orders WHERE delivery_address LIKE 'race-s_' AND status = 'CONFIRMED'")
P -c "SELECT t_ok('CONCURRENCY shared allocations: both SOs confirmed', '$C_OUT' = '2', '$C_OUT')" >/dev/null

# v46: two sales users book 60 kg each of the same 100 kg lot, the second
# also booking a second lot in the opposite order. A third session holds the
# first lot for 2 s. Neither may deadlock, and together they book exactly the
# 100 kg there is: the later one gets 40.
R >/dev/null <<SQL
SET ROLE authenticated;
SELECT t_as('admin');
CREATE TEMP TABLE k1 AS SELECT * FROM fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'book-race-1', 100, 50, 0);
CREATE TEMP TABLE k2 AS SELECT * FROM fn_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'book-race-2', 100, 50, 0);
SELECT fn_receive_lot((SELECT id FROM k1), 100);
SELECT fn_receive_lot((SELECT id FROM k2), 100);
SELECT fn_set_lot_price((SELECT id FROM k1), 80, 'race');
SELECT fn_set_lot_price((SELECT id FROM k2), 80, 'race');
SQL
RCUST=$(R -c "SELECT id FROM customers WHERE code = 'R1'")
K1=$(R -c "SELECT id FROM auction_lots WHERE source_name = 'book-race-1'")
K2=$(R -c "SELECT id FROM auction_lots WHERE source_name = 'book-race-2'")
R -c "BEGIN; SELECT 1 FROM auction_lots WHERE id = '$K1' FOR UPDATE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
R -c "SET ROLE authenticated" -c "SELECT t_as('sales')" \
  -c "SELECT fn_book_lots('[{\"lot_id\":\"$K1\",\"qty_kg\":60},{\"lot_id\":\"$K2\",\"qty_kg\":10}]', NULL, '20000000-0000-0000-0000-000000000001', 70, current_date, '$RCUST')" >"$WORK/b1.txt" 2>&1 &
R -c "SET ROLE authenticated" -c "SELECT t_as('sales2')" \
  -c "SELECT fn_book_lots('[{\"lot_id\":\"$K2\",\"qty_kg\":10},{\"lot_id\":\"$K1\",\"qty_kg\":60}]', NULL, '20000000-0000-0000-0000-000000000001', 70, current_date, '$RCUST')" >"$WORK/b2.txt" 2>&1 &
wait || true
if grep -qi "deadlock\|ERROR" "$WORK/b1.txt" "$WORK/b2.txt"; then K_OK=false; else K_OK=true; fi
P -c "SELECT t_ok('CONCURRENCY two bookings of the same lots: no deadlock, no error', $K_OK)" >/dev/null
K_OUT=$(R -c "SELECT string_agg(qty_kg::TEXT, ',' ORDER BY qty_kg) || ' / ' || sum(qty_kg) FROM allocations WHERE lot_id = '$K1'")
P -c "SELECT t_ok('CONCURRENCY the lot is booked exactly once over: 40 + 60', '$K_OUT' = '40.000,60.000 / 100.000', '$K_OUT')" >/dev/null

# v59: two sales users book pieces of the same two groups in opposite order
# while a third session holds the first group for 2 s. Groups lock in id
# order, so neither deadlocks; 6 + 6 of 10 pieces cannot both fit, so exactly
# one is refused with E_INSUFFICIENT_STOCK and 6 pieces are held.
for m in v55 v56 v57 v58 v59 v60 v61 v62; do
  PGOPTIONS='-c client_min_messages=warning' R -f "$ROOT/supabase/migration_$m.sql" >/dev/null
done
R >/dev/null <<SQL
SET ROLE authenticated;
SELECT t_as('admin');
SELECT fn_set_fish_flow_version('v2');
INSERT INTO fish_weight_classes (company_id, species_id, name, min_kg, max_kg) VALUES
  ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'race-a', 0, 1),
  ('00000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'race-b', 1, 2);
RESET ROLE;
UPDATE customers SET sap_code = 'R-SAP' WHERE code = 'R1';
INSERT INTO fish_customer_sites (company_id, customer_id, name)
  SELECT company_id, id, 'race-site' FROM customers WHERE code = 'R1';
SET ROLE authenticated;
SELECT t_as('purchase');
CREATE TEMP TABLE v AS SELECT * FROM fn2_create_lot(current_date, '20000000-0000-0000-0000-000000000001', 'v2-race', 20, 30, 100, 0, NULL,
  (SELECT jsonb_agg(jsonb_build_object('weight_class_id', id, 'pcs', 10, 'kg', 15)) FROM fish_weight_classes WHERE name LIKE 'race-_'));
SELECT fn2_receive_lot((SELECT id FROM v),
  (SELECT jsonb_agg(jsonb_build_object('lot_group_id', id, 'pcs', 10, 'kg', 15)) FROM fish_lot_groups WHERE lot_id = (SELECT id FROM v)));
SELECT t_as('executive');
SELECT fn2_set_group_price(g.id, 100, NULL) FROM fish_lot_groups g WHERE g.lot_id = (SELECT id FROM v);
SQL
VA=$(R -c "SELECT g.id FROM fish_lot_groups g JOIN fish_weight_classes w ON w.id = g.weight_class_id WHERE w.name = 'race-a'")
VB=$(R -c "SELECT g.id FROM fish_lot_groups g JOIN fish_weight_classes w ON w.id = g.weight_class_id WHERE w.name = 'race-b'")
VSITE=$(R -c "SELECT id FROM fish_customer_sites WHERE name = 'race-site'")
VDATE=$(R -c "SELECT current_date + 1")
vline() { echo "{\"lot_group_id\":\"$1\",\"pcs\":$2,\"schedules\":[{\"delivery_date\":\"$VDATE\",\"site_id\":\"$VSITE\",\"pcs\":$2}]}"; }
R -c "BEGIN; SELECT 1 FROM fish_lot_groups WHERE id = '$VA' FOR UPDATE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
R -c "SET ROLE authenticated" -c "SELECT t_as('sales')" \
  -c "SELECT fn2_book('$RCUST', '[$(vline "$VA" 6),$(vline "$VB" 1)]')" >"$WORK/v1.txt" 2>&1 &
R -c "SET ROLE authenticated" -c "SELECT t_as('sales2')" \
  -c "SELECT fn2_book('$RCUST', '[$(vline "$VB" 1),$(vline "$VA" 6)]')" >"$WORK/v2.txt" 2>&1 &
wait || true
if grep -qi deadlock "$WORK/v1.txt" "$WORK/v2.txt"; then V_OK=false; else V_OK=true; fi
V_REF=$(cat "$WORK/v1.txt" "$WORK/v2.txt" | grep -c E_INSUFFICIENT_STOCK || true)
P -c "SELECT t_ok('CONCURRENCY v2 bookings of the same groups do not deadlock', $V_OK)" >/dev/null
V_OUT=$(R -c "SELECT sum(pcs - released_pcs) FROM fish_booking_lines WHERE lot_group_id = '$VA'")
P -c "SELECT t_ok('CONCURRENCY v2 one booking refused, 6 pieces held', '$V_REF' = '1' AND '$V_OUT' = '6', '$V_REF / $V_OUT')" >/dev/null

# v54: the Bangkok demo seed (scripts/demo-bkk-routes.sql) runs through the
# real RPCs on a copy of its own, and routing then visits the stops nearest
# first: Ari is closest to the Bang Sue depot, Minburi (far east) comes last
# of the eastern side and Bang Khae (far west) is reached through Wongwian Yai.
M() { psql -h "$WORK" -p "$PORT" -U postgres -d demo -v ON_ERROR_STOP=1 -q -At "$@"; }
M -c "INSERT INTO fish_processing_methods (company_id, code, name_th) VALUES ('00000000-0000-0000-0000-000000000001', 'WHOLE', 'ทั้งตัว (ไม่แปรรูป)')" >/dev/null
PGOPTIONS='-c client_min_messages=warning' M -f "$ROOT/scripts/demo-bkk-routes.sql" >/dev/null
D_PLANNED=$(M -c "SELECT count(*) FROM deliveries WHERE status = 'PLANNED' AND planned_date = current_date + 1")
M -c "SET ROLE authenticated" -c "SELECT t_as('logistics')" -c "SELECT count(*) FROM fn_route_deliveries(current_date + 1)" >/dev/null
D_ORDER=$(M -c "SELECT string_agg(c.code, ',' ORDER BY d.stop_seq) FROM deliveries d JOIN sales_orders so ON so.id = d.so_id JOIN customers c ON c.id = so.customer_id WHERE d.planned_date = current_date + 1")
D_AGAIN=$(M -c "SELECT count(*) FROM customers WHERE code LIKE 'DEMO-%'"; M -f "$ROOT/scripts/demo-bkk-routes.sql" 2>&1 | grep -c "already exist" || true)
P -c "SELECT t_ok('DEMO seed plans eight deliveries for tomorrow through the RPCs', '$D_PLANNED' = '8', '$D_PLANNED')" >/dev/null
P -c "SELECT t_ok('DEMO route from Bang Sue visits Ari first and ends far out', '$D_ORDER' LIKE 'DEMO-02,%' AND array_length(string_to_array('$D_ORDER', ','), 1) = 8, '$D_ORDER')" >/dev/null
P -c "SELECT t_ok('DEMO seed refuses to run twice', '$(echo $D_AGAIN | tr -d ' ')' = '81', '$D_AGAIN')" >/dev/null
echo "DEMO route: $D_ORDER"

# P8 on the clean copy; its results are added to the same table.
G() { psql -h "$WORK" -p "$PORT" -U postgres -d golden -v ON_ERROR_STOP=1 -q "$@"; }
G -f "$HERE/p8_dashboard.sql" >/dev/null
G -c "COPY (SELECT name, ok, detail FROM t_results ORDER BY n) TO STDOUT" | P -c "COPY t_results (name, ok, detail) FROM STDIN"

# scripts/fish-clear-transactions.sql on a copy: it refuses while another
# company has rows, and then clears the only company left.
createdb -h "$WORK" -p "$PORT" -U postgres -T fish clear
C() { psql -h "$WORK" -p "$PORT" -U postgres -d clear -v ON_ERROR_STOP=1 -q "$@"; }
C -c "TRUNCATE t_results"
C_OUT=$(C -f "$ROOT/scripts/fish-clear-transactions.sql" 2>&1 || true)
if printf '%s' "$C_OUT" | grep -q 'rows of another company'; then C_OK=true; else C_OK=false; fi
C_LEFT=$(C -At -c "SELECT (SELECT count(*) FROM auction_lots) > 0 AND NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname LIKE 'fish_backup_%')")
C -c "SELECT t_ok('CLEAR refuses while another company has rows, and changes nothing', $C_OK AND '$C_LEFT' = 't')" >/dev/null
C -c "SET session_replication_role = replica" -c "DO \$\$ DECLARE t TEXT; BEGIN
  FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
            WHERE c.table_schema = 'public' AND c.column_name = 'company_id' AND b.table_type = 'BASE TABLE' LOOP
    EXECUTE format('DELETE FROM public.%I WHERE company_id <> %L', t, '00000000-0000-0000-0000-000000000001');
  END LOOP; END \$\$"
C -f "$HERE/p90_clear_transactions.sql" >/dev/null
C -c "COPY (SELECT name, ok, detail FROM t_results ORDER BY n) TO STDOUT" | P -c "COPY t_results (name, ok, detail) FROM STDIN"

P -c "SELECT n, name, left(detail, 70) AS detail FROM t_results WHERE NOT ok ORDER BY n"
P -At -c "SELECT name || ' = ' || ok FROM t_results WHERE name LIKE 'CONCURRENCY%' ORDER BY n"
SUMMARY=$(P -At -c "SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' FROM t_results")
echo "$SUMMARY"
[[ "$SUMMARY" == *" 0 failed" ]]
