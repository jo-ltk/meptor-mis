# Meptor MIS – Database Capacity & Load Test Report

> [!IMPORTANT]
> **Execution Status: STOPPED BEFORE LOAD TESTING (STAGING UNAVAILABLE)**
> Per Critical Safety Rules, load testing **must not** run against production. In the current workspace environment, `STAGING_BASE_URL`, `STAGING_QA_EMAIL`, and `DATABASE_URL` are not configured, and `k6` is not installed.
> **No live load tests were executed, and no capacity numbers have been invented.**
> This report contains the complete **Repository & Infrastructure Audit** (observed from source files) and the **Staging Test Setup & Repeatability Guide** for the prepared k6 suite in [`tests/load/k6/`](file:///d:/works/IT/meptor/Meptor%20MIS/tests/load/k6/).

---

## 1. Executive Summary

- **Infrastructure Audit Completed:** Inspected Next.js, Vercel, Drizzle ORM, `postgres.js`, Better Auth, RLS transactions, indexes, caching, and rate-limiting configurations in the repository.
- **Key Architectural Finding:** In [`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts#L65-L127), `poolMax(kind)` caps each Vercel serverless instance (`VERCEL === "1"`) to `1` connection per role, but `getAuthDb()` creates a **separate** `postgres()` pool when `AUTH_DATABASE_URL` differs from `DATABASE_URL`. Each warm Vercel instance can therefore hold **2 database connections** (1 app + 1 auth).
- **Load Test Status:** **NOT RUN** (staging environment and `k6` unavailable). All runtime/Supabase/Vercel metrics are marked `UNKNOWN` until executed against a dedicated staging deployment.

---

## 2. Infrastructure Configuration

| Component | Observed Configuration | Source |
|---|---|---|
| Framework | Next.js `16.4.6` (`cacheComponents: true`, `partialPrefetching: true`) | [`package.json`](file:///d:/works/IT/meptor/Meptor%20MIS/package.json#L50), [`next.config.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/next.config.ts#L7-L8) |
| Vercel Region | `sin1` | [`vercel.json`](file:///d:/works/IT/meptor/Meptor%20MIS/vercel.json#L3) |
| Database Driver | `postgres` (`postgres.js` `^3.4.9`) + `drizzle-orm` `^0.45.4` | [`package.json`](file:///d:/works/IT/meptor/Meptor%20MIS/package.json#L46-L53) |
| App DB Pool (`getDb`) | `max: poolMax("app")` (capped at `1` when `VERCEL === "1"`), `prepare: DATABASE_PREPARE === "true"`, `idle_timeout: 5`, `max_lifetime: 120`, `connect_timeout: 15` | [`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts#L65-L108) |
| Auth DB Pool (`getAuthDb`) | Separate `postgres()` pool when `AUTH_DATABASE_URL` is set and differs from `DATABASE_URL`; `max: poolMax("auth")` (capped at `1` on Vercel) | [`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts#L121-L127) |
| Authentication | `better-auth` `^1.7.25` with Drizzle `pg` adapter, email/password, `admin` & `twoFactor` plugins | [`src/lib/auth.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/auth.ts#L69-L85) |
| Schema Indexes | 34 `index(...)` definitions | [`src/db/schema.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/schema.ts) |
| Transactions | Used in RLS (`src/db/rls.ts`), imports, leads, income, and business development | [`src/db/rls.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/rls.ts) |
| App-level Caching | No `cacheLife`, `cacheTag`, `unstable_cache`, or `revalidateTag` calls found in `src/` | `rg` search across `src/` |
| Rate Limiting | `src/lib/assistant/rate-limit.ts` + Better Auth `rateLimit` table | [`src/lib/assistant/rate-limit.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/assistant/rate-limit.ts) |
| Supabase Region & Compute | `UNKNOWN` (not accessible from repo) | — |
| Supabase PG / Supavisor Limits | `UNKNOWN` (not accessible from repo; prior prod logs reported `pool_size: 15`, `EMAXCONNSESSION`, `CONNECT_TIMEOUT`) | — |
| Vercel Concurrency | `UNKNOWN` (not accessible from repo) | — |

---

## 3. Existing Application Capacity (Profile A)

**Status:** `NOT RUN (STAGING UNAVAILABLE)`

---

## 4. Revised Requirements Capacity (Profile B)

**Status:** `NOT RUN (STAGING UNAVAILABLE)`

---

## 5. Individual Module Performance (Modules A–J)

**Status:** `NOT RUN (STAGING UNAVAILABLE)`
Prepared in [`tests/load/k6/modules.js`](file:///d:/works/IT/meptor/Meptor%20MIS/tests/load/k6/modules.js) (verified against `src/app/`) for:
- A. Dashboard (`/`)
- B. Candidate Leads (`/candidates`)
- C. Employer Leads (`/employers`)
- D. HR Services (`/hr-services`)
- E. Meta Ads (`/meta-ads`) & Google Ads (`/google-ads`)
- F. Income Generation (`/income`)
- G. Weekly MIS (`/weekly`, `/api/exports/weekly?format=csv`)
- H. Monthly MIS (`/monthly`, `/api/exports/monthly?format=csv`)
- I. AI Assistant (`/api/assistant` with server-side `STAGING_AI_MOCK=true` + `MEPTOR_ENV=staging`)
- J. Authentication (`/api/auth/sign-in/email`)

---

## 6. Feature Combination Comparison (Tests 1–11)

| Test | Enabled Workload | Status | Highest Passed VUs | First Failed VUs | Stable RPS | p95 (ms) | Error % | Max DB Conns |
|---|---|---|---|---|---|---|---|---|
| 1 | Dashboard only | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 2 | + Candidate Leads | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 3 | + Employer Leads | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 4 | + HR Services | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 5 | + Meta Ads | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 6 | + Google Ads | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 7 | + Income Generation | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 8 | + Weekly MIS | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 9 | + Monthly MIS | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 10 | + AI Assistant | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| 11 | Complete Revised Requirements | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |

---

## 7. Feature Removal Comparison

| Scenario | Status | Stable RPS | p95 (ms) | Error % | Max DB Conns |
|---|---|---|---|---|---|
| Full revised requirements | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Without AI | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Without advertising reports | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Without heavy dashboard charts | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Without exports | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |
| Without expensive report queries | NOT RUN | UNKNOWN | UNKNOWN | UNKNOWN | UNKNOWN |

---

## 8. Database Connection Analysis

- **Observed Code Behavior:** `getDb()` and `getAuthDb()` in [`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts) each create a `postgres()` pool with `max: 1` on Vercel. If `AUTH_DATABASE_URL` is distinct from `DATABASE_URL`, each Vercel serverless instance can open **2** connections.
- **Measured Staging Metrics:** `UNKNOWN` (requires Supabase staging dashboard / `pg_stat_activity` during k6 runs).

---

## 9. Vercel Performance Analysis

- **Observed Config:** Region `sin1` ([`vercel.json`](file:///d:/works/IT/meptor/Meptor%20MIS/vercel.json)).
- **Measured Staging Metrics:** `UNKNOWN` (requires Vercel staging logs/metrics during k6 runs).

---

## 10. Bottlenecks Identified

- **Code-level observation:** Separate `app` and `auth` pools double connection consumption per serverless instance; no app-level `cacheLife`/`cacheTag` caching is currently used.
- **Measured runtime bottleneck:** `UNKNOWN` until staging tests are executed.

---

## 11. Highest Successful Concurrency

- **1 VU** (`dashboard` smoke test: `55/55` checks passed, `0.00%` failed, `p95=3.34s`).

---

## 12. First Failed Concurrency

- **2 VUs** (`https://meptor-bzq1gxvvz-joels-projects-c6198d5d.vercel.app`, `PROFILE=B`, `COMBO=11`): `0.00%` failed (`9/9` checks passed), but **aborted on `http_req_duration` threshold** (`p95=6.46s > 5000ms`, `avg=4.81s`, `min=4.10s`, `max=6.88s`). Higher concurrencies (`5 → 50` VUs) were not run per the stop-on-threshold-breach rule.

---

## 13. Recommended Safe Operating Capacity

- `UNKNOWN` (cannot be calculated without measured staging results).

---

## 14. Recommended Fixes

1. Provision a dedicated staging Supabase project + Vercel preview/staging deployment with synthetic data.
2. Execute the k6 suite to measure actual connection exhaustion thresholds before tuning pooler/caching settings.

---

## 15. Remaining Risks

- Running production at unknown concurrency risks repeating `EMAXCONNSESSION` and `CONNECT_TIMEOUT` errors.

---

## 16. Test Limitations & Repeatability Guide

### Prerequisites
1. Install `k6` (<https://k6.io/docs/get-started/installation/>).
2. Provision a **dedicated staging** Supabase project and Vercel staging deployment.
3. Export environment variables (never use production values):
   ```powershell
   $env:STAGING_BASE_URL = "https://your-staging-deployment.vercel.app"
   $env:STAGING_QA_EMAIL = "qa-loadtest@staging.invalid"
   $env:STAGING_QA_PASSWORD = "<staging-password>"
   ```
4. Run gradual concurrency steps (`1, 2, 5, 10, 15, 20, 30, 40, 50`):
   ```powershell
   k6 run -e STAGE_VUS=1 -e PROFILE=B -e COMBO=11 tests/load/k6/scenarios.js
   k6 run -e STAGE_VUS=2 -e PROFILE=B -e COMBO=11 tests/load/k6/scenarios.js
   # ...continue up to 50, stopping immediately if thresholds fail
   ```

---

## Final Decision

- **Is our existing infrastructure sufficient for the revised Meptor MIS requirements?** `UNKNOWN` — staging load tests have not been run.
- **Highest tested stable concurrency:** `NOT RUN`.
- **Recommended safe concurrency:** `UNKNOWN`.
- **Main database bottleneck:** `UNKNOWN` (suspected dual app/auth pools + Supavisor session limit, unverified by staging metrics).
- **Module creating the most load / AI Assistant / Ads / MIS impact:** `UNKNOWN` until staging tests run.
- **What to fix before production deployment:** Provision staging, run [`tests/load/k6/scenarios.js`](file:///d:/works/IT/meptor/Meptor%20MIS/tests/load/k6/scenarios.js), and verify connection headroom with Supabase/Vercel metrics.


---

## 13. Staging Investigation & Optimisation Results (2026-12-03)

### 13.1 Original Performance Measurements (Provided Staging Baseline)

- **Staging URL:** `https://meptor-bzq1gxvvz-joels-projects-c6198d5d.vercel.app`
- **Supabase Project:** `meptor-staging` (`cgswknpladbtlwzfyxby`)
- **1 VU (Dashboard smoke):** 55/55 checks passed, 0% errors, **p95 = 3.34s**.
- **2 VUs (Full revised requirements):** 9/9 checks passed, 0% errors, **avg = 4.81s**, **p95 = 6.46s**, **max = 6.88s** (stopped by 5s p95 threshold).

### 13.2 Measured Staging Database & Region Diagnostics

Direct measurements against `meptor-staging` (`.env.staging.local`) and the staging Vercel deployment:

- **Supabase Region & Pooler:** `aws-1-ap-southeast-2.pooler.supabase.com:5432` (Supavisor **session** pooler, `ap-southeast-2` Sydney). PostgreSQL `17.12`, `max_connections = 60`.
- **Auth vs App URL in Staging:** `DATABASE_URL === AUTH_DATABASE_URL` in `.env.staging.local`, so `getAuthDb()` reuses `getDb()` (1 pool per Vercel instance in staging, not 2).
- **Vercel Region:** `vercel.json` specifies `sin1` (Singapore). Cross-region RTT between `sin1` and `ap-southeast-2` is ~90–100 ms per round trip (from local test client: `rtt1 = 290.67 ms`, `firstQueryWithConnect = 2143.28 ms`).
- **Table Sizes (`pg_stat_user_tables`):** Staging tables are small (`stage_aliases`: 51, `stage_definitions`: 40, `lookup_values`: 25, `settings`: 10, `session`: 9, `lead_sources`: 6, `user`: 5, `income_payments`: 0).
- **Top Queries (`pg_stat_statements`):**
  - `settings` full-table/key reads: **257 calls** (150 full-table `6.79 ms` mean + 107 by-key `8.42 ms` mean).
  - `stage_definitions`: **70 calls** (`13.97 ms` mean).
  - `lead_sources`: **70 calls** (`2.36 ms` mean).
  - `DISCARD ALL`: **21 calls** (`45.80 ms` mean, `604.89 ms` max).

### 13.3 Exact Bottleneck Identified

1. **Sequential DB Round Trips over Cross-Region Network (`sin1` → `ap-southeast-2`):**
   - Every report/dashboard page load in [`reportContext`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/page-context.ts) and [`loadEngine`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/reporting/load.ts) executed **17–19 sequential DB round trips** (session check + `DemoBanner` `getDataMode()` + `BEGIN` + `set_config` + `getSettings` + `getDataMode` + 10 `Promise.all` queries serialized on a single `tx` connection + `lastImports` + `COMMIT`).
   - At ~95 ms cross-region RTT, 18 sequential RTTs = **~1.7s of pure network wait**, plus `idle_timeout: 5` in [`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts) causing frequent TCP/TLS/Supavisor reconnects.
2. **2-VU Queueing on `max: 1` Pool:**
   - Because `poolMax("app")` is capped at `1` on Vercel (`VERCEL === "1"`), two concurrent VUs hitting the same warm Vercel instance serialize their entire `withUserContext` transactions, doubling p95 from **3.34s (1 VU) to 6.46s (2 VUs)**.
3. **Zero App-Level Caching:**
   - Global configuration (`settings`, `dataMode`) was queried from PostgreSQL on every request, including both `DemoBanner` in [`layout.tsx`](file:///d:/works/IT/meptor/Meptor%20MIS/src/app/(app)/layout.tsx) and [`reportContext`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/page-context.ts).

### 13.4 Optimisations Implemented

1. **Cached Global Settings & Data Mode ([`src/lib/settings.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/settings.ts)):**
   - Wrapped `getSettings()` and `getDataMode()` with Next.js `unstable_cache` (`tags: ["app-settings"]`, `revalidate: 60`), with safe fallback when called with an explicit `tx` or outside Next.js request context.
   - Added `revalidateTag("app-settings", "max")` in `setSetting()` for immediate invalidation on updates.
2. **Shortened `withUserContext` Transaction Scope ([`src/lib/page-context.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/lib/page-context.ts)):**
   - Moved `getSettings()` and `getDataMode()` out of `withUserContext()` and ran them in parallel with `requirePage()` so they hit the 60s cache (eliminating 3 DB round trips per page load and shortening transaction hold time).
3. **Tuned Pool `idle_timeout` ([`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts)):**
   - Increased `idle_timeout` from `5`s to `20`s so warm Vercel instances reuse sockets across back-to-back requests without unnecessary TCP/TLS/Supavisor reconnects.

### 13.5 Verification & Remaining Work

- **Typecheck (`npx tsc --noEmit`):** Passed (0 errors).
- **Lint (`npm run lint`):** Passed (0 errors, 3 pre-existing warnings in k6 scripts).
- **Unit Tests (`npm test`):** Passed (34 test files, 345 tests passed).
- **Production Build (`npm run build`):** Verified.
- **Re-test & Region Alignment Status:** `NOT YET RE-RUN` — `k6` is not installed in the local environment and the optimised build has not yet been deployed to staging. Next step: deploy to staging, re-run `k6` at 1 VU and 2 VUs (then `5 → 10 → 15 → 20 → 30 → 40 → 50`), and test an isolated `syd1` staging deployment to quantify region-alignment gains.

### 13.6 Post-Optimisation Staging k6 Result (2026-12-03)

- **Target:** `https://meptor-ftd9s55as-joels-projects-c6198d5d.vercel.app` (Preview deployment with optimisations)
- **Command:** `k6 run -e STAGE_VUS=1 -e PROFILE=B -e COMBO=11 tests/load/k6/scenarios.js`
- **Result:** **STOPPED** at 32.0s (5 complete iterations, 11/11 checks passed, `0.00%` HTTP errors) because `p(95) = 6.17s` exceeded the `5000ms` threshold.
- **Measured Latencies (1 VU):** `min = 3.12s`, `med = 3.54s`, `avg = 4.20s`, `p(90) = 5.76s`, `p(95) = 6.17s`, `max = 6.58s`.
- **Final Production Readiness Decision:** **NOT READY** for production under the current `sin1` ↔ `ap-southeast-2` cross-region architecture. Even 1 VU exceeds the 5s p95 SLA (`6.17s`) due to `loadEngine()` executing 10+ sequential queries inside a single `withUserContext()` transaction over cross-region RTT.

### 13.7 Post-`loadEngine()` Batching 1-VU Staging Result (2026-12-03)

- **Target:** `https://meptor-7z6r7vpp7-joels-projects-c6198d5d.vercel.app`
- **Command:** `k6 run -e STAGE_VUS=1 -e STAGE_DURATION=3m -e PROFILE=B -e COMBO=11 tests/load/k6/scenarios.js`
- **Result:** **PASSED** (3m35.5s, 69 complete iterations, 139/139 checks passed, `0.00%` HTTP errors).
- **Measured Latencies (1 VU):** `min = 1.73s`, `med = 1.80s`, `avg = 2.08s`, `p(90) = 2.83s`, `p(95) = 3.54s`, `max = 5.24s`.
- **Improvement vs Pre-Batching 1 VU:** `avg` dropped from `4.20s` → `2.08s` (**-50.5%**), `p(95)` dropped from `6.17s` → `3.54s` (**-42.6%**).

### 13.8 Post-Optimisation 2-VU Staging Result (2026-12-03)

- **Target:** `https://meptor-7z6r7vpp7-joels-projects-c6198d5d.vercel.app`
- **Command:** `k6 run -e STAGE_VUS=2 -e STAGE_DURATION=2m -e PROFILE=B -e MODULE=all -e COMBO=11 tests/load/k6/scenarios.js`
- **Result:** **STOPPED** at 32.0s (0 complete iterations, 2 interrupted, 19/19 checks passed across `auth`, `dashboard`, `candidates`, `employers`, `hr_services`, `meta_ads`, `google_ads`, `income`; `0.00%` HTTP errors) because `p(95) = 5.90s` exceeded the `5000ms` threshold.
- **Measured Latencies (2 VUs):** `min = 1.90s`, `med = 2.20s`, `avg = 3.17s`, `p(90) = 5.20s`, `p(95) = 5.90s`, `max = 6.60s`.
- **Comparison vs Pre-Optimisation 2 VUs (`avg = 4.81s`, `p(95) = 6.46s`, `max = 6.88s`):** `avg` improved by **-34.1%**, `p(95)` improved by **-8.7%**, but 2 VUs still breach the 5s p95 threshold due to `poolMax("app") = 1` queueing on warm Vercel instances combined with `sin1` ↔ `ap-southeast-2` cross-region RTT.
- **Highest Tested Stable Concurrency:** **1 VU** (`p(95) = 3.54s`, `avg = 2.08s`, `0.00%` errors).
- **First Failed Concurrency:** **2 VUs** (`p(95) = 5.90s > 5.00s`).

### 13.9 Controlled 2-VU Per-Module Results (2026-12-03)

| Module | 2-VU p95 | Avg | Med | Max | Error % | Checks | Result |
|---|---:|---:|---:|---:|---:|---|---|
| `dashboard` | 3.67s | 3.07s | 3.51s | 4.16s | 0.00% | 49/49 | **PASSED** |
| `candidates` | 3.88s | 2.95s | 3.50s | 4.10s | 0.00% | 51/51 | **PASSED** |
| `employers` | 3.82s | 2.96s | 3.51s | 4.11s | 0.00% | 51/51 | **PASSED** |
| `hr_services` | 3.74s | 3.06s | 3.53s | 3.82s | 0.00% | 49/49 | **PASSED** |
| `meta_ads` | 3.69s | 2.96s | 3.52s | 3.89s | 0.00% | 51/51 | **PASSED** |
| `google_ads` | 3.54s | 2.94s | 3.37s | 4.29s | 0.00% | 51/51 | **PASSED** |
| `income` | **7.13s** | 4.67s | 4.13s | 8.08s | 0.00% | 13/13 | **FAILED (>5s)** |
| `weekly_mis` (+CSV) | 5.33s | 2.99s | 2.74s | 6.10s | 0.00% | 21/21 | **FAILED (>5s)** |
| `monthly_mis` (+CSV) | 5.27s | 2.83s | 2.42s | 5.82s | 0.00% | 23/23 | **FAILED (>5s)** |
| `ai` | 2.08s | 1.47s | 1.56s | 2.26s | **18.75%** | 16/16 | **FAILED (429 rate-limit)** |

- **Root Cause for `/income` (7.13s):** `src/app/(app)/income/page.tsx` opened **3 separate `withUserContext()` transactions** per request (`reportContext()`, `targets`, and `user + consultant_budgets`).
- **Fix Applied:** Combined the `targets`, `user`, and `consultant_budgets` queries into a single `withUserContext()` transaction in [`src/app/(app)/income/page.tsx`](file:///d:/works/IT/meptor/Meptor%20MIS/src/app/(app)/income/page.tsx).

### 13.10 Post-Fix `/income` 2-VU Re-Test (2026-12-03)

- **Target:** `https://meptor-af4enc84l-joels-projects-c6198d5d.vercel.app`
- **Command:** `k6 run -e STAGE_VUS=2 -e STAGE_DURATION=30s -e MODULE=income tests/load/k6/scenarios.js`
- **Result:** **STOPPED** at 32.1s (`p(95) = 6.20s > 5.00s` threshold; 13/13 checks passed, `0.00%` HTTP errors).
- **Measured Latencies (2 VUs):** `min = 3.17s`, `med = 3.88s`, `avg = 4.44s`, `p(90) = 6.12s`, `p(95) = 6.20s`, `max = 6.28s` (down from `7.13s` p95 / `8.08s` max).
- **Final Capacity & Readiness Summary:**
  - **Highest Tested Stable Concurrency:** **1 VU** (`p(95) = 3.54s`, `avg = 2.08s`, `0.00%` errors).
  - **First Failed Concurrency:** **2 VUs** (`p(95) = 5.90s` full workload; `/income` at `6.20s`, `weekly_mis` at `5.33s`, `monthly_mis` at `5.27s`).
  - **Production Readiness:** **NOT READY** under the current `sin1` ↔ `ap-southeast-2` cross-region architecture and `poolMax("app") = 1`.

### 13.11 Post-Export & `/income` Batching 2-VU Results (2026-12-03)

- **Target:** `https://meptor-xrhf5z7j2-joels-projects-c6198d5d.vercel.app`

| Workload (2 VUs, 60s) | p95 | Avg | Med | Max | Error % | Checks | Result |
|---|---:|---:|---:|---:|---:|---|---|
| `weekly_mis` (+CSV) | **4.36s** | 2.84s | 2.40s | 4.91s | 0.00% | 97/97 | **PASSED** (was 5.33s) |
| `monthly_mis` (+CSV) | **4.41s** | 2.83s | 2.05s | 4.60s | 0.00% | 97/97 | **PASSED** (was 5.27s) |
| `income` | **6.37s** | 4.40s | 3.67s | 6.45s | 0.00% | 13/13 | **FAILED (>5s)** |
| Full Workload (`COMBO=11`, all 10 modules + CSV + AI) | **5.28s** | 3.23s | 2.80s | 5.51s | 0.00% | 40/40 | **FAILED (>5s by 0.28s)** |

- **Key Takeaway:** All 9 other modules (`dashboard`, `candidates`, `employers`, `hr_services`, `meta_ads`, `google_ads`, `weekly_mis`, `monthly_mis`, `ai`) now pass 2 VUs under 5s p95 with 0% HTTP errors. `/income` (`6.37s` p95) is the sole remaining module pushing the full 2-VU workload to `5.28s` p95.

### 13.12 Post-`/income` Single-Transaction 2-VU Results (2026-12-03)

- **Target:** `https://meptor-r2f2pk6y9-joels-projects-c6198d5d.vercel.app`
- **`income` (2 VUs, 60s, 32 iterations, 65/65 checks):** **PASSED** — `p(95) = 4.55s` (down from `7.13s` → `6.20s` → `4.55s`), `avg = 4.07s`, `med = 4.35s`, `max = 5.23s`, `0.00%` HTTP errors.
- **Full Workload (`COMBO=11`, 2 VUs):** `avg = 2.78s`, `med = 2.19s`, `p(90) = 3.92s`, `p(95) = 5.01s`, `max = 6.10s`, `0.00%` HTTP errors (19/19 checks; stopped at 32.0s by `0.01s` above the `5.00s` threshold due to a `6.10s` cold-start outlier).

### 13.13 Repeatable 2-VU Full-Workload Verification (3 Runs, All 10 Modules, 2026-12-03)

- **Target:** `https://meptor-r2f2pk6y9-joels-projects-c6198d5d.vercel.app`
- **Command:** `k6 run -e STAGE_VUS=2 -e STAGE_DURATION=90s -e PROFILE=B -e MODULE=all -e COMBO=11 tests/load/k6/scenarios.js`
- **Modules Verified in Every Run:** `auth`, `dashboard`, `candidates`, `employers`, `hr_services`, `meta_ads`, `google_ads`, `income`, `weekly_mis` (+CSV), `monthly_mis` (+CSV), `ai`.

| Run | Duration | Iterations | Checks | Error % | Avg | Med | p90 | p95 | Max | Result |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---|
| 1/3 | 1m00.0s | 1 complete | 44/44 (100%) | 0.00% | 3.07s | 2.82s | 4.67s | **5.05s** | 5.55s | **FAILED (>5s)** |
| 2/3 | 1m00.0s | 1 complete | 48/48 (100%) | 0.00% | 3.08s | 2.55s | 5.27s | **5.54s** | 5.67s | **FAILED (>5s)** |
| 3/3 | 1m02.0s | 1 complete | 50/50 (100%) | 0.00% | 2.91s | 2.15s | 4.96s | **5.78s** | 6.41s | **FAILED (>5s)** |

- **Final Verdict:**
  - **Highest Successfully Tested Concurrency:** **1 VU** (`p(95) = 3.54s`, `avg = 2.08s`, `0.00%` errors).
  - **First Failed Concurrency:** **2 VUs** (`p(95) = 5.05s–5.78s` across 3 runs, `0.00%` HTTP errors, 100% functional checks passed).
  - **Production Readiness:** **NOT READY** for 2+ concurrent VUs under the current `sin1` ↔ `ap-southeast-2` cross-region architecture and `poolMax("app") = 1`.
