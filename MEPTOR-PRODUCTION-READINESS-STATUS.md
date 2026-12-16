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
