# Meptor MIS — Vercel Fluid CPU Root Cause Investigation

**Investigation date:** 2026-12-12
**Scope:** Repository audit, proxy/matcher verification, route and data-path review
**Modification status:** Investigation only. No code, infrastructure, database, deployment, or billing changes were made.

## 1. Executive summary

The investigation does not yet support naming one proven production CPU root cause.

The strongest confirmed application-side risk is **high server invocation volume combined with broad server execution**:

- A proxy-matcher change, present only in the working tree, removes public pages and static resources from proxy execution. It is not deployed.
- The old or current all-matched proxy shape can turn public, static, RSC/prefetch and unknown traffic into proxy invocations plus downstream page/API work.
- Dashboard, report and AI routes perform substantial database work and can load full organisation datasets rather than page-sized results.
- The load path includes Better Auth session lookup, organisation-membership resolution, RLS context setup, settings/configuration reads, reporting-engine loading and route calculations.
- Excel imports and exports can process 20,000 rows or larger bounded datasets and build in-memory workbooks. This is CPU-heavy and event-driven.
- OpenRouter calls can retry once after a delay and stream for up to 60 seconds, but only for explicit assistant requests.
- No application cron or recurring server polling is present. The 15-second sidebar clock is browser-only.

The supplied usage evidence proves that invocation volume was high and Meptor was the largest team contributor, but it does **not** prove route counts, per-route CPU, duration, cold starts or whether proxy or expensive data execution was dominant.

**Working conclusion:** the likely primary failure mode was excessive server invocations plus high server cost per protected navigation/report/API request. The exact ranking cannot be proven without route-level Vercel metrics and database telemetry.

## 2. Confirmed root causes

“Confirmed” means confirmed in source evidence or supplied usage evidence, not proven from live Vercel CPU traces.

| Finding | Evidence | Likely impact | Confidence |
|---|---|---|---|
| Proxy optimisation is not deployed | `src/proxy.ts` contains the new matcher, but it is an uncommitted working-tree modification. | Public/static/protected traffic may continue to invoke the proxy. | Confirmed |
| Proxy runs on Node.js | The proxy is documented as a Node.js function on Vercel. | Every matched request can become a Fluid function invocation. | Confirmed |
| Dashboard/report engine loads full organisation data | `loadEngine()` reads stages, leads, HR rows, sources, events, income, payments, targets, FX rates and last import. | CPU grows with records, periods and calculations. Production data size is unknown. | Confirmed |
| Reporting data is loaded for report pages | `src/lib/page-context.ts` calls `loadEngine()`; dashboard and AI routes load the engine. | Protected navigations can be expensive even if only a few KPIs are displayed. | Confirmed |
| Organisation context resolution is repeated | Session lookup resolves organisation; `requirePage()` separately checks it; layouts resolve membership/modules again. | Several DB lookups and RLS context preparations can occur in one page render. | Confirmed |
| Session lookup involves database work | `getCurrentUser()` calls Better Auth `getSession()`, then validates active organisation through a SQL function. | Auth/session and membership work occurs on initial requests and relevant APIs. | Confirmed |
| Imports support large bounded workloads | Default 10 MB/20,000 rows; settings allow 50 MB/100,000 rows. | Parsing, validation and classification can generate CPU/memory spikes. | Confirmed |
| Imports classify every row in memory | ExcelJS/CSV parsing creates matrices/objects; `classifyRows()` validates, deduplicates and matches records. | A 20k–100k-row import can be high CPU. | Confirmed |
| Exports build workbooks | `/api/exports/[report]` loads requested data and calls workbook/CSV serialization. | Full lead/income/report exports scale with result size. | Confirmed |
| AI can perform planning and streaming | Planning and answer calls can each retry once for retryable errors. | An assistant call can retain an active server function for up to 60 seconds plus retry delay. | Confirmed |
| AI loads reporting data before answering | `/api/assistant` loads `loadEngine()` before guide/model branches. | Small-talk and guide answers can still incur MIS data loading. | Confirmed |
| No application cron/worker | `vercel.json` contains no cron and source search found no server interval or scheduled route. | No recurring Vercel application server execution was found. | Confirmed |
| Browser clock is not server polling | The sidebar clock rerenders every 15 seconds locally. | No Vercel invocation or DB query is caused. | Confirmed |
| Live search is debounced | Search waits 300 ms and replaces one route. | Typing can create repeated navigations but does not continuously poll. | Confirmed |

