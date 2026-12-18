# Implementation status

## Pending-features continuation — 21 November 2026

This continuation is in the current uncommitted working tree and is **not deployed**. Demo-tagged leads, income rows,
targets and import batches are now excluded from normal recruitment reports; lead and income exports also exclude them.
An administrator can request the separately marked demo records in lead/income exports with `records=demo`. Recruitment
outstanding Excel export uses the existing invoiced/partly-paid/paid statuses, invoice date and payment ledger; the
engine's existing per-invoice floor-at-zero rule is used. Import history is now paginated at 100 batches per page.
Upload validation tokens now expire after five minutes and bind to the requested user, file key and expiry.

Remaining requested work is not complete: recruitment edit/update CRUD for candidates, employers, HR services and income;
serverless-safe large-import commits with resumable chunks (preview pagination and invalid-row Excel download already exist); storage orphan inventory/cleanup;
database-level recruitment RLS/context migration; MFA enrollment and recovery; and workbook-level automated verification
of the new outstanding export. Existing BD RLS migration/tests cover two employees for BD records only, not recruitment.
No legacy rows were reclassified or deleted. Old records with `is_demo=false` cannot be safely reclassified from their
names or phone numbers; they require manual confirmation if they are believed to be demo data.

Continuation checks: `pnpm typecheck` passed; `pnpm test` passed (167 tests); `pnpm test:pg` passed (63 tests) after
fixing a concurrent rate-limit insert conflict; `pnpm test:e2e` passed (9 tests); `pnpm lint` passed with two existing
warnings; and `pnpm build` passed using `DATABASE_URL=pglite:memory`. The outstanding workbook-value test has not been
added, and no production database migration for recruitment isolation was created or tested.

Audit date: 19 November 2026. Baseline branch: `master` (clean before work); implementation branch: `codex/business-development-module`.

## Baseline command results

| Command | Result |
|---|---|
| `pnpm typecheck` | Passed (`tsc --noEmit`, exit 0). |
| `pnpm lint` | Failed before feature changes. ESLint traversed generated `.next-*` verification output and reported 1,731 errors and 37,199 warnings (mostly generated bundles). |
| `pnpm test` | Passed: 5 files, 92 tests. Vite emitted its existing native config-loader warning. |
| `pnpm test:e2e` | Passed: 7 Playwright tests, including recruitment import/report and Viewer server-side denial. |
| `pnpm build` | Passed: Next.js 16.4.6 production build, 22 static pages generated. |

## Existing features

| Feature | Status | Evidence / notes |
|---|---|---|
| Next.js App Router, Drizzle, PostgreSQL adapter, Better Auth | Verified | `package.json`, `src/db`, `src/lib/auth.ts`; local database URL is PGlite. |
| Recruitment CSV/XLSX import and reporting | Verified | Existing import integration tests and baseline Playwright scenario pass. |
| Weekly and monthly recruitment MIS | Verified | Existing report builders/pages; baseline build and E2E pass. |
| Existing HR services import module | Verified | `/hr-services` uses imported recruitment CRM data and remains separate from BD. |
| Existing roles | Verified | Better Auth role system extended with the `employee` role; no parallel authentication system. |
| Business Development company-to-payment workflow | Implemented | `bd_` schema and server actions cover companies, enquiries, follow-ups, quotations, work, invoices, receipts, allocations, and reversals. |
| BD weekly/monthly reporting | Implemented | Weekly/monthly reports and exports include separate currencies, audit-based history, and period-end outstanding balances. |
| Payload integration gate | Blocked before POC | No isolated PostgreSQL provisioner/credentials were available; see `docs/PAYLOAD_INTEGRATION_REPORT.md`. No original database was copied or targeted. |
| Separate PostgreSQL demo host/database | Needs deployment configuration | Existing local demo uses isolated PGlite. Cloud demo is documented only and requires hosting credentials/authorization. |

## Implementation verification

