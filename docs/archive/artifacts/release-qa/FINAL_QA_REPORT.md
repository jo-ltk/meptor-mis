# Meptor MIS — Final QA and Release Report

## Final production QA run — 21 Nov 2026

**Demo (synthetic data, clearly stated limitations): READY. Commercial production with real company data: NOT READY.**
Full evidence: [PRODUCTION_QA_CONTINUATION.md](PRODUCTION_QA_CONTINUATION.md) (section "Final QA run") and [SECURITY_AUDIT.md](SECURITY_AUDIT.md) (21 Nov).

| Area | Result |
|---|---|
| Credential security | PARTIAL: QA password rotated and sessions revoked (PASS); Git history clean (PASS); Supabase secret key not rotated (FAIL); DB role password rotation unprovable |
| Vercel configuration | PARTIAL: `sin1`, env names, preview protection OK; Hobby plan; dirty-tree build |
| Supabase configuration | PARTIAL: region, session pooler, private bucket, migrations OK; backups/PITR unverified |
| Authentication | PASS |
| Admin/Employee permissions | NOT TESTED live in this run (admin access PASS; employee needs approved synthetic users) |
| Recruitment | NOT TESTED for writes (all pages and exports PASS, read-only) |
| Business Development | NOT TESTED for writes (all pages PASS, read-only); quotation line items not supported by the data model |
| Excel import/export | Export PASS; import NOT TESTED |
| File storage | NOT TESTED live (bucket privacy and anonymous denial PASS) |
| Database integrity | PASS (read-only audit); Medium: no money CHECK constraints |
| Performance | PARTIAL: pages and exports fast; intermittent pooler/statement-timeout errors in logs |
| Backup and restore | PARTIAL: database dump and restore into a separate DB verified identical (PASS); file restore and Supabase PITR not tested |
| Local regression suite | PASS (143 + 50 + 29 + 9 tests, typecheck, lint, audit, build) |

Local changes in this run (uncommitted, not deployed): `scripts/backup-storage.ts` crash fix; `playwright.config.ts` ignores production specs; documentation updates.

## Live production QA continuation — 20 Nov 2026

Production was subsequently deployed at `https://meptor-mis.vercel.app` from application commit `28a7bd5`. The current continuation audit and its PASS / PARTIAL / NOT TESTED table are in [PRODUCTION_QA_CONTINUATION.md](PRODUCTION_QA_CONTINUATION.md). This continuation verified signed-out routing, API denials, HTTPS/HSTS, the active Vercel deployment metadata, and a public asset secret-pattern scan. Authenticated business workflows remain untested: the browser host is unavailable and no local QA credential source is configured. Current Supabase administration checks also remain unverified. No production data or application code was changed.

## Production Playwright follow-up — 20 Nov 2026

