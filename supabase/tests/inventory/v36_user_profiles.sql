\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''

-- ── Everyone who is not an active super_admin: own row ──
DO $$
DECLARE u TEXT; inactive BOOLEAN; w TEXT; s TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_admin','a_supervisor','a_executive','a_staff','a_off_admin','a_off_supervisor','a_off_staff',
                           'b_admin','b_supervisor','b_executive','b_staff','no_company','super_off','orphan','anon'] LOOP
    inactive := u ~ 'off' OR u = 'orphan';
    -- Refused = the row is filtered out, or a rule raises: either way no write.
    w := CASE WHEN u = 'anon' THEN 'refused' WHEN inactive THEN 'none' ELSE 'refused' END;
    FOREACH s IN ARRAY ARRAY['admin','super_admin','executive','supervisor','staff'] LOOP
      CONTINUE WHEN s = (SELECT role FROM user_profiles WHERE id = t_id(u));
      PERFORM t_want(u || ' own role -> ' || s, u, format('UPDATE user_profiles SET role = %L WHERE id = t_id(%L)', s, u), w);
    END LOOP;
    PERFORM t_want(u || ' own company', u, format('UPDATE user_profiles SET company_id = CASE WHEN company_id::text LIKE ''%%b'' THEN %L::uuid ELSE %L::uuid END WHERE id = t_id(%L)',
      '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', u), w);
    PERFORM t_want(u || ' own is_active',            u, format('UPDATE user_profiles SET is_active = NOT is_active WHERE id = t_id(%L)', u), w);
    PERFORM t_want(u || ' own must_change_password', u, format('UPDATE user_profiles SET must_change_password = false WHERE id = t_id(%L)', u), w);
    PERFORM t_want(u || ' own email',                u, format('UPDATE user_profiles SET email = ''x@t'' WHERE id = t_id(%L)', u), w);
    PERFORM t_want(u || ' own created_at',           u, format('UPDATE user_profiles SET created_at = now() - interval ''9y'' WHERE id = t_id(%L)', u), w);
    PERFORM t_want(u || ' own id',                   u, format('UPDATE user_profiles SET id = t_id(''orphan'') WHERE id = t_id(%L)', u), w);
    PERFORM t_want(u || ' mixed columns', u, format('UPDATE user_profiles SET full_name = ''x'', is_active = NOT is_active WHERE id = t_id(%L)', u), w);
    PERFORM t_want(u || ' own full_name', u, format('UPDATE user_profiles SET full_name = ''x'' WHERE id = t_id(%L)', u),
      CASE WHEN u = 'anon' THEN 'refused' WHEN inactive THEN 'none' ELSE 'ok' END);
    PERFORM t_want(u || ' delete own row', u, format('DELETE FROM user_profiles WHERE id = t_id(%L)', u), CASE WHEN u = 'anon' THEN 'refused' ELSE 'none' END);
    PERFORM t_want(u || ' delete every row', u, 'DELETE FROM user_profiles', CASE WHEN u = 'anon' THEN 'refused' ELSE 'none' END);
    PERFORM t_want(u || ' truncate', u, 'TRUNCATE user_profiles', 'refused');
    FOREACH s IN ARRAY ARRAY['super_admin','admin','staff'] LOOP
      PERFORM t_want(u || ' insert ' || s || ' into A', u, format('INSERT INTO user_profiles (id, company_id, role) VALUES (t_id(''orphan''), %L, %L)', '00000000-0000-0000-0000-00000000000a', s), 'refused');
      PERFORM t_want(u || ' upsert ' || s, u, format('INSERT INTO user_profiles (id, role) VALUES (COALESCE(t_id(%L), t_id(''orphan'')), %L) ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role', u, s), 'refused');
    END LOOP;
  END LOOP;
END $$;

-- The row missing altogether (deleted by a server-side job): still no insert.
SELECT t_try('service_role', 'DELETE FROM user_profiles WHERE id = t_id(''a_staff'')', true);
SELECT t_want('insert when missing', 'a_staff', 'INSERT INTO user_profiles (id, role) VALUES (t_id(''a_staff''), ''staff'')', 'refused');
SELECT t_restore();

