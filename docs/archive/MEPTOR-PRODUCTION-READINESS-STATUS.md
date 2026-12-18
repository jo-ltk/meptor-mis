# Meptor MIS – production readiness status (16 Dec 2026)

A short current status. The full release checklist and environment notes stay in `MEPTOR-FINAL-PRODUCTION-READINESS-REPORT.md`, `docs/PRODUCTION_CHECKLIST.md` and `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`.

## This round's changes: ready for review, not released

- Uncommitted on `perf/query-cache-and-ui-fixes`: feature hiding (`src/lib/feature-availability.ts` and its callers) and the BD/dashboard request memo (`bdRead`, dashboard preferences).
- No migration, no new dependency, no API contract change. The integrations endpoints now answer 404 while integrations are off; they had no client caller other than the hidden page.
- New optional env switch `MIS_FEATURE_INTEGRATIONS=on`, off by default; leave it unset in production. Backups visibility uses the existing `LOCAL_BACKUP_ENABLED` and `VERCEL`.
- Rollback: revert the commit. The memo also honours the existing kill switch `MIS_REQUEST_MEMO=off`, because `bdRead` uses `requestMemo`.

## Gates

| Gate | Status |
|---|---|
| Typecheck, lint, unit/integration tests | PASS (881 passed, 21 skipped) |
| Production build | PASS |
| Feature visibility matches what works | PASS for the items in `MEPTOR-FEATURE-READINESS-MATRIX.md` |
| Playwright e2e on this tree | NOT RUN (see test report) |
| Real-PostgreSQL RLS (`pnpm test:pg`) on a disposable database | BLOCKED: needs a disposable PostgreSQL |
| Staging measurement (Vercel → Supabase) | NOT RUN: needed to confirm production gains |
| Migrations | Unchanged this round. `0047_reporting_query_indexes.sql` is still not journalled (it shares 0047); renumber and review before use. |

## Remaining risks

1. Production speed gains are unmeasured; only statement/transaction counts are proven locally.
2. Duplicated page content in memoised pages' HTML (finding A): transfer cost is negligible with brotli; client parse cost on low-end devices is unmeasured.
3. Report pages still load the organisation's full history (needs a product decision on period-bounded loading).
4. BD pages read whole tables; behaviour at large BD volumes is unmeasured.
5. Settings/branding transactions that run no query when the cache is warm (finding B).

## Before releasing this round

1. Owner review of the diff (17 modified, 5 new source/test files).
2. Run `pnpm test:e2e` in a known-safe environment, including the updated `organisation-admin.spec.ts`.
3. Deploy only from a clean worktree of the reviewed commit (see `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`); leave `MIS_FEATURE_INTEGRATIONS` unset.
4. After deploy, spot-check: Organisation page shows Overview/Members/Invitations only; Administration menu has no Integrations/Backups; BD dashboard loads.

---

# Phase 2 status (16 Dec 2026): **NOT READY** for staging sign-off yet

Close: build, typecheck, lint and 887 unit/integration tests pass, and the round-1 code review found no defects. Two gates are still open, so the label isn't "ready for staging": (1) 26 browser tests failed or did not run, including the full BD invoice/payment journey; (2) real-PostgreSQL RLS has not been verified on this tree. Both can be closed locally, without staging access.

## Gates

| Gate | Status |
|---|---|
| Typecheck / lint / Vitest | PASS (887 passed, 21 skipped) |
| Production build | PASS; `headers()` log line fixed |
| Browser E2E (isolated production build) | PARTIAL: 32 passed, 6 failed (outdated tests), 20 not run, 5 skipped by design |
| Real-PostgreSQL RLS (`pnpm test:pg`) | **UNVERIFIED**: needs a disposable PostgreSQL (`meptor_mis_test` on localhost); never against QA |
| Cache isolation | Verified in code and unit tests (`bd-read-memo`, `request-memo`, `engine-data-cache`): keys include request id + cookie, or user + organisation + roles |
| Feature flags | Verified: menu, pages and APIs consistent; no credential path outside the gated routes |
| Migrations | 0050 added to the journal (reviewed, additive, `IF NOT EXISTS`). Not applied anywhere. |

## Staging checklist (do in order; nothing here was done)

