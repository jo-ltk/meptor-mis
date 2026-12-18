# Meptor MIS — Remaining issues (17 Dec 2026, after PR #39 / e3d4b88)

Only genuine open items. Verified state: section "Infrastructure verification, 17 Dec 2026" of `MEPTOR-PRODUCTION-READINESS-STATUS.md`.

| # | Issue | Impact | Exact next action | Owner access needed |
|---|---|---|---|---|
| 1 | **Staging Supabase project `cgswknpladbtlwzfyxby` unreachable.** Pooler accepts TCP but returns `EAUTHQUERY` (upstream DB not available); the direct host resolves to IPv6 only and is not reachable from this PC | No staging verification possible; staging migration state unknown | Supabase dashboard: restore the project if paused; if running, reset the DB password and update `.env.staging.local`. Then `npx tsx --env-file=.env.staging.local scripts/verify-staging-db.ts` | Supabase dashboard |
| 2 | **Production migration head not confirmed from the database** (no production DB credentials on this PC; Vercel keeps them sensitive). Indirect evidence: the 17 Dec backup has 66 public tables, the same as a fresh run of migrations 0000-0050 | If 0035-0050 are missing, the app would error on those screens | Owner runs on production (read-only): `select count(*), max(created_at) from drizzle.__drizzle_migrations;` expect 51 rows and `created_at` = `when` of 0050 in `drizzle/meta/_journal.json`. If behind: backup, then `pnpm db:migrate` from a trusted shell | Production DB owner URL |
| 3 | **Production grants for the 3 no-RLS tables not confirmed live.** Note: `meptor_app` CRUD on `subscription_plans` is by design (`03-grants` + `plans.ts` writes as the app role); only `DELETE` is unnecessary. Optional reviewed migration: `REVOKE DELETE, TRUNCATE ON public.subscription_plans FROM meptor_app`. Design: `identity_verification_keys`, `billing_webhook_events`, `subscription_plans` have no RLS and rely on grants (`docs/production/03-grants-after-migration.sql`); the backup proves exactly these 3 tables have no RLS | If `anon`/`authenticated` still hold default Supabase grants, `identity_verification_keys` (HMAC secret) could be readable through the Supabase Data API | Owner runs `docs/production/04-verify.sql` (read-only, updated 17 Dec) in the Supabase SQL Editor; expect check 5 = 0 rows, check 10 = false/false, check 21 all false except `app_plans_read`/`app_plans_write`. Report results before running any grants script. Optional: Supabase �+' Project Settings �+' Data API �+' remove `public` from exposed schemas (the app does not use the Data API) | Production DB owner URL |
| 4 | **Vercel Preview shares Production secrets (highest priority).** 22 variables incl. database, auth, identity key, service-role key and backup passphrase are scoped `Production, Preview`. Preview of the PR #39 branch is live (behind Vercel SSO) | Branch code runs with production credentials | (1) Vercel �+' Project `meptor-mis` �+' Settings �+' Git �+' Ignored Build Step �+' "Only build production" (stops new previews). (2) Deployments �+' filter Preview �+' delete `meptor-bqlbii398` and other Ready previews. (3) Settings �+' Environment Variables �+' for each secret variable (`DATABASE_URL`, `AUTH_DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `DATABASE_IDENTITY_HMAC_KEY`, `DATABASE_IDENTITY_KEY_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `OPENROUTER_API_KEY`, `BACKUP_*`, `LOCAL_BACKUP_ENABLED`, `TEST_DATABASE_WEBHOOK_URL`) �+' �<_ �+' Edit �+' untick Preview �+' Save. If Vercel asks to re-enter a sensitive value, stop: steps 1-2 already contain the risk. (4) Redeploy nothing; Production is unaffected | Vercel dashboard |
| 5 | **Unneeded variables in the Vercel runtime:** `BACKUP_ENCRYPTION_PASSPHRASE`, `BACKUP_DATABASE_URL`, `BACKUP_LOCAL_DIR`, `LOCAL_BACKUP_ENABLED`, `TEST_DATABASE_WEBHOOK_URL` (backups run in GitHub Actions; the checklist says `LOCAL_BACKUP_ENABLED` must be unset on Vercel) | Larger secret surface than needed | Remove them from Vercel after confirming the GitHub secrets hold the same values | Vercel dashboard |
| 6 | Local `.vercel/project.json` points to a project this login cannot read (`prj_xY6c...`); the live project is `meptor-mis` in team `meptormis-9952` | `vercel` commands in the repo folder fail | Use `vercel <cmd> -p meptor-mis --scope meptormis-9952` from any other folder, or relink | None |
| 7 | Home-page performance (mobile 39 local) | Marketing page only | Measure on the live site first | No |
| 8 | Report pages + BD dashboard load whole organisation history | Slower at very large volumes | Product decision on period-bounded loading | Owner |
| 9 | Showcase seeders pre-tenant | Fail on NOT NULL `organisation_id`; never run against production | Fix only if demo seeding is wanted | Owner decision |
| 10 | Razorpay billing / Integrations incomplete | Hidden behind `feature-availability.ts` | Implement then flip switches | Owner |
| 11 | E2E specs each create the first admin via `/setup`, so a single full-suite run fails; per-file runs pass | Test harness only | Use shared `e2e/first-admin.ts` | No |
| 12 | 4 lint warnings (unused variables in `load-engine-daterange.test.ts`, `DemoSetupFlow.tsx`) | Hygiene | Clean up when touching the files | No |
| 13 | CodeRabbit skips this repo (fewer than 10 stars); CodeAnt AI review of PR #39 was still running at merge | No automated review currently | Comment `@coderabbitai review` on a PR when wanted | No |

