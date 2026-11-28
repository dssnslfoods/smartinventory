# Changelog

## Module platform + Fish MRP P1 — 2026-11-28

Adds a module layer to the platform and the foundation phase of the Fish MRP
module. Smart Inventory is unchanged in behaviour.

### Database

`supabase/migration_v12.sql` — module platform

- `modules` catalog, owned by super_admin; seeded with `inventory` and `fish_mrp`
- `company_modules` — tier 1 grant (company → module), explicit opt-in
- `role_modules` — tier 2 grant (platform role → module), explicit opt-in
- `user_module_roles` — the role a user holds inside a module
- `can_access_module()`, `get_my_module_role()`, `module_role_vocabulary()`,
  `fn_set_module_role()`
- Backfill: every existing company gets `inventory`, open to all four platform
  roles, so nothing a user could reach before is lost. `fish_mrp` is granted to
  NSL Food Service only, open to `admin` and `executive`.

`supabase/migration_v13.sql` — Fish MRP P1 foundation (SRS section 9.2)

- All SRS enums, so P2–P8 need no enum churn
- `app_current_role()`, `app_in_scope()`, `app_can_see_cost()` role guard
- Master data: `fish_species`, `customers`, `app_settings`
- `doc_sequences` + `fn_next_doc_no()` (BR-01, Asia/Bangkok periods)
- `fish_audit_log` + `fn_trg_audit()` (BR-12)
- `notifications` + `fn_notify_roles()` / `fn_notify_user()` (FR-0.5)
- RLS on every table; transaction tables stay RPC-only for writes
- Settings defaults per appendix C: `allocation_hold_hours = null` (A-03),
  `allocator_roles = ["ho_sales","purchase"]` (A-01)

Both migrations are additive: no DDL on any pre-existing table, and the only
pre-existing function re-created (`update_updated_at`) has an identical body.

### Frontend

- `/home` dispatcher — skips the launcher for a single module, resumes the last
  module otherwise
- `/modules` launcher, and a module switcher in both headers
- `/superadmin/modules` — tier 1 grants per company
- `/admin/modules` — tier 2 grants per role, plus per-user module roles
- Fish MRP shell at `/fish/*`: overview with phase status, notifications,
  species, customers, settings, audit log
- `src/i18n/th.ts` (SRS section 2) and `src/lib/errors.ts` (FR-0.6)
- `authStore` loads the user's modules and module roles, and **fails open to
  Smart Inventory alone** when the module catalog cannot be read, so an
  unapplied migration cannot lock users out of the live app

`supabase/migration_v14.sql` — harden v12/v13 grants

Found by the Supabase security advisor immediately after v13 was applied.

- **Real defect:** `fn_notify_roles()` and `fn_notify_user()` shipped with no
  caller check and, through Postgres's default `EXECUTE` grant to `PUBLIC`,
  were reachable at `/rest/v1/rpc/...` by the `anon` role. Anyone could have
  posted arbitrary notification rows to any user. Both are now internal-only:
  all API grants revoked, plus a `current_user` check so a future accidental
  `GRANT` cannot reopen it.
- Every other v12/v13 function had its implicit `PUBLIC` grant revoked and
  `authenticated` granted explicitly, so `anon` can no longer reach any of them.
- `search_path` pinned on `module_role_vocabulary` and `trg_set_updated_at`,
  which had been missed.
- `doc_sequences` table privileges revoked, removing it from the API surface
  (its RLS-with-no-policy state already denied everything).

### Verified

- Both migrations apply, and re-apply, cleanly on Postgres 17
- Two-tier grant enforced independently: a supervisor holding a Fish MRP role
  is still denied while `role_modules` is off, and admitted once it is on
- `fn_set_module_role` rejects an unknown role (`E_INVALID_STATE`), an unknown
  module (`E_NOT_FOUND`) and a non-admin caller (`E_FORBIDDEN`)
- `fn_next_doc_no` produces `LOT-YYYYMMDD-NNN` and `SO-YYYYMM-NNNN` per BR-01
- RLS under the `authenticated` role: `sales` writes customers but is refused
  `fish_species`; `doc_sequences` and `fish_audit_log` are invisible to
  non-admins; another company's customer row does not leak
- `tsc -b`, `npm run build` and `npm run lint` clean for all new and changed
  files
- App boots; `/home`, `/modules` and `/fish` all redirect to `/login` when
  unauthenticated, with no console errors

### Applied to production

v12, v13 and v14 are applied to the `inventory` Supabase project
(`abhrghwszegwgkparkgb`). Post-apply checks on the live database:

- 10 new tables, RLS on all 10; 10 enums; 13 functions
- Access recomputed for all 14 real users: **0 lost Smart Inventory access**
  (3 admin, 4 executive, 1 super_admin, 6 supervisor). 8 users hold a Fish MRP
  role; none has module access without a role, so there are no dead ends
- Existing data untouched: 2,012 items, 288,715 transactions, 24,416 lots,
  14 profiles, 5 company_features, 60 role_permissions, 16 policies on
  pre-existing tables
- The pre-existing `audit_log` keeps its own shape
  (`user_email`, `ip_address`, `user_agent`, `payload`, `status`, …), which is
  why Fish MRP uses `fish_audit_log`
- Audit and `updated_at` triggers fire correctly after v14; a trigger function
  called directly is refused by Postgres ("trigger functions can only be called
  as triggers"), so its RPC exposure is not a way in
- Security advisor after v14: every finding introduced by this work is cleared

### Not yet done

- No authenticated UI walkthrough (needs a test login)
- pgTAP, Vitest and Playwright suites the SRS asks for are not set up yet
- The 6 supervisors have no Fish MRP role yet — assign at `/admin/modules` if
  they should use the module

### Pre-existing security findings (not from this work)

Surfaced by the advisor while checking the migrations. Flagged, not changed.

- **`clear_all_data()` is callable by `anon`** — a `SECURITY DEFINER` function
  that wipes inventory data, reachable at `/rest/v1/rpc/clear_all_data` without
  signing in. Worth revoking first.
- `rls_auto_enable()` and `receive_po_line()` are likewise `anon`-callable
- 14 views are `SECURITY DEFINER` (advisor level ERROR)
- 10 functions have a mutable `search_path`, including `get_my_role`,
  `get_my_company_id` and `handle_new_user`
- Auth leaked-password protection is disabled
