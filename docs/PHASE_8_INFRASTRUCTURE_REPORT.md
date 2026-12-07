# Phase 8 Infrastructure Report

## Summary

Phase 8 prepares Meptor MIS for production deployment on Vercel (`sin1`) and Supabase PostgreSQL.

## Git Dependency Status

- **Base branch**: `feature/phase-7-subscriptions-billing` (`f8c365d`)
- **Phase 8 branch**: `feature/phase-8-production-readiness`
- **PR #13 status**: Not merged into local `main` (`c81f2ba`). Remote GitHub API access was blocked in this environment by TLS root certificate validation (`SEC_E_UNTRUSTED_ROOT` / `x509: certificate signed by unknown authority`), so PR #13 must be merged before merging Phase 8.

## Implemented in Phase 8

1. **Health Endpoints**
   - `GET /api/health/live`: Liveness probe returning `200 OK` with timestamp.
   - `GET /api/health/ready`: Readiness probe executing `SELECT 1` with a 3-second timeout, returning `200 OK` or `503 Service Unavailable` without leaking credentials or internal SQL errors.
   - `GET /api/health`: Delegates to readiness probe.
   - Covered by `tests/health.test.ts` (4/4 passing).
2. **CI Pipeline**
   - `.github/workflows/ci.yml`: Runs `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` on `main` and `feature/**` pushes and PRs to `main`.
3. **Security & Dependency Audit**
   - `pnpm audit --prod`: 0 known vulnerabilities.
   - `next.config.ts` security headers verified (`CSP`, `HSTS`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `COOP`).
4. **Operations Documentation**
   - `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`
   - `docs/DATABASE_BACKUP_AND_RECOVERY.md`
   - `docs/MONITORING_AND_ALERTING.md`
   - `docs/PRODUCTION_ENVIRONMENT_VARIABLES.md`
   - `docs/INCIDENT_RESPONSE_RUNBOOK.md`

## Manual Actions Required

1. Merge PR #13 (`feature/phase-7-subscriptions-billing`) into `main`.
2. Rebase `feature/phase-8-production-readiness` onto updated `main`, push from a machine with trusted GitHub TLS, and open the Phase 8 PR.
3. Resolve Vercel Git author permission issue if still present in Vercel Project Settings.
4. Configure Vercel project-level concurrency/instance limits to stay within Supavisor's `pool_size` (15).
5. Configure Sentry alert rules and uptime monitors against `/api/health/ready`.
6. Run `pnpm env:check` against production environment variables before go-live.
7. Run `docs/performance/k6/meptor-staging.js` and authenticated Lighthouse audits against staging (`next start` / Vercel preview).
8. Trigger `.github/workflows/supabase-backup.yml` with `restore_test: true` against a disposable database.

## Validation Snapshot (Local)

- `pnpm typecheck`: Passed (0 errors)
- `pnpm lint`: Passed (0 errors)
- `pnpm test`: Passed (39 files / 374 passed, 1 skipped; `tests/health.test.ts` 4/4 passed)
- `pnpm test:pg`: Passed (9 files / 156/156 passed on PostgreSQL 18.7)
- `pnpm build`: Passed (80/80 routes)
- `pnpm audit --prod`: Passed (0 known vulnerabilities)
- `pnpm dlx lighthouse` on `http://localhost:3003/login` (local dev server): Mobile Perf `78` (TBT `890ms` in dev mode, LCP `1.0s`, CLS `0.076`), Desktop Perf `100`, Accessibility `98`, Best Practices `96`, SEO `54` (`noindex` + no `robots.txt`).
- `k6` local smoke test (`http://localhost:3003/login`, 5 VUs, 5s): `266.63 req/s`, p50 `16.7ms`, p95 `32.98ms`, `0.00%` error rate.

## Phase 8 Final Execution Update (2026-12-04)

- **Desktop E2E (`pnpm test:e2e`)**:
  - Fixed `e2e/mis.spec.ts` (`empty database shows a helpful empty state`) and `e2e/navbar.spec.ts` (`search palette opens with Ctrl+K...`) by adding `ensureAdmin` with `/onboarding` fallback so tests are independent of prior setup tests. Both now pass.
  - Updated `e2e/organisation-workflows.spec.ts` to fall back to `e2e-admin@example.com` when `/setup` is already complete and wait for navigation on org switch.
  - Full `pnpm test:e2e` run: 17 passed, 4 skipped, 2 failed (`e2e/mis.spec.ts:154` Excel/CSV import unknown stage mapping and `e2e/organisation-workflows.spec.ts:22` `/admin/organisation` navigation abort), 9 did not run.
- **PostgreSQL E2E (`playwright.pg.config.ts`)**:
  - Updated `playwright.pg.config.ts` to auto-select a free port on `127.0.0.1` when `E2E_PG_PORT` is unset, bind `next dev` to `127.0.0.1`, pass `E2E_BASE_URL` and `E2E_SETUP_TOKEN` to `webServer.env`, and disable `reuseExistingServer`.
  - `pnpm test:e2e:pg` prepared `meptor_mis_test` (58 tables, grants applied), but Playwright reported the selected port as already used during `webServer` startup.
- **Regression Suite**:
  - `pnpm typecheck`: Passed (0 errors)
  - `pnpm lint`: Passed (0 errors, warnings only)
  - `pnpm test`: Passed
  - `pnpm test:pg`: Passed (9 files / 156/156 passed)
  - `pnpm build`: Passed (80/80 routes)
  - `pnpm audit --prod`: Passed (0 known vulnerabilities)
