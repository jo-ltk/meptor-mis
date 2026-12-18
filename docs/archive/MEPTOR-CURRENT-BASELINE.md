# Meptor MIS – current baseline

Date: 15 Dec 2026 · Branch `perf/query-cache-and-ui-fixes` · HEAD `2081437` · Read-only audit: no code changed.

## 1. Repository state

- Working tree: clean apart from two untracked reports, `MEPTOR-PERFORMANCE-OPTIMISATION-REPORT.md` and `MEPTOR-PERFORMANCE-LIBRARIES-REPORT.md`. They describe work that is now **committed** in `b030de0` ("perf: cache api reads and reuse report data"), plus follow-ups `663dcb0`, `7c2bc6e`, `c741e39`, `2081437`.
- Branch vs `main`: 175 files, +5,465 / −1,311.
- Migrations: the journal ends at `0049_ad_spend`. `drizzle/0047_reporting_query_indexes.sql` is **not journalled**: it shares a number with `0047_org_member_role_rls`, so it is never applied. `CLAUDE.md` still says the latest migration is 0041.

## 2. Verified today (current HEAD)

| Check | Result |
|---|---|
| `pnpm typecheck` | PASS (19 s) |
| `pnpm lint` | PASS: 0 errors, 5 warnings (`DemoSetupFlow.tsx` ×2, `tests/performance/load-engine-daterange.test.ts` ×3) |
| `pnpm test` (Vitest, in-memory PG) | PASS: 87 files passed, 1 skipped; **865 passed, 21 skipped, 0 failed** (149 s) |
| Production build | NOT RUN today (last pass reported in the libraries report) |
| `pnpm test:pg` | NOT RUN: it wipes the QA staging database; no disposable PostgreSQL has been confirmed |
| Playwright e2e | NOT RUN today. Last known: `modules.spec.ts` fails (see 5.1) |
| Staging / production measurements | NOT RUN (no access, by rule) |

## 3. Completed work – do not repeat

From the two performance reports, verified as present in the code:

- `src/lib/request-memo.ts` + proxy request id: per-request dedup of session, organisation, module, licence, onboarding and `reportContext` data. Kill switch `MIS_REQUEST_MEMO=off`. Tests: `tests/request-memo.test.ts`.
- Validated history cache in `src/lib/reporting/load.ts`: `xmin`/count fingerprint, keyed by user, organisation and both roles, max 8 entries, 5-minute expiry. Kill switch `MIS_ENGINE_CACHE=off`. Tests: `tests/engine-data-cache.test.ts`.
- TanStack Query (`src/lib/query/{api,provider,scope}.tsx`) for browser-side reads: notifications, billing, integrations and platform pages, lead detail, organisation billing tab. Cache cleared on identity/organisation change.
- Form-kit per-field subscriptions (≈250 → ≈8 renders per keystroke); memoised leads-table columns.
- Redundant `router.refresh()` calls removed where the action already revalidates.
- Opt-in SQL trace `MIS_QUERY_LOG=1` (`src/db/index.ts`).
- Earlier rounds: export caps, template cache with ETag, import ZIP-bomb limit, keyset pagination on platform and member APIs, rejected-row download permission, DemoBanner inside an organisation context, `connection()` on billing routes, safe DB error logging.

Measured results (local production build, PGlite, 6,000 leads): dashboard 42 → 20 SQL statements; report pages −100 to −450 ms; a candidate search no longer reloads the history. Full tables are in the two reports.

## 4. Environment (sampled today)

- RAM 4.7 GB free of 16.1 GB; CPU ~9% when sampled; C: 11.4 GB free, D: 25.8 GB free.
- 20 `node` processes. Listening on 3000, 3001 (another project), 3010 and 3011 (Meptor dev/demo), plus PostgreSQL on 5432. None of these were started by this session, so none were stopped. They will skew timings; stop them before benchmarking.
- 17 `.next*` build folders in the repo, about **23 GB** in total (`du`; it may count shared junction content). The largest are `.next-e2e` 6.7 GB, `.next-pg` 4.7 GB, `.next` 2.2 GB, `.next-demo` 2.0 GB, `.next-3010` 1.9 GB, `.next-walkthrough` 1.4 GB and `.next-local-preview` 1.3 GB. The 2 GB from the five perf folders (`.next-perf*`) comes from the previous review and can go once its numbers are no longer needed. Some may be pnpm-store junctions (see memory note on build-dir junctions). Clean up only after checking each one.

## 5. Known issues (pre-existing)

### 5.1 Bugs and test failures
1. `e2e/modules.spec.ts`. Phase 1: the branding page overflows by 49 px on desktop. Phase 2: the test asserts a "404" heading, but `dashboard/not-found.tsx` puts "404" in a paragraph.
2. Org switcher "Create organisation" (`src/components/organisation-switcher.tsx:111`) pushes to `/dashboard/onboarding`, which redirects existing members back to the dashboard. The click visibly does nothing.
3. `scripts/seed-full-demo.ts` fails on the current schema (the `exchange_rates` insert has no `organisation_id`).
4. Platform billing "View Details" button has no handler (`admin/platform/billing/subscriptions/page.tsx:154`).
5. Forgot password with no email configured shows the raw error code/status (`forgot-password-form.tsx:29`). Not verified at runtime.