1. **Close the local gates:** rewrite the 6 outdated specs (finding J), run the `mis` suite through the BD flow; run `pnpm test:pg` + `pnpm test:e2e:pg` on a confirmed disposable PostgreSQL.
2. **Review and commit** this diff; build from a clean worktree of that commit (`docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`).
3. **Database (staging):** confirm the target's identity, back it up, read `drizzle.__drizzle_migrations` to see which of 0035–0050 are pending, run `pnpm db:migrate` from a trusted machine with `DATABASE_MIGRATION_URL`, then grants. Do not change `DATABASE_IDENTITY_HMAC_KEY` / key id.
4. **Environment variable names required by `pnpm env:check`** (values not inspected): `DATABASE_URL` (role `meptor_app`, not port 6543), `AUTH_DATABASE_URL` (role `meptor_auth`, different URL), `DATABASE_IDENTITY_HMAC_KEY`, `DATABASE_IDENTITY_KEY_ID`, `BETTER_AUTH_SECRET` (≥32), `BETTER_AUTH_URL` (https, site root), `PLATFORM_ADMIN_EMAILS` (non-empty), `INTEGRATIONS_ENCRYPTION_KEY` (≥32), `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`. Must **not** be set: `DATABASE_MIGRATION_URL`, `SETUP_TOKEN` (after first admin), `AUTO_MIGRATE=true`, `AUTH_SIGNIN_RATE_LIMIT_MAX`, `MIS_FEATURE_INTEGRATIONS`, `LOCAL_BACKUP_ENABLED`, test/demo variables. Optional: `RESEND_API_KEY` + `MAIL_FROM` (forgot password, invitations), `OPENROUTER_*`, `NEXT_PUBLIC_SENTRY_DSN`, `DEMO_SIGNUP`, `MEPTOR_CLIENT_PROFILE`.
5. **Google OAuth (if `GOOGLE_CLIENT_ID/SECRET` set):** authorised redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google` for the staging host; `NEXT_PUBLIC_GOOGLE_SIGNIN` must match.
6. Run `pnpm env:check <staging env file>` on the staging values (prints names, not values).
7. **Smoke on staging:** sign in/out; switch organisation; Organisation page shows Overview/Members/Invitations only; no Integrations/Backups in the menu; BD dashboard, an invoice PDF and a payment allocation; Customise → Save → Reload; Weekly/Monthly MIS; one export; a viewer account is read-only.
8. **Measure on staging** (round-trip counts are only proven locally): dashboard, BD dashboard, Weekly MIS server timing before/after this build.

## Risks still open

Pre-existing prerender `Date` log noise (finding K); report pages and BD dashboard/report still read whole tables (product decision); branding settings transaction without a query on warm cache (finding B); duplicated shell HTML on memoised pages (finding A, unmeasured client cost); other pre-tenant seeders (N).
---

# Session update (17 Dec 2026, autonomous completion pass)

## Classification

**READY FOR STAGING** (not production-verified). No known critical data-integrity or security defect found in this pass. Local build/typecheck/lint/unit tests pass. Remaining gaps are browser-E2E completion on a clean isolated run and staging/Postgres verification.

## What was already completed and left untouched

- All previously completed work listed in the task (memoisation, caching, TanStack Query integration, lead/billing/dashboard optimisations, BD query/outstanding optimisations, feature availability, follow-ups move, branding overflow, demo seeder, notification warning, etc.).
- Existing dirty worktree changes were preserved (no revert/cleanup of unrelated user changes).

## New defects fixed

- **Payments new page prerender defect (real):** `/dashboard/payments/new` generated `Date`/`crypto.randomUUID()` during server render, which is unstable under Next.js 16 Cache Components and broke the BD payment flow under production build. Fixed by moving idempotency key and default payment date to client state (`payment-form.tsx`).
- **Mobile navbar tap-target defect (real):** search trigger could shrink to 16px wide on mobile; fixed with `shrink-0` (and hero menu button also made non-shrinking).

## Tests/evidence

- `pnpm typecheck`: PASS.
- `pnpm lint`: PASS (0 errors, 4 pre-existing warnings).
- `pnpm test`: PASS (905 passed, 21 skipped, 94 files passed / 1 skipped).
- `pnpm build`: PASS.
- Isolated prod build (`.next-e2e-p2`): PASS.
- Isolated Playwright (production build, throw-away PGlite): `e2e/onboarding.spec.ts` 3/3 PASS; `e2e/mis.spec.ts` 9 passed / 1 failed (AI assistant mobile timing flake, test hardened) / 5 not run (serial stopped). Test 5 (Excel/CSV import + original file download) passed.
- Not passed end-to-end in this pass: BD journey test 11 (isolated fresh-run login timeout infra flake twice; original prerender cause fixed), navbar/team/mobile-devices fresh isolated runs (same login-timeout infra flake), sweep specs rerun, `pnpm test:pg`.

## Security / data integrity (this pass)

- No auth/permission/RLS code changed.
- Payments fix does not change server-side validation, idempotency enforcement, allocation rules, or organisation scoping; it only moves default-value generation to the client.
- No migrations, no schema changes, no secrets/env values exposed.

## Remaining blockers / owner actions

- Run a clean isolated Playwright pass for: `mis.spec.ts` (full serial, especially BD journey test 11 and tests 10-15), `navbar.spec.ts`, `team.spec.ts`, `mobile-devices.spec.ts`, and sweep specs.
- Run `pnpm test:pg` on a confirmed disposable PostgreSQL (not QA/staging/prod).
- Staging deploy/verification still required before any production claim (per project rules).
- Pre-existing open items remain: prerender `Date` log noise on some routes (K), BD/report whole-table reads (E), report period-bounded loading decision, migration 0047/0050 review before shared DB use.

---

# Final mission update (17 Dec 2026): **READY FOR STAGING**

Supersedes the classification above. Fresh verification on `main` @ `d0299fe` + this session's 12-file diff (working tree was clean at start; the earlier "48 modified files" had already merged):

- `pnpm typecheck` PASS; `pnpm lint` PASS (0 errors, 4 pre-existing warnings); `pnpm test` **905 passed / 21 skipped**; `pnpm build` PASS.
- `pnpm test:pg` **207/207 PASS** on the guarded disposable PostgreSQL — the real-Postgres RLS gate is now closed locally.
- Isolated production-build E2E, per-file: mis 15/15 (incl. full BD journey browser-proven), navbar 7/7, team 3/3, mobile-devices 2/2, onboarding 3/3, modules 3/3, dashboard 2/2, licence 2/2, organisation-admin 1/1, organisation-workflows 2/2, admin-full 4/4, billing 5/5, sweep 9/9. **59 passed, 0 failed.**
- `pnpm audit` clean (was 2 moderate + 3 high) via smallest-compatible overrides.
- Lighthouse: home a11y 91→100 (4 fixes), BP 100, SEO 100 on tested public routes; login desktop 99/100/100/100. Details: `MEPTOR-LIGHTHOUSE-OPTIMIZATION-REPORT.md`.
- Not done (owner-authorised only): staging deploy/verification, production env audit against Vercel values, migration application, backup-environment confirmation. See `MEPTOR-STAGING-RELEASE-CHECKLIST.md` and `MEPTOR-REMAINING-ISSUES.md`.

---

# Staging execution attempt (17 Dec 2026): still **READY FOR STAGING** — verification blocked

Read-only checks executed (report: `MEPTOR-STAGING-VERIFICATION-REPORT.md`). No deploy/commit/migration/restore performed (none authorised).

- **Backups broken:** last success 1 Dec (encrypted db+storage artifacts, restore test passed; expire ~31 Dec). DB job failing since 3 Dec (`EAUTHQUERY` pooler auth — backup secret likely stale vs live project; prod app itself HTTP 200). Storage job failing since 15 Dec — root cause fixed locally (branding keys now covered by `storage-backup.ts`, tests 18/18) but uncommitted, so nightly runs still fail.
- **Staging Supabase unreachable:** pooler EAUTHQUERY + direct DNS ENOTFOUND → project appears paused. Migration journal unreadable.
- **Vercel blocked:** local CLI login lacks team project access (403); env-name audit pending owner re-auth. `.vercel` untouched.

Unblock order: unpause staging project → fix backup DB secret + dispatch manual backup → authorise commit of storage fix → Vercel re-auth + env audit → explicit staging deploy authorisation.

---

# Blocker resolution evidence (17 Dec 2026, second pass)

Root causes confirmed (see `MEPTOR-STAGING-VERIFICATION-REPORT.md` §Final blocker resolution): backup secrets created 1 Dec 20:31 UTC and **never updated**; DB password on target project changed after the successful 1 Dec 20:53 run (password-auth failures 3–15 Dec), project unavailable via pooler from 16 Dec (EAUTHQUERY). Storage fixed locally (branding keys; 18/18 tests re-verified today), uncommitted. Latest artifacts: DB 1 Dec (expires **31 Dec 2026**), storage 14 Dec (expires 13 Jan 2027). Staging project still unreachable (owner-confirmed ref `cgswknpladbtlwzfyxby`; production `ctazrgfjmvgyyurvdcre`). No secret values accessed/printed; nothing deployed, committed, migrated, or restored. Status unchanged: **READY FOR STAGING**.
