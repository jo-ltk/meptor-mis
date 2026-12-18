# Deployment Readiness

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


**Demo: NOT READY. Production: NOT READY.** Nothing was pushed or deployed.

## Update 20 Nov 2026
- Later: auth/runtime role separation added (`meptor_auth`, `AUTH_DATABASE_URL`, migration 0008); `pnpm test:pg` 50/50. A real sign-in flow as these roles is still untested.
- **Real PostgreSQL gate PASSED**: `pnpm test:pg` 44/44 on PostgreSQL 18.7 (disposable `meptor_mis_test`). Migration `0007_runtime_role_policies` and the PART 2 grants in `postgres-test-setup.sql` are required for a restricted runtime role.
- **Still NOT READY for production.** Remaining legacy tables (session, account, leads, imports, …) have RLS enabled with no policy, so sign-in and the rest of the app are unverified as `meptor_app`. Hosted DB, backup/restore and HTTPS headers are untested.

## Update 19 Nov 2026, 22:27 IST
- **Still NOT READY FOR DEMO and NOT READY FOR PRODUCTION.** The real PostgreSQL gate (`pnpm test:pg`) is BLOCKED pending `meptor_mis_test`.
- New deployment requirements for RLS to take effect:
  - `DATABASE_URL` must use a restricted runtime role (non-owner, no `BYPASSRLS`; on Supabase this is not the `postgres` role).
  - Migrations must run as the owner via `DATABASE_MIGRATION_URL`.
  - PART 2 grants must be re-applied after each migration.
- All local gates pass (see `FINAL_QA_REPORT.md`). Nothing was pushed or deployed.

---
*Earlier history below.*

## Current evidence

- Local typecheck, lint, 132 Vitest tests, 9 Playwright tests, Drizzle Kit check, dependency audits, and production build pass.
- The production build used in-memory PGlite (`DATABASE_URL=pglite:memory`).
- No real PostgreSQL URL/tooling is available. Migrations, PostgreSQL roles/RLS, backup/restore, and concurrency therefore remain unverified.
- No commercial hosting/database project has been provisioned or verified, and no hosted URL exists.
- Deployment preparation steps and environment variables are documented in `docs/DEPLOYMENT.md`; they are instructions, not evidence of deployment.

## Preparation checklist before a demo

- Provision a separate private demo host, managed PostgreSQL database, and private object storage bucket; use synthetic data only.
- Verify the chosen hosting plan permits the intended commercial demo and confirm region, data residency, retention, limits, and backup terms.
- Configure `DATABASE_URL`, `DATABASE_POOL_MAX`, `DATABASE_PREPARE`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `AUTH_COOKIE_PREFIX`, `STORAGE_DRIVER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, temporary `SETUP_TOKEN`, and optional `OPENROUTER_API_KEY` in encrypted server-side settings. Do not expose service credentials with `NEXT_PUBLIC_`.
- Back up the empty target; apply migrations with a direct/session connection from a trusted runner. Keep `AUTO_MIGRATE` unset/false. Verify migration journal, schema, RLS flags, and role behavior.
- Run all local checks and the PostgreSQL gates in `POSTGRESQL_VALIDATION.md`; then test first-admin setup, remove `SETUP_TOKEN`, and exercise imports, reports, employee isolation, and BD flows on the hosted site.
- Confirm HTTPS, secure cookies, response headers, browser/server logs, backup recovery, and rollback procedure.

## Backup and rollback

Before each migration, retain and verify an encrypted backup outside Git and the host. A `pg_dump --format=custom` export and a restore into a new disposable empty database are documented in `docs/DEPLOYMENT.md`. Never use `pg_restore --clean` against a live database. There is no automatic Drizzle down migration; roll application code back only when it is compatible with the newer schema. For incompatible changes, restore into a separate database, validate, then change the server-side connection during a maintenance window.

Production needs a separate approved database, hosting configuration, tested restore, least-privilege roles, monitoring, and a reviewed rollback plan. No production secrets or resources are configured here.