- **External / Environment Blockers**:
  - **GitHub PR #13**: `gh pr view 13` failed with `tls: failed to verify certificate: x509: certificate signed by unknown authority`.
  - **Local PostgreSQL Backup Restoration**: `pg_dump` is not installed/available in `PATH` on this machine.
  - **Production-mode Lighthouse & k6**: `pnpm build` succeeded, but `next start` on `/login` returned HTTP 500 without a configured production/local database.




## Final verification (this run, uncommitted working tree)

Re-verified actual results in this environment (no historical reuse; no production migrations/Razorpay/deploy/secrets):

- **A-03 organisation context / RLS**: unchanged in this turn; documented in `docs/audits/PHASE_8_A03_ORGANISATION_CONTEXT_AUDIT.md`. Org-context unit tests `tests/organisation-access.test.ts` (5 passed) + full PG suite pass; `organisation-context` verified signed JWT + `app_current_org_id()` membership checks; no `BYPASSRLS`.
- **A-04 webhook security**: unchanged; `drizzle/0028_webhook_privileged_functions.sql`, dedicated `meptor_webhook`, 8 `SECURITY DEFINER`, raw-body HMAC. `tests/pg/webhook-security.pg.test.ts` **10 passed**; `tests/pg/billing-rls.pg.test.ts` **8 passed**; docs `docs/production/04-webhook-and-platform-admin-roles.md`.
- **A-05 platform-admin security**: unchanged production code; `drizzle/0029_platform_admin_privileged_functions.sql`. `tests/pg/platform-admin-security.pg.test.ts` **18 passed** (incl. `app_platform_admin_ensure_self` boundary tests). **Bootstrap authorization decision documented** in `docs/production/04-webhook-and-platform-admin-roles.md`. Verified on disposable PG: all 7 functions owner `meptor_migrator`, `SECURITY DEFINER`, `search_path=public`, `PUBLIC` not granted, `EXECUTE` only `meptor_app`, `platform_admins` no table grants + RLS, no `BYPASSRLS`.
- **E2E `pnpm test:e2e`**: **29 passed, 4 skipped, 0 failed, 0 did-not-run** (33 total). Skipped: 4 in `e2e/api-actions/actions.spec.ts`. Business Development test passed after fixing mojibake rupee assertions in `e2e/mis.spec.ts` (mojibake rupee strings restored to `₹`; restored `…` ellipsis; removed accidental BOM).
- **PostgreSQL `node scripts/with-env.mjs pg pnpm test:pg`**: **11 files, 188 passed** (real disposable PG `meptor_mis_test`, `meptor_migrator`/`meptor_app`/`meptor_auth`, no `BYPASSRLS`; Vite `configLoader` warning is non-fatal).
- **Unit `pnpm test`**: **40 passed + 1 skipped files; 379 passed, 19 skipped**.
- **TypeScript `pnpm exec tsc --noEmit`**: passed (0 errors).
- **ESLint `pnpm exec eslint .`**: **0 errors, 38 warnings** (pre-existing legacy warnings; none in modified files).
- **Production build `pnpm build`**: passed.
- **Dependency `pnpm audit --prod`**: **1 moderate** — `glob` (`<=14.0.5`) GHSA-c6wh-w8c3-cv3g via `exceljs@4.4.0`→`archiver`/`unzipper`→`glob@7.2.3`. No safe compatible upgrade; **deferred**. See `docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md`. Not claiming clean audit.

### Local vs preview vs production verification
- **Implemented in code**: all A-03/A-04/A-05 controls, health endpoints, grants/RLS migrations, env validation, backup/monitoring/incident docs.
- **Verified locally** (this machine): tsc, ESLint, full unit + integration, production `next build`, local dev E2E.
- **Verified against disposable PostgreSQL** (`meptor_mis_test`, non-superuser roles, no `BYPASSRLS`): full PG security + RLS + webhook + platform-admin suites.
- **Verified in Vercel preview**: NOT verified in this environment.
- **Verified in production**: NOT verified; no production DB/Razorpay/deployment touched. Human-only actions remain in `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `docs/PRODUCTION_CHECKLIST.md`, `docs/production/04-webhook-and-platform-admin-roles.md`, `docs/production/DEPENDENCY_DEFERRED_REMEDIATIONS.md`.


## Phase 9.1 / 9.2 (appended)
See docs/security/PHASE_9_INDEPENDENT_SECURITY_ASSESSMENT.md, docs/security/PHASE_9_REMEDIATION_CLOSURE.md, docs/production/PRE_PRODUCTION_FINAL_REPORT.md. Phase-9.1: 0030/0031/0032 + billing RLS + PUBLIC-EXEC + AES-GCM + INTEGRATIONS_ENCRYPTION_KEY + Sentry beforeSend + app rate-limit + P9-RBAC-BILLING-001; Unit 387, PG 188, TS0, ESLint0, build0. Phase-9.2: PLATFORM_ADMIN_EMAILS prod non-empty + fail-closed; uditProductionEnv +INTEGRATIONS_ENCRYPTION_KEY; DB readiness/role matrix/env/Vercel/rate-limit/backup/residual/migration/staging/Go-No-Go docs; PG 188 reconfirmed. Preserve existing; no reset/clean/stash.


## Phase 9.3 billing hardening
See docs/production/BILLING_ARCHITECTURE_HARDENING_REPORT.md.  033/0034, subscription.authenticated->trialing, BILLING-INGRESS-001, P8.7, BILLING_*. PG188/387/TS0/ESLint0/build0.