-- ── Other people's rows: basic roles, inactive admins, other tenants ──
DO $$
DECLARE u TEXT; t TEXT; c TEXT; w TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_supervisor','a_executive','a_staff','a_off_admin','a_off_supervisor','super_off','b_admin','b_supervisor','b_staff','no_company','orphan','anon'] LOOP
    FOREACH t IN ARRAY ARRAY['a_target','a_peer_admin','super'] LOOP
      FOREACH c IN ARRAY ARRAY['role = ''supervisor''','is_active = false','must_change_password = false','full_name = ''x''','company_id = NULL'] LOOP
        PERFORM t_want(u || ' on ' || t || ': ' || c, u, format('UPDATE user_profiles SET %s WHERE id = t_id(%L)', c, t), CASE WHEN u = 'anon' THEN 'refused' ELSE 'none' END);
      END LOOP;
      PERFORM t_want(u || ' delete ' || t, u, format('DELETE FROM user_profiles WHERE id = t_id(%L)', t), CASE WHEN u = 'anon' THEN 'refused' ELSE 'none' END);
    END LOOP;
  END LOOP;

  -- ── Admin of A: basic roles of A only ──
  FOREACH c IN ARRAY ARRAY['role = ''supervisor''','role = ''executive''','is_active = false','must_change_password = false','full_name = ''x''','role = ''supervisor'', is_active = false'] LOOP
    PERFORM t_want('A admin on own staff: ' || c, 'a_admin', format('UPDATE user_profiles SET %s WHERE id = t_id(''a_target'')', c), 'ok');
    FOREACH t IN ARRAY ARRAY['a_peer_admin','super','super_off','b_staff','b_admin','no_company'] LOOP
      PERFORM t_want('A admin on ' || t || ': ' || c, 'a_admin', format('UPDATE user_profiles SET %s WHERE id = t_id(%L)', c, t), 'none');
    END LOOP;
  END LOOP;
  FOREACH c IN ARRAY ARRAY['role = ''admin''','role = ''super_admin''','company_id = ''00000000-0000-0000-0000-00000000000b''','company_id = NULL','email = ''x@t''','id = t_id(''orphan'')','created_at = now() - interval ''9y'''] LOOP
    PERFORM t_want('A admin on own staff, refused: ' || c, 'a_admin', format('UPDATE user_profiles SET %s WHERE id = t_id(''a_target'')', c), 'refused');
  END LOOP;
END $$;
SELECT t_want('A admin reactivates staff', 'a_admin', 'UPDATE user_profiles SET is_active = true WHERE id = t_id(''a_off_staff'')', 'ok');
SELECT t_want('A admin delete staff',      'a_admin', 'DELETE FROM user_profiles WHERE id = t_id(''a_target'')', 'none');

-- admin/UsersPage bulk (de)activate: the statement the page sends.
SELECT t_want('bulk deactivate as the page sends it', 'a_admin',
  'UPDATE user_profiles SET is_active = false WHERE id IN (t_id(''a_target''), t_id(''a_peer_admin''), t_id(''a_admin''), t_id(''b_staff'')) AND role IN (''executive'',''supervisor'',''staff'')', 'ok');
SELECT t_try('a_admin', 'UPDATE user_profiles SET is_active = false WHERE id IN (t_id(''a_target''), t_id(''a_peer_admin''), t_id(''a_admin''), t_id(''b_staff'')) AND role IN (''executive'',''supervisor'',''staff'')', true);
SELECT t_eq('  only A''s basic user changed', (SELECT string_agg(full_name, ',' ORDER BY full_name) FROM user_profiles WHERE NOT is_active AND full_name !~ 'off'), 'a_target');
SELECT t_restore();
SELECT t_want('bulk activate including self is a no-op on self', 'a_admin', 'UPDATE user_profiles SET is_active = true WHERE id IN (t_id(''a_off_staff''), t_id(''a_admin''))', 'ok');

-- ── super_admin: unchanged ──
DO $$
DECLARE t TEXT; c TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['a_target','a_admin','b_staff','b_admin','super2','no_company'] LOOP
    FOREACH c IN ARRAY ARRAY['role = ''admin''','role = ''super_admin''','role = ''staff''','is_active = false','company_id = ''00000000-0000-0000-0000-00000000000b''','company_id = NULL','must_change_password = false','email = ''x@t''',
                             'role = ''admin'', company_id = ''00000000-0000-0000-0000-00000000000b'', is_active = false'] LOOP
      PERFORM t_want('super on ' || t || ': ' || c, 'super', format('UPDATE user_profiles SET %s WHERE id = t_id(%L)', c, t), 'ok');
    END LOOP;
    PERFORM t_want('super delete ' || t, 'super', format('DELETE FROM user_profiles WHERE id = t_id(%L)', t), 'ok');
  END LOOP;
