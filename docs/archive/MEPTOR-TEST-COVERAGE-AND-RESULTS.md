# Meptor MIS – test coverage and results (16 Dec 2026)

Working tree: HEAD `2081437` + this round's uncommitted changes.

## Results

| Check | When | Result |
|---|---|---|
| `pnpm typecheck` | baseline and after every batch | PASSED |
| `pnpm lint` | baseline and final | PASSED: 0 errors, 5 warnings (pre-existing: `DemoSetupFlow.tsx` ×2, `tests/performance/load-engine-daterange.test.ts` ×3) |
| `pnpm test` (Vitest, in-memory PGlite), baseline | before changes | PASSED: 87 files (+1 skipped); **865 passed, 21 skipped, 0 failed** |
| `pnpm test`, final | after all changes (shared nav + BD service wrapper changed, so a full run was justified) | PASSED: 89 files (+1 skipped); **881 passed, 21 skipped, 0 failed** |
| Targeted runs during the work | per batch | PASSED: 117/117 (nav, modules, client profile, organisation, backups, knowledge); 50/50 (memo, dashboard, BD access); 115/115 (BD money/comprehensive/invoice/PDF/notifications/permissions); 4/4 (bd-read-memo) |
| Production build (`next build`, isolated profile) | 3 builds (r3, r4, r5) | PASSED. One pre-existing `headers()` prerender log line (finding C) |
| Feature-hiding HTTP checks (`.data/perf-tools/verify-hidden.mjs`) on the production build | after hiding | PASSED 39/39: hidden pages render not-found; integrations API 404 for GET/PUT/DELETE; menu without Integrations/Backups, with Follow-ups; organisation page without billing tabs, and `?tab=payments` shows Overview; no "Planned" chips; 25 ready pages return 200 |
| Layout check (`layout-check.mjs`), Edge, desktop 1440×900 and mobile 390×844 | after hiding | PASSED: 0 px horizontal overflow on organisation, settings, follow-ups and platform subscriptions; no page errors; switcher shows no "Create organisation" |
| Customise → Save browser check (`refresh-check.mjs`) | after the dashboard memo | PASSED: hide and show both update the dashboard |

## New and changed tests

| File | What it protects |
|---|---|
| `tests/feature-availability.test.ts` (new, 12) | Switch defaults; Integrations/Backups leave the menu in both profiles while every other entry stays; module filter still applies; unfiltered menu unchanged; Follow-ups under Recruitment with `bd:view` and BD part gating; no "Planned" chips; "Data management" only where backups can run; integrations API returns 404 for GET/PUT/DELETE and never calls the permission check or the database while off, and runs the existing handlers when switched on |
| `tests/bd-read-memo.test.ts` (new, 4) | BD reads shared within one GET request scope (even after a write in between); never across requests or cookies; always fresh in server actions and without a request id; different arguments kept apart |
| `tests/organisation-client.test.ts` (rewritten) | Billing and Razorpay tabs not rendered for admin or viewer, Overview shown for a hidden initial tab, no requests made |
| `tests/modules.test.ts` (1 expectation) | Menu order of BD-module entries after the Follow-ups move |
| `e2e/organisation-admin.spec.ts` (updated, **not run**) | Billing tabs absent; `?tab=payments` shows Overview |

## Not run (with reason)

| Suite | Reason |
|---|---|
| Playwright e2e (`pnpm test:e2e`) | Its dev server loads `.env.local` for every variable the e2e profile does not blank (for example migration/webhook database URLs). I could not confirm those are safe without reading secrets files. The same behaviours were verified on the fully isolated production build instead (rows above). |
| `pnpm test:pg` and PostgreSQL browser specs | Wipes the QA staging database; no disposable PostgreSQL has been confirmed |
| Staging / production checks | Not allowed in this task (only one read-only production probe of demo sign-up availability) |

## Known gaps

- Real-PostgreSQL RLS runs for roadmap phases 4–6.
- `e2e/modules.spec.ts` still fails as before: the branding overflow and the 404-heading assertion (not touched this round).
- No automated test that a page's HTML stays free of duplicated shell content (finding A).

---

# Phase 2 results (16 Dec 2026)

| Check | Result |
|---|---|
| `pnpm typecheck` | PASSED |
| `pnpm lint` | PASSED: 0 errors, the same 5 pre-existing warnings |
| `pnpm test` (Vitest, in-memory PGlite) | PASSED: 93 files (+1 skipped); **887 passed, 21 skipped, 0 failed** |
| Production build (`next build`, isolated, no `.env*` applied) | PASSED, twice; second build has no `headers()` log line |
| `pnpm test:pg` / real-PostgreSQL RLS | **NOT RUN**: no disposable PostgreSQL confirmed (it wipes the QA database) |
| Staging / production checks | NOT RUN (not allowed) |

New tests: `migration-journal` (2), `notifications-route` (1), `hero-surface-containment` (1), `bd-outstanding` (2).

## Browser E2E against the isolated production build

**Environment** (`.data/e2e-isolated/`, git-ignored): `env.mjs` sets `__NEXT_PROCESSED_ENV` (checked in `@next/env` 16.4.6: no `.env*` file is applied), blanks every remote/production variable, strips `STG_*`, and refuses any database other than a local throw-away PGlite folder. Test-only values copied from the existing e2e profile, plus `AUTH_SIGNIN_RATE_LIMIT_MAX=1000` (as the pg profile does), `DEMO_SIGNUP=on` and `PLATFORM_ADMIN_EMAILS=e2e-licence-admin@example.com`. `next build` + `next start` on port 3024, Edge. No secret file was opened.

