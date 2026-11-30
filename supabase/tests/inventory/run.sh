#!/usr/bin/env bash
# Smart Inventory database tests on a throwaway local Postgres 17 cluster.
#
#   supabase/tests/inventory/run.sh
#
# Loads the platform stub, the tables in their pre-v35 shape, v15 and v35, then
# v12 and user_profiles in its pre-v36 shape and v36. v35 and v36 are loaded
# twice, to prove they are idempotent. Exits non-zero if any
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

P -c "DROP POLICY leftover ON stock_thresholds"

# v36: who may write and read user_profiles.
P -f "$ROOT/supabase/migration_v12.sql"
P -f "$HERE/02_profiles.sql" >/dev/null
# Control run: before v36 the same calls the tests refuse go through.
for u in a_staff a_admin a_off_staff b_admin; do
  BEFORE=$(P -At -c "SELECT t_try('$u', 'SELECT t_two_step(''$u'', ''super_admin'')')")
  P -c "SELECT t_eq('v36 control $u', '$BEFORE'::text, 'ok'::text)" >/dev/null
done
BEFORE=$(P -At -c "SELECT t_try('a_staff', 'UPDATE user_profiles SET is_active = false WHERE id = t_id(''a_staff'')')")
P -c "SELECT t_eq('v36 control own row', '$BEFORE'::text, 'ok'::text)" >/dev/null
P -c "CREATE POLICY leftover ON user_profiles FOR ALL TO authenticated USING (true)"
if P -f "$ROOT/supabase/migration_v36.sql" >/dev/null 2>&1; then G=false; else G=true; fi
P -c "SELECT t_eq('v36 refuses a leftover write policy', $G, true)" >/dev/null
P -c "SELECT t_eq('  and changes nothing', (SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_guard_user_profiles'), 0::bigint)" >/dev/null
P -c "DROP POLICY leftover ON user_profiles"
P -f "$ROOT/supabase/migration_v36.sql"
P -f "$ROOT/supabase/migration_v36.sql"
P -f "$HERE/v36_user_profiles.sql" >/dev/null

# v38: qualified table names. The control shows the check can fail.
P -f "$HERE/../helper_names.sql"
P -c "SELECT t_eq('v38 control', t_helper_drift(t_id('a_staff')) LIKE '%my_active_role%user_has_permission%', true)" >/dev/null
P -f "$HERE/03_write_probe.sql"
P -c "SELECT t_eq('v38 control write', t_try('a_staff', 'SELECT t_write_probe()'), 'ok'::text)" >/dev/null
P -c "CREATE TABLE t_body AS SELECT oid, prosrc, proacl FROM pg_proc WHERE proname IN ('can_access_module','get_my_module_role','user_has_permission')"
P -f "$ROOT/supabase/migration_v38.sql"
P -f "$ROOT/supabase/migration_v38.sql"
P -c "SELECT t_eq('v38 changes no other body or grant', (SELECT count(*) FROM t_body b JOIN pg_proc p USING (oid) WHERE p.prosrc = b.prosrc AND p.proacl IS NOT DISTINCT FROM b.proacl), 3::bigint)" >/dev/null
P -f "$HERE/v38_helper_names.sql" >/dev/null
P -f "$HERE/v36_user_profiles.sql" >/dev/null  # everything v36 checks, again

P -c "SELECT n, name, detail FROM t_results WHERE NOT ok ORDER BY n"
SUMMARY=$(P -At -c "SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' FROM t_results")
echo "$SUMMARY"
[[ "$SUMMARY" == *" 0 failed" ]]
