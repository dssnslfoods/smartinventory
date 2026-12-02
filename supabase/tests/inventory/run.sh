#!/usr/bin/env bash
# Smart Inventory database tests on a throwaway local Postgres 17 cluster.
#
#   supabase/tests/inventory/run.sh
#
# Loads the platform stub, the tables in their pre-v35 shape, v15 and v35, then
# v12 and user_profiles in its pre-v36 shape, v36 and v38. v37 is loaded after
# v36 + v38 and, in a second cluster, before them. Each migration runs twice, to
# prove it is idempotent; v39 to v41 come last. Exits non-zero if any test fails. Nothing here touches
# a real Supabase project.
set -euo pipefail

if [[ -z "${V37_ORDER:-}" ]]; then
  for o in after before; do V37_ORDER=$o "$0" || exit 1; done
  exit 0
fi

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

# v37: the remaining tables and clear_all_data.
v37_install() {
  P -f "$HERE/v37_helpers.sql" >/dev/null
  # Controls: before v37 the calls the tests refuse go through.
  BEFORE=$(P -At -c "SELECT t_run('a_staff', 'DELETE FROM import_logs')")
  [[ "$BEFORE" -ge 1 ]] || { echo "baseline does not show the old behaviour ($BEFORE)"; exit 1; }
  P -c "SELECT t_eq('v37 control: names, admin', t_clear_names('a_admin'), 'ok A=2 B=0'::text)" >/dev/null
  P -c "SELECT t_eq('v37 control: names, staff', t_clear_names('a_staff'), 'ok A=2 B=0'::text)" >/dev/null
  P -f "$ROOT/supabase/migration_v37.sql"
  P -f "$ROOT/supabase/migration_v37.sql"
  P -f "$HERE/v37_table_permissions.sql" >/dev/null
  P -c "CREATE POLICY leftover ON warehouses FOR ALL TO authenticated USING (true)"
  if P -f "$ROOT/supabase/migration_v37.sql" >/dev/null 2>&1; then G=false; else G=true; fi
  P -c "SELECT t_eq('v37 refuses a leftover write policy', $G, true)" >/dev/null
  P -c "DROP POLICY leftover ON warehouses"
  P -c "DROP POLICY import_logs_select ON import_logs"
  if P -f "$ROOT/supabase/migration_v37.sql" >/dev/null 2>&1; then G=false; else G=true; fi
  P -c "SELECT t_eq('v37 refuses a table without a SELECT policy', $G, true)" >/dev/null
  P -c "CREATE POLICY import_logs_select ON import_logs FOR SELECT TO authenticated USING (company_id = (SELECT get_my_company_id()) OR (SELECT get_my_role()) = 'super_admin')"
  # The documented rollback restores one ALL policy per table, and v37 goes back on.
  sed -n 's/^--   //p' "$ROOT/supabase/migration_v37.sql" | sed -n '/^BEGIN;/,/^COMMIT;/p' | P
  P -c "SELECT t_eq('v37 rollback restores the old policies', (SELECT count(*) FROM pg_policies WHERE cmd = 'ALL' AND policyname IN ('items_write','item_groups_write','warehouses_write','import_logs_write','system_config_write','lots_modify')), 6::bigint)" >/dev/null
  P -f "$ROOT/supabase/migration_v37.sql"
}
if [[ "$V37_ORDER" == before ]]; then v37_install; fi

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

if [[ "$V37_ORDER" == after ]]; then v37_install; else P -f "$HERE/v37_table_permissions.sql" >/dev/null; fi
# These read user_has_permission() as v38 leaves it.
P -f "$HERE/v37_clear_names.sql" >/dev/null
P -f "$HERE/v37_audit_log.sql" >/dev/null

# v39: suppliers, purchase orders and their lines; clear_all_data.
P -f "$HERE/v39_helpers.sql" >/dev/null
P -f "$ROOT/supabase/migration_v16.sql"  # receive_po_line, as on production
# Controls: before v39 the calls the tests refuse go through.
for t in suppliers purchase_orders purchase_order_lines; do
  P -c "SELECT t_reset39(); SELECT t_eq('v39 control $t', t_run('a_staff', 'UPDATE $t SET company_id = company_id') > 0, true)" >/dev/null