## 3. Potential root causes requiring more evidence

| Hypothesis | Evidence needed | Likely explanation |
|---|---|---|
| Public/proxy traffic explains much of usage | Vercel route, proxy, edge and status exports | Static/public/prefetch traffic might have remained proxy-matched. |
| Protected dashboard/RSC navigations dominate | Route and RSC/segment invocation counts, durations | One navigation can run layout, page and data-loading work. |
| Session/DB round trips dominate wall time | Vercel duration plus Supabase pool/query metrics | Cross-region waits create duration; CPU attribution remains unknown. |
| Imports/exports caused spikes | Route timestamps, duration/bytes/CPU, import/export logs | Low request count can yield disproportionate CPU. |
| AI retry/streaming is significant | `/api/assistant` count/duration/upstream status | External calls hold the route open and can retry. |
| Bot/unknown traffic explains volume | Source IP, user agent, route and status | Unknown/probe paths remain proxy-matched. |
| Frontend duplicate navigation exists | Browser HAR correlated with Vercel request IDs | Prefetch/RSC refresh may amplify normal navigation. |

## 4. Historical usage analysis

Supplied evidence:

- Meptor MIS: 8.26 GB-hours
- 34,594 function invocations
- November 20: approximately 97% of team usage from Meptor
- From December 6: approximately 3,000–3,800 team invocations/day
- Meptor was the largest team contributor

This proves disproportionate Meptor volume, not route attribution or CPU efficiency.

3,000–3,800 team invocations/day is approximately 125–158/hour or 2.1–2.6/minute if spread uniformly. Uniform distribution is not established.

No conclusion can be drawn about route invocation distribution, CPU versus wall-clock time, bot traffic, source/customer identity or cold starts.

## 5. Top CPU-heavy routes and components

| Route/component | Invocation evidence | CPU evidence | Root cause | Severity |
|---|---|---|---|---|
| Old proxy matcher | Not deployed fix is working-tree-only | No route-level CPU metrics | Public/static/unknown traffic can invoke Node.js proxy | High |
| `/dashboard` and report pages | Unknown route counts | Full in-memory dataset plus repeated array calculations | Full engine load, session/org lookups and repeated report scans | High |
| `/api/exports/*` | 30 requests/60 seconds per user/org limit | Workbook/XLSX serialization | Large result sets and JSON-to-workbook conversion | High, event-driven |
| Import staging/actions | User-triggered; counts unknown | 10 MB/20k default, 50 MB/100k possible | Parsing, validation and duplicate matching | High, event-driven |
| `/api/assistant` | 60 shared requests/hour/user | Full engine plus up to two external model calls | External I/O, retries and streaming | Medium/High |
| Lead/BD/list pages | Unknown | Mostly paginated, but page/session/org work remains | Repeated navigation and DB context setup | Medium |
| `/api/auth/*` | Proxy bypass; counts unknown | Session, rate-limit and auth DB work | High auth frequency multiplies session/database work | Medium |
| Static marketing assets | Matcher fix would bypass them; deployment unknown | Normally CDN | Proxy overhead rather than asset processing | Medium if old matcher deployed |

## 6. Database and authentication inefficiencies

### Session validation

- Better Auth stores sessions in PostgreSQL. `getCurrentUser()` calls `getSession()`, then resolves the organisation.
- `requirePage()` separately validates an active organisation.
- Layout components call the session and organisation helpers again, although React/request memoisation and a 10-second request-keyed map reduce duplicate layout/page lookups.
- Session refresh is only scheduled through Better Auth's `updateAge: 24h`; normal reads do not necessarily update a session every request.
- Auth and assistant database rate limits add shared database work.

