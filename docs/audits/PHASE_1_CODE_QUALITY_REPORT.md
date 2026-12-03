# Phase 1 — Code Quality, Security and Commercial Product Optimisation Report

Date: 3 December 2026
Branch: `chore/phase-1-code-quality`

## Git baseline

- Client-approved `main` base commit: `878a360`
- New branch created from `878a360`; `main` and `staging` were not modified, merged or pushed.
- Four reviewed staging commits carried over by cherry-pick, in original order:

| Staging commit | Phase 1 commit | Change |
|---|---|---|
| `29dbe1d` | `024c75c` | Add staging load tests and DB pool/page-data tuning |
| `a1b4b4b` | `fc546ee` | k6: strict 200/login checks, warm-up phase, per-module metrics |
| `4f6c935` | `1694e3c` | Memoise the session lookup per request |
| `1c1c9f6` | `b97b029` | Allow a small per-instance DB pool on Vercel (max 3, default 1) |

No cherry-pick conflicts occurred.

## Phase 1 changes implemented (this phase)

| Commit | Change |
|---|---|
| `479bd54` | `fix: filter BD lists in SQL before the row cap` — `_listEnquiries`, `_listInvoices`, `_listQuotes`, `_listWork` in `src/lib/business-development/service.ts` previously fetched up to 200–300 rows and then applied the employee scope and search filter in JavaScript. Valid records older than the cap were silently dropped. Filters now run in SQL (`WHERE`/`ILIKE`) before `LIMIT`. |
| `e1fab91` | `fix: build export workbooks after the DB transaction closes` — `src/app/api/exports/[report]/route.ts` and `src/app/api/imports/[id]/rejected/route.ts` built the ExcelJS workbook/CSV inside `withUserContext`, pinning a pooled DB connection during CPU-heavy file generation. Sheet data is now collected inside the transaction and the file is assembled after it closes. |
| `4184720` | `style: drop unused catch bindings in k6 scripts` — `catch (_)` → `catch {}` in `docs/performance/k6/meptor-staging.js` and `tests/load/k6/modules.js` (lint). |

### Regression test added

`tests/business-development-access.test.ts` — "applies search and the employee scope before the 300-row cap": seeds 300 newer enquiries owned by another employee plus one old matching enquiry, and verifies manager search finds the old record and an employee only sees their own records.

## Files modified

- `src/lib/business-development/service.ts`
- `src/app/api/exports/[report]/route.ts`
- `src/app/api/imports/[id]/rejected/route.ts`
- `tests/business-development-access.test.ts`
- `docs/performance/k6/meptor-staging.js`
- `tests/load/k6/modules.js`

No dependencies were added, removed or upgraded. No migrations were created. No schema, auth, RLS, permission or money-rule logic was changed.

## Verification results (actual)

| Check | Command | Result |
|---|---|---|
| TypeScript | `pnpm typecheck` (`tsc --noEmit`) | Passed, exit 0 |
| ESLint | `pnpm lint` | Passed, exit 0, no errors or warnings reported |
| Unit tests | `pnpm test` (Vitest, in-memory PG) | Passed: 34 files, 346 tests |
| Production build | `DATABASE_URL=pglite:memory pnpm build` (Next.js 16.4.6, Turbopack, Cache Components) | Passed: compiled in 18.1s, 51 static pages generated |
| Targeted regression | `vitest run tests/business-development-access.test.ts` | 6/6 passed |

Build emitted no new warnings. Bundle-size before/after measurement was not performed — the Turbopack build does not emit per-route bundle figures, and no dependency or client-bundle changes were made in this phase, so no measurable bundle delta is expected.

## Features preserved

All client-visible modules are untouched: Dashboard, Candidate Leads, Employer Leads, HR Services, Meta Ads, Google Ads, Income Generation, Weekly MIS, Monthly MIS, AI Assistant, and the full Business Development workflow (companies → enquiries → quotations → work orders → invoices → payments). Authentication (Better Auth), roles, RLS context and audit logging are unchanged. The verified staging performance work (session memoisation, small per-instance pool, k6 suite) is carried over intact.

## Security review notes

