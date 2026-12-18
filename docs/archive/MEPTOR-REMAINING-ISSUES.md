# Meptor MIS — Remaining issues (17 Dec 2026)

Genuine remaining items only. "Owner action" = needs your authorisation/access; nothing here requires code changes before staging except where stated.

| # | Issue | Impact | Exact next action | Needs authorisation? |
|---|---|---|---|---|
| 1 | Staging not yet deployed/verified (no staging Lighthouse, round-trip timings, or staging E2E) | Cannot claim PRODUCTION READY | Follow `MEPTOR-STAGING-RELEASE-CHECKLIST.md` | **Yes** — deploy + staging DB credentials |
| 2 | Production env values unverified (local `.env.production.local` fails `env:check` with 8 errors by design; real values are in Vercel) | Deploy could fail or run misconfigured | Run `pnpm env:check <file>` against the exported Vercel values (names only) per checklist | Yes — Vercel access |
| 3 | Migrations 0035–0050 application state on staging/production unknown from repo | Schema drift risk | Read `drizzle.__drizzle_migrations` on target, back up, run `pnpm db:migrate` from trusted shell (plan in operations guide) | Yes |
| 4 | Prerender `new Date()`/`Date.now()` log errors on dashboard routes (finding K) | Log noise only; pages render, E2E passes | Move time reads behind `connection()`/client per route (`greeting()`, etc.) — separate small change | No (local code change ok) |
| 5 | Home-page performance (mobile 39 local) — image delivery, unused JS/CSS, LCP discovery | Marketing-page speed on slow networks | Measure on staging/Vercel first; then `next/image` sizing + animation code-split as measured change | Staging measurement: Yes |
| 6 | Report pages + BD dashboard still load whole organisation history (product decision) | Slower reports at very large volumes | Decide period-bounded loading; golden-test guarded (`reporting-equivalence`) | Product decision: Owner |
| 7 | Showcase seeders pre-tenant (`seed-bd-showcase`, `seed-income-showcase`, `seed-recruitment-showcase`) | They fail on NOT NULL `organisation_id` rather than corrupt; demo/showcase seeding to shared DBs unusable | Fix together if demo seeding to a real org is wanted; never run against production | Owner decision |
| 8 | Razorpay/subscription billing + Integrations credential use incomplete | Safely hidden (`feature-availability.ts`); not advertised | Implement provider verification + wire stored credentials, then flip switches | Product/owner |
| 9 | **Nightly backups FAILING** (verified 17 Dec): DB job since 3 Dec (`EAUTHQUERY` pooler auth), storage job since 15 Dec (branding keys not covered by backup pattern — **fixed locally, uncommitted**). Last good artifacts 1 Dec, expire ~31 Dec | No fresh recovery point since 1 Dec | Owner: fix `SUPABASE_DB_URL` secret (stale project/password?), authorise commit of storage-backup fix, dispatch manual run, confirm green + restore test. See `MEPTOR-STAGING-VERIFICATION-REPORT.md` | Yes — GitHub/Supabase admin + commit authorisation |
| 12 | **Staging Supabase project unreachable** (pooler EAUTHQUERY + direct DNS ENOTFOUND — appears paused) | Staging verification impossible; migration status unknown | Owner: unpause `cgswknpladbtlwzfyxby` in Supabase dashboard, then re-run `scripts/verify-staging-db.ts` + journal SELECT | Yes |
| 13 | **Vercel CLI lacks team access** (403; personal login) | Staging/Preview env audit blocked | Owner: re-auth CLI with team access; `vercel env ls preview` (names) → export → `pnpm env:check` | Yes |
| 10 | E2E specs cannot share one database in a single run (finding H: each creates its first admin via `/setup`) | Full-suite single invocation fails spuriously; per-file isolated runs pass | Convert specs to shared `e2e/first-admin.ts` sign-in | No (test harness work) |
| 11 | Lint warnings (4, pre-existing): `DemoSetupFlow.tsx` location-assign, unused vars in `load-engine-daterange.test.ts` | Hygiene only | Small cleanup when next touching those files | No |

Closed this session: all dependency advisories (audit clean), sidebar accessible names, home a11y failures, BD journey browser verification, real-PostgreSQL RLS verification (207/207), full isolated E2E per-file pass. Details: `MEPTOR-FINAL-ENGINEERING-AUDIT.md`.