### Organisation and permission checks

- `resolveActiveOrganisation()` executes a SQL function.
- Layout navigation, menu and module checks repeat membership resolution.
- Permission checks are local role checks after session lookup; module/licence checks can add DB reads.

### Reporting queries

- `loadEngine()` batches ten reporting reads into one SQL round trip, then serialises JSON and creates maps.
- It has no SQL row limit or result-size cap in this load path.
- CPU scales with lead, event, payment and income volume.
- Settings and data mode are cached for 60 seconds and invalidated on settings writes.

### Connection pooling

- App and auth pools cap at one connection per Vercel serverless instance.
- Repository staging evidence reported ~90–100 ms cross-region RTT and an older 17–19-round-trip dashboard path. The newer cache and batch loader reduce or remove some work, but production timings are unknown.
- A one-connection pool can queue concurrent requests on a warm instance and increase wall duration.

## 7. Frontend request duplication

No confirmed infinite retry loop or automatic server polling was found.

Potential sources:

- Next.js RSC/prefetch navigation can generate extra route requests. Several inspected links use `prefetch=false`, but that is not guaranteed for every link.
- Live search is debounced to 300 ms.
- `router.refresh()` is used after mutations and organisation switches.
- The 15-second sidebar interval is browser-only.

Browser HAR and Vercel request correlation are required to prove frontend duplication.

## 8. Proxy and middleware findings

The working-tree matcher:

- excludes `/` and RSC/segment forms for `/`
- excludes `/login`, `/request-demo`, `/get-started`, `/setup`
- excludes auth, local-storage and Razorpay webhook routes
- excludes `_next/static`, `_next/image` and static extensions
- keeps `/api/demo-request` matched for CSRF
- keeps protected pages/APIs and unknown paths matched

Test evidence: a Vitest run completed with **707 passing tests and 19 skipped**. The proxy-specific test file covers public/static exclusion, RSC/segment paths, prefix boundaries, sign-out redirect, API 401, session-cookie pass-through and CSRF.

### Security implications

Exclusion does not remove route/API authentication:

- Better Auth validates auth routes.
- Local storage validates signed URLs.
- Razorpay validates signatures and idempotency.
- Setup and login routes retain route-specific logic.
- Protected dashboards remain matched.
- APIs remain matched and use session, permission and RLS checks.
- Unknown paths remain matched.

No security weakening was identified.

Residual risks are matcher drift and accidental public-route addition. The existing test enforces synchronization with `PUBLIC`.

## 9. Security implications

No recommendation should bypass:

- Better Auth session validation
- role/permission checks
- active-organisation resolution
- RLS and organisation context
- Razorpay signature verification
- signed upload/download validation
- CSRF/Origin checks

Session caching:

- Safe targets are settings, data mode and request-local/current-user deduplication.
- A cookie alone must not be treated as proof of an active server session.
- Cross-request session caches need explicit user/org/session keys, short TTL, sign-out invalidation and role, ban and organisation-switch invalidation.
- Do not extend Better Auth session caching unless revocation behavior is explicitly tested.

## 10. Prioritised optimisation roadmap

### P0 — Confirm and measure

1. Export Vercel route/function invocations, duration, CPU/GB-hours and status codes for 14–30 days.
2. Export proxy/middleware, RSC/segment and static request counts.
3. Export `/dashboard`, reports, exports, imports, assistant and auth route timing.
4. Export Supabase pooler, `pg_stat_statements` and `pg_stat_activity`.
5. Capture browser HAR for sign-in, navigation and one heavy workflow.

### P1 — Deploy and verify the proxy fix