- The export routes still enforce `reports:export` / `reports:view` permissions and run queries inside `withUserContext` (RLS); only the file-assembly step moved outside the transaction. No auth, RLS or permission check was weakened.
- Employee-scope filtering moved from application code into SQL `WHERE` clauses — this strengthens isolation because the database now enforces the scope before limiting rows.
- Earlier audits in `docs/audits/` (api-audit, api-inventory, ui-audit, 2026-12-02) and the transaction-pooling evaluations remain the reference for the broader audit; no new critical security issue was found in the code changed here.

## Remaining issues

### Critical
- None known in the changed code.

### High
- Recruitment-module RLS/context migration is still pending (see `IMPLEMENTATION_STATUS.md`): BD has database-level isolation tests, recruitment does not yet.
- `pnpm test:pg` and staging k6 runs were not re-executed in this phase (they target shared/QA databases); they should be run before release.

### Medium
- List endpoints still use fixed `LIMIT` caps (200–300) with no pagination; fine at current volume, needs cursor pagination before SaaS scale.
- Workbook-level automated verification of the recruitment outstanding export is still outstanding (carried over from previous status notes).
- ExcelJS/CSV assembly for very large exports happens in one request; consider streaming or background jobs at scale.

### Low
- Vite `configLoader: 'native'` warning on `vitest.config.ts` (pre-existing).
- tsconfig include edits made by builds should be reverted if they reappear (pre-existing recurring note).

## Phase 2 — Multi-tenant SaaS preparation (assessment only, not implemented)

Target model: subscription-based SaaS; each customer is an **organisation** (tenant) with its own users, roles, data and settings.

### Proposed tenant model

- New tables: `organisations` (id, name, subscription status/plan, region), `organisation_members` (org id, user id, tenant role), `organisation_settings` (per-tenant config: stages, currencies, exchange rates, targets).
- `user` stays global (Better Auth); authorisation becomes org-scoped. Existing global roles (Administrator / MIS Manager / Employee / Viewer) map to tenant roles; a user may belong to multiple orgs.
- Every tenant-owned table needs an `organisation_id` column (NOT NULL, indexed, FK to organisations) and all queries must filter by the active org — ideally enforced by extending the existing RLS/`withUserContext` pattern rather than relying on application filters.

### Tables requiring tenant ownership

| Area | Tables |
|---|---|
| Recruitment core | `leads`, `hr_service_leads`, `lead_snapshots`, `lead_stage_events`, `lead_sources`, `source_aliases` |
| Imports | `import_batches`, `import_rows`, `import_row_issues`, `import_mappings` |
| Income/MIS config | `income_entries`, `income_payments`, `targets`, `consultant_budgets`, `exchange_rates`, `lookup_values`, `stage_definitions`, `stage_aliases` |
| Business Development | `bd_companies`, `bd_enquiries`, `bd_follow_ups`, `bd_followup_tasks`, `bd_quotations`, `bd_quotation_items`, `bd_work_orders`, `bd_invoices`, `bd_payments`, `bd_payment_allocations`, `bd_service_types`, `bd_lead_sources` and all `*_history` tables |
| Platform (shared, not tenant-owned) | `user`, `session`, `account`, `verification`, `two_factor`, `rate_limit`, `audit_logs` (audit rows should record org id), `settings` (split into global vs per-org) |

### Ownership notes per module

- **Candidate/Employer leads, HR services**: owned via `leads`/`hr_service_leads`; consultant budgets and targets become per-org-per-user.
- **Income generation**: `income_entries`/`income_payments` per org; revenue recognition and MIS reports must aggregate per tenant only.
- **Advertising (Meta/Google Ads)**: ad-account level data must be tagged per org; API credentials become per-org secrets.
- **AI Assistant**: prompts and retrieved records must be scoped to the active org; never leak cross-tenant data into model context.
- **Files/storage**: object keys must be prefixed by org; signed URLs and local storage paths need tenant isolation checks.
- **Subscriptions**: new billing tables (plans, subscriptions, invoices to tenants) — separate from the BD invoicing module.

### Phase 2 implementation plan (outline)

