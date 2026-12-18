# Meptor MIS — Final engineering audit (17 Dec 2026)

Scope: final production-readiness mission on branch `main` @ `d0299fe` (working tree was clean at start — the previously reported 48 modified files had already been merged via PRs #36–#38; verified with `git status`, not assumed). Locked stack preserved (Next.js 16 / React 19 / Drizzle / Supabase Postgres / Better Auth). No commits, deploys, migrations, or shared-database writes were performed.

## Verdict

**READY FOR STAGING** — not production-verified. Local gates (typecheck, lint, unit tests, real-PostgreSQL RLS suite, production build, browser E2E on an isolated production build) all pass. Staging deployment + staging verification remain owner-authorised steps (see `MEPTOR-STAGING-RELEASE-CHECKLIST.md`).

## Defects fixed this session

| # | Defect | Fix | Evidence |
|---|---|---|---|
| 1 | Dependency advisories: 2 moderate + 3 high (`glob` via exceljs/archiver-utils, `unzipper` Zip-Slip via exceljs, `minimatch` ×2, `cross-spawn`) | Smallest compatible pnpm overrides in `pnpm-workspace.yaml`: `archiver-utils>glob 14.0.6`, `exceljs>unzipper 0.12.5`, `minimatch 11.0.10`, `cross-spawn 7.1.1` (+ refreshed `pnpm-lock.yaml`) | `pnpm audit` → "No known vulnerabilities found"; import/export/BD test files re-run green; full suite green |
| 2 | Collapsed icon-sidebar links had no accessible name (screen readers get unnamed links) | `aria-label={item.title}` on nav link | `src/components/app-sidebar.tsx`; `mobile-devices.spec.ts` 2/2 |
| 3 | Home page Lighthouse accessibility 91 (contrast, heading order, link-in-text-block, label-in-name) | See `MEPTOR-LIGHTHOUSE-OPTIMIZATION-REPORT.md` | Home a11y 100×3 after fixes |
| 4 | E2E harness defects blocking verification (not app defects): BD over-allocation selector (strict-mode regex + label mismatch), MFA button-enable race, loading-indicator hydration race, navbar `ensureAdmin` not signing in on fresh contexts, dashboard `waitForURL` ERR_ABORTED, organisation-admin navigation race, admin-full heading copy, modules dialog stability | Targeted harness fixes in `e2e/{mis,navbar,dashboard,organisation-admin,admin-full,modules}.spec.ts`; no assertions weakened (sign-out now asserts home landing + protected-route redirect to `/login`, matching `app-navbar.tsx` `router.replace("/")`) | Isolated E2E per-file runs: mis 15/15, navbar 7/7, team 3/3, mobile-devices 2/2, onboarding 3/3, modules 3/3, dashboard 2/2, licence 2/2, organisation-admin 1/1, organisation-workflows 2/2, admin-full 4/4, billing 5/5, sweep 9/9 |

## Security review (no code changes needed beyond #1)

- **Tenant isolation:** server actions/API routes run under verified organisation context + RLS; `pnpm test:pg` (real PostgreSQL, guarded disposable DB `meptor_mis_test` with marker/role verification in `tests/pg/env.ts`) passed **207/207**, including m24 tenant-RLS, m28 two-organisation acceptance, RBAC and webhook suites. A user from Org A cannot read Org B data (proven on real Postgres, not just PGlite).
- **BD payments:** idempotency key with same-submission check, per-invoice `validateAllocation` (payment remainder + invoice outstanding), transaction with row locks, reversal-with-reason flow (`src/lib/business-development/service.ts:391-449`, `rules.ts`). Browser-proven: partial payment → later allocation → over-allocation refused with message, balances 450000→400000 verified via API + invoice page + Excel export reconciliation in `mis.spec.ts` test 11.
- **Headers/CSP:** `next.config.ts` serves nosniff, Referrer-Policy, X-Frame-Options DENY, Permissions-Policy, HSTS, COOP, CSP from `src/lib/release/csp.ts` (default-src 'self'; script/style 'unsafe-inline' documented as required for Cache Components shells; object-src 'none'; frame-ancestors 'none'). Not weakened.
- **Feature honesty:** Integrations/Backups/Billing/Razorpay tabs remain hidden behind `src/lib/feature-availability.ts` (off by default); Razorpay `verifyPayment` honestly returns failure (`razorpay-adapter.ts:107`). Subscription billing is not advertised as working.
- **Env hygiene:** local `.env.production.local` / `.env.staging.local` are development profiles and correctly fail `pnpm env:check` (8 and 7 errors: PGlite URLs, missing production keys). Real production values live in Vercel — unverified here; checklist in `MEPTOR-STAGING-RELEASE-CHECKLIST.md`. No secret values were printed or committed.
- **Seeders:** showcase seeders (`seed-bd-showcase`, `seed-income-showcase`, `seed-recruitment-showcase`) require `--run-id` (+`--confirm-remote` off-localhost) and predate tenancy (`organisation_id` is NOT NULL, so they fail rather than corrupt); `seed-demo` refuses unless `MIS_ENVIRONMENT=demo`; `seed-staging-users` pins the staging project ref and requires `STAGING_QA_PASSWORD`; `seed-bd-qa50` targets the disposable test DB. None were executed against shared databases.

## Database

- Journal: 0000–0050 all present and consistent (`drizzle/meta/_journal.json`); 0050 = reporting indexes, additive `IF NOT EXISTS`, reviewed, **not applied anywhere** by this session.
- No schema changes this session. Migration execution plan + rollback: see `MEPTOR-OPERATIONS-AND-RECOVERY-GUIDE.md`.
- Backups: nightly encrypted GitHub-Actions Supabase dumps + storage backup with restore tests are documented (`docs/AUTOMATED_BACKUPS.md`); whether the `production-backup` environment/secrets are actually configured is an owner check (cannot be verified from this repo alone — do not claim configured).

## Known non-blocking noise

Prerender `Date.now()`/`new Date()` server-log errors on several dashboard routes (pre-existing finding K). Pages render and all browser tests pass; log noise only. Tracked in `MEPTOR-REMAINING-ISSUES.md`.