| Command | Final result |
|---|---|
| `pnpm typecheck` | Passed. |
| `pnpm lint` | Passed. ESLint now ignores generated `.next-*`, Playwright, and test result directories. |
| `pnpm test` | Passed: 6 files, 98 tests. Existing Vite native config-loader warning remains. |
| `pnpm test:e2e` | Passed: 9 Playwright tests, including auth setup, recruitment import, existing Viewer denial, BD workflow, and BD Viewer API denial. |
| `pnpm build` | Passed: Next.js 16.4.6, 35 routes. Build used `DATABASE_URL=pglite:memory` to avoid opening the shared local development data folder during static prerender. |

## Real PostgreSQL application QA (20 November 2026)

The app was run against PostgreSQL 18.7 (`meptor_mis_test`) with `meptor_app`, `meptor_auth` and `meptor_migrator` (`pnpm test:e2e:pg`): 29/29 browser tests passed, `pnpm test:pg` 50/50, typecheck, lint, 132 unit tests, 9 PGlite e2e tests, both audits and the production build passed. Six defects found by the real-role run were fixed in application code (no policy or grant changed). Local demo on PostgreSQL: ready with conditions; hosted demo/production: not ready. See `artifacts/release-qa/REAL_POSTGRES_APP_QA.md`.

Payload was not installed or tested because its required temporary PostgreSQL instance was not available. No temporary credentials or instance remain. The branch is local and was not pushed or deployed.

## Production preparation (20 November 2026)

Typecheck, lint (0 errors), 143 unit tests, 50/50 real-PostgreSQL tests, 29/29 PostgreSQL browser tests (final clean run; one earlier run had a likely timing flake), 9/9 PGlite browser tests, audit and build pass. Added: BD 401 fix, database-backed login rate limiting (migration 0009), explicit Secure cookies/HTTPS rule/HSTS, production-safe start-up, env/storage/backup tools, production SQL and runbooks (`docs/DEPLOYMENT.md`, `docs/BACKUP_RESTORE.md`, `docs/PRODUCTION_CHECKLIST.md`, `docs/production/`). Not deployed; live checks remain.

## Final local completion revalidation — 21 November 2026

This dated section supersedes earlier continuation summaries in this file. Work remains local and uncommitted; no production changes were made. Recruitment candidate/employer/HR-service/income create and edit flows, validation, duplicate checks, audit history, demo markers, report separation, chunked resumable imports, upload-token expiry, MFA enrollment/recovery, local orphan inventory, and the recruitment outstanding-balance workbook have implementation slices in this working tree. Candidate/employer creation now uses the audit helper to satisfy audit-log RLS. The PostgreSQL E2E suite caught that defect and a missing viewer fixture; both were corrected. Targeted PG CRUD verification passed 2/2.

**Not complete / release blockers:** recruitment database-level employee isolation has no additive migration or verified employee ownership relation and remains application-only. Do not infer ownership from legacy free-text assignment. No two-employee recruitment RLS test exists. Orphan inventory is dry-run only; no files are deleted. File upload/download and full backup/restore drills are not fully verified here. Outstanding-balance workbook values are verified in the local PGlite browser scenario; the real-PG browser suite is being rerun after fixes. MFA end-to-end verifies enrollment, rejected factor and recovery-code sign-in, but dedicated recovery-code rotation/lockout/account recovery coverage remains incomplete. Production CSP was absent from the safe read-only response check. No production migration, write, credential rotation, file deletion, commit, push or deployment occurred.

Latest regression commands: typecheck PASS; lint PASS (0 warnings); unit tests PASS 167/167; PostgreSQL tests PASS 63/63; dependency audit PASS (0 advisories); build PASS (42 routes); standard Playwright E2E is running; PostgreSQL Playwright E2E is queued for rerun after that run. Earlier complete PGlite browser run passed 11/11. The production build used `DATABASE_URL=pglite:memory`.

Do not call this a complete local release candidate or production-ready while the listed blockers remain. Legacy records were not altered to guess demo status; only explicitly marked demo records are separated. Manual review is needed for any unmarked records suspected to be demos.