A separate production-only config and auth smoke spec were added at `playwright.production.config.ts` and `e2e/production/auth-smoke.spec.ts`. TypeScript check passed. After the credential file became available, one auth smoke test launched and timed out waiting 20 seconds for a sign-in response. No response/session/cookie/logout assertion was verified, and no workflow write was attempted. The outcome is indeterminate; no retry was made. The planned synthetic write workflow is recorded in `PRODUCTION_QA_CONTINUATION.md` and awaits approval. No credential values are included in reports. Playwright generated a local temporary error-context file; cleanup was rejected by tool policy, so it may remain under `%TEMP%\meptor-production-qa-results\` and should not be shared.

## Production authentication fix — 20 Nov 2026

**Root cause of the earlier 401:** the local QA credential file `C:\Users\joelt\meptor-secrets\qa-login.env` held a stale `QA_PASSWORD` (35 characters) that does not match the production account. Read-only checks showed the production account is healthy: it exists, has the `admin` role, is not banned, and has a Better Auth `credential` account linked to the correct user ID. The account's password was verified in memory with `better-auth/crypto` `verifyPassword`. The local file value **FAILED**. The value held in the separate `vercel-production.env` secret file (and confirmed by the owner) **PASSED**. **Fix:** the corrected value was written to `qa-login.env` only. The production account, password hash, database, auth logic and security settings were not changed.

**Controlled test:** one production run. `POST /api/auth/sign-in/email` returned **HTTP 200 in 526 ms** (login succeeded). The spec then stopped on a **test defect**: an unscoped `getByRole("alert")` matched Next.js's `<next-route-announcer role="alert">`, which announces the new page title after a successful navigation. The spec now scopes the check to the login `<form>` and only consults it on a non-OK response. The corrected spec was then run once at the user's request: **1 passed**. Login, session/admin role, Secure/HttpOnly/SameSite=Lax cookie with 7-day expiry, Admin settings page, authenticated protected API, logout, session invalidation and post-logout API rejection (401) are all **PASS**. Follow-up: rotate the QA password, which was shared in chat, and update `qa-login.env`. Details and the result table are in [PRODUCTION_QA_CONTINUATION.md](PRODUCTION_QA_CONTINUATION.md).

## Update 20 Nov 2026 — production preparation pass (no push, merge or deploy)

**Decision: code and documents READY for a first Vercel + Supabase production deployment; deployment itself NOT done.** Items that only the real accounts can prove are marked **[verify live]** in `docs/DEPLOYMENT.md` and `docs/PRODUCTION_CHECKLIST.md`.

| Gate | Result |
|---|---|
| `pnpm typecheck` | passed |
| `pnpm lint` | 0 errors (2 pre-existing warnings) |
| `pnpm test` | **143/143** (12 new: BD 401/403, HTTPS rule, Secure cookie, DB rate limit 429, env audit, storage check, storage backup/restore) |
| `pnpm test:pg` (real PostgreSQL 18.7) | **50/50** (with new migration 0009) |
| `pnpm test:e2e:pg` | **29/29** on the final clean run. A first run showed 1 failure in the BD quote-to-payment test (work-order link not found) plus 1 dependent failure; it ran while I was editing files and its clicks do not wait for each action, so it looks like a timing flake. I could not prove that; the identical code then passed 29/29 with no concurrent work. |
| `pnpm test:e2e` (PGlite) | 9/9 |
| `pnpm build` | passed (`DATABASE_URL=pglite:memory`; without it a running dev server holds the local PGlite lock and prerender fails — known) |
| `pnpm audit --prod` | no known vulnerabilities |

Changes: BD expired session → 401; database-backed login rate limit (migration 0009, `rate_limit`); explicit Secure cookies + HTTPS enforcement + HSTS; no start-up seeding with the restricted role; local storage refused on Vercel; `pnpm env:check`, `storage:check`, `storage:backup`; obsolete `SETUP_TOKEN` removed from local `.env.local` after confirming an active admin; production SQL (`docs/production/`), runbook, backup guide and checklist. The existing test database was only used through the normal test harness (the suites re-migrate it by design); no other database was touched.

Still open: recruitment data isolation is application-layer only (SECURITY_AUDIT.md); no MFA, CSP or assistant per-user limit; real Supabase/Vercel behaviour, restore drill and `storage:check --roundtrip` untested.

---


**Run date:** 19 November 2026 (Asia/Kolkata)  
**Branch:** `codex/business-development-module`  
**Demo decision:** **NOT READY FOR DEMO**  
**Production decision:** **NOT READY FOR PRODUCTION**

## Current status — real PostgreSQL application QA (20 Nov 2026)

**Local/internal demo on PostgreSQL with the three restricted roles: READY with conditions. Hosted demo and production: NOT READY.** The actual Next.js app passed **29/29 browser tests on real PostgreSQL 18.7** using `meptor_app`, `meptor_auth` and `meptor_migrator`, and `pnpm test:pg` still passes **50/50**. Real-PostgreSQL browser testing found and fixed six defects the earlier suites could not see (first-admin setup left open and audit failures, empty user directory, Employee redirect loop, unguarded BD settings page, wrong 401/403). Final regression: audit, audit --prod, typecheck, lint, 132 unit tests, 9 PGlite e2e, 50 PG tests, 29 PG e2e and the production build all pass. Legacy recruitment tables remain authorised in the application layer only (no database-level isolation). Full details: **`REAL_POSTGRES_APP_QA.md`**. Nothing pushed, merged or deployed.

---

## Earlier status — RLS implementation pass (19 Nov 2026, 22:27 IST)

**Demo: NOT READY FOR DEMO. Production: NOT READY FOR PRODUCTION.** The real PostgreSQL gate **passed on 20 Nov 2026 (50/50 (44 + 6 auth/runtime role tests), PostgreSQL 18.7)** after three genuine defects it exposed were fixed (see POSTGRESQL_VALIDATION.md). Still open: the rest of the app has not been verified under the restricted `meptor_app` role, and nothing hosted was tested. Nothing was pushed, merged or deployed.

### 1. Code implementation completed
- `drizzle/0006_bd_rls_policies.sql` adds 33 policies on all 13 `bd_*` tables plus helper functions. Identity comes from a transaction-local `app.user_id`. The role is looked up from the `"user"` table and excludes banned users. The default is deny, and there are no DELETE policies.
- `src/db/rls.ts` adds `withUserContext()`, which runs `set_config('app.user_id', id, true)` inside a transaction, plus `getUserDb()`, which fails closed outside a context.
- `src/lib/business-development/service.ts`: all 26 exported operations, including the new `bdLookups`, now run inside the verified-user transaction. The application-level `requirePermission` checks are kept.
- `src/app/(app)/companies/[id]/page.tsx` no longer queries `bd_*` tables outside the context.
- `src/db/bootstrap.ts` and `scripts/migrate.ts` add the optional `DATABASE_MIGRATION_URL`, so migrations and seeding run as the owner role and the app runs as the restricted role.
- Bug found and fixed in this pass: an extra session lookup inside the context transaction deadlocked single-connection PGlite (`/api/exports/weekly` hung in e2e). The verified user is now reused.

### 2. Migration and setup scripts created
- `artifacts/release-qa/postgres-test-setup.sql`: PART 1 (superuser) creates `meptor_migrator` and `meptor_app`, sets ownership, the disposable marker and default privileges, and has safety guards. PART 2 applies least-privilege grants after migrations.
- `artifacts/release-qa/POSTGRES_TEST_SETUP.md` gives step-by-step Windows instructions with no Docker.
- `.env.test.local` added to `.gitignore`; variable names documented in `.env.example`.

### 3. Tests prepared (`pnpm test:pg`, `tests/pg/`)
- Migrations: fresh install, upgrade from 0000–0001 with data, journal against files and history, no-op re-run, tables and columns, FKs, uniques, indexes, bigint money, timestamptz and time zones, constraint rejection, rollback.
- RLS under the runtime role: role attributes and ownership; Admin, Manager, Employee A/B, Viewer and Finance; related records; missing, invalid and banned context; bypass attempts; commit and rollback clearing; pool isolation (60 transactions on 3 connections); savepoints.
- Server actions through the runtime role: the full Company → … → Reports workflow and employee denial.
- Financial concurrency: competing allocations, duplicate keys and references, simultaneous invoices against the ceiling, overpayment, over-allocation, wrong company and wrong currency, rollback, concurrent reversals, and reversal racing allocations.

### 4. Tests actually executed
| Command | Exit | Result |
|---|---|---|
| `pnpm audit` | 0 | PASS, no known vulnerabilities |
| `pnpm audit --prod` | 0 | PASS, no known vulnerabilities |
| `pnpm typecheck` | 0 | PASS |
| `pnpm lint` | 0 | PASS |
| `pnpm test` | 0 | PASS, 9 files / 132 tests (PGlite; `tests/pg/**` excluded) |
| `pnpm exec drizzle-kit check` | 0 | PASS (journal now has 7 migrations incl. `0006_bd_rls_policies`) |
| `pnpm test:e2e` | 0 | PASS, 9/9 Playwright scenarios |
| `pnpm build` (`DATABASE_URL=pglite:memory`) | 0 | PASS |
| `pnpm test:pg` (real PostgreSQL migrations + RLS + concurrency) | 0 | **PASS**: 44/44 on real PostgreSQL 18.7 (migrations, RLS, employee isolation, financial concurrency); first runs failed and exposed real gaps, fixed in migration 0007 and the setup SQL |
| `node artifacts/release-qa/rls-pglite-precheck.mjs` | 0 | 33/33 policy pre-checks on in-memory PGlite. **Not** real PostgreSQL evidence and not a release-gate result |

All runs ended between 22:22 and 22:27 IST on 19 Nov 2026. Raw output is in the `*.meta.txt`, `*.stdout.txt` and `*.stderr.txt` files.

### 5. Blocked by missing database configuration
Real PostgreSQL migrations, RLS and financial concurrency **passed** on a disposable local PostgreSQL 18.7 (`meptor_mis_test`). This does not cover the hosted environment or the non-Business-Development tables under the restricted role.

---
*Earlier history below.*

## Summary

Local code checks pass, and all three reported dependency advisories were addressed. The full dependency audit and production dependency audit now pass. The remaining release blocker is missing real PostgreSQL validation: no disposable PostgreSQL URL or PostgreSQL executables are available. This prevents sign-off for migration compatibility, PostgreSQL RLS behavior, employee isolation at the database boundary, and financial concurrency. No cloud environment, demo deployment, push, or production release was performed.

Existing user changes were preserved. A pre-fix checkpoint is in `pre-blocker-fixes.patch` and `pre-blocker-untracked.zip`. `.env.local` remains ignored and untracked; no secret values were copied into reports. The current branch remains `codex/business-development-module`.

## Verification results

| Check | Result | Notes |
|---|---|---|
| TypeScript | Pass | `pnpm typecheck` |
| ESLint | Pass | `pnpm lint` |
| Vitest | Pass, 132/132 | 9 files; includes employee access and UUID interop regressions |
| Playwright | Pass, 9/9 | Full browser suite |
| Production build | Pass | `pnpm build` with `DATABASE_URL=pglite:memory` |
| Drizzle Kit | Pass | `pnpm exec drizzle-kit check` |
| Recruitment import | Pass locally | Candidate example XLSX parser/import checks; no 50-company demo workbook found |
| BD and access regression tests | Pass locally | 13 focused tests, including service-level employee assignment filters and writes |
| `pnpm audit` | Pass | No known vulnerabilities reported |
| `pnpm audit --prod` | Pass | No known vulnerabilities reported |
| PGlite migrations | Pass | In-memory migration suite only; not evidence of PostgreSQL compatibility |
| Real PostgreSQL | **Pass (local disposable DB)** | PostgreSQL 18.7, 44/44; hosted DB not tested |
| Deployment | Not performed | No provisioned/verified commercial hosting and database project; no push or deploy |

The direct employee isolation tests are service-level tests with synthetic PGlite data, not HTTP-level action coverage and not database role/RLS isolation. Financial rules and locking paths have local tests, but concurrent behavior has not been proven against PostgreSQL. See [PostgreSQL validation](POSTGRESQL_VALIDATION.md).

## Dependency fixes

Scoped pnpm overrides now resolve the vulnerable transitive versions: esbuild to `0.25.12` under `@esbuild-kit/core-utils`, ExcelJS's `uuid` to `11.1.1`, and minimatch to `11.0.1` under the affected TypeScript dependency parents. `shadcn` was moved to `devDependencies`, so it is not part of the production dependency graph. The ExcelJS CommonJS UUID v4 call path has a regression test. Both audit commands pass after reinstall. See [security audit](SECURITY_AUDIT.md) and the dependency audit logs.

## Bug fixes and safeguards in this QA pass

- Added service-level employee access regression coverage for assigned-record filtering, direct-ID access denial, write ownership, employee finance denial, and Manager/Viewer role behavior.
- Added an ExcelJS UUID v4 CommonJS interoperability regression test for the patched `uuid` major version.
- Fixed dependency resolutions through scoped overrides and moved the shadcn CLI to development dependencies.
- Added a commercial demo deployment preparation section to `docs/DEPLOYMENT.md`, covering environment variables, migration sequencing, backup/restore, and rollback precautions.

The branch also contains previously implemented BD, recruitment, auth, reporting, migration, and UI work. This pass did not rewrite that work.

## Demo and production blockers

1. Done 20 Nov 2026: disposable PostgreSQL gate (44/44). Next: add RLS policies for the remaining legacy tables (session, account, leads, imports, …) and verify sign-in and legacy modules as `meptor_app`.
2. Add HTTP/action-level employee isolation cases and complete reporting edge checks (historical periods, currencies, reversals, and allocation boundaries) on PostgreSQL.
3. Provision a separate synthetic-data demo database and storage bucket. Verify commercial hosting terms, region/residency, backups, restore, authentication, browser console, and server logs on the hosted demo.
4. Do not call this production-ready until a separate production deployment review confirms secrets, least-privilege access, backup recovery, monitoring, and rollback.

Detailed sign-off states: [PostgreSQL validation](POSTGRESQL_VALIDATION.md), [security audit](SECURITY_AUDIT.md), and [deployment readiness](DEPLOYMENT_READINESS.md). The deployment guide is [docs/DEPLOYMENT.md](../../docs/DEPLOYMENT.md).

## Release decision

**NOT READY FOR DEMO. NOT READY FOR PRODUCTION.** The real PostgreSQL gate now passes, but the full app is unverified under the restricted runtime role and nothing is hosted. No deployment or push was performed.

## Pending-features continuation — 21 Nov 2026

This local continuation is **not deployed** and does not complete every item in the pending-feature request. Typecheck passed, unit tests passed (167), and real PostgreSQL tests passed (63) after fixing a concurrent rate-limit insert race. See `IMPLEMENTATION_STATUS.md` for completed slices and remaining items. Recruitment edit/update CRUD, recruitment-specific database isolation, resumable import processing, orphan cleanup, MFA, and workbook-level verification of recruitment balances remain open. No production credentials, settings, files or database were changed by this continuation.

Local continuation verification: `pnpm typecheck`, `pnpm test` (167), `pnpm test:pg` (63), `pnpm test:e2e` (9), and `pnpm build` passed. `pnpm lint` passed with two warnings. The Excel values for the new recruitment-balance export were not verified in an automated workbook test; see `IMPLEMENTATION_STATUS.md`.

## Final local revalidation — 21 November 2026

Current working-tree results: `pnpm typecheck` PASS; `pnpm lint` PASS (0 warnings); `pnpm test` PASS 167/167; `pnpm test:pg` PASS 63/63; `pnpm audit --prod` PASS (no known vulnerabilities); `pnpm build` PASS (42 routes; `DATABASE_URL=pglite:memory`). Standard Playwright E2E is in progress. Targeted real-PostgreSQL setup + recruitment CRUD passed 2/2 after fixing audit-log RLS. The entire PostgreSQL browser suite has not yet been rerun after the fix and is required before final sign-off. Previously documented full E2E totals are historical.

Open blockers: recruitment database-level isolation; complete file upload/download and backup/restore proof; full coverage for MFA recovery/lockout; production CSP; any files suspected to be orphaned require manual review and approval before deletion. No production writes, migrations, deletions, credential changes, deployment, or repository publication occurred. This is not a production-ready release decision.

Final QA totals: `pnpm test:e2e` 11/11 PASS; `pnpm test:e2e:pg` 31/31 PASS after correcting audit RLS writes and the user-directory test search. Browser total 42 passed, 0 failed, 0 skipped. `pnpm typecheck`, `pnpm lint`, `pnpm test` (167), `pnpm test:pg` (63), `pnpm audit --prod` (no known vulnerabilities), and `pnpm build` (42 routes) passed. Full PG run used only the disposable `meptor_mis_test` database (41 tables). Lint warnings: 0. Test-runner emitted a Vite native config warning and Node color-environment warnings. Production readiness remains blocked; see `IMPLEMENTATION_STATUS.md` and `SECURITY_AUDIT.md`.

# Current local acceptance matrix - 21 November 2026

| Area | Implemented | Tested | Remaining |
|---|---|---|---|
| Recruitment RLS | No | Direct read without context confirmed | Safe verified identity context, policy migration, Employee A/B direct SQL tests |
| Employee isolation | Application checks only | Selected real-PG browser denials pass; DB isolation fails | Database boundary, ownership mappings, APIs/actions/files |
| Admin and Manager permissions | Application roles | Real-PG role workflows pass | RLS-bound role verification for recruitment |
| File upload | Partial existing implementation | Import upload flow only | Full token expiry, MIME/content/size, duplicate, failed retry and replacement matrix |
| File download | Partial existing implementation | Basic original-file flow exists | Cross-employee, unauthorized, missing and expired signed URL matrix |
| File ownership | No verified DB ownership relation | Not verified end-to-end | Ownership/access mapping and route enforcement |
| Database backup | Yes | Prior dump/restore drill | Repeatable current artifact and hash evidence |
| File backup | Yes | Prior one-file private storage backup | Repeatable hash and retention evidence |
| Database restore | Yes | Prior separate local DB restore and fingerprint comparison | Current full app sign-in / smoke test against restored copy |
| File restore | Utility exists | No separate private target restore | Hash, ACL, download and content comparison |
| MFA recovery | Partial implementation | Enrollment and one-use recovery sign-in | Rotation, invalidation, lost-device recovery and admin procedure |
| MFA lockout | Partial/unknown | Not verified | Rate limit, repeated failures and safe admin recovery |
| CSP | Yes locally | Local HTTP /login header assertion passes | Live served header after approved deployment |
| Storage orphan inventory | Dry-run implementation | Not fully executed/verified here | Report validation, retention rules; deletion stays disabled |
| Excel imports and exports | Partial/full workflows exist | Import and export workflows; balance workbook values not fully asserted | Automated workbook cell-value coverage across currencies/dates/partials |
| UI/UX review | Partial | Selected workflows and screens | All routes, screenshots, console/network, tablet/mobile pass |
| Mobile responsiveness | Partial | Assistant phone layout only | Full route/form/table/dialog review on mobile and tablet |
| Performance | Partial | DB pool and selected concurrency tests | Concurrent app isolation, import/file limits and broad load review on disposable DB |

Final serial regression gates: pnpm typecheck PASS; pnpm lint PASS (0 warnings); pnpm test 167/167; pnpm test:pg 63/63; pnpm test:e2e 11/11; pnpm test:e2e:pg 31/31 against disposable meptor_mis_test; pnpm audit --prod PASS (no known vulnerabilities); DATABASE_URL=pglite:memory pnpm build PASS (42 routes). The focused Playwright HTTP CSP assertion also passed. Browser total: 42/42 across the two full suites, plus 1 focused HTTP test; the latter overlaps the signed-out scenario and is not added to the full-suite total.

Completion percentages use an equal-weight, strict whole-row rubric over the 19 rows above: an area counts only when its requested local acceptance criteria are implemented and verified, not when a partial feature exists. Local implementation completion: 26% (5/19). Local testing completion: 21% (4/19). Production readiness: 0% (0 release-blocking gates closed). These are conservative acceptance-area scores, not code-volume estimates. Deployment remains not approved.

No production writes, migrations, credential rotations, file deletions, deployment, domain/DNS changes, commits or pushes were performed. Existing working-tree changes remain uncommitted.

## Final root database identity and RLS verification - 21 November 2026

The earlier report sections document the pre-fix state and are superseded on this branch by additive migration `0013_verified_identity_recruitment_rls.sql`. A Better Auth-verified server session now produces a short-lived HS256 identity token. PostgreSQL independently verifies the token using `pgcrypto` and an owner-only key table that `meptor_app` cannot read. Role and banned status are reloaded from the database. The verified context is transaction-local; the caller-settable legacy `app.user_id` is ignored.

Recruitment RLS now covers settings, lookup/configuration tables, imports and staging rows, leads, HR service leads, snapshots/events, income entries/payments and targets. Admin and Manager can write, Viewer can read, and Employee is denied. Shared settings remain readable to active roles for existing BD functionality; only Admin may write them. Legacy free-text assignments were not treated as ownership and no employee-to-record mappings were fabricated.

Final local commands: `pnpm typecheck` PASS; `pnpm lint` PASS; `pnpm test` 167/167 PASS; `pnpm test:pg` 71/71 PASS against disposable PostgreSQL as restricted `meptor_app`; `pnpm test:e2e` 11/11 PASS; `pnpm test:e2e:pg` 31/31 PASS; `pnpm audit --prod` PASS (no known vulnerabilities); `DATABASE_URL=pglite:memory pnpm build` PASS. The PG tests cover old-GUC spoofing, invalid signatures and claims, expiry/audience, key-table access denial, no-context RLS, role access, and pool/transaction cleanup. No production migration, key provisioning, deployment, commit or push occurred. Production remains not approved until an operator provisions the key and applies/reviews migrations under the approved process.
## Final remaining-issues QA run - 21 November 2026

Final local results: `pnpm typecheck` PASS; `pnpm lint` PASS; `pnpm test` 174/174 PASS; `pnpm test:pg` 71/71 PASS; `pnpm test:e2e` 12/12 PASS; `pnpm test:e2e:pg` 32/32 PASS; `pnpm audit --prod` PASS (no known vulnerabilities); `DATABASE_URL=pglite:memory pnpm build` PASS. PostgreSQL browser tests used disposable `meptor_mis_test`. The browser viewport smoke sampled authenticated application routes at desktop, tablet and mobile widths.

These results do not constitute production or staging validation. No production migration, secret provisioning, deployment, commit or push occurred. Live private storage restore, production CSP/integration checks, and operator-controlled identity key provisioning remain release gates. See `FINAL_REMAINING_ISSUES_REPORT.md` for remaining issues, safe sequence and rollback.
## Staging blocker fix revalidation - 21 November 2026

Updated exact isolated-checkout results: typecheck PASS; lint PASS; unit 187/187; restricted PostgreSQL 71/71; standard browser 12/12; PostgreSQL browser 32/32; storage/staging URL focused tests 22/22; `pnpm audit --prod` reports no known vulnerabilities; local production build completed. Staging Playwright failed closed when no `STAGING_BASE_URL` was set, before browser start. The build warned that `BETTER_AUTH_URL` was unset in the no-host environment. No staging service was contacted.

Storage restore now supports an explicit separate destination bucket while preserving the manifest source; staging Playwright requires an exact allow-listed staging host and credentials. Both fixes have local regression coverage. Staging migration/key/grants/identity/RLS, real bucket restore, hosted CSP/integrations, MFA, monitoring/pool/load, and critical hosted workflows remain BLOCKED pending staging resources. Production readiness is BLOCKED. Full status and operator sequence are in `STAGING_RELEASE_READINESS.md` and `STAGING_BLOCKER_FIX_REPORT.md`.