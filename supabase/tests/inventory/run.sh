#!/usr/bin/env bash
# Smart Inventory database tests on a throwaway local Postgres 17 cluster.
#
#   supabase/tests/inventory/run.sh
#
# Loads the platform stub, the tables in their pre-v35 shape, v15 and v35 (v35
# twice, to prove it is idempotent), then runs the tests. Exits non-zero if any
# fails. Nothing here touches a real Supabase project.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
PORT="${PGTEST_PORT:-55433}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/inv-test.XXXXXX")"
export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

stop_cluster() { pg_ctl -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; }
trap stop_cluster EXIT

initdb -D "$WORK/data" -U postgres --auth=trust --locale=C --encoding=UTF8 >/dev/null
pg_ctl -D "$WORK/data" -o "-p $PORT -k $WORK -c wal_level=logical" -l "$WORK/log.txt" -w start >/dev/null
createdb -h "$WORK" -p "$PORT" -U postgres inv

P() { PGOPTIONS='-c client_min_messages=warning' psql -h "$WORK" -p "$PORT" -U postgres -d inv -v ON_ERROR_STOP=1 -q "$@"; }

P -f "$HERE/../fish/00_stub.sql"
P -f "$HERE/00_tables.sql"
P -f "$ROOT/supabase/migration_v15.sql"
P -f "$HERE/01_seed.sql"
# The tests must be able to fail: before v35 the executive's import goes through.
BEFORE=$(P -At -c "SELECT t_run('a_executive', 'INSERT INTO inventory_transactions (trans_num, item_code) VALUES (99, ''I1'')')")
[[ "$BEFORE" == 1 ]] || { echo "baseline does not show the old behaviour ($BEFORE)"; exit 1; }
P -f "$ROOT/supabase/migration_v35.sql"
P -f "$ROOT/supabase/migration_v35.sql"
P -f "$HERE/v35_write_permissions.sql" >/dev/null
# A leftover broad policy must stop the migration and change nothing.
P -c "CREATE POLICY leftover ON stock_thresholds FOR ALL TO authenticated USING (true)"
if P -f "$ROOT/supabase/migration_v35.sql" >/dev/null 2>&1; then G=false; else G=true; fi
P -c "SELECT t_eq('v35 refuses a leftover write policy', $G, true)" >/dev/null

P -c "SELECT n, name, detail FROM t_results WHERE NOT ok ORDER BY n"
SUMMARY=$(P -At -c "SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' FROM t_results")
echo "$SUMMARY"
[[ "$SUMMARY" == *" 0 failed" ]]