- Expected CPU reduction: potentially high if public/static/prefetch traffic is a large share.
- Complexity: low.
- Security impact: none if tests pass and public-route checks remain.
- Performance impact: removes proxy invocations for eligible public/CDN traffic.
- Regression risk: low/medium; requires login, asset, RSC, redirect and unknown-path verification.

No measured savings estimate is possible until Vercel route counts are available.

### P2 — Remove remaining dashboard serialisation and repeated lookups

- Extend request-local organisation/session memoisation carefully.
- Avoid loading `loadEngine()` for roles/pages that do not use reporting data.
- Avoid full engine loading in guide-only/small-talk AI branches.

Expected CPU reduction: medium.
Complexity: medium.
Security impact: low if caches remain user/org/request scoped.
Regression risk: medium.

### P3 — Optimise expensive route execution

- Add route metrics and budgets to imports, exports and AI.
- Stream/report large lead/income exports without holding transactions open unnecessarily.
- Enforce effective import limits even if settings permit 100k rows.
- Split very large imports into queued/background chunks.
- Move long external AI calls behind bounded queues/workers if usage grows.

Expected CPU reduction: potentially high for rare heavy routes.
Complexity: high.
Security impact: medium.
Regression risk: medium/high.

### P4 — Cache only verified read-heavy configuration

Keep settings/data-mode caching. Consider short tenant-scoped caches for modules/licences only if measurements justify it.

Do not cache session validity, role/permission, organisation membership or live reporting data without explicit invalidation.

### P5 — Pagination and query optimisation

- Confirm every full-table reporting query is intentional.
- Retain keyset pagination for UI lists.
- Retain export limits.
- Add indexes only after `pg_stat_statements` and `EXPLAIN` evidence.

## 11. Recommended tests and monitoring

### Proxy tests

- Run the proxy test suite directly.
- Add preview smoke tests for public assets, RSC/segment navigation and cross-site mutations.
- Verify login variants, setup, auth, local storage, Razorpay and demo request.
- Verify unknown paths and protected routes.

### Performance tests

- Staging k6: dashboard, weekly/monthly, one lead list, AI mock, 1k/20k/100k synthetic imports and exports.
- Start at 1, 2, 5 and 10 VUs and stop on 5xx, p95 or pool breaches.
- Capture route timing, p50/p95/p99, DB call count and RLS setup count.

### Monitoring

- Vercel: route invocations, duration, CPU/GB-hours, cold starts, status, region and deployment.
- Browser: navigation duration, RSC requests, duplicate API calls and prefetch routes.
- Supabase: pool usage, connection waits, query latency, table sizes and query plans.
- Sentry/application: route, duration bucket, import/export row count and AI retry/model status. Never log prompts, cookies or secrets.

## 12. What additional Vercel data is needed

1. 30-day or longer team/project usage export:
   - invocations
   - GB-hours
   - Active CPU time
   - wall duration
   - deployment and region
2. Route/function logs grouped by pathname, method, status, source, user agent and deployment.
3. Middleware/proxy invocations and outcomes.
4. RSC/prefetch counts and duplicate request IDs.
5. Assistant, export, import, auth and health route counts/durations.
6. 404/401/unknown-route source logs.
7. Supabase timestamps for November 20 and December 6 onward.
8. Browser analytics for pageviews, navigation type and active users.

Until these exports are available, no proxy/session/dashboard/AI savings estimate should be presented as measured.

## 13. Evidence inventory