done
P -c "SELECT t_reset39(); SELECT t_eq('v39 control clear', t_clear('a_admin'), '23503'::text)" >/dev/null
P -c "CREATE TABLE t_select39 AS SELECT tablename, policyname, qual, roles FROM pg_policies WHERE cmd = 'SELECT'"
P -c "CREATE TABLE t_receive39 AS SELECT prosrc, proacl, proconfig FROM pg_proc WHERE proname = 'receive_po_line'"
P -f "$ROOT/supabase/migration_v39.sql"
P -f "$ROOT/supabase/migration_v39.sql"
P -f "$HERE/v39_procurement.sql" >/dev/null
P -f "$HERE/v37_clear_names.sql" >/dev/null  # what v37 checks on the body, again
P -c "SELECT t_eq('v39 keeps every SELECT policy', (SELECT count(*) FROM (SELECT * FROM t_select39 EXCEPT SELECT tablename, policyname, qual, roles FROM pg_policies WHERE cmd = 'SELECT') x), 0::bigint)" >/dev/null
P -c "SELECT t_eq('v39 leaves receive_po_line alone', (SELECT count(*) FROM t_receive39 t JOIN pg_proc p ON p.proname = 'receive_po_line' AND p.prosrc = t.prosrc AND p.proacl IS NOT DISTINCT FROM t.proacl AND p.proconfig = t.proconfig), 1::bigint)" >/dev/null
for t in suppliers purchase_orders purchase_order_lines; do
  P -c "CREATE POLICY leftover ON $t FOR ALL TO authenticated USING (true)"
  if P -f "$ROOT/supabase/migration_v39.sql" >/dev/null 2>&1; then G=false; else G=true; fi
  P -c "SELECT t_eq('v39 refuses a leftover write policy on $t', $G, true)" >/dev/null
  P -c "DROP POLICY leftover ON $t"
done
P -c "ALTER TABLE purchase_order_lines DISABLE ROW LEVEL SECURITY"
if P -f "$ROOT/supabase/migration_v39.sql" >/dev/null 2>&1; then G=false; else G=true; fi
P -c "SELECT t_eq('v39 refuses a table with RLS off', $G, true)" >/dev/null
P -c "ALTER TABLE purchase_order_lines ENABLE ROW LEVEL SECURITY"
P -c "DROP POLICY pol_select ON purchase_order_lines"
if P -f "$ROOT/supabase/migration_v39.sql" >/dev/null 2>&1; then G=false; else G=true; fi
P -c "SELECT t_eq('v39 refuses a table without a SELECT policy', $G, true)" >/dev/null
P -c "CREATE POLICY pol_select ON purchase_order_lines FOR SELECT TO authenticated USING (company_id = get_my_company_id() OR get_my_role() = 'super_admin')"
# The documented rollback restores one ALL policy per table, and v39 goes back on.
sed -n 's/^--   //p' "$ROOT/supabase/migration_v39.sql" | sed -n '/^BEGIN;/,/^COMMIT;/p' | P
P -c "SELECT t_eq('v39 rollback restores the old policies', (SELECT count(*) FROM pg_policies WHERE cmd = 'ALL' AND policyname IN ('suppliers_write','purchase_orders_write','pol_write') AND qual = with_check AND qual LIKE '%get_my_company_id()%super_admin%'), 3::bigint)" >/dev/null
P -c "SELECT t_eq('v39 rollback leaves no new policy', (SELECT count(*) FROM pg_policies WHERE tablename IN ('suppliers','purchase_orders','purchase_order_lines')), 6::bigint)" >/dev/null
P -f "$ROOT/supabase/migration_v39.sql"
P -f "$HERE/v39_procurement.sql" >/dev/null

# v40: receive_po_line. Controls first: the answers v40 changes.
P -f "$HERE/v40_behaviour.sql"
P -c "SELECT t_eq('v40 control supervisor', t_receive('a_supervisor'), 'ok'::text)" >/dev/null
for k in action.import.execute menu.procurement.orders; do
  P -c "INSERT INTO company_features (company_id, feature_key, is_enabled) VALUES ('00000000-0000-0000-0000-00000000000a', '$k', false)"
  P -c "SELECT t_eq('v40 control $k off', t_receive('a_admin'), 'ok'::text)" >/dev/null
  P -c "DELETE FROM company_features"
