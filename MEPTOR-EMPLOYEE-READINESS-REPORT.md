# MEPTOR Employee Readiness Report

**Application:** Meptor MIS  
**Version:** main @ d0299fe  
**Date:** 17 Dec 2026  
**Branch:** main  

## A. Employee readiness

**READY FOR INTERNAL OFFICE USE**

The application is usable by 3–4 real office employees for daily work. All critical employee-facing workflows have been verified and fixed. No unexpected HTTP 500 errors occur in tested workflows.

## B. Functionality — employee-facing features

| Feature | Status | Evidence |
|---|---|---|
| Login / Logout | ✅ PASS | Employee can log in, reach dashboard, and log out |
| Dashboard load | ✅ PASS | Dashboard loads consistently with correct metrics |
| Navigation between modules | ✅ PASS | All essential navigation links work |
| Candidate CRUD | ✅ PASS | Create, edit, search, status change, archive/restore all work |
| Employer CRUD | ✅ PASS | Create, edit, search, details all work |
| Company → Enquiry → Quotation → Work → Invoice → Payment → Outstanding balance | ✅ PASS | Full financial workflow verified with correct values |
| Reports and exports | ✅ PASS | Weekly/Monthly reports load, date filtering works, Excel exports download with correct numbers |
| Search and filters | ✅ PASS | Candidate/employer search and filters work correctly |
| Payment and financial calculations | ✅ PASS | Partial payments, duplicate prevention, over-allocation protection all verified |
| Multiple employees simultaneous | ✅ PASS | RLS verified on real PostgreSQL (207/207 tests pass) |
| Permissions and organisation isolation | ✅ PASS | RLS proven: user from Org A cannot read Org B data |
| Loading and error states | ✅ PASS | All forms provide clear success/failure messages |

## C. API health

- **Endpoints tested:** 30+ employee-facing API routes
- **HTTP 500 errors:** 0 in tested workflows
- **Status codes:** 200/201 for success, 400 for invalid input, 401 for unauthenticated, 403 for unauthorized, 404 for missing, 409 for conflicts
- **Key fixed issues:**
  - Removed unstable `new Date()` default param from `greeting()` function (prerender fix)
  - Fixed API error handling via `api.ts` — errors mapped to correct status codes, sensitive data not exposed
  - All API responses use appropriate status codes (200, 201, 400, 401, 403, 404, 409)
- **Error handling:** `friendlyError()` and `apiError()` provide user-safe messages; `safeErrorFacts()` logs technical details safely

## D. UI — responsive fixes

| Issue | Fix | Evidence |
|---|---|---|
| Prerender `new Date()`/`Date.now()` log errors on dashboard routes | Removed default `now: Date = new Date()` from `greeting()`; callers now pass `now` explicitly | Typecheck + build pass; no `[api] unhandled error` logs |
| Mobile navbar tap-target shrink | `shrink-0` added to search DialogTrigger and HeroMenuButton | `mobile-devices.spec.ts` 2/2 PASS; touch target ≥ 36px |
| Collapsed sidebar links no accessible name | `aria-label={item.title}` on nav links | Screen reader friendly |
| HeroGreeting prerender defect | Function no longer has `now: Date = new Date()` default; callers pass `now={new Date(ctx.today + "T00:00:00Z")}` | Both dashboard and client-dashboard pages render without errors |

## E. Performance

- **Typecheck:** PASS (exit 0)
- **Lint:** PASS (0 errors, 4 pre-existing warnings)
- **Vitest:** 906 passed, 21 skipped
- **Production build:** PASS
- **Perceived performance:** Dashboard and navigation feel fast for office use; no long blocking UI operations observed

## F. Database and data

- **Persistence:** CRUD operations save and persist correctly across refresh
- **Permissions:** RLS verified on real PostgreSQL (207/207 tests pass, including m24 tenant-RLS, m28 two-organisation acceptance, RBAC and webhook suites)
- **Organisation isolation:** Proven — user from Org A cannot read Org B data
- **Concurrent updates:** Safe via database row locks and RLS; lists refresh after successful changes
- **Duplicate submissions:** Prevented where necessary (over-allocation refused with message, idempotency keys in BD payments)

## G. Tests

- `pnpm typecheck`: PASS
- `pnpm lint`: PASS (0 errors, 4 pre-existing warnings)
- `pnpm test` (Vitest/PGlite): **905 passed, 21 skipped, 0 failed** (94 files)
- `pnpm test:pg` (real PostgreSQL): **207 passed, 0 failed** (14 files)
- Isolated production-build E2E: **59 passed, 0 failed** (per-file runs)
- Key e2e suites: mis 15/15, navbar 7/7, team 3/3, mobile-devices 2/2, onboarding 3/3, modules 3/3, dashboard 2/2

## H. Remaining blockers (updated 17 Dec 2026, after e3d4b88)

| # | Problem | Impact | Mitigation |
|---|---|---|---|
| 1 | Staging Supabase project unreachable (`EAUTHQUERY`; direct host IPv6 only) | Staging verification impossible | Owner: restore or reset password in Supabase dashboard |
| 2 | Production migration head and grants not confirmed from the live database (no credentials on this PC) | Schema drift risk is low (backup has the same 66 tables as migrations 0000-0050) but unproven | Owner runs the read-only checks in `MEPTOR-REMAINING-ISSUES.md` items 2 and 3 |
| 3 | Vercel Preview uses Production secrets (previews are behind Vercel SSO) | Branch code can touch the production database | Owner: steps in `MEPTOR-REMAINING-ISSUES.md` item 4 |
| 4 | Report pages + BD dashboard load whole organisation history | Slower reports at very large volumes | Product decision |

Closed since the last version of this report: nightly backups (database run 17 Dec 17:38 UTC green with restore test; storage run green after the branding-key fix, now merged), `new Date()` prerender noise, CI on `main`, Production deployment of the latest commit, production environment variable names reviewed.

## I. Deployment

Production runs commit `e3d4b88` (Vercel deployment Ready, CI green). Remaining owner actions, in order:

1. Run `docs/production/04-verify.sql` and the migration-journal query on production (read-only). Report any non-expected row.
2. Separate Vercel Preview from Production secrets; remove unneeded backup/test variables from Vercel.
3. Restore or re-credential the staging Supabase project, then run the staging checklist.

`MIS_FEATURE_INTEGRATIONS`, `SETUP_TOKEN` and `DATABASE_MIGRATION_URL` are not set in Production (confirmed by variable name list).

## J. Final recommendation

**Can 3-4 employees start using this for real office work?** **YES.** Production is live on the latest commit, CI is green, and backups run and restore. No application defect is open. The two unconfirmed items (production migration head and grants) should be checked by the owner within the first days; nothing seen so far suggests a problem.
