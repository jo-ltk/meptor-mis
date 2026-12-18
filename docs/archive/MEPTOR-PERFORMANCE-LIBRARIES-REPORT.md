# Meptor MIS – Performance libraries review (TanStack Query, Next/React caching, React Scan)

Date: 2026-12-15 · Branch: `feat/standard-form-inputs` (uncommitted) · Companion to `MEPTOR-PERFORMANCE-OPTIMISATION-REPORT.md`

All numbers below were measured locally in production mode (`next build` + `next start`) on the isolated perf copy of the demo database (6,000 leads, 30,010 stage events). They come from a Playwright audit (`.data/perf-tools/client-audit.mjs`) that counts browser requests, server SQL statements (`MIS_QUERY_LOG=1`) and React commits/renders (a React DevTools hook injected before page load; the same mechanism React Scan uses, so no package was needed). The machine was under heavy load from other processes throughout, so timings are noisy; request, SQL and render counts are exact.

## 0. Fixes implemented (second round, same day)

All five problems found below are now fixed in code. Measurements were taken on the same machine, production builds, perf database copy:
- **Before** = build `.next-perf-tq`, i.e. everything up to the TanStack round.
- **After** = build `.next-perf-fix`.
- Client scenarios were run twice each; page timings are the median of 5 runs; search timings are the median of 6 different searches, run twice.

| # | Problem | Fix | Files |
|---|---|---|---|
| 1 | Every keystroke re-rendered the whole form | Field values moved from React state into a small store. Each field subscribes only to its own error message, so cross-field rules (a date "can't be before the enquiry date") still update live. `useFormValue` / `useFormValues` subscribe to what they read. | `src/components/form/form-kit.tsx` |
| 2 | Each candidate search reloaded the full reporting history | History cache (below): a search now reuses the stored history after one fingerprint query | `src/lib/reporting/load.ts`, `src/lib/page-context.ts` |
| 3 | Reopening a lead fetched it again | Lead detail via `useQuery(["lead-detail", id])`, fresh for 30 s, dropped on save/archive, marked stale whenever the table gets new server data; columns and table memoised so the dialog no longer re-renders every row | `src/app/(app)/dashboard/leads-table.tsx` |
| 4 | Billing tab: request waterfall, and the same data fetched again on the billing page | Subscription, plans and history load in parallel through TanStack, with cache keys shared with Administration → Billing. Organisation billing is fresh for 30 s, the plan catalogue for 5 min. A page change keeps the current page until the next one has loaded (as before). | `admin/organisation/organisation-client.tsx`, `admin/billing/page.tsx`, `src/lib/query/api.ts` |
| 5 | Every report page re-read the full history (~3.6 MB, ~350 ms) | **Validated history cache** (details below) | `src/lib/reporting/load.ts`, `src/lib/page-context.ts`, `dashboard/income/page.tsx` |

**History cache: why it can't serve stale or foreign data**
- **Validated on every request.** Each request runs one fingerprint query inside its own RLS transaction: per reporting table, the row count and the sum of the row versions (`xmin`). Any insert, update, delete or archive changes it, and the next read is fresh. The fingerprint is taken *before* the data, so a concurrent write can only make the stored copy newer than its fingerprint, never older.
- **Scoped per caller.** The key includes the user, organisation, organisation role, platform role and load variant (lead types, money, platform, demo/live). SELECT access on these tables depends on role (`app_any_role` / `app_reads_all`), which is why both roles are in the key. The permission check (`requirePage`) still runs on every request.
- **Fresh objects every time.** Stored raw rows are never handed out: each request builds new lead/event/income objects and a new engine with its own date and settings.
- **Bounded.** At most 8 entries, 5-minute expiry.
- **Off switch:** `MIS_ENGINE_CACHE=off`.
- **Not used by** exports or the assistant, which always read afresh.

| Measurement | Before | After |
|---|---|---|
| Typing 12 characters in a lead form: component renders | 2,998 | **94** |
| Lead opened twice: server actions / SQL statements | 2 / 29 | **1 / 14** |
| Lead opened twice: component renders (dialog re-rendering the table) | 4,052 | **664** |
| Candidate search: full-history loads per search | 1 | **0** |
| Candidate search: server time (median of 6 searches, 2 runs) | 372 / 271 ms | **221 / 194 ms** |
| Sidebar walk over 4 report pages: full-history loads | 4 | **0–1** (63 cache hits, 3 misses in the run) |
| `/dashboard/candidates` total time (median of 5) | 337 ms | **232 ms** |
| `/dashboard/employers` | 290 ms | **227 ms** |
| `/dashboard/weekly` | 577 ms | **411 ms** |
| `/dashboard/monthly` | 613 ms | **510 ms** |
| `/dashboard/income` | 419 ms | **242 ms** |
| `/dashboard` | 597 ms | 556 ms (noise range) |
| BD, invoices, reports (no history load) | 111 / 101 / 78 ms | 141 / 111 / 85 ms (unchanged code; noise on a loaded machine) |
| Billing page → Organisation → billing tab: billing API requests | 3 | **1** (plans only; the billing page does not load plans) |
| Organisation billing tab, first open | subscription + plans, *then* history | all three in parallel |

SQL statements per report page are unchanged (one fingerprint query replaces the history query when the cache hits). Full page reloads (`document` requests) still fetch billing data once per load, as expected: the browser cache lives for one page load.

**Functional checks** (`.data/perf-tools/verify-fixes.mjs`, all PASS):
- A lead edited in the dialog appears in the table straight after saving (history re-read).
- Reopening it shows the saved name (cached detail dropped).
- Reopening again within 30 s makes no request.
- The name was restored afterwards.
- An empty form submit shows "Name is required.".
- The cross-field date message appears, then clears when only the enquiry date changes.
- The organisation billing tab and the billing page render.
- No uncaught page errors.
- Side effect: the test lead had no source, and the edit form requires one, so the script chose the first source. That lead (in the local perf copy only) now has a source.

**Tests:**
- `tests/engine-data-cache.test.ts` (new, 5 tests):
  - a hit runs only the fingerprint query and returns identical figures;
  - six kinds of writes each force a re-read that matches a fresh load;
  - no sharing across user, organisation or either role;
  - load variants are kept apart;
  - the off switch and no-scope paths work.
- `tests/organisation-client.test.ts`: now wraps the component in the query provider, as the dashboard layout does. It still asserts no requests.
- Full Vitest: 85 files passed, 1 skipped; 854 tests passed, 21 skipped, 0 failed. This includes the reporting golden-equivalence test.
- `pnpm typecheck` and ESLint on all changed files: PASS.
- Production build: PASS. The build log has one `[api] unhandled error … headers() rejects when the prerender is complete` line during static generation. It comes from the shared error logger in `src/lib/api.ts`; I did not confirm whether it predates this work.
- Not run: `pnpm test:pg` and Playwright e2e.

**Files with others' uncommitted changes that I edited:** `form-kit.tsx`, `leads-table.tsx`, `organisation-client.tsx`. Their changes are kept: `useFormValue`, the `SubmitButton` `variant`, the positions-required validator, and the invitation-link UI. Review these three diffs together with that work before committing.

## 1. Summary

| Library | Verdict | Why |
|---|---|---|
| **TanStack Query** | **Installed and wired up (on request) for every browser-side API read; no measurable speed gain** | The app gets almost all of its data from React Server Components. Only 8 screens fetch from the browser, mostly admin pages, and none of them sent duplicate requests. |
| **Next.js / React server caching** | **Already in place; keep it** | Per-request dedup of session, organisation, module, licence and report data is done by `requestMemo` (previous round: dashboard 42 → 20 SQL statements, 2 → 1 engine loads). |
| **React Scan** | **Use as a dev tool only, never as an app dependency** | Re-render hot spots are real (see 3.5), but `CLAUDE.md` forbids dev tooling as app dependencies. Run it with `npx react-scan@latest http://localhost:3000` or the browser extension. |
| SWR / Redux / Zustand / Redis | **Not recommended** | No problem in the measurements that they would solve. |

## 2. What was changed (TanStack Query)

On the instruction "use TanStack for the backend stuff", TanStack Query v5.108.7 now handles every **browser-side** API read. Server-rendered pages were deliberately **not** moved to the browser. Doing that would add a client request per page, ship more JavaScript and move organisation-scoped reads that currently run under RLS on the server into client code. That would be slower, not faster.

| File | Change |
|---|---|
| `package.json`, `pnpm-lock.yaml` | `@tanstack/react-query` added (no devtools package) |
| `src/lib/query/api.ts` (new) | `apiGet` (throws `ApiError` with HTTP status), `apiKey`, `apiQuery`, `apiPagedQuery` (keyset cursors as in `src/lib/pagination.ts`), `isDenied`, `makeQueryClient` |
| `src/lib/query/provider.tsx` (new) | One `QueryClient` per mounted dashboard layout; `clear()` on unmount |
| `src/app/(app)/dashboard/layout.tsx` | Wrapped in `<QueryProvider>` |
| `src/components/notifications/notification-bell.tsx` | Hand-written poller → `useQuery` with a 60 s `refetchInterval`, no polling while the tab is hidden, stops after 401/403 |
| `admin/billing/page.tsx` | Subscription + history as two shared queries |
| `admin/integrations/page.tsx` | List query + `useMutation` for save/remove, then `invalidateQueries` (server re-read, never a local patch) |
| `admin/platform/page.tsx` | `useInfiniteQuery` for organisation pages; suspend/activate updates the row through `setQueryData` from the server's answer |
| `admin/platform/billing/{page,plans,invoices,subscriptions}` | `useQuery` / `useInfiniteQuery`; search debounce kept (300 ms), `keepPreviousData` while filters change |
| `tests/query-api.test.ts` (new) | 5 tests: error mapping, key shape, cursor paging, defaults, in-flight dedup |

**Safety settings** (`makeQueryClient`):
- `staleTime: 0`: cached data is shown at once but always re-checked, so money, billing and permission answers are never served stale without a refetch.
- `retry: false`, as before.
- `refetchOnWindowFocus: true`. **This is new behaviour:** admin screens now re-check when the tab regains focus.

**Tenant isolation:**
- Query keys carry no tenant id, because every `/api` route resolves the organisation from the session on the server.
- The cache cannot outlive a user or organisation: switching organisation does `window.location.reload()`, signing out leaves the dashboard layout, and the provider clears the cache on unmount.
- Nothing is persisted to `localStorage`.

**Not converted, because those files hold others' uncommitted work** (per the instruction not to touch them):
- `admin/organisation/organisation-client.tsx`: billing tab, which uses raw `fetch` and a request waterfall.
- `leads-table.tsx`: lead detail via `getLeadDetail`.

These are the two places where TanStack Query could actually save requests. Do them once that work is committed (step 2 in section 5).

**Not converted because they don't read data:**
- The assistant widget (POST on submit).
- Auth/demo forms (one-off POSTs).
- `requests-admin.tsx` (server-fed).
- The organisation switcher (POST, then reload).

## 3. Findings (the six things you asked about)

### 3.1 Duplicate API calls

| Scenario (prod build) | Requests | Duplicates within one screen |
|---|---|---|
| Dashboard idle 65 s | 1 × `/api/notifications` | none (1 poll/min, as designed) |
| Sidebar walk: candidates → weekly → income → dashboard → candidates | 4 RSC + 4 prefetch | none |
| Candidate search, 9 characters typed | 1 RSC | none (the 300 ms debounce works) |
| Organisation page → billing tab → billing page | 7 API | subscription + history are fetched by **both** screens, each on its own full page load |

There were no duplicates within one screen anywhere. The only repeat is the same billing data fetched by two different screens.

### 3.2 Repeated database queries

| Scenario | SQL statements | RLS transactions | Report-engine loads |
|---|---|---|---|
| Sidebar walk (4 report pages) | 108 | 17 | 4 (1 per report page) |
| Candidate search | 9 | 2 | **1 per search** |
| Lead detail opened twice | 29 | 2 | 0 |

- **Server finding, not fixable by a client library:** a candidate search re-renders the whole page, so it reloads the full reporting engine (~350 ms, ~3.6 MB) only to change the list. The KPI cards don't depend on `q`. Splitting the list into its own Suspense boundary or route segment, so a search doesn't re-run the KPI engine, would save more than any client cache. This needs a design change to `candidates/page.tsx`.
- The 3 small RLS transactions per page for cached settings remain (see the previous report).

### 3.3 Several components fetching identical data
- **Billing subscription + history:** fetched by `organisation-client.tsx` (billing tab) and `admin/billing/page.tsx`. Both screens can now share one cache entry (`apiKey("/organisations/current/billing/subscription")`) once `organisation-client.tsx` is converted.
- **Server side:** session, organisation, modules, licence and onboarding are read by layout, navbar, sidebar and page. This is already deduplicated per request by `requestMemo`.

### 3.4 Unnecessary refetching
- **Lead detail:** opening the same lead twice runs the `getLeadDetail` server action twice (2 POSTs, 29 SQL statements). A `useQuery(["lead", id])` with a short `staleTime`, invalidated after `updateRecruitmentLead`/`archiveLead`, would make the reopen instant. The lead's `version` token keeps stale edits safe, because the server rejects them. Blocked: `leads-table.tsx` has others' uncommitted changes.
- **Customise dialog / ad-spend / import resume:** the redundant `router.refresh()` calls were removed in the previous round. Others remain in files with uncommitted work (listed in the previous report).

### 3.5 Excessive component rendering (production counts; names from a dev server)

| Scenario | React commits | Component renders | Top components (dev names) |
|---|---|---|---|
| Typing 12 characters in the new-lead **Name** field | 14 (prod) / 31 (dev) | 2,998 (≈250 per keystroke) | `Field`, `InField`, `FieldShell`, `FieldLabel` ≈300 each; `Select`, `Calendar`, `TextField` ≈90–100 |
| Sidebar walk | 275 | ~25,000 | `TableCell`, Recharts `BarRectangle`/`Shape` (≈470–520 each) |
| Lead detail open ×2 | 25 | 4,052 | `TableCell` 1,047, `cell` 980, `Button` 452 |
| Dashboard idle 65 s | 7 | 18 | sidebar clock + bell; negligible |

