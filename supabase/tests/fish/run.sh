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
for m in v12 v13 v14 v27 v27 v28 v28 v29 v29 v30 v30 v31 v31 v32 v32 v33 v33; do
  PGOPTIONS='-c client_min_messages=warning' P -f "$ROOT/supabase/migration_$m.sql"
done
P -f "$HERE/01_seed.sql"
# P8 runs its golden path on a copy that no other phase has written to.
createdb -h "$WORK" -p "$PORT" -U postgres -T fish golden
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
P -At -c "SET ROLE authenticated" -c "SELECT t_as('ho_sales')" \
  -c "BEGIN; SELECT fn_allocate('$CLOT', '$SALES', 60); SELECT pg_sleep(2); COMMIT;" >/dev/null &
sleep 0.5
B_OUT=$(P -At -c "SET ROLE authenticated" -c "SELECT t_as('purchase')" \
  -c "SELECT fn_allocate('$CLOT', '$SALES', 60)" 2>&1 || true)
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

# P8 on the clean copy; its results are added to the same table.
G() { psql -h "$WORK" -p "$PORT" -U postgres -d golden -v ON_ERROR_STOP=1 -q "$@"; }
G -f "$HERE/p8_dashboard.sql" >/dev/null
G -c "COPY (SELECT name, ok, detail FROM t_results ORDER BY n) TO STDOUT" | P -c "COPY t_results (name, ok, detail) FROM STDIN"

P -c "SELECT n, name, left(detail, 70) AS detail FROM t_results WHERE NOT ok ORDER BY n"
P -At -c "SELECT name || ' = ' || ok FROM t_results WHERE name LIKE 'CONCURRENCY%' ORDER BY n"
SUMMARY=$(P -At -c "SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' FROM t_results")
echo "$SUMMARY"
[[ "$SUMMARY" == *" 0 failed" ]]
