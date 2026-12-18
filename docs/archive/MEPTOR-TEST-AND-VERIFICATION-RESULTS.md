# Meptor MIS — Test and verification results (final mission, 17 Dec 2026)

Branch `main` @ `d0299fe` + this session's uncommitted changes (12 files, see `MEPTOR-FINAL-ENGINEERING-AUDIT.md`). All commands executed this session; counts are actual.

## Local gates

| Command | Result |
|---|---|
| `pnpm typecheck` | PASS (exit 0) |
| `pnpm lint` | PASS — 0 errors, 4 pre-existing warnings (`DemoSetupFlow.tsx` ×1 in earlier count, `load-engine-daterange.test.ts` ×3) |
| `pnpm test` (Vitest/PGlite) | **905 passed, 21 skipped, 0 failed** (94 files passed, 1 skipped) — run twice (before and after dependency changes), same result |
| `pnpm build` | PASS (production build, exit 0) — run on base tree and final tree |
| `pnpm audit` | **No known vulnerabilities found** (was 2 moderate + 3 high) |
| `pnpm test:pg` (real PostgreSQL) | **207 passed, 0 failed** (14 files) on guarded disposable DB `meptor_mis_test` — run twice, same result. Harness refuses non-disposable targets (`tests/pg/env.ts`: db name + marker comment + role checks) |
| `pnpm env:check .env.production.local` | 8 errors (expected: local dev profile, not production values) |
| `pnpm env:check .env.staging.local` | 7 errors (expected: same reason) |
| `pnpm storage:check` | Refuses without Supabase env in shell (by design); storage verified via E2E local-driver import/download instead |

## Browser E2E (isolated production build, throw-away PGlite, per-file runs)

Method: `node .data/e2e-isolated/env.mjs pnpm exec next build`, then Playwright with `.data/e2e-isolated/playwright.isolated.config.ts` — one spec file per server/database (shared-DB single-run limitation, finding H). Every spec executed:

| Spec | Result | Covers |
|---|---|---|
| `mis.spec.ts` | **15/15 PASS** | Release gate: setup lock, MFA + recovery codes, Excel/CSV import + rejected/original-file download, candidate/import CRUD, viewer read-only, **full BD journey** (company→enquiry→quote→work→invoice→partial payment→later allocation→over-allocation refused→Excel export), BD viewer 403, dashboard customise UI, loading indicator, viewport fit (desktop/tablet/mobile) |
| `navbar.spec.ts` | 7/7 PASS | Breadcrumb, search palette (Ctrl+K), +New menu, recents, theme/profile, mobile reachability, sign-out confirm |
| `team.spec.ts` | 3/3 PASS | Add user, filter, resend, revoke, role reference |
| `mobile-devices.spec.ts` | 2/2 PASS | Layout/targets/iOS zoom; dialog fit + navigation reachability (a11y fix verified) |
| `onboarding.spec.ts` | 3/3 PASS | Existing-org redirect, guided setup, tablet/mobile layout |
| `modules.spec.ts` | 3/3 PASS | Branding overflow (fixed), module switches hide menu/pages(404)/API(403), data retained |
| `dashboard.spec.ts` | 2/2 PASS | Customise preview/reorder/save/reload/cancel/restore; viewport fit |
| `licence.spec.ts` | 2/2 PASS | Licence activation, bad key, platform suspend |
| `organisation-admin.spec.ts` | 1/1 PASS | Tabs, invitation dialog, hidden billing tabs |
| `organisation-workflows.spec.ts` | 2/2 PASS | Multi-org create/switch/manage/invite |
| `admin-full.spec.ts` | 4/4 PASS | Get Started sign-up flow, branding, settings scoping |
| `billing.spec.ts` | 5/5 PASS | Signed-out refusals, Razorpay webhook signature rejection |
| `sweep/*` (ad-spend, candidate-stages, candidate-full, console-tour, form-validation, recruitment-crud) | 9/9 PASS | Ads spend CRUD, stage walk, console tour, validation, create/update/archive/restore |

Total isolated browser tests: **59 passed, 0 failed** (per-file runs).
Not run: `pg-*` browser specs (need `test:e2e:pg` against disposable Postgres — the Vitest `test:pg` RLS suite above covers the same DB layer), `staging/**`, `production/**`, `ui-audit/**`, `qa50/**`, `client-profile.spec.ts` (ignored by isolated config), `api-actions` (needs audit accounts), `demo-request` (lead forms hidden by config).

## Lighthouse

See `MEPTOR-LIGHTHOUSE-OPTIMIZATION-REPORT.md`. Headline: login desktop Perf 99/A11y 100/BP 100/SEO 100; home a11y 100×3 after fixes; SEO 100 all public routes tested; home mobile perf 39 (local loaded host + animation-heavy page — staging measurement required).

## Skips explained

21 Vitest skips are pre-existing conditional skips (opt-in benchmarks, real-Postgres-only suites in default config, config-gated OAuth/billing tests). None hides a failure introduced this session.