### Final browser-suite result — 21 November 2026

The final post-fix browser runs completed successfully: `pnpm test:e2e` **11/11 passed** and `pnpm test:e2e:pg` **31/31 passed**, using disposable PostgreSQL database `meptor_mis_test` (41 tables). Earlier full PG runs detected (1) audit inserts bypassing the audit helper and (2) an invalid user-directory test assumption; both were fixed and covered by the passing final run. The real-PG suite explicitly confirms the remaining recruitment isolation limitation: direct `meptor_app` reads of legacy tables work without user context. That passing test documents a known security gap; it does not mean recruitment database isolation is implemented.

Final executed gates: typecheck PASS, lint PASS (0 warnings; final rerun underway), unit 167/167 PASS, PostgreSQL 63/63 PASS, PGlite browser 11/11 PASS, PostgreSQL browser 31/31 PASS, production dependency audit PASS (no known vulnerabilities), build PASS (42 routes). Runtime tooling emitted the Vite native-config compatibility warning and benign Node `NO_COLOR`/`FORCE_COLOR` warnings during Playwright; these are not ESLint warnings. Browser totals are 42 tests (0 failed, 0 skipped) across the two final suites.

### Final local release verification - 21 November 2026

Final serial gates: typecheck PASS; lint PASS (0 warnings); unit 167/167; real PostgreSQL 63/63; PGlite browser 11/11; PostgreSQL browser 31/31 against disposable meptor_mis_test; production dependency audit PASS (no known vulnerabilities); production build PASS (42 routes with DATABASE_URL=pglite:memory). The local browser HTTP test also confirms CSP on /login. Benign Vite config-loader and Node NO_COLOR/FORCE_COLOR warnings appeared.

No recruitment RLS migration was added. leads.assigned_to is free text; import uploader and related rows do not establish a complete verified ownership graph. In addition, app.user_id is a caller-settable PostgreSQL custom setting under the shared meptor_app login. Transaction-local scope prevents pool leakage but does not authenticate a direct SQL caller. Policies based only on this value are spoofable. A signed context verified by the database with a key unavailable to meptor_app, or per-user DB principals, plus explicit ownership mappings, is required before safe employee RLS. Existing unassigned rows remain unmapped.

Remaining: recruitment direct SQL isolation and Employee A/B tests; complete adversarial file upload/download workflow; separate private-storage restore/hash/download drill; MFA recovery-code rotation, lockout and lost-device/admin recovery; live CSP verification; and full all-route responsive visual review. Storage inventory is dry-run only. No production changes, migration, rotation, file deletion, deploy, commit or push occurred.

## Verified PostgreSQL identity and recruitment RLS - 21 November 2026

Implemented locally in additive migration `0013_verified_identity_recruitment_rls.sql` and the server data layer. The app signs a short-lived HS256 JWT from an authenticated Better Auth user. PostgreSQL verifies issuer, audience, subject, issue/expiry bounds and HMAC using `pgcrypto`; the key is stored in an owner-only table and is not readable by `meptor_app`. Database role and banned state still come from the protected `user` row. All authentication contexts are transaction-local. Invalid or absent tokens resolve to no identity.

Business Development policies now use the verified `app_user_id()` helper. Recruitment RLS covers settings, stage/source/lookups, imports and staging, leads, HR service leads, stage events/snapshots, income entries/payments and targets. Admin and Manager have authorized write access, Viewer is read-only, and Employee has no recruitment access. No employee access mapping was created; legacy free-text assignments were not interpreted or modified.

The restricted-role PostgreSQL suite passed **69/69**, including the direct `meptor_app` forged-identity denial, invalid token rejection, key table privilege denial, recruitment role checks, BD Employee A/B isolation, and transaction/pool cleanup. Typecheck and lint passed in the latest run. The standard browser run exposed a local PGlite migration portability issue; it was corrected to use a fail-closed verifier stub only on PGlite, and the browser run is being repeated. No production migration, key provisioning, permission change, credential change, commit, push or deploy occurred. Production remains blocked until an operator provisions the key and reviews/applies migrations under the approved process.
## Verified database identity and recruitment RLS - final gate update (21 November 2026)

