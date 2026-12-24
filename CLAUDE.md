# CLAUDE.md

This repo hosts a multi-module platform. Read the section for the module you
are working in.

## Module platform

A **module** is a sub-system of the platform. After login the user lands on
`/home`, which sends a user with exactly one granted module straight into it
and everyone else to the module launcher (`/modules`). With two or more
modules the user always picks — `lastModule` only marks the card they used
last, it never skips the launcher.

| Module | Key | Routes | Spec |
|---|---|---|---|
| Smart Inventory | `inventory` | `/` and everything not claimed below | the original app |
| SmartFishFlow (Fish MRP) | `fish_mrp` | `/fish/*` | `docs/SRS_Fish_MRP.md` |

Access is a **two-tier grant**, defined in `supabase/migration_v12.sql`:

1. `company_modules` — super_admin grants a module to a company
   (`/superadmin/modules`)
2. `role_modules` — a company admin opens it to a platform role
   (`/admin/modules`)

Both are **explicit opt-in**: a missing row means no access. Adding a module to
the catalog must never silently expose it to an existing tenant. (This is the
opposite of `company_features` from v9, where a missing row means enabled —
don't copy that pattern for modules.)

`user_module_roles` holds the role a user has *inside* a module. Fish MRP needs
`purchase` / `ho_sales` / `sales` / `production` / `logistics`, which are not
platform roles — keeping them here is why `user_profiles.role` was not widened.
Assign through `fn_set_module_role`, never by writing the table: the RPC
validates the role against `module_role_vocabulary(module_key)`.

### Hard rules for the platform

- **Never regress Smart Inventory.** It is in production. `user_profiles` and
  Supabase Auth are shared; everything else a module adds is its own. New
  migrations must be additive — no DDL on existing tables, no changed function
  bodies.
- Any new module must be backfilled for existing companies and roles if it
  replaces behaviour users already had.
- The client fails open to Smart Inventory alone when the `modules` catalog
  cannot be read (see `authStore.loadProfile`). Keep that fallback: without it,
  an unapplied migration locks every user out of the live app.
- Route guards (`RequireModule`, `RequireFishRole`) are convenience only. The
  real boundary is RLS and the RPCs.

## Fish MRP

Source of truth: `docs/SRS_Fish_MRP.md`. Follow the phases in section 9; do not
skip a phase.

**Flow v2 (agreed 2026-12-07).** The owner revised the requirement: stock is
counted in pieces per weight class, prices come in approved rounds per group,
sales book pieces with a delivery schedule (pieces × date × site), sales orders
carry a three-tier cut spec plus packing priced in baht/kg, production weighs
each piece to set the real amount, and logistics prints box labels. Source of
truth for this work: `docs/SRS_Fish_MRP_v2.md`; plan: `docs/PLAN_Fish_MRP_v2.md`
(phases R0–R8, one migration each from v56); DFD:
`docs/diagrams/fish-dfd-v2/`. v2 runs beside v1 and is switched per company by
`app_settings.fish_flow_version` (`v1` default, read failure = `v1`). Do not
change v1 tables beyond additive nullable columns, and never change a v1
function body for v2 work — add `fn2_*` functions instead, so a company can go
back to v1. v2 drops the HO Sales allocation step. The current v1 Fish data on
production is test data and is not converted. The deviation table below is for
v1; v2 deviations are recorded in the SRS v2 appendix B.

### Hard rules

- Stack: React + TypeScript + Tailwind (Vite), Supabase (Auth, Postgres, RLS,
  Realtime, Storage).
- NO Supabase Edge Functions. All business logic lives in PostgreSQL functions
  (RPC) and triggers.
- Client NEVER writes transaction tables directly. Every state change goes
  through a `SECURITY DEFINER` RPC with `set search_path = public`, and checks
  role, ownership and state inside the function.
- Never put the service_role key in client code. Use the anon key only.
- Cost columns (`auction_lots.total_cost`, `cost_per_kg`,
  `price_requests.cost_per_kg_snapshot`) must never be readable by `sales`,
  `production` or `logistics`. Expose them only through cost-free views.
- Stock is an append-only ledger (`pool_ledger`). Never store a mutable balance
  column.
- Use the exact enum names, table names and error codes from the SRS.
- Code comments in English. All UI text in Thai via `src/i18n/th.ts`.
- RPC failures raise `E_*` codes (SRS 6.6). The UI maps them with
  `src/lib/errors.ts` and never shows raw database text.
- Every Fish MRP policy goes through `app_current_role()`, and every Fish MRP
  table carries `company_id` checked with `app_in_scope()`. On tables that grow,
  write `company_id IN (SELECT public.app_visible_companies())` (v33): the same
  check once per company instead of once per row. v33 rewrote the v27–v32
  policies and row functions in place, so start any change to one of them from
  the live definition, and re-run v33 after re-running any of v27–v32.

### Agreed deviations from the SRS

The SRS was written for a standalone single-tenant app. These ten changes were
agreed with the project owner; everything else follows the SRS exactly.

| # | SRS says | This repo does | Why |
|---|---|---|---|
| 1 | Single tenant, no `company_id` (A-10) | every Fish MRP table has `company_id`, every policy scoped by it | the host app is multi-tenant and sells to several companies |
| 2 | create `profiles` + `handle_new_user` | reuse `user_profiles` (v9/v11); SRS `app_role` lives in `user_module_roles` | one user table, one trigger; avoids widening the platform role enum |
| 3 | table `audit_log` | table `fish_audit_log` | `audit_log` already exists for platform login auditing with an incompatible shape |
| 4 | `supabase/migrations/*.sql` | `supabase/migration_vNN.sql` | the convention this repo already uses |
| 5 | an SO line takes the whole allocation (A-06, BR-07) | a line takes any quantity up to what the allocation has free, and the rest goes back to the pool at once (v45 for the partial line, v48 for the return) | sales sell part of what they booked, and fish nobody is selling becomes sellable again without anyone acting (agreed 2026-12-02) |
| 6 | only ho_sales / purchase allocate; sales confirms (A-01, BR-05) | sales also books lots for its own demand with `fn_book_lots`, cheapest approved price first, CONFIRMED at once; stock changes are broadcast as `stock_changed` (v46; SRS updated) | sales book what the customer asked for without waiting (agreed 2026-12-02) |
| 7 | a demand's customer is optional (FR-3.1 "ลูกค้า (ถ้ามี)") | every demand and booking names its customer, or `E_CUSTOMER_REQUIRED` (v48), and `fn_allocate` requires a demand so the allocator's grant names one too (v49; SRS updated) | the sales order finds its bookings by customer, so an unnamed booking holds fish nobody can sell (agreed 2026-12-02) |
| 8 | a direct price names its reason (FR-2.6) | the reason is optional; a blank one is stored as NULL in `decision_note` (v50; SRS updated) | the executive sets the price and should not be stopped by a required note (agreed 2026-12-02) |
| 9 | no processing method on an SO | a sales order splits its kg over any number of processing methods (รูปแบบการแปรรูป) from the admin-kept `fish_processing_methods`, each with a kg. While DRAFT the split may be saved short of the order but never over it; an order leaves DRAFT only when its split equals the ordered kg exactly (all lots), so every order is split — whole fish uses the WHOLE method (v53). Set with `fn_set_so_processing`, kept in `sales_order_processing`; production reads it from `v_production_order_processing` (v51 master, v52 split, v53 exact cover; SRS FR-4.6 added). v51's one-method-per-line column and RPCs remain but the client no longer uses them | sales tell production how the order is to be cut (agreed 2026-12-02) |
| 10 | stop order typed by hand (FR-6.1) | master data holds the depot (`fish_depots`, one default per company) and customers may carry `lat`/`lng`, picked on an OpenStreetMap map; `fn_route_deliveries(date, route)` orders a day's PLANNED deliveries nearest stop first from the default depot by straight-line distance and writes `stop_seq`; stops with no point go last; `fn_delivery_stops(date)` feeds the route map (v54; SRS FR-6.5 added). Demo seed: `scripts/demo-bkk-routes.sql`. With `VITE_GOOGLE_MAPS_API_KEY` set, the client fetches driving distances from the Google Routes API and `fn_route_deliveries_by_road` orders by them instead; the route panel then uses a Google map (Google results are shown on Google's map only), and falls back to v54 when Google or v55 is unavailable (v55) | logistics demo and plan Bangkok routes; the owner then chose Google for real road distances (agreed 2026-12-02) |