done
P -c "CREATE TABLE t_before40 AS SELECT * FROM t_behaviour40"
P -c "SELECT t_eq('v40 behaviour control covers both outcomes', (SELECT count(*) FROM t_before40 WHERE got LIKE '%ok,%') = 6 AND (SELECT count(*) FROM t_before40 WHERE got LIKE '%E\_%') = 3, true)" >/dev/null

# Until the first session holds its receipt open.
wait_held40() {
  for _ in $(seq 100); do
    [[ "$(P -At -c "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%pg_sleep(1)%' AND wait_event = 'PgSleep' AND pid <> pg_backend_pid()")" == 1 ]] && break; sleep 0.02
  done
}
# Two receipts at the same time, $1 and $2 being their arguments. The first one
# keeps its transaction open; the second starts meanwhile. Prints how the second
# ended, and the state.
race40() {
  P -c "SELECT t_reset39()" >/dev/null
  P -c "INSERT INTO purchase_order_lines (po_number, item_code, warehouse, ordered_qty, company_id) SELECT po, i, 'W1', 5, '00000000-0000-0000-0000-00000000000a' FROM (VALUES ('P_a','I2'), ('Q_a','I1')) v(po, i)" 
  local sub="SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM t_users WHERE name = 'a_admin'), true); SET LOCAL ROLE authenticated; SET LOCAL lock_timeout = '10s';"
  P -At >/dev/null <<< "BEGIN; $sub SELECT receive_po_line($1); SELECT pg_sleep(1); COMMIT;" & local pid=$!
  wait_held40
  local out; if out=$(P -At <<< "BEGIN; $sub SELECT receive_po_line($2); COMMIT;" 2>&1); then out=ok; else out=$(grep -oE 'duplicate key|E_[A-Z_]+' <<< "$out" | head -1); fi
  wait $pid
  P -At -c "SELECT '$out ' || (SELECT count(DISTINCT trans_num) || '/' || count(*) FROM inventory_transactions WHERE trans_type = 20 AND in_qty > 0) || ' ' || (SELECT status FROM purchase_orders WHERE po_number = 'P_a')"
}
R_SAME="'P_a','I1','W1',1"; R_OTHER="'Q_a','I1','W1',1"; R_FULL1="'P_a','I1','W1',10"; R_FULL2="'P_a','I2','W1',5"; R_OVER="'P_a','I1','W1',10"
check40() { P -c "SELECT t_eq('v40 parallel $1', '$2'::text, '$3'::text)" >/dev/null; }
check40 "control: same item, two orders" "$(race40 "$R_SAME" "$R_OTHER")" "duplicate key 1/1 draft"
check40 "control: last two lines" "$(race40 "$R_FULL1" "$R_FULL2")" "ok 1/2 draft"
P -f "$ROOT/supabase/migration_v40.sql"
P -f "$ROOT/supabase/migration_v40.sql"
P -f "$HERE/v40_receive.sql" >/dev/null
P -c "SELECT t_eq('v40 behaviour ' || n, a.got, b.got) FROM t_before40 b JOIN t_behaviour40 a USING (n)" >/dev/null
check40 "same item, two orders" "$(race40 "$R_SAME" "$R_OTHER")" "ok 2/2 draft"
check40 "last two lines" "$(race40 "$R_FULL1" "$R_FULL2")" "ok 2/2 arrived"
check40 "same line twice over" "$(race40 "$R_FULL1" "$R_OVER")" "E_QTY_INVALID 1/1 draft"
check40 "same line in two parts" "$(race40 "$R_SAME" "$R_SAME")" "ok 2/2 draft"
P -c "DO \$\$ BEGIN PERFORM t_reset39(); END \$\$"
# Another company does not wait.
P -At >/dev/null <<< "BEGIN; SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM t_users WHERE name = 'a_admin'), true); SET LOCAL ROLE authenticated; SELECT receive_po_line('P_a','I1','W1',1); SELECT pg_sleep(1); COMMIT;" & PID=$!
wait_held40
G=$(P -At <<< "BEGIN; SELECT set_config('request.jwt.claim.sub', (SELECT id::text FROM t_users WHERE name = 'b_admin'), true); SET LOCAL ROLE authenticated; SET LOCAL lock_timeout = '200ms'; SELECT receive_po_line('P_b','I1','W1',1); COMMIT;" >/dev/null 2>&1 && echo ok || echo waited)
wait $PID
check40 "other company" "$G" ok
# The documented rollback restores v16's body, and v40 goes back on.
sed -n '/^-- ── 1\./,/^-- ── 2\./p' "$ROOT/supabase/migration_v16.sql" | P
P -c "SELECT t_eq('v40 rollback', (SELECT count(*) FROM t_receive39 t JOIN pg_proc p ON p.proname = 'receive_po_line' AND p.prosrc = t.prosrc AND p.proacl IS NOT DISTINCT FROM t.proacl AND p.proconfig = t.proconfig), 1::bigint)" >/dev/null
P -f "$ROOT/supabase/migration_v40.sql"
P -c "DROP VIEW t_behaviour40"
P -f "$HERE/v40_receive.sql" >/dev/null

# v41: who may add a transaction type. The table is in its production shape.
P -c "CREATE TABLE transaction_types (trans_type INTEGER PRIMARY KEY, trans_name TEXT NOT NULL, direction TEXT NOT NULL CHECK (direction IN ('In','Out','Transfers','Cost','Opening')));
  INSERT INTO transaction_types VALUES (20, 'Goods Receipt PO', 'In');
  ALTER TABLE transaction_types ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON transaction_types TO anon, authenticated;
  CREATE POLICY \"Users can read transaction_types\" ON transaction_types FOR SELECT TO authenticated USING (true)"
P -c "SELECT t_eq('v41 control: super_admin refused before', t_run('super', 'INSERT INTO transaction_types VALUES (900, ''New'', ''Cost'')'), -1)" >/dev/null
P -f "$ROOT/supabase/migration_v41.sql"
P -f "$ROOT/supabase/migration_v41.sql"
P -f "$HERE/v41_transaction_types.sql" >/dev/null

# v43, v44: settings per company, and the values a form must not store.
P -c "ALTER TABLE items ADD COLUMN expire_date DATE;
  CREATE TABLE app_settings (company_id UUID, key TEXT, value JSONB, PRIMARY KEY (company_id, key))"
# As production has it: the v20 function on the v8 trigger.
sed -n '/^CREATE OR REPLACE FUNCTION public.fn_auto_expire_date/,/^\$\$;/p' "$ROOT/supabase/migration_v20.sql" | P
P -c "CREATE TRIGGER trg_auto_expire_date BEFORE INSERT OR UPDATE OF expire_date, group_code ON items FOR EACH ROW EXECUTE FUNCTION fn_auto_expire_date()"
if P -f "$ROOT/supabase/migration_v44.sql" >/dev/null 2>&1; then G=false; else G=true; fi
P -c "SELECT t_eq('v44 refuses to run before v43', $G, true)" >/dev/null
P -f "$ROOT/supabase/migration_v43.sql"
P -f "$ROOT/supabase/migration_v43.sql"
P -v stage=43 -f "$HERE/v43_settings.sql" >/dev/null
# Until v44 the live frontend's key still works.
P -c "SELECT t_eq('v43 keeps the old key', t_run('a_admin', 'INSERT INTO system_config (key, value) VALUES (''ai_provider'',''x'') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value'), 1)" >/dev/null
P -f "$HERE/v37_clear_names.sql" >/dev/null
P -f "$ROOT/supabase/migration_v44.sql"
P -f "$ROOT/supabase/migration_v44.sql"
P -f "$ROOT/supabase/migration_v43.sql"  # in either order again
P -v stage=44 -f "$HERE/v43_settings.sql" >/dev/null
P -f "$HERE/v44_settings.sql" >/dev/null
P -f "$HERE/v37_clear_names.sql" >/dev/null
# The documented rollbacks, then both go back on.
P -c "DELETE FROM system_config"
sed -n 's/^--   //p' "$ROOT/supabase/migration_v44.sql" | sed -n '/^BEGIN;/,/^COMMIT;/p' | P
sed -n 's/^--   //p' "$ROOT/supabase/migration_v43.sql" | sed -n '/^BEGIN;/,/^COMMIT;/p' | P
P -c "SELECT t_eq('v43 and v44 rollback', (SELECT string_agg(pg_get_constraintdef(oid), '' ORDER BY contype) FROM pg_constraint WHERE conrelid = 'system_config'::regclass AND contype IN ('p','u','c')), 'PRIMARY KEY (key)')" >/dev/null
P -f "$ROOT/supabase/migration_v43.sql"
P -f "$ROOT/supabase/migration_v44.sql"
# v42: all-or-nothing import.
P -f "$HERE/v42_helpers.sql" >/dev/null
P -c "CREATE TABLE t_old42 AS SELECT (SELECT md5(string_agg(tablename || policyname || cmd || COALESCE(qual,'') || COALESCE(with_check,''), ',' ORDER BY tablename, policyname)) FROM pg_policies) AS pol,
  (SELECT md5(string_agg(oid::text || prosrc || COALESCE(proacl::text,''), ',' ORDER BY oid)) FROM pg_proc WHERE pronamespace = 'public'::regnamespace) AS fn,
  (SELECT max(oid::bigint) FROM pg_proc) AS last_fn"
P -f "$ROOT/supabase/migration_v42.sql"
P -f "$ROOT/supabase/migration_v42.sql"
P -c "SELECT t_eq('v42 changes no policy', (SELECT md5(string_agg(tablename || policyname || cmd || COALESCE(qual,'') || COALESCE(with_check,''), ',' ORDER BY tablename, policyname)) FROM pg_policies), (SELECT pol FROM t_old42));
  SELECT t_eq('v42 changes no function', (SELECT md5(string_agg(oid::text || prosrc || COALESCE(proacl::text,''), ',' ORDER BY oid)) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname NOT LIKE 'fn_import_%'), (SELECT fn FROM t_old42))" >/dev/null
P -f "$HERE/v42_import.sql" >/dev/null
# Two sessions: while a commit holds the company's lock nobody else gets in, the
# other company does, and readers still see the old rows.
P -c "SELECT t_reset42()" >/dev/null
ID=$(P -At -c "SELECT t_stage('a_supervisor', 'replace', jsonb_build_array(t_tx()))")
P -c "BEGIN" -c "SELECT t_call('a_supervisor', 'fn_import_commit(''$ID'')')" -c "SELECT pg_sleep(4)" -c "COMMIT" >/dev/null &
sleep 1.5
P -c "SELECT t_eq('v42 lock: cancel says running', t_call('a_supervisor', 'fn_import_cancel(''$ID'')'), '{\"status\":\"running\"}'::jsonb);
  SELECT t_eq('v42 lock: second commit', t_call('a_supervisor', 'fn_import_commit(''$ID'')') ->> 'error', 'E_IMPORT_BUSY');
  SELECT t_eq('v42 lock: begin', t_call('a_supervisor2', 'fn_import_begin(''append'', 1, 0)') ->> 'error', 'E_IMPORT_BUSY');
  SELECT t_eq('v42 lock: other company', jsonb_typeof(t_call('b_admin', 'fn_import_begin(''append'', 1, 0)')), 'string');
  SELECT t_eq('v42 lock: readers see the old rows', t_nums('a'), '1:I1:5.0000 2:I1:5.0000')" >/dev/null
wait %1
P -c "SELECT t_eq('v42 lock: afterwards', t_call('a_supervisor', 'fn_import_cancel(''$ID'')') ->> 'status', 'committed');
  SELECT t_eq('v42 lock: written', t_nums('a'), '10:I2:1.5000')" >/dev/null
# The documented rollback leaves the data and nothing of v42.
sed -n 's/^--   //p' "$ROOT/supabase/migration_v42.sql" | sed -n '/^BEGIN;/,/^COMMIT;/p' | P
P -c "SELECT t_eq('v42 rollback', (SELECT count(*) FROM pg_proc WHERE proname LIKE 'fn_import_%') + (SELECT count(*) FROM pg_class WHERE relname LIKE 'import_sessions%' OR relname LIKE 'import_chunks%'), 0::bigint);
  SELECT t_eq('v42 rollback keeps the data', t_nums('a'), '10:I2:1.5000')" >/dev/null
P -f "$ROOT/supabase/migration_v42.sql"

P -c "SELECT n, name, detail FROM t_results WHERE NOT ok ORDER BY n"
SUMMARY=$(P -At -c "SELECT count(*) FILTER (WHERE ok) || ' passed, ' || count(*) FILTER (WHERE NOT ok) || ' failed' FROM t_results")
echo "v37 $V37_ORDER v36 + v38: $SUMMARY"
[[ "$SUMMARY" == *" 0 failed" ]]