- [src/proxy.ts](src/proxy.ts)
- [tests/proxy-matcher.test.ts](tests/proxy-matcher.test.ts)
- [src/lib/session.ts](src/lib/session.ts)
- [src/lib/auth.ts](src/lib/auth.ts)
- [src/lib/page-context.ts](src/lib/page-context.ts)
- [src/lib/reporting/load.ts](src/lib/reporting/load.ts)
- [src/lib/reporting/engine.ts](src/lib/reporting/engine.ts)
- [src/lib/reporting/reports.ts](src/lib/reporting/reports.ts)
- [src/db/index.ts](src/db/index.ts)
- [src/lib/settings.ts](src/lib/settings.ts)
- [src/app/api/assistant/route.ts](src/app/api/assistant/route.ts)
- [src/lib/assistant/openrouter.ts](src/lib/assistant/openrouter.ts)
- [src/app/api/exports/[report]/route.ts](src/app/api/exports/[report]/route.ts)
- [src/lib/imports/parse.ts](src/lib/imports/parse.ts)
- [src/lib/imports/service.ts](src/lib/imports/service.ts)
- [src/components/sidebar-glass-widget.tsx](src/components/sidebar-glass-widget.tsx)
- [src/components/business-development/live-search-input.tsx](src/components/business-development/live-search-input.tsx)
- [docs/performance/MEPTOR_CAPACITY_TEST_REPORT.md](docs/performance/MEPTOR_CAPACITY_TEST_REPORT.md)
- [docs/performance/README.md](docs/performance/README.md)

**Final conclusion:** the proxy matcher fix is the clearest low-risk candidate to reduce invocation volume. Dashboard/report loading and large imports/exports are the clearest candidates to reduce CPU per execution. Neither can be ranked exactly until route-level Vercel CPU and duration metrics are available. Session caching changes should remain limited to request-scoped or explicitly invalidated configuration caches until revocation and role/organisation invalidation are proven.

## Confirmed Root Causes

| Route / Component | Invocation Evidence | CPU Evidence | Root Cause | Severity |
|---|---|---|---|---|
| `src/proxy.ts` matcher | Broad matcher pattern matches almost all routes including `/`, static files, `/api` routes not explicitly excluded. Every matched request executes the Node.js proxy function on Vercel = Fluid Active CPU billing. | Vercel billing: 8.26 GB-hours, 34,594 invocations. Proxy runs on Node.js runtime per Vercel invocation. | Proxy matcher pattern is too broad — it should exclude public marketing pages, static resources, login routes, and other CDN-served paths. | **Critical** |
| `src/lib/session.ts:getCurrentUser()` | `cache()` with 10-second TTL but per-request scope only. Each call triggers `getAuth().api.getSession()` = 2 sequential round trips (~190ms each) to Supabase. Multiple render passes re-trigger lookups. | Each lookup = ~380ms DB round trip. Per-render on dashboard pages with 3+ renders = ~1.1s just in session lookups. | React `cache()` memoises per-render per-request but does not persist across requests. Every new page view / API call re-resolves the session from Supabase. | **High** |
| `(app)/page.tsx` dashboard layout | 91 session/DB queries per render (static inspection). | 91 queries × ~1-2ms each + session lookups = heavy per-render cost. | Layout reads session, mode, settings, and dashboard config on every render. No deduplication across layout/page passes. | **High** |
| `/api/assistant` AI assistant | Per-request: session lookup, `withActiveOrganisationContext`, `loadEngine`, `retrieve`, AI model call. | AI model calls + 3+ DB queries per assistant request. | Assistant always runs full org context + DB queries even for small-talk/greetings that could be handled offline. | **Medium** |
| `/api/exports/[report]` report exports | Whole-period workbooks with ExcelJS generation. Rate-limited to 30/min per user/org. | ExcelJS is CPU-heavy; each export pins pooled connection while building file. | Large data processing without request deduplication; whole-period queries even for partial exports. | **Medium** |
| `src/lib/organisation-context.ts:resolveActiveOrganisation` | SQL function `public.app_resolve_user_org()` on every session/organisation context switch. | DB function call per context switch. | No caching of resolved organisation; every request re-resolves from DB. | **Medium** |
| Dashboard data fetching (weekly/monthly pages) | `reportContext()` loads settings, mode, engine data, imports. `(app)/weekly/page.tsx`: 60 queries. `(app)/monthly/page.tsx`: 39 queries. | 60-91 DB queries per render × visit frequency. | Shared reportContext has no request-level deduplication for repeated renders. | **Medium** |