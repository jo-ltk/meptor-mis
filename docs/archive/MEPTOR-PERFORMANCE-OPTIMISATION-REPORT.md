# Meptor MIS – Performance audit and optimisation report

Date: 15 December 2026. Branch: `feat/standard-form-inputs` (uncommitted; nothing committed or pushed).

All numbers below were measured on this machine. Anything that could not be measured is marked **unverified**.

## Summary

The biggest avoidable cost was not the database or the charts. **Next.js renders each page in more than one pass per request**, and the existing request-level caching (React `cache()`) does not carry between those passes. So on every page view the server repeated the following:

- the session lookup;
- the organisation-membership check (up to 4 times per pass);
- the module, licence and onboarding reads, each in its own RLS transaction;
- on report pages, **the full reporting-engine load** (about 350 ms and about 3.6 MB of data for a 6,000-lead organisation).

Each of these now runs once per page view. The memo applies only to read-only page requests, and it is never shared across requests, users or anything that changes data.

Measured result (production build, same data, same machine, alternating A/B runs):

| Page | Before (2 runs) | After (2 runs) | SQL statements | RLS transactions | Engine loads |
|---|---|---|---|---|---|
| Dashboard | 1,344 / 1,318 ms | 1,038 / 774 ms | 42 → 20 | 12 → 8 | 2 → 1 |
| Candidates | 758 / 828 ms | 578 / 461 ms | 30 → 14 | 8 → 5 | 2 → 1 |
| Employers | 609 / 584 ms | 428 / 405 ms | 30 → 14 | 8 → 5 | 2 → 1 |
| Weekly MIS | 1,404 / 1,413 ms | 946 / 936 ms | 60 → 40 | 10 → 7 | 2 → 1 |
| Monthly MIS | 1,394 / 1,558 ms | 977 / 1,007 ms | 60 → 40 | 10 → 7 | 2 → 1 |
| Income | 1,407 / 1,127 ms | 602 / 651 ms | 34 → 15 | 8 → 5 | 2 → 1 |
| Business Development | 371 / 245 ms | 160 / 174 ms | 42 → 27 | 8 → 6 | – |
| Invoices | 316 / 214 ms | 128 / 135 ms | 30 → 15 | 8 → 6 | – |
| Reports | 262 / 159 ms | 116 / 127 ms | 24 → 11 | 8 → 6 | – |

Times are the median of 5 requests per run. These are local timings against embedded PGlite, which has almost no network latency.

In production every statement and transaction is a round trip from Vercel to Supabase. The code notes about 190 ms per round trip, and an RLS transaction is at least 4 of them. So the production saving should be larger than the local one. That production figure is **unverified**: no production or staging measurement was taken, as the brief forbids it.

## 1. How it was measured

- **Isolated environment.** A launcher in the session scratchpad (`perf-env.mjs`) sets `__NEXT_PROCESSED_ENV` so Next.js applies **no** `.env*` file. It also pins every remote database, Supabase, Vercel, mail, AI and Google variable to empty, and uses the throwaway e2e keys. No remote service was reachable from the measured server.
- **Data.** I used a copy of the idle local demo database (`.data/pglite-demo` → `.data/pglite-perf-demo`); the original was not modified. Into the copy I generated a deterministic synthetic set covering April 2025 to December 2026:
  - 6,000 leads, 30,010 stage events and 1,000 HR-service rows;
  - 750 income entries, 562 payments and 21 monthly targets.

  The demo admin was given a perf-only password **in the copy only**, and the copy's data mode was set to `live`.
- **Builds.** Production builds (`next build` / `next start`) went into a separate `.next-perf` folder. `tsconfig.json` edits made by the builds were reverted each time.
- **Query counts.** New opt-in trace `MIS_QUERY_LOG=1` in `src/db/index.ts`. It prints one line per SQL statement (statement text only, never parameter values) and is off by default.
- **Page timing.** A script signs in once and requests each page 5 times after a warm-up, one request at a time. It records time to first byte, total time, HTML size, SQL statements and RLS transactions, and reports the median.
- **Before/after on identical code.** All new sharing switches off with `MIS_REQUEST_MEMO=off`, which also works as an operational kill switch. Each round ran off → on → off → on on the same build and data, so machine-load drift shows up.
- **Browser checks.** Playwright with Microsoft Edge: a full dashboard visit with every request recorded, and a scripted "Customize dashboard → Save".

## 2. Original problems and root causes

### 2.1 Server (largest impact)

| Area | Before (measured) | Problem | Root cause |
|---|---|---|---|
| Session and organisation lookups | Session + user read twice per request; `app_resolve_user_org` up to 8 times per request | The same checks ran in both render passes, and several times within each | React `cache()` does not dedupe across Next's render passes. The existing workaround in `session.ts` only worked on Vercel (`x-vercel-id`) and only for the session. The module, licence and onboarding lookups called the **uncached** resolver, and their cache keys differed between the layout (no org context) and the page (inside one). |
| RLS transactions | 8 on the simplest page, 12 on the dashboard | Each costs `BEGIN` + `set_config` + query + `COMMIT` | Same as above: each duplicated lookup opened its own transaction |
| Reporting engine | Full load **twice** per report page; 4 heavy batch queries on Income | ~350 ms and ~3.6 MB per load (6,000 leads) | `reportContext()` and the Income page's loader ran in each render pass |
| Duplicate refresh after saving | Every dashboard save triggered 3 `/dashboard` re-renders (each one 2 engine loads before this work) | Slow feedback after Save (5.3–6.0 s until the dashboard updated) | Components called `router.refresh()` after server actions that already `revalidatePath` the current page. Per the Next.js 16 docs, that already returns fresh UI. |

### 2.2 Database

| Finding | Measured | Notes |
|---|---|---|
| The reporting indexes from earlier performance work were **never applied** | Absent from the database. Not listed in `drizzle/meta/_journal.json` | `drizzle/0047_reporting_query_indexes.sql` shares its number with `0047_org_member_role_rls`, and the Drizzle migrator follows the journal only. |
| Value of those indexes at this size | Engine load 377 ms without vs 346 ms with (median of 7) | About 8%, within noise at 6,000 leads. They should matter more on larger tables (**unverified**). Not applied here: migrations need review. |
| Engine compute vs engine load | Calculations 8 ms; load (SQL + JSON) ~350 ms | The cost is loading the full history, not the JavaScript calculations. |
| N+1 queries | None found on the measured pages | The engine already batches its 10 reads into one round trip. |

### 2.3 Browser and network

From the client-side code sweep and the Playwright runs:

- **Dashboard visit:** 63 requests in total, including 47 JavaScript files totalling 2.45 MB uncompressed, a 304 KB HTML document, and 8 small route prefetches for the KPI-card links (13–16 KB each).
  - The prefetches do **not** load the engine (verified: engine queries per visit = 1). Each does cost a session and organisation lookup on the server.
- **Polling:** the only polling is the notification bell (every 60 s, paused while the tab is hidden). It is reasonable, so I kept it.
- **No `useEffect` loops:** no effects with unstable dependencies that refetch were found. Recharts is already lazy-loaded; ExcelJS and PapaParse are server-only.
- **Lottie:** the sidebar mascot dynamically imports `lottie-web` (163 KB raw, 45 KB gzipped) on every full page load.
- **Prefetch churn after saving:** after any save, Next re-runs the KPI-link prefetches (8–11 RSC requests per save, measured). This is the router-cache behaviour described for `revalidatePath`, not app code.

### 2.4 This computer (development performance)

Measured at the start of the session:

- **CPU:** Intel i7-10750H (6 cores / 12 threads), at **100% load** when sampled.
- **RAM:** **1.3 GB free of 15.8 GB**.
- **Disk:** NVMe SSD. **C: has 9.7 GB free**; D: has 28.7 GB free.
- **Node processes:** 20 `node` processes using ~1.7 GB, including two Meptor dev servers that were already running (`:3010` at 766 MB, `:3011` demo at 432 MB), a dev server from another project on `:3001`, and something on `:3000`. VS Code used ~2.2 GB.
- **Production build:** 282 s for the first build; 110–255 s for later builds.

These were not stopped, because I did not start them. They added noise to every timing above, and they are why the browser load event takes 3.5–4 s locally. **This machine's own slowness and the app's server cost are separate problems.** The changes in this report address the app. The machine needs fewer simultaneous dev servers and more free memory.

## 3. Files and modules changed

New:

- `src/lib/request-memo.ts`: `requestMemo()` / `requestMemoSeed()`.
  - Keyed by a server-generated request id **plus the cookie header**, so an entry can never be shared between requests or users.
  - Disabled for server actions (`next-action` header).
  - Failed lookups are not remembered.
  - Entries expire after 10 s, or 5 s for the large report data.
- `src/lib/request-id.ts`: the header name `x-mis-request-id`.
- `tests/request-memo.test.ts`: 12 tests covering:
  - no sharing across requests, cookies, names or arguments;
  - off for server actions;
  - failures not cached;
  - TTL expiry and seeding;
  - the proxy never forwarding a client-sent id;
  - an id set only on signed-in GETs;
  - the kill switch.

Changed:

- `src/proxy.ts`: removes any client-sent `x-mis-request-id` and sets a fresh one only for a signed-in GET that is not a server action. `MIS_REQUEST_MEMO=off` disables it.
- `src/lib/session.ts`: the existing per-request session memo now also works off Vercel (local, self-hosted), using the proxy id.
- `src/lib/organisation-context.ts`:
  - New `resolveActiveOrganisationMemo`, which also records the membership under the resolved org id. Validating that org directly would return the same row.
  - `withActiveOrganisationContext` now uses it.
  - New `listUserOrganisationsForRender`.
- `src/lib/modules/access.ts`, `src/lib/licence/enforcement.ts` and `src/lib/onboarding/access.ts`: resolve through the shared memo, and memoise their read by **resolved** organisation id, so the layout and the page share one read.
- `src/lib/page-context.ts`: the `reportContext()` data load (settings, engine, imports) runs once per request. **The permission check still runs on every pass.**
- `src/app/(app)/dashboard/income/page.tsx`: its own data block is memoised the same way.
- `src/app/(app)/dashboard/layout.tsx`: the organisation switcher uses `listUserOrganisationsForRender`.
- `src/components/dashboard/customize-dialog.tsx`, `src/app/(app)/dashboard/ad-spend-editor.tsx` and `src/app/(app)/dashboard/imports/[id]/batch-rows.tsx` (Resume only): removed `router.refresh()` where the action already revalidates the current page.
  - "Cancel import" keeps its refresh, because that action does not revalidate the batch page.
- `src/db/index.ts`: opt-in `MIS_QUERY_LOG=1` SQL trace (off by default).
- `tests/modules-enforcement.test.ts`, `tests/onboarding.test.ts`: their hand-written module mocks now also export `resolveActiveOrganisationMemo`. No assertions changed.

Not touched: the 21 files that already held uncommitted work on this branch.

## 4. API calls and queries removed

- Per page view: 10–22 fewer SQL statements and 2–4 fewer RLS transactions (table above).
- Per report page view: one full reporting-engine load fewer (about 350 ms and 3.6 MB locally for 6,000 leads).
- Per dashboard "Customize → Save": `/dashboard` re-renders 3 → 2, and time until the dashboard shows the change **5.3–6.0 s → 2.1–2.9 s**. That is the combined effect of the refresh removal and the engine memo.

## 5. Caching and safety

- **No new shared cache.** Nothing is stored across requests, users or organisations. Entries are keyed by a per-request id the proxy generates, plus that request's cookie, and are dropped after 5–10 s.
- **Writes always read afresh.** Server actions, POST/PUT/DELETE routes and requests without the proxy id behave exactly as before. So a change made by an action (a module switched off, a role changed, a licence change) is never hidden by the memo.
- **Permission checks unchanged.** `requirePage`, `requirePermission`, module/part checks and RLS run as before. Only identical reads within one page view are shared.
- **No financial data caching.** Money, invoice and payment figures are not cached between requests; every page view reads fresh data.
- **Kill switch:** set `MIS_REQUEST_MEMO=off` to return to the previous behaviour (on Vercel, after redeploying).

## 6. Test results

| Check | Result |
|---|---|
| `pnpm typecheck` | PASSED |
| `pnpm lint` | PASSED: 0 errors; 5 warnings, all pre-existing in untouched files |
| `pnpm test` (Vitest, in-memory PGlite) | PASSED: 83 files, 844 tests passed, 21 skipped, 0 failed |
| Production build (`next build`, isolated profile) | PASSED (built 4 times during the work) |
| Playwright `e2e/dashboard.spec.ts` (customise → save → reload → cancel → restore; layouts on desktop, tablet and mobile) | PASSED (2/2) |
| Playwright `e2e/modules.spec.ts` | **FAILED, not caused by this change** (details below the table) |
| Module switch on the production build (switch Business Development off → its 3 pages not found on the next request, API 403 → switch on → page back) | PASSED (7/7, `.data/perf-tools/module-switch-check.mjs`) |
| Scripted browser check (customise → save → dashboard updates, both directions) | PASSED |
| `pnpm test:pg` / PostgreSQL browser suite | **NOT RUN**: it wipes the QA staging database, and no disposable PostgreSQL was confirmed for this session |
| Production / staging measurement | **NOT RUN** by rule (no production or staging access) |

**About the `modules.spec.ts` failures.** I ran it six times (whole spec and Phase 2 alone); each run fails, with the memo on and with it off (`MIS_REQUEST_MEMO=off`):

- **Phase 1** fails at "branding page overflows horizontally at desktop" (49 px), identically with the memo on and off. This change does not touch that page or any CSS; the uncommitted form and CSS work on this branch is the likely source (**unverified**).
- **Phase 2** asserts `getByRole("heading", { name: /404/ })`, but the committed `src/app/(app)/dashboard/not-found.tsx` puts "404" in the paragraph, not the heading. So that assertion cannot pass as written.
- **Timeouts:** separately, the dev server on this machine hit load timeouts at different steps (sign-in once; the BD switch-off message with the memo off). This is the "Playwright times out when the machine is loaded" issue noted in `CLAUDE.md`.