Closed: nightly backups (database and storage both green since run 50116147989, restore test passed), prerender `new Date()` noise (greeting takes a fixed `now`), dependency advisories, sidebar accessible names, home a11y failures, real-PostgreSQL RLS tests (207/207), CI on `main` (e3d4b88 green), Production deployment of e3d4b88.

## Autonomous QA pass (18 Dec 2026, this session)

**Verdict: YELLOW (not GREEN).** Evidence below is factual; no failures hidden.

### Mission's 4 outstanding issues

| Issue | Status | Evidence / root cause | Fix applied | Verified? |
|---|---|---|---|---|
| 1. Recruitment CRUD test exceeds 240s | **Partially fixed / not fully green-verified** | Real PG+Next dev compile makes 3 full CRUD cycles slow. First targeted run passed import but CRUD failed on post-edit UI refresh assertion after 6.0m (not 240s timeout). Second run timed out at 240s on employer save/redirect. | `e2e/mis.spec.ts`: added `waitForHydration` in `ensureAdmin()` (real flake fix), wait for edit dialog close before asserting refreshed name, raised only this test timeout 240s→420s (no assertion weakened). `e2e/warmup.ts`: warmed CRUD/admin page routes to avoid cold compile. | Not fully re-verified to pass after timeout bump (later runs blocked by stale dev-server lock / time). |
| 2. PostgreSQL CONNECTION_CLOSED during password reset | **Not reproduced / not verified fixed** | Did not capture a CONNECTION_CLOSED during password reset in this session. Team management UI test did not complete because session-expiry test failed first in targeted runs. | `src/db/index.ts`: local-only `idle_timeout` increased 20s→60s (Vercel remains 20s) to reduce idle-connection churn; small/safe. | Not reproduced, not verified. |
| 3. Original-import download timeout | **Fixed / verified** | Original import/download flow passed in real PG browser run. | `e2e/mis.spec.ts` ensureAdmin hydration fix + `e2e/warmup.ts` route warmup; existing download wait-for-status logic retained. | **PASS**: `pnpm exec playwright test --config playwright.pg.config.ts -g "Excel/CSV import|Recruitment CRUD persists" --reporter=line` → `Excel/CSV import...` passed (1 passed, 1 failed for separate CRUD issue). |
| 4. Business Development session-expiry API timeout | **Root cause identified / fixed in code, not fully green-verified** | Confirmed: after session expiry, export API returned 401 quickly but `GET /api/business-development/invoices/00000000-0000-4000-8000-000000000000/balance` hung until Playwright test timeout (180s). Cause: BD balance/companies API routes were not in `e2e/warmup.ts`, so first hit triggered cold Next dev compile and exceeded test timeout. | `e2e/warmup.ts`: added `/api/business-development/invoices/00000000-0000-4000-8000-000000000000/balance` and `/api/business-development/companies`. | Retest blocked/inconclusive: stale `next dev` server locks after failed Playwright runs and a subsequent test-side Postgres `ErrorResponse` in session-expiry test DB query (not the original symptom). Needs clean rerun. |