### Phase status

| Phase | Scope | State |
|---|---|---|
| P1 | Foundation: role guard, master data, `doc_sequences`, audit, notifications, error mapping | done (`migration_v13.sql`) |
| P2 | Module 1.0 — `auction_lots`, `pool_ledger`, `v_pool_balance`, `/fish/lots`, `/fish/pool` | done (`migration_v27.sql`, applied); tests in `supabase/tests/fish/` |
| P3 | Module 2.0 — pricing and approval | done (`migration_v28.sql`, applied); adds `/fish/sellable` |
| P4 | Module 3.0 — demands and allocations | done (`migration_v29.sql`, applied) |
| P5 | Module 4.0 — sales orders | done (`migration_v30.sql`, applied); also creates the D6 tables |
| P6 | Module 5.0 — production | done (`migration_v31.sql`, applied) |
| P7 | Module 6.0 — deliveries | done (`migration_v32.sql`, applied) |
| P8 | Module 7.0 — executive dashboard, close-out | done (`migration_v33.sql`, applied) |
| R0 | Flow v2: SRS v2, DFD v2.1, plan | done (docs only) |
| R1 | Flow v2 master data: weight classes, SAP codes + Excel import, customer sites, cut options, origin code, label sizes, `fish_flow_version` | done (`migration_v56.sql`) |
| R2 | Flow v2 module 1.0: lots in pieces split by weight class (`fish_lot_groups`), receipt per group, pool in pieces/kg per group (`v2_pool_balance`); `/fish/lots*` and `/fish/pool` switch on `fish_flow_version` | done (`migration_v57.sql`) |
| R3 | Flow v2 module 2.0: price rounds per group in `fish_price_rounds` (not v1's `price_requests`, SRS v2 appendix B #14), request → approve every round, new round supersedes, `v2_sellable_groups` for sales; `/fish/pricing` and `/fish/sellable` switch on `fish_flow_version` | done (`migration_v58.sql`) |
| R4 | Flow v2 module 3.0: bookings in pieces per group (`fish_bookings`, `fish_booking_lines`) locking the round's price, a delivery plan per line by date × customer site (`fish_schedules`), held pieces taken off `v2_pool_balance` / `v2_sellable_groups`, partial give-back by re-planning (SRS v2 appendix B #15); `/fish/bookings*`, v2 menu hides demands/allocations | done (`migration_v59.sql`) |
| R5 | Flow v2 module 4.0: sales orders from bookings in `sales_orders` (`flow_version = 'v2'`), a line per booking line (`fish_so_lines`) with a cut spec (`fish_so_line_options`, Tier 1 + packing required) and its own plan (`fish_schedules.so_line_id`, taken out of the booking's plan); confirm fixes price/kg = booked + spec and opens one `fish_production_orders` row per schedule (SRS v2 appendix B #16); `trg_v2_so_guard` keeps v1 RPCs off v2 orders; `/fish/orders*` switch on `fish_flow_version` | done (`migration_v60.sql`) |
| R6 | Flow v2 module 5.0: weigh each piece (`fish_piece_weights`, per production order), real SO amount = Σ kg × line price/kg with sales told when the whole SO is weighed, issue weighed pieces as one `CONSUME` (issued pieces leave the held count), output / by-product / yield on `fish_production_orders`, close → SO `READY_TO_SHIP` + logistics told (no `fish_po_lines`, SRS v2 appendix B #17); `/fish/production*` switch on `fish_flow_version` | done (`migration_v61.sql`) |
| R7 | Flow v2 module 6.0: one delivery per schedule in new `fish_deliveries` / `fish_delivery_events` (v1 `deliveries` keeps one live per SO, SRS v2 appendix B #18), planned from a COMPLETED production order with a box count, routed by customer-site point (`fn2_route_deliveries*`), one box label per box from `fn2_label_rows` (default depot's origin code, `fish_label_formats` size), tracking and confirm set the SO by BR2-15; `/fish/deliveries*` switch on `fish_flow_version`, `/fish/deliveries/:id/labels` new | done (`migration_v62.sql`) |
| R8 | Flow v2 module 7.0 + cutover: `rpt2_*` dashboard in pieces/kg (margin by issue day, by species/customer/spec/period; price rounds; fulfilment per schedule), `fn_set_fish_flow_version` refuses while the outgoing flow has open work (`fn_fish_flow_open_work`, both ways), switch on the Fish settings page, v1 close-out through the v1 RPCs in `scripts/fish-v1-closeout.sql` (owner runs it; SRS v2 appendix B #19); `/fish/dashboard` and `/fish/manual` switch on `fish_flow_version` | done (`migration_v63.sql`) |
| R9 | Flow v2 product codes and full spec (owner's sheet 2026-12-10): `fish_weight_classes.sap_item_code`, `cut_tier` gains `DOCUMENT` / `SPECIAL_PROCESS`, packing, documents and special processes take several options per SO line while Tier 1–3 take one, an option with `requires_detail` ("อื่นๆ (ระบุ)") needs `fish_so_line_options.detail`, production and logistics read the whole spec through `fn2_po_spec_rows` (SRS v2 appendix B #20) | done (`migration_v64.sql`) |
| R10 | Flow v2 lots bought by the piece (owner 2026-12-13): no lot kg or price/kg; each group has pieces and `price_per_pcs`, receipt counts pieces only, `fish_lot_groups.cost_per_pcs` (other costs spread evenly per piece), margin cost = issued pieces × cost/piece, pool kg is an estimate from the class midpoint; v1 kg columns hold that estimate and a v2 lot keeps `unit_price = 0`, `other_cost` = purchase + other costs (SRS v2 appendix B #21) | done (`migration_v66.sql`) |
| R11 | Flow v2 pool adjustment by the piece (owner 2026-12-14): `fn2_adjust_pool(lot_group_id, pcs, reason)` — admin only, lot IN_POOL, reason required, a write-off never takes held pieces, a give-back never lifts the group's ADJUST total above zero; ledger kg follows the receipt's estimate, cost per piece unchanged; "ปรับยอด" per group on the v2 lot page (SRS v2 appendix B #22) | done (`migration_v67.sql`) |
| R12 | Flow v2 invoice per delivery (owner 2026-12-14): `fish_invoices` snapshot (weighed kg of the delivery's production order × line price/kg, VAT 7 % on top, `INV` number from `fn_next_doc_no`), one ISSUED per delivery, readable when the delivery is; `fn2_issue_invoice` (logistics, sales on own SO, admin), `fn2_void_invoice` (admin, reason); a weighed piece of an invoiced delivery cannot change; A4 print `/fish/invoices/:id/print` with the amount in Thai words (SRS v2 appendix B #23) | done (`migration_v68.sql`) |
| R13 | Flow v2 stop order by hand (owner 2026-12-22): `fn2_set_stop_order(date, route, ids[])` — logistics / admin, the list must be exactly the day's PLANNED deliveries, writes `stop_seq` only, numbers continue after departed stops; "จัดลำดับเอง" (drag or arrows) in the v2 route panel, automatic routing asks before replacing an order (SRS v2 appendix B #24) | done (`migration_v69.sql`) |
| R14 | Flow v2 production summary (owner 2026-12-22): "สรุปตามวันที่ส่ง" on `/fish/production` (the first view since 2026-12-24, with a running number; cards are `?view=cards`) by delivery date, Tier 1, Tier 2 with customer, shop, pieces and selling price/kg; production now reads the SELLING price through `fn2_po_price_rows(ids[])` (never cost; `v2_production_orders` still has no price); `fn2_issue_many(ids[])` — production / admin, up to 200 orders, all or nothing, DETAIL names the refusing order (SRS v2 appendix B #25) | done (`migration_v70.sql`) |
| R15 | Flow v2 lots bought by the kg (owner 2026-12-22, replaces R10's per-piece cost): each group has pieces and `price_per_kg`, receipt counts and weighs each group, `fish_lot_groups.cost_per_kg` = price + other costs per kg, margin cost = weighed kg × cost/kg; lots received per piece keep `cost_per_pcs` (SRS v2 appendix B #26) | done (`migration_v71.sql`) |
| R16 | Flow v2 sale price set by sales (owner 2026-12-22): `fish_so_lines.sale_price_per_kg`, above the booked (purchase) price, spec added on top; `fn2_set_sale_price` (own sales user / admin) until a live invoice, `fn2_set_so_line_priced`, `fn2_confirm_so` needs it on every line (SRS v2 appendix B #27) | done (`migration_v72.sql`) |
| R17 | Flow v2 one price per species and weight class (owner 2026-12-22): purchase / admin set it, effective at once (`fn2_set_species_price`, `fish_species_prices`), copied to every lot group as a `fish_price_rounds` row (and on receipt); sales see one item per size and `fn2_book_species` takes the oldest lot first; `fn2_set_booking_plan` re-plans across lots; the v58 price RPCs are closed to clients (SRS v2 appendix B #28) | done (`migration_v73.sql`) |
| R18 | Flow v2 sale price from the booking (owner 2026-12-22): `fish_booking_lines.sale_price_per_kg`, required per item in `fn2_book_species`; purchase price <= booking sale price <= sales order sale price (equal allowed, replaces R16's strict rule); `v2_so_lines.min_sale_price_per_kg` is the line's floor; bookings before v74 keep NULL and the purchase price as floor; `fn2_book` is closed to clients (SRS v2 appendix B #29) | done (`migration_v74.sql`) |
| R19 | Flow v2 receipt by the piece (owner 2026-12-23): receiving asks for pieces only; the client sends `fn2_receive_lot` kg = pieces × the middle of the weight class, so cost uses the class average while the customer still pays for the kg production weighs (SRS v2 appendix B #30) | done (no migration) |
| R20 | Flow v2 cost of a sale at the average weight (owner 2026-12-23): `rpt2_margin` cost = issued pieces × average received kg × cost/kg; sales stay weighed kg × price (SRS v2 appendix B #31) | done (`migration_v75.sql`) |
| R21 | Flow v2 price set against its history (owner 2026-12-23): no price rules in v2 (`/fish/pricing/rules` is hidden and redirects to `/fish/pricing`; v1 keeps it), the set-price dialog lists the size's earlier rounds with the change from round to round (SRS v2 appendix B #32) | done (no migration) |
| R22 | Flow v2 ends at the printed weigh sheet, first phase (owner 2026-12-23): production ticks orders and prints an A4 sheet with one numbered box per piece, no price; `fn2_print_weigh_sheets(ids[])` records who and when, takes the pieces out of the pool at the average weight and closes the orders, once (a reprint changes nothing, there is no undo); `rpt2_margin` sales and cost use the average weight except for pieces weighed in the system; the v2 screens for weighing, output, delivery, labels and invoices have no route, their tables, functions and page files stay for the next phase (SRS v2 appendix B #33) | done (`migration_v76.sql`) |
| R23 | Flow v2 box label on A4 (owner 2026-12-24): production ticks orders and prints one A4 label per shop and delivery date from the production orders, with address and contents, no price, the total weight and the box number written by hand; records nothing (SRS v2 appendix B #34) | done (no migration) |

Locked sidebar entries in `src/pages/fish/FishLayout.tsx` are tagged with the
phase that unlocks them. Unlock an entry in the same PR as its phase.

### Definition of done (every phase)

- Migration + tests (RPC, RLS, constraints) + UI, all green.
- No INSERT/UPDATE/DELETE RLS policy for `authenticated` on transaction tables.
- Update `docs/CHANGELOG.md`.
- Stop and ask when the SRS is ambiguous or contradictory — do not guess.

## Release flow

Agreed with the project owner 2026-12-02. The owner's standing authorization:
work they asked for goes all the way out in one round, without stopping to ask
at each step. The order is fixed.

1. Make the change.
2. **Run every gate**: `npx tsc --noEmit`, `npx eslint <files touched>`,
   `npm run build`, `npm test` (Vitest), `npm run test:e2e` (Playwright), and
   `supabase/tests/*/run.sh` when the change touches the database. Any red gate
   stops the round — report, do not merge, do not deploy.
3. Commit (say what changed and why), push, open a PR.
4. **Do not wait for the Codex review.** The owner dropped this step on
   2026-12-02 — waiting costs more than it returns. The gates in step 2 are the
   real check. If the bot happens to comment before the merge and points at a
   real bug, fix it; never block on it. (The review itself comes from the
   `chatgpt-codex-connector` GitHub App on the `dssnslfoods` account, not from
   anything in this repo — there is no `.github/`.)
5. Merge into `main`.
6. **Deploy from a clean `main`, never from the working tree.** The owner often
   has unrelated work in progress in this checkout, and `firebase deploy` ships
   whatever `npm run build` just produced. When `git status` is not clean,
   `git worktree add --detach <tmp> main`, symlink `node_modules`, copy `.env`,
   build and deploy there, then remove the worktree. Verify afterwards: the
   `/assets/index-*.js` the site serves matches the build, HTTP 200, no console
   error.
7. Delete the branch, remote and local.
8. Report: PR number, commit on `main`, deployed URL, anything left.

Merging before deploying is what keeps `main` equal to production, so a
rollback (Firebase Console → Hosting → release history) has a known commit
behind it.

This repo has no CI: the local gates in step 2 are the only ones.

**Outside this authorization — ask first:** anything touching migrations, RLS
or permissions; running a migration (always the owner's own hand in the
Supabase SQL Editor); deleting an unmerged branch; force-push; remote, config
or permission changes; and work Claude proposed that the owner has not asked
for.

**Never `git stash` the owner's working tree** to get a clean checkout — use a
worktree. Commit with explicit paths (`git add <path>`), never `git add -A`, so
work in progress that is not yours stays out of the commit.

## Running migrations

Migrations are applied by hand in the Supabase SQL Editor, in order. They are
idempotent, so re-running one is safe. To check a migration before applying it,
a throwaway local Postgres 17 cluster plus a stub of `auth.users`,
`auth.uid()`, `companies` and `user_profiles` is enough to exercise the DDL,
the RPCs and the policies.

Re-run v34 (production lock order) after any re-run of v31.
Never re-run v10 or v24 after v35: both manage the write policies v35 replaced.
Smart Inventory write rules: use `user_has_permission('action.…')` (v35); its
defaults must match `DEFAULT_ROLE_PERMISSIONS` (a Vitest checks).
`supabase/tests/inventory/run.sh` tests them.
`user_profiles` writes are limited per command and column (v36, guard trigger).
Never re-run v9 or v25 after it. A new `SECURITY DEFINER` function that writes
`user_profiles` bypasses both, so it must check its caller itself.
Applied on the `inventory` project (`abhrghwszegwgkparkgb`): through v76 (v71 was applied after v72).
Never re-run v10, v15, v17 or v24 after v37. Re-run v39 after any re-run of v37. Never re-run v3, v5 or v16 after v40. Re-run v38 after any re-run of v12, v13, v33, v35 or v36. Re-run v45 after any re-run of v30, v31 or v34. Re-run v47 after any re-run of v46. Re-run v48 after any re-run of v29, v45, v46 or v47. Re-run v49 after any re-run of v29, v46, v47 or v48. Re-run v53 after any re-run of v52. Re-run v50 after any re-run of v28. Re-run v58 after any re-run of v57. Re-run v59 after any re-run of v57 or v58. Re-run v60 after any re-run of v59. Re-run v61 after any re-run of v59 or v60. Re-run v63 after any re-run of v56. Re-run v64 after any re-run of v60, v61, v62 or v63. Never re-run v72 after v74 (its constraint refuses a sale price equal to the purchase price). Re-run v74 after any re-run of v59, v60, v61, v64 or v73. Re-run v65 after any re-run of v13. Re-run v66 after any re-run of v57, v58, v61, v63 or v64. Re-run v73 after any re-run of v58. Re-run v71 after any re-run of v57, v58, v61, v63, v64, v66 or v67. Re-run v75 after any re-run of v63, v64, v66 or v71. Re-run v76 after any re-run of v59, v63, v64, v66, v71 or v75. Never re-run v61 after v76 (its check refuses an order closed by printing). v51 seeds the processing methods of the companies that have Fish MRP when it runs; a company granted Fish MRP later starts with an empty list (admin adds, or re-run v51).
Never re-run v8 or v20 after v43 (they restore the old `fn_auto_expire_date`), nor v15, v37 or v39 after v44 (their `clear_all_data` needs the old `system_config` key). If one is re-run anyway, re-run v43 or v44 after it. `system_config` is keyed by `(company_id, key)` since v44: every upsert on it uses that conflict target.
`supabase/tests/fish/run.sh` builds that throwaway cluster and runs the
Fish MRP database tests; extend it in each phase. `npm test` runs Vitest;
`npm run test:e2e` runs the Playwright golden path against a throwaway local
backend (needs Homebrew `postgresql@17` and `postgrest`; keep the Mac awake).
Item, warehouse and group codes are unique per company since v23: every
upsert on those tables must use a `company_id,…` conflict target.

### After every migration that adds a function

Postgres grants `EXECUTE` on a new function to `PUBLIC`, which in Supabase means
the `anon` role can call it at `/rest/v1/rpc/<name>` **before signing in**. This
bit v13 (see v14). So for each new function:

1. `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon;`
2. `GRANT EXECUTE ... TO authenticated;` only if the client really calls it
3. For an internal helper, grant nothing — a `SECURITY DEFINER` caller runs as
   the definer and needs no grant — and add a
   `current_user IN ('anon','authenticated')` guard as a second line of defence
4. Set `SET search_path = public, pg_temp` on every function, trigger functions
   included, and qualify table names
5. Run the security advisor and read the result, rather than assuming

A `SECURITY DEFINER` function with no `auth.uid()` check is a hole the moment it
is reachable from the API. Write the caller check even when the function is only
meant to be called from elsewhere in the database.

### Views and tenant data

- **Every view gets `WITH (security_invoker = on)`.** A view without it reads
  its tables as `postgres` and skips RLS for whoever selects from it. All 21
  public views are invoker as of v18 — keep it that way.
- A view that must serve `anon` (the login page) is still made invoker and
  exposed **only** through a `SECURITY DEFINER` RPC, never selected directly.
- **No tenant row may have `company_id = NULL`**, and no policy may contain
  `OR company_id IS NULL`. That pattern is how 24,416 lots ended up readable by
  every tenant (fixed in v17). When an importer cannot supply `company_id`,
  derive it in a `BEFORE INSERT` trigger, the way
  `fn_inventory_lots_company()` takes it from the owning item.
- **Never default `company_id` to a literal company id.** New tenant tables
  get `DEFAULT public.get_my_company_id()` plus `NOT NULL` — the same value the
  write policies check, so an ordinary user's insert always lands in, and
  passes RLS for, their own company. Until v19, eleven tables defaulted to
  NSL's id, which blocked every write from a second tenant. Scripts using the
  service role have no company of their own and must set `company_id`
  explicitly (see `SEED_COMPANY_SLUG` in `scripts/seed-transactions.js`).
- Changing a view's security mode: capture per-view row counts as a real
  user under RLS before, compare after, then hash full view contents against
  `postgres`. Equal counts alone do not prove equal values.