- **The biggest client-side waste: every keystroke re-renders the whole lead form** (every field shell, label, select and calendar). The cause is in the shared form kit (`src/components/form/form-kit.tsx` / `live-validation.tsx`). Both files have others' uncommitted changes, so this was not touched. Fix: subscribe each field to its own state (`useController` / `useFormState({ name })`) instead of a form-wide watch.
- Opening a dialog re-renders every table row (`TableCell` ×1,047). Memoising the column definitions and rows in `leads-table.tsx` would stop this. Blocked for the same reason.
- React Scan is the right tool to confirm both fixes visually, run from `npx` and not installed.

### 3.6 Incorrect cache invalidation
- None found that causes stale data.
- Server actions call `revalidatePath`, which already returns fresh UI; extra `router.refresh()` calls are redundant but harmless (see 3.4).
- `cancelImport` revalidates only the history page, so its button correctly keeps `router.refresh()`.
- In the TanStack code, integrations invalidate the list after every save/remove, and platform status changes write the server's answer into the cache.

## 4. Before / after (TanStack Query, prod build, 2 runs each)

| Scenario | Before | After |
|---|---|---|
| Dashboard idle 65 s | 1 request, 7 commits, 18 renders | 1 request, 7 commits, 18 renders |
| Org page → billing tab → billing page | 7 API, 103 SQL | 7 API, 103 SQL |
| Billing revisit via client navigation (back): time until content is on screen | 143 / 139 ms | 156 / 184 ms |
| Billing revisit: API requests | 4 | 4 |
| Client JS (`static/chunks`) | 5,224 KB | 5,260 KB (+36 KB raw, ~11 KB gzip on every dashboard page) |

**Conclusion: no measurable improvement.**
- Request counts are identical by design (`staleTime: 0` keeps financial data fresh).
- The revisit time is dominated by Next's route transition, not the data fetch; the difference is within the noise of a machine at 100% CPU.
- The cost is ~11 KB gzip of JavaScript on every page.
- What the change does give: cancellation, error and loading state through one library instead of 8 hand-written copies; shared cache keys for later work; and a straightforward path to the lead-detail and billing-tab savings above.

## 5. Recommended order from here

> Steps 2–4 below were implemented in the second round (see section 0). What remains: review the edits to the three shared files listed in section 0, apply the reviewed `0047` index migration, and consider the dashboard's `dateRange` option.

1. **Keep** the current TanStack setup, or revert it. It is a single, self-contained change: `src/lib/query/`, the 9 files above and `package.json`. If 11 KB gzip on every page for no measured speed-up is not acceptable, revert it. Neither choice blocks the next steps.
2. **Once the form/table work is committed:**
   - convert lead detail (`leads-table.tsx`) to `useQuery(["lead", id])`, with invalidation in `updateRecruitmentLead`/`archiveLead`;
   - convert the organisation billing tab (`organisation-client.tsx`) to the same keys as `admin/billing`.
   These are the only measured repeat fetches.
3. **Biggest client win:** isolate field re-renders in `form-kit.tsx`/`live-validation.tsx` (≈250 renders per keystroke today); memoise the `leads-table` columns. Verify with React Scan via `npx`.
4. **Biggest server win:** stop the candidate/employer search from reloading the full reporting engine (separate Suspense boundary for the list), and apply the unapplied `0047` index migration after review.
5. Don't add SWR, Redux, Zustand or Redis.

## 6. Verification
- `pnpm typecheck`: PASS.
- ESLint on all changed files: PASS.
- Full Vitest: 84 files passed, 1 skipped; 849 tests passed, 21 skipped, 0 failed (run before the final `retry: false` change; `tests/query-api.test.ts` re-run after it: 5/5).
- Production build (`.next-perf-tq`): PASS.
- Browser smoke test (`.data/perf-tools/tq-smoke.mjs`):
  - Organisation billing and integrations pages load.
  - Platform organisations and plans load.
  - The platform invoice search sends one request after the pause.
  - For non-platform users, each platform page made exactly one request (403, not retried) and stopped loading; the "Access denied" text itself was not checked.
- **BLOCKED:** the success paths of platform billing overview, invoices and subscriptions. In the perf database, the SQL functions refuse with "Platform administrator identity is required"; that is a server-side check, and the pages show the server's error correctly.
- The measured build still had the retry-once default; `retry: false` is covered by the unit test only.
- Not run: `pnpm test:pg` and Playwright e2e.
- Nothing committed or pushed. No shared or production database was touched.