This section supersedes the earlier pending status above: additive migration `drizzle/0013_verified_identity_recruitment_rls.sql` now installs database-verified identity and recruitment RLS. The runtime signs a short-lived JWT only after Better Auth session verification; PostgreSQL independently validates its HMAC, issuer, audience, subject and lifetime. The signing key is held in an owner-only table; `meptor_app` cannot read it or mint tokens. Database role and banned status are looked up after token verification. The identity token is transaction-local, and `app.user_id` is no longer trusted.

Real PostgreSQL evidence against disposable `meptor_mis_test`: `pnpm test:pg` 71/71 passed. Tests exercised `meptor_app` directly, including forged legacy GUC, invalid/altered/expired/wrong-audience tokens, key-table denial, role-based recruitment access, no-context zero-row reads, and BD employee isolation. Recruitment RLS covers settings, lookups, imports/staging, leads, HR services, snapshots/events, income, payments and targets. Admin/Manager write, Viewer read-only, Employee denied; settings remain readable to active roles for existing BD flows, with Admin-only writes. No employee ownership mapping was invented from free-text legacy fields.

Final local regression gates: typecheck PASS; lint PASS; unit 167/167; real PostgreSQL 71/71; standard browser 11/11; PostgreSQL browser 31/31; `pnpm audit --prod` PASS (no known vulnerabilities); `DATABASE_URL=pglite:memory pnpm build` PASS. The production key and migration are not provisioned/applied. This is local implementation and test evidence only; production remains blocked pending approved operational setup and review. No production changes, commit, push or deployment occurred.
## Final remaining-issues verification - 21 November 2026

Local fixes now cover MFA recovery-code rotation and lockout, private storage upload/download authorization, upload token/content validation, storage backup manifest/path validation, and responsive route smoke coverage. Migration 0013 and its verified identity/RLS behavior remain unchanged. No production services or credentials were changed.

Final local gates: production build PASS; typecheck PASS; lint PASS; unit tests 174/174 PASS; restricted PostgreSQL tests 71/71 PASS; standard browser tests 12/12 PASS; PostgreSQL browser tests 32/32 PASS; production dependency audit PASS with no known vulnerabilities. These runs use local/disposable resources. Storage backup verification is covered by tests and local fixtures, not a live Supabase bucket restore. Production readiness remains blocked by the operator-only provisioning and staging checks in `artifacts/release-qa/FINAL_REMAINING_ISSUES_REPORT.md`.
## Staging blocker fix verification - 21 November 2026

In an isolated temporary checkout, reran typecheck and lint successfully; unit tests passed 187/187, restricted PostgreSQL tests 71/71 on disposable local `meptor_mis_test`, standard browser tests 12/12, PostgreSQL browser tests 32/32, and focused storage/staging URL tests 22/22. `pnpm audit --prod` reported no known vulnerabilities. `DATABASE_URL=pglite:memory pnpm build` completed. A staging Playwright configuration check without `STAGING_BASE_URL` failed closed before launching a browser, as intended. No staging endpoint was contacted.

Storage restore now allows an explicit separate destination bucket while retaining source bucket in the manifest; local regression coverage passes. Staging browser validation now requires an explicit allow-listed staging host and staging-only credentials. These are local code/test results only. No staging DB, identity key, storage bucket, hosted CSP/integration, MFA, monitoring, load, or workflow check could be performed without staging access. Overall readiness remains BLOCKED. Working tree has 130 changed/untracked paths and needs owner review. Broad secret scan is NOT TESTED to keep the search key untouched. See `artifacts/release-qa/STAGING_RELEASE_READINESS.md` and `STAGING_BLOCKER_FIX_REPORT.md`.