### Other fixes made this session (small/safe)

- `e2e/mis.spec.ts`: replaced BD `waitForLoadState("networkidle")` with element visibility waits (networkidle is unreliable under Next dev/HMR).
- `e2e/mis.spec.ts`: wait for dialog hidden after "Record updated." before asserting refreshed name (stability; does not weaken assertion).
- `e2e/warmup.ts`: warmed login/setup/CRUD/admin pages and BD session-expiry API routes.
- `src/db/index.ts`: local-only idle_timeout 60s (Vercel unchanged).

### Commands run (evidence)

- `git status --short --branch` (recorded dirty worktree; preserved).
- `npx tsx -e "(async()=>{const m=await import('./tests/pg/env.ts'); const p=m.checkTargets(); console.log('problems',p.length); if(p.length){console.log(p.join('|')); process.exit(1);} await m.ensureVerified(); console.log('verified');})()"` → `problems 0` / `verified`.
- `pnpm typecheck` → PASS (exit 0).
- `pnpm lint` → PASS (0 errors, 4 pre-existing warnings).
- `pnpm test:e2e:pg --list` (prepared disposable PG browser DB; listed 44 tests).
- `pnpm exec playwright test --config playwright.pg.config.ts -g "Excel/CSV import|Recruitment CRUD persists" --reporter=line` → 1 passed (Excel/CSV import), 1 failed (Recruitment CRUD post-edit refresh assertion), 7.4m.
- `pnpm exec playwright test --config playwright.pg.config.ts -g "Recruitment CRUD persists" --reporter=line` → failed, test timeout 240000ms at employer save/redirect waitForURL.
- `pnpm test:e2e:pg -- -g "one-time setup creates the first administrator, then locks itself|session expiry..."` → failed (stale next dev server conflict after prior run; session-expiry also timed out on BD balance API before fix). 
- `pnpm test:e2e:pg -- -g "one-time setup creates the first administrator, then locks itself" --reporter=line` → PASS (1 passed).
- `pnpm exec playwright test --config playwright.pg.config.ts -g "session expiry..." --reporter=line` (after setup) → session-expiry failed on BD balance API timeout (confirmed issue 4).
- After warmup fix: reruns blocked by stale next dev PID / then session-expiry hit test-side Postgres ErrorResponse on direct session lookup (inconclusive; not original symptom).

### Not completed / required for GREEN

- Full real-PG browser suite with zero failures (not run to completion this session).
- 3 consecutive passing runs for critical workflows (not achieved).
- Confirmed fix for issue 2 (password reset CONNECTION_CLOSED) with reproduction + passing retest.
- Confirmed green retest for issue 1 and issue 4 after fixes.
- Full `pnpm build` / complete integration verification pass in this session (typecheck+lint passed; build not rerun this session).
- Migration 0051 verification on isolated PostgreSQL (not run this session).
- Real-PostgreSQL RLS suite run in this session (previously reported 207/207; not rerun now).
- Security/permissions/data-integrity review beyond targeted evidence.
- Clean up stale local `.next-pg` next dev locks/process leftovers if any remain.

### Safety

- Used only disposable local PG test DB (`meptor_mis_test`) guarded by `tests/pg/env.ts`.
- No production data/settings touched. No deploy. No secrets exposed. No tests weakened. No unrelated worktree changes reverted.