The behaviour Phase 2 is meant to protect was verified directly on the production build instead (row above).

## 7. Remaining bottlenecks (not changed)

1. **Every report page loads the organisation's full history** (all leads, stage events, income and payments) to compute one period.
   - At 6,000 leads that is ~350 ms and ~3.6 MB per page, and it grows linearly with history.
   - `loadEngine` already has an unused `dateRange` option, but using it on the dashboard would change `hasData` ("No data yet" when the period is empty but older data exists). Snapshot figures need every lead, so it is not a drop-in change.
   - Needs a product decision and equivalence tests.
2. **The reporting indexes were never applied** (section 2.2). Fix: move `0047_reporting_query_indexes.sql` to the next free number (`0050`) with a journal entry, review it, and apply it only through the normal release order. Not done here because migrations must be reviewed and must not be applied to shared databases.
3. **About 3 of the 6 remaining transactions on simple pages contain no query.** They wrap settings reads that `unstable_cache` already answers, so they cost `BEGIN`/`set_config`/`COMMIT` round trips for nothing. Fix by reading cached settings before opening a transaction. This needs care because the settings cache relies on a verified context.
4. **Prefetch churn after every save:** 8–11 RSC prefetch requests for the KPI-card links. Options: `prefetch={false}` on those links (slower first click), or switching affected actions to `refresh()`/`updateTag`. Measure before changing.
5. **Duplicate `router.refresh()` remains in files with other people's uncommitted work:**
   - `leads-table.tsx`
   - `admin/users/users-client.tsx`
   - `admin/settings/settings-client.tsx` (its action revalidates the whole dashboard layout, so the shell re-renders twice)
   - `imports/import-wizard.tsx`

   Left alone to avoid mixing with that work; apply the same change after it lands.
6. **Client JavaScript:** 2.45 MB uncompressed on a dashboard visit, across 47 files. The largest chunks are the framework (~444 KB raw) and Recharts (~406 KB raw, already lazy). The always-on Lottie mascot costs 163 KB raw / 45 KB gzipped per full load. Loading it only on idle, or only on a large screen, is a product decision.
7. **Business Development pages** still run their own data blocks in both render passes (27 statements on the BD dashboard). The same `requestMemo` pattern applies if needed.

## 8. Other findings

- `scripts/seed-full-demo.ts` fails on the current schema. Its `exchange_rates` insert sets no `organisation_id` (NOT NULL), and the script predates multi-tenancy throughout. Separately, running it overwrites `.data/demo-credentials.txt`.
- `CLAUDE.md` says the latest migration is 0041; the folder goes up to 0049 and has two files numbered 0047.
- The copied local demo database had users but no business data and `dataMode = demo`.

## 9. Recommendations, in order

1. Review and keep this change. If it causes any surprise in production, set `MIS_REQUEST_MEMO=off` and redeploy.
2. Measure on staging with the existing k6 harness (`docs/performance/`), memo on vs off, to get real Vercel → Supabase numbers.
3. Renumber and journal the reporting-index migration (item 7.2), then apply it through the normal release order.
4. Remove the empty settings transactions (7.3), then the remaining duplicate refreshes once the other branch work lands (7.5).
5. Decide on period-bounded engine loading (7.1). It is the largest remaining server cost, and it grows with every month of data.
6. On this PC: stop unused dev servers (`:3000`, `:3001`, `:3010`, `:3011`) before testing, close extra VS Code windows, and free space on C:.

## Reproducing the measurements

Everything is in the git-ignored `.data/` folder. Run the commands from the repo root.

- `.data/pglite-perf-demo`: the perf database (a copy; the real demo database is untouched).
- `.data/perf-tools/perf-env.mjs`: the isolated launcher (no `.env*` files, no remote services).
- `.data/perf-tools/perf-prepare.ts`: generates the data set (`node .data/perf-tools/perf-env.mjs pnpm exec tsx --conditions=react-server .data/perf-tools/perf-prepare.ts`).
- `.data/perf-tools/perf-explain.ts`: engine timing with and without the reporting indexes.
- `.data/perf-tools/ab.mjs` + `measure.mjs`: the off/on/off/on page A/B. Build first with `node .data/perf-tools/perf-env.mjs pnpm exec next build`, then revert `tsconfig.json`.
- `.data/perf-tools/ab-results-round1.json`, `ab-results.json`: raw results. Round 1 is before the report-context memo; round 2 is final.
- `.data/perf-tools/refresh-check.mjs`, `initial-load.mjs`: browser checks (the server must be running on port 3020).

The build output is in `.next-perf/`. Delete it, together with `.data/pglite-perf-demo` and `.data/uploads-perf-demo`, when no longer needed.