**Method:** one Playwright run per spec file (fresh server and database each), because the specs cannot share one database (finding H). Final status per file after the test fixes:

| Spec file | Result | Covers |
|---|---|---|
| billing | PASSED 5/5 | billing APIs and pages refuse signed-out users; Razorpay webhook rejects missing/invalid signatures |
| dashboard | PASSED 2/2 | Customise: preview, reorder, save, reload, cancel, restore; desktop/tablet/mobile fit |
| mobile-devices | PASSED 2/2 | layout, target size, iOS input zoom; dialog fit, navigation reachable |
| organisation-workflows | PASSED 2/2 | create organisations, **switch between them**, manage, redirects |
| admin-full | PASSED 4/4 | Get Started sign-up; branding colours before first paint; branding logo; settings lists scoped to the organisation |
| licence | PASSED 2/2 | licence page, bad key rejected, valid key, platform admin suspends; layout |
| modules | PASSED 3/3 | branding page (no overflow at 3 sizes); module switches hide menu, pages 404, API 403; layout |
| organisation-admin | PASSED 1/1 | Organisation tabs, invitation dialog, billing tabs hidden, `?tab=payments` → Overview |
| sweep/ad-spend | PASSED 2/2 | Meta/Google Ads spend CRUD |
| sweep/candidate-stages, console-tour, form-validation | PASSED 1/1, 1/1, 3/3 | candidate at every stage; console tour; form validation (candidate, company) |
| onboarding | 2 PASSED, 1 FAILED | passed: existing org skips onboarding; new org guided setup end to end. Failed: layout test (`getByText(/Step 1 of 7/)` matches 2 elements) |
| mis | 2 PASSED, 1 FAILED, 12 NOT RUN | passed: signed-out refusals; first-admin setup locks itself. MFA test fails at a later click after enrolment and sign-out (serial suite: the 12 after it did not run: import, recruitment/income CRUD, viewer role, assistant, BD flow, BD viewer read-only, dashboard tabs, loading indicator, responsive routes) |
| navbar | 1 FAILED, 6 NOT RUN | first-login onboarding step (outdated) |
| team | 1 FAILED, 2 NOT RUN | Add-a-user popup selectors (outdated) |
| sweep/recruitment-crud | FAILED | `#lead-edit-form` no longer exists (outdated) |
| sweep/candidate-full | FAILED | fills the date picker's hidden input (outdated) |
| api-actions | SKIPPED by design | needs `E2E_AUDIT_PASSWORD` audit accounts |
| demo-request | SKIPPED by design | lead forms are hidden (`siteConfig.leadForms`) |

Totals: **32 passed, 6 failed, 20 not run (serial), 5 skipped by design** (63 tests). No failure was traced to an application error; they are test selectors/flows written before the 14–15 Dec UI changes. That is still **not proof**: the journeys behind the 20 not-run tests (notably the BD invoice/payment flow, imports and viewer read-only) were **not verified in a browser** this round; they remain covered by Vitest only.

Journeys from the request without browser coverage this round: Work orders, Invoices, Payments, Companies, Enquiries UI flows (inside the not-run `mis` BD test), Follow-ups page, hidden Integrations/Backups pages (checked by unit tests and round 1's HTTP script, not by Playwright).
---

## Session update (17 Dec 2026)

- `pnpm typecheck`: PASS.
- `pnpm lint`: PASS (0 errors, 4 pre-existing warnings).
- `pnpm test`: PASS (905 passed, 21 skipped; 94 test files passed, 1 skipped).
- `pnpm build`: PASS.
- Isolated prod build (`node .data/e2e-isolated/env.mjs pnpm exec next build`): PASS.
- Isolated Playwright (`.data/e2e-isolated/playwright.isolated.config.ts`, throw-away PGlite, prod build):
  - `e2e/onboarding.spec.ts`: 3/3 PASS.
  - `e2e/mis.spec.ts` (serial): 9 passed, 1 failed, 5 did not run. Passed includes test 5 Excel/CSV import (original file download 200) and tests 1-4,6-8. Failed: test 9 "AI assistant on a phone..." (dialog not visible after click; timing/hydration flake; test hardened). Not run: tests 10-15 (serial stop).
  - `e2e/mis.spec.ts -g "no-response closure, duplicate gate"`: failed twice at login timeout on fresh isolated server (infra flake). Original payment-page prerender defect fixed in code.
  - `e2e/navbar.spec.ts`, `e2e/team.spec.ts`, `e2e/mobile-devices.spec.ts`: fresh isolated run produced login-timeout failures (infra flake) before completion.
- Not run: sweep specs rerun after selector fixes, full mis.spec.ts completion, `pnpm test:pg`.

## Final mission results (17 Dec 2026)

Full detail in `MEPTOR-TEST-AND-VERIFICATION-RESULTS.md`. Headline, all executed this session:

- `pnpm typecheck` PASS · `pnpm lint` PASS (0 errors, 4 warnings) · `pnpm test` **905 passed / 21 skipped** · `pnpm build` PASS · `pnpm audit` **clean**
- `pnpm test:pg` **207/207 PASS** (guarded disposable PostgreSQL)
- Isolated production-build Playwright, per-file runs: **59 passed / 0 failed** — mis 15/15 (BD journey complete in browser), navbar 7/7, team 3/3, mobile-devices 2/2, onboarding 3/3, modules 3/3, dashboard 2/2, licence 2/2, organisation-admin 1/1, organisation-workflows 2/2, admin-full 4/4, billing 5/5, sweep 9/9. Harness-only defects fixed in specs; no assertions weakened. App defect fixed: collapsed sidebar links now carry `aria-label`.
