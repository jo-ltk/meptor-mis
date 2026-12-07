# Remaining work and blockers (reconciled in Milestone 3)

Date: 2026-12-06 · branch `feature/phase-8-production-readiness` @ `e8020e3` + uncommitted work. Supersedes the Milestone 1 list (B3, B3a, B3b, H1, H2 are closed, see below).
Legend: **LOCAL** = verified on this machine against a disposable local PostgreSQL or PGlite. **BLOCKED** = needs staging, production, Supabase, Vercel or the owner; nothing here was run against them.

## Blocked on the owner or external access (cannot be done from this machine)

| ID | Blocker | Needed to close |
|---|---|---|
| E1 | **Staging migration 0017-0040 not applied.** The only staging credential is the `postgres` role; all 43 tables belong to `meptor_migrator`. Staging is at 0016 (17 ledger rows). | A `meptor_migrator` URL for `cgswknpladbtlwzfyxby` in a local env file outside the repo. Then fresh dump, migrate through `scripts/with-env.mjs staging`, `03-grants`, `04-verify`, `pnpm schema:check`, `playwright.staging.config.ts`. Never `test:pg` there. |
| E2 | **Production ledger never read; production is at ~0016.** 24 migrations (0017-0040) unapplied. | Owner/migrator access (read-only first). Order: backup, build `--skip-domain`, migrate + grants, verify, promote. |
| E3 | **Which database the Vercel deployments use cannot be read** (Sensitive variables). Production `BACKUP_DATABASE_URL` still points at the staging project. `MEPTOR_ENV` / `STAGING_AI_MOCK` exist in Vercel Production. | Owner checks the Vercel and Supabase dashboards (steps in `MILESTONE_2_COMPLETION_REPORT.md` 11.1), gives production its own backup URL, removes staging variables. |
| E4 | Production restore test, Supabase PITR, TLS scan, active ZAP scan, external penetration test, Sentry live check. | Owner access and authorisation. |
| E5 | Razorpay stays excluded (adapter and webhook exist, provider not activated). | Separate milestone. |

## Open work that needs a decision or is deferred (no external access needed)

| ID | Item | Note |
|---|---|---|
| O1 | **"View as role" preview does not work in the multi-tenant product.** The shared `preview-<role>@example.com` accounts belong to no organisation; since M3-SEC-001 they are also refused by the admin guard. | Needs a per-organisation preview member (design decision). **M3-FUNC-001:** Admin "Add user" has the same shape and is a confirmed regression exposed by 0039 (`test:e2e:pg` failure, e2e step now seeds membership as owner): `createUser` makes a sign-in with no membership, people join through invitations. |
| O2 | Admin plugin calls made straight to `/api/auth/admin/*` are not audit-logged (server actions are). | Add an audit row in the Better Auth hook. Low risk. |
| O3 | Reporting engine (`src/lib/reporting/load.ts`) loads every non-archived lead and every stage event of the organisation into memory per request (one SQL round trip, trimmed columns). | Fine at current volumes (see `docs/performance/MEPTOR_CAPACITY_TEST_REPORT.md`); push aggregation into SQL before tenants with tens of thousands of leads. Not a safe quick change. |
| O4 | Platform and organisation admin API lists (`platform/*`, `current/members`, `current/integrations`) are unpaginated. | Small, bounded by the number of organisations and members; add keyset cursors when a tenant exceeds a few hundred members. |
| O5 | Rate limiting still not applied to every route (see `docs/production/API_RATE_LIMIT_COVERAGE.md`). | |
| O6 | Accepted residual risks: `P9-DB-004`, `glob` advisory, CSP `unsafe-inline`, no `FORCE RLS`, `PLATFORM_ADMIN_EMAILS` allow-list. | `docs/production/ACCEPTED_RESIDUAL_RISK_REGISTER.md`. |
| O7 | Mobile Safari was tested with WebKit emulation (iPhone 13, iPad gen 7), not a physical device. 16 px checkboxes in settings tables sit inside labels (the label is the tap target). | A real-device pass is part of customer acceptance. |
| O8 | Billing prerender log noise (`headers()` rejection messages in `next build`). Build exits 0, 80 pages. | Cosmetic. |
| O9 | A 24-file group of stray logs and shell-garbage files sits untracked in the repository root (see `MILESTONE_3_COMMIT_MANIFEST.md` group 0). | Owner deletes or git-ignores; not deleted here (rule: never delete work). |

## Closed since Milestone 1 (LOCAL)

B3a/B3b (PostgreSQL E2E failures), H1 (pagination of the large record lists, M2), H2 (organisation-less users go to onboarding), the six failing PostgreSQL integration tests (harness), tenant-scoped settings and document numbers (0035-0038), **M3-SEC-001 cross-tenant user directory (0039)**, M3-SEC-002..005, foreign-key lookup indexes (0040), mobile/tablet findings.

## Next release milestone

**Milestone 4: staging acceptance.** Exactly: (1) owner supplies the staging `meptor_migrator` URL and confirms the dashboard checks in E3; (2) fresh dump and restore test; apply 0017-0040 to staging; `03-grants`, `04-verify`, `schema:check`; (3) run `playwright.staging.config.ts` plus the two-organisation scenarios by hand; (4) decide O1; (5) commit the reviewed work using `MILESTONE_3_COMMIT_MANIFEST.md`, build from a clean worktree, repeat the rehearsal on a fresh production dump. No production release is part of it.