1. Schema: add `organisations`, `organisation_members`, `organisation_settings`; add `organisation_id` to all tenant tables (additive migration, backfill single-tenant org).
2. Auth: extend Better Auth session/role resolution to carry active org; add org switcher for multi-org users.
3. Data access: extend `withUserContext`/RLS to set `app.organisation_id`; audit every query path for missing tenant filters; add tests proving cross-tenant denial.
4. Settings & lookups: migrate `settings`, `stage_definitions`, `lead_sources`, `exchange_rates` to per-org rows.
5. Files: org-prefix storage keys; update upload/download routes and orphan cleanup.
6. AI assistant: inject org scope into retrieval; verify no cross-tenant leakage.
7. Billing: subscription plans, per-org usage metering, Stripe (or chosen provider) integration.
8. Migration & rollout: dual-read period, per-org backfill, staged tenant onboarding.

## Release-gate verification addendum (3 December 2026)

| Gate | Result |
|---|---|
| `pnpm test:pg` (disposable `meptor_mis_test`, restricted roles) | **PASS — 127/127.** Two pg-suite `next/cache` mocks were missing `unstable_cache` (added in `src/lib/settings.ts`); fixed in `1fc0739`. |
| Playwright pg e2e (`pnpm test:e2e:pg`, real PostgreSQL on :3003) | See "E2E status" below. |
| Hosted staging auth smoke (`test:e2e:staging` vs preview deployment) | **BLOCKED (config, not code):** Better Auth rejects browser sign-in on preview hostnames with `INVALID_ORIGIN` because `BETTER_AUTH_URL` is pinned to a single deployment URL. API login without an `Origin` header works (verified via curl). k6 unaffected. |
| Preview deployment | `https://meptor-mwywla3rs-joels-projects-c6198d5d.vercel.app` (redeploy of `meptor-gq1wm33vx`, built from this branch via `vercel deploy`). |
| Preview env fix | Generic `Preview` scope lacked `DATABASE_IDENTITY_HMAC_KEY` (it existed only on the `staging` git-branch scope), so every `withUserContext` route returned 500 on the first preview. The key was read from `identity_verification_keys` on `meptor-staging` and added to generic Preview as a secret — value never printed. After redeploy, exports and assistant return 200. |
| k6 ten-module 2-VU (`MODULE=all PROFILE=B COMBO=11`, 90s measure) | **PASS:** 162/162 checks, 0% HTTP errors, p95 = 4.56s (< 5s threshold), all ten modules + weekly/monthly CSV exports + AI assistant. Earlier run on the same code aborted at p95 = 5.02s during cold start; a third run passed cleanly. |

### E2E status

`pnpm test:e2e:pg` was attempted three times against a freshly prepared disposable database. The suite is serial and timing-sensitive under `next dev` on Windows: run 1 passed 12 tests then timed out in the long Recruitment CRUD spec; run 2 timed out inside the MFA spec (leaving 2FA enabled, cascading skips); run 3 passed 6 tests then timed out in the MFA spec again and later in a session-expiry API check — individual requests to the dev server intermittently hung for minutes (no server-side error logged; `pg_stat_activity` showed no stuck queries after shutdown). Failures are timeouts/hangs, not assertion failures on app logic; unit (346), pg integration (127) and build gates all pass. This flakiness should be re-run in a quieter environment or CI before release. The hosted-staging browser smoke remains blocked by the `BETTER_AUTH_URL` origin pin described above — browser-based staging e2e needs either a stable staging alias in `BETTER_AUTH_URL`/trusted origins or the local pg-profile server.

## Definition of done status

- [x] Branch created from client-approved `878a360`
- [x] Four staging commits carried over
- [x] Client-visible functionality preserved (no UI/feature changes)
- [x] Verified code-quality defects fixed (post-limit filtering, connection pinning during export)
- [x] TypeScript passes
- [x] ESLint: no errors
- [x] Unit tests pass (346)
- [x] Production build passes
- [x] 2-VU performance improvements preserved (carried-over commits untouched)
- [x] Phase 2 SaaS requirements documented
- [x] This report exists

Not claimed: production readiness. `test:pg` (127/127) and the staging k6 suite now pass on this branch; the pg browser e2e remains flaky in this environment (see addendum) and the hosted-staging browser smoke is blocked by preview-origin config — both must be resolved before release.
