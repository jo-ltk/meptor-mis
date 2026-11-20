# Meptor MIS — Final QA and Release Report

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