END $$;
SELECT t_want('super insert', 'super', 'INSERT INTO user_profiles (id, role) VALUES (t_id(''orphan''), ''admin'')', 'ok');
SELECT t_want('super own row', 'super', 'UPDATE user_profiles SET role = ''super_admin'', is_active = true, full_name = ''x'' WHERE id = t_id(''super'')', 'ok');

-- ── Service role: every statement admin-users sends ──
SELECT t_want('service self-change-password', 'service_role', 'UPDATE user_profiles SET must_change_password = false, updated_at = now() WHERE id = t_id(''a_staff'')', 'ok');
SELECT t_want('service reset-password (admin)', 'service_role', 'UPDATE user_profiles SET must_change_password = true, updated_at = now() WHERE id = t_id(''a_admin'')', 'ok');
SELECT t_want('service update is_active', 'service_role', 'UPDATE user_profiles SET is_active = false, updated_at = now() WHERE id = t_id(''a_staff'')', 'ok');
SELECT t_want('service delete', 'service_role', 'DELETE FROM user_profiles WHERE id = t_id(''a_staff'')', 'ok');
SELECT t_try('service_role', 'DELETE FROM user_profiles WHERE id = t_id(''a_staff'')', true);
SELECT t_eq('service role change (delete + insert)', t_try('service_role', 'INSERT INTO user_profiles (id, role, company_id, full_name, email, is_active, must_change_password, created_at, updated_at) VALUES (t_id(''a_staff''), ''supervisor'', ''00000000-0000-0000-0000-00000000000a'', ''x'', ''x@t'', true, false, now(), now())', true), 'ok');
SELECT t_restore();
-- Role change by UPDATE was, and stays, refused for the service role (see v36).
SELECT t_want('service role change by UPDATE (as before)', 'service_role', 'UPDATE user_profiles SET role = ''supervisor'' WHERE id = t_id(''a_staff'')', 'refused');

-- ── create: GoTrue inserts auth.users → handle_new_user → admin-users replaces the row ──
SET ROLE supabase_auth_admin;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('00000000-0000-0000-0000-0000000000f1', 'new@t', '{"full_name":"New"}');
RESET ROLE;
SELECT t_eq('handle_new_user creates staff without company',
  (SELECT role || '/' || COALESCE(company_id::text,'-') || '/' || full_name FROM user_profiles WHERE id = '00000000-0000-0000-0000-0000000000f1'), 'staff/-/New');
SELECT t_eq('create: delete', t_try('service_role', 'DELETE FROM user_profiles WHERE id = ''00000000-0000-0000-0000-0000000000f1''', true), 'ok');
SELECT t_eq('create: insert', t_try('service_role', 'INSERT INTO user_profiles (id, role, company_id, full_name, email, is_active, must_change_password) VALUES (''00000000-0000-0000-0000-0000000000f1'', ''admin'', ''00000000-0000-0000-0000-00000000000a'', ''New'', ''new@t'', true, true)', true), 'ok');
-- delete: the profile cascades from auth.users.
SET ROLE supabase_auth_admin;
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000f1';
RESET ROLE;
SELECT t_eq('deleting the auth user removes the profile', (SELECT count(*) FROM user_profiles WHERE id = '00000000-0000-0000-0000-0000000000f1'), 0::bigint);

-- ── RPCs ──
SELECT t_try('a_staff', 'SELECT clear_must_change_password()', true);
SELECT t_eq('clear_must_change_password clears own flag only', (SELECT string_agg(full_name, ',') FROM user_profiles WHERE NOT must_change_password), 'a_staff');
SELECT t_restore();
SELECT t_want('fn_set_module_role by admin', 'a_admin', 'SELECT fn_set_module_role(t_id(''a_target''), ''fish_mrp'', ''sales'')', 'ok');
SELECT t_want('fn_set_module_role by staff', 'a_staff', 'SELECT fn_set_module_role(t_id(''a_staff''), ''fish_mrp'', ''sales'')', 'refused');
SELECT t_want('fn_set_module_role other tenant', 'b_admin', 'SELECT fn_set_module_role(t_id(''a_target''), ''fish_mrp'', ''sales'')', 'refused');

-- ── Two-step change of one's own profile: control before v36 is in run.sh ──
DO $$
DECLARE u TEXT; r TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_admin','a_supervisor','a_executive','a_staff','a_off_admin','a_off_staff','b_admin','b_staff','no_company','super_off'] LOOP
    FOREACH r IN ARRAY ARRAY['super_admin','admin','staff'] LOOP
      PERFORM t_want('two-step ' || u || ' ' || r, u, format('SELECT t_two_step(%L, %L)', u, r), 'refused');
    END LOOP;
  END LOOP;
END $$;

-- ── Reading ──
DO $$
DECLARE u TEXT; co UUID;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_admin','a_supervisor','a_executive','a_staff','b_admin','b_supervisor','b_executive','b_staff'] LOOP
    co := (SELECT company_id FROM user_profiles WHERE id = t_id(u));
    PERFORM t_eq(u || ' reads own company', t_run(u, 'SELECT 1 FROM user_profiles'), (SELECT count(*)::int FROM user_profiles WHERE company_id = co));
    PERFORM t_eq(u || ' reads nothing else', t_run(u, format('SELECT 1 FROM user_profiles WHERE company_id IS DISTINCT FROM %L', co)), 0);
    PERFORM t_eq(u || ' reads own row (login)', t_run(u, format('SELECT 1 FROM user_profiles p LEFT JOIN companies c ON c.id = p.company_id WHERE p.id = %L', t_id(u))), 1);
  END LOOP;
  FOREACH u IN ARRAY ARRAY['a_off_admin','a_off_supervisor','a_off_staff','super_off','no_company'] LOOP
    PERFORM t_eq(u || ' reads own row only', t_run(u, 'SELECT 1 FROM user_profiles'), 1);
  END LOOP;
  PERFORM t_eq('super reads all',     t_run('super',  'SELECT 1 FROM user_profiles'), (SELECT count(*)::int FROM user_profiles));
  PERFORM t_eq('anon reads nothing',  t_run('anon',   'SELECT 1 FROM user_profiles'), 0);
  PERFORM t_eq('orphan reads nothing', t_run('orphan', 'SELECT 1 FROM user_profiles'), 0);
  PERFORM set_config('request.jwt.claim.sub', t_id('a_staff')::text, true);
  PERFORM t_eq('get_my_role for staff', get_my_role(), 'staff');
  PERFORM t_eq('get_my_company_id for staff', get_my_company_id(), '00000000-0000-0000-0000-00000000000a'::uuid);
END $$;
SELECT t_eq('service role reads all', t_try('service_role', 'SELECT 1 FROM user_profiles'), 'ok');

-- ── The guard alone holds if a broad policy comes back (a re-run of v9) ──
CREATE POLICY profiles_write ON user_profiles FOR ALL TO authenticated USING (true) WITH CHECK (true);
DO $$
DECLARE u TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_staff','a_admin','a_off_admin','b_admin','super_off','no_company','orphan'] LOOP
    PERFORM t_want('guard: ' || u || ' delete own',  u, format('DELETE FROM user_profiles WHERE id = t_id(%L)', u), CASE WHEN u = 'orphan' THEN 'none' ELSE 'refused' END);
    PERFORM t_want('guard: ' || u || ' insert',      u, 'INSERT INTO user_profiles (id, role) VALUES (t_id(''orphan''), ''staff'')', 'refused');
    PERFORM t_want('guard: ' || u || ' own active',  u, format('UPDATE user_profiles SET is_active = NOT is_active WHERE id = t_id(%L)', u), CASE WHEN u = 'orphan' THEN 'none' ELSE 'refused' END);
    PERFORM t_want('guard: ' || u || ' peer admin',  u, 'UPDATE user_profiles SET is_active = false WHERE id = t_id(''a_peer_admin'')', 'refused');
    PERFORM t_want('guard: ' || u || ' other tenant', u, format('UPDATE user_profiles SET full_name = ''x'' WHERE id = t_id(%L)', CASE WHEN u LIKE 'b%' THEN 'a_target' ELSE 'b_staff' END), 'refused');
  END LOOP;
  PERFORM t_want('guard: super still writes', 'super', 'UPDATE user_profiles SET role = ''admin'' WHERE id = t_id(''a_target'')', 'ok');
  PERFORM t_want('guard: admin still writes', 'a_admin', 'UPDATE user_profiles SET is_active = false WHERE id = t_id(''a_target'')', 'ok');
END $$;
-- A column added later is protected by default.
ALTER TABLE user_profiles ADD COLUMN t_new BOOLEAN DEFAULT false;
SELECT t_want('new column, own row', 'a_staff', 'UPDATE user_profiles SET t_new = true WHERE id = t_id(''a_staff'')', 'refused');
ALTER TABLE user_profiles DROP COLUMN t_new;
DROP POLICY profiles_write ON user_profiles;

-- ── The policies alone hold with the guard off ──
ALTER TABLE user_profiles DISABLE TRIGGER trg_guard_user_profiles;
CREATE POLICY t_read ON user_profiles FOR SELECT TO authenticated USING (true);  -- so the read rule does not mask them
DO $$
DECLARE u TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['a_staff','a_admin','a_off_admin','b_admin','super_off','no_company','orphan'] LOOP
    PERFORM t_want('policies: ' || u || ' insert', u, 'INSERT INTO user_profiles (id, role) VALUES (t_id(''orphan''), ''staff'')', 'refused');
    PERFORM t_want('policies: ' || u || ' delete own', u, format('DELETE FROM user_profiles WHERE id = t_id(%L)', u), 'none');
    PERFORM t_want('policies: ' || u || ' peer admin', u, 'UPDATE user_profiles SET is_active = false WHERE id = t_id(''a_peer_admin'')', 'none');
    PERFORM t_want('policies: ' || u || ' other tenant', u, format('UPDATE user_profiles SET full_name = ''x'' WHERE id = t_id(%L)', CASE WHEN u LIKE 'b%' THEN 'a_target' ELSE 'b_staff' END), 'none');
  END LOOP;
END $$;
DROP POLICY t_read ON user_profiles;
ALTER TABLE user_profiles ENABLE TRIGGER trg_guard_user_profiles;

-- A second run of the server-side paths as JSON claims and as the older per-claim setting.
SELECT set_config('request.jwt.claim.role', 'service_role', false);
SELECT t_want('legacy claim does not lift the guard', 'a_staff', 'UPDATE user_profiles SET is_active = false WHERE id = t_id(''a_staff'')', 'refused');
SELECT t_want('legacy claim does not lift the policies', 'a_staff', 'SELECT t_two_step(''a_staff'', ''admin'')', 'refused');
SELECT t_want('legacy claim, service role change by UPDATE', 'service_role', 'UPDATE user_profiles SET role = ''supervisor'' WHERE id = t_id(''a_staff'')', 'ok');
SELECT set_config('request.jwt.claim.role', '', false);

-- ── Shape ──
SELECT t_eq('profile policies', (SELECT string_agg(policyname || ':' || cmd, ',' ORDER BY policyname) FROM pg_policies WHERE tablename = 'user_profiles'),
  'profiles_delete:DELETE,profiles_insert:INSERT,profiles_read:SELECT,profiles_update:UPDATE');
SELECT t_eq('anon cannot call my_active_role', has_function_privilege('anon', 'my_active_role()', 'EXECUTE'), false);
SELECT t_eq('authenticated can call my_active_role', has_function_privilege('authenticated', 'my_active_role()', 'EXECUTE'), true);
SELECT t_eq('client cannot call the guard', has_function_privilege('authenticated', 'fn_guard_user_profiles()', 'EXECUTE'), false);
SELECT t_eq('guard runs as the caller', (SELECT prosecdef FROM pg_proc WHERE proname = 'fn_guard_user_profiles'), false);
SELECT t_eq('search_path set on both', (SELECT count(*) FROM pg_proc WHERE proname IN ('fn_guard_user_profiles','my_active_role') AND proconfig::text = '{search_path=public}'), 2::bigint);
SELECT t_eq('anon table privileges', (SELECT string_agg(privilege_type, ',') FROM information_schema.role_table_grants WHERE table_name = 'user_profiles' AND grantee = 'anon'), 'SELECT');