### 5.2 Open performance items (documented, not done)
1. Dashboard, weekly, monthly and income load the organisation's full history (~350 ms / 3.6 MB at 6,000 leads, growing linearly). Period-bounded loading changes `hasData` semantics, so it needs a product decision.
2. Reporting indexes migration not journalled (section 1).
3. About 3 RLS transactions per page wrap only cached settings reads (no query).
4. 8–11 KPI-link prefetches re-run after every save.
5. Business Development pages are not memoised across render passes (27 SQL statements on the BD dashboard).
6. Lottie mascot: 163 KB raw / 45 KB gzipped on every full page load.
7. The dashboard is one Suspense boundary. After `reportContext`, the page awaits onboarding, modules, membership, preferences (its own RLS transaction) and licence one after another (`dashboard/page.tsx:103-132`). Most are memoised; the preferences read is not and could run in parallel. Not yet measured.
8. Imports are parsed twice (analyse, then stage).
9. Platform SECURITY DEFINER list functions compute full sets before the API pages them (fixing this needs a migration).

## 6. Incomplete or blocked features visible to users (new findings)

Found by a code read and spot-checked at the cited lines. The full matrix goes in `MEPTOR-FEATURE-READINESS-MATRIX.md`.

| Feature | Evidence | Status |
|---|---|---|
| "Payments (Razorpay)" tab: "Coming soon" with a list of planned capabilities | `admin/organisation/organisation-client.tsx:346, 663-683` | BLOCKED (no provider; verification not implemented) |
| "Plan and billing" tab: "Billing is not enabled in this release" | `organisation-client.tsx:345, 580-660` | INCOMPLETE |
| Integrations page: saves encrypted credentials, shows "Saved … securely", but **nothing ever reads them** (`decryptSecret` has no caller); email/AI read env vars | `admin/integrations/page.tsx:23-30`, `src/lib/integrations.ts:78`, nav `nav.ts:75` | INCOMPLETE, and misleading |
| Backups: in the nav for every settings admin, but refused on the hosted site; shows `.env.local` setup instructions to tenant admins | `src/lib/backup/local-backup.ts:41`, nav `nav.ts:78`, settings chip `settings-nav.tsx:15` | BLOCKED on hosted deployments |
| Settings chips "Notifications" and "Security": disabled, marked "Planned" | `src/components/settings/settings-nav.tsx:14,16` | INCOMPLETE |
| Org switcher "Create organisation" | see 5.1.2 | INCOMPLETE (product decision) |
| `/dashboard/admin/billing`: no link points to it | `admin/billing/page.tsx` | INCOMPLETE, orphaned |
| Follow-ups lists recruitment leads but sits in the BD menu behind `bd:view` | `follow-ups/page.tsx`, `nav.ts:48` | UNCLEAR: may conflict with the rule that the two workflows stay separate |
| Marketing "Get Started" / "Start Free Demo": works only with `DEMO_SIGNUP=on` | `api/demo/start/route.ts:13`, `src/config/site.ts:27` | BLOCKED unless configured (production value unknown) |

Confirmed READY from code (to be exercised, not just read): dashboard and Customise, weekly/monthly MIS, leads (all types), Meta/Google Ads (manual spend; no ad APIs are called), BD (companies → enquiries → quotations → work orders → invoices/PDF → payments), income, imports, reports/exports, licence settings, users, branding, modules, audit, archived records, 2FA, notifications bell, assistant (built-in guide fallback), first-admin setup, request-a-demo.

## 7. Test gaps

- Real-PostgreSQL RLS runs for roadmap phases 4–6 (team, dashboard, licensing) are still pending. They are blocked on a disposable database.
- No tests for the integrations credential use path (none exists), the Razorpay flow, or forgot-password without email.
- Playwright has not been run against the current HEAD.
- Nothing has been measured on Vercel ↔ Supabase.

## 8. Proposed order of work (for approval)

1. **Feature honesty (small, reversible UI changes):** hide the Razorpay tab, the "Plan and billing" tab, the "Planned" settings chips and the dead "View Details" button. Show Backups only where `localBackupStatus().enabled`. Hide or limit the Integrations page. Code and data are kept in every case.
2. **Product decisions needed:** what "Create organisation" should do; where Follow-ups belongs; whether production sets `DEMO_SIGNUP`.
3. **Measured performance:** dashboard parallel reads (5.2.7), BD page memo (5.2.5), empty settings transactions (5.2.3). Each with a before/after on the existing perf harness (`.data/perf-tools`) after stopping stray dev servers.
4. **Needs a review gate:** renumber and journal the reporting-index migration; period-bounded engine loading.
5. Fix the `modules.spec.ts` assertions and the branding overflow.
