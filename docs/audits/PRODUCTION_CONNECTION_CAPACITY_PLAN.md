# Production Database Connection Capacity Plan

**Date:** 2026-12-02  
**Decision:** The current Postgres.js + Supabase shared Session Pooler architecture can be bounded in principle, but it is **not verified safe for production capacity**. The repo confirms a maximum of one app socket and one auth socket per Vercel runtime process. The actual Supavisor per-pool size, Vercel concurrency configuration, current active clients, and resulting safe instance ceiling are unknown. Do not declare production readiness until the owner verifies the dashboard values and tests the service with a bounded workload.

## Scope and safety

This is a local source/configuration inspection plus official documentation review. No production database, API, page, Vercel CLI, or Supabase CLI was contacted. No environment file or secret was read. No configuration, migration, production data, deployment, commit, or push was changed. No production logs were read because logs are not needed to determine the unknown capacity settings. The existing worktree contains prior edits; this audit only adds this report.

## 1. Verified implementation

| Item | Current source evidence | Capacity implication |
|---|---|---|
| Runtime app DB | [src/db/index.ts](../../src/db/index.ts) lazily creates a process-global Postgres.js client and Drizzle adapter. | Reused by requests within the same warm process/bundle; `globalThis` is process/runtime-local and does not share pools across scaled instances or necessarily across separately bundled functions. |
| App pool max | `poolMax("app")` defaults to 1 and clamps to 1 whenever `VERCEL === "1"`; the Vercel runtime ignores a larger requested pool max. | At most one app client socket per initialized runtime process. |
| Auth DB | `getAuthDb()` creates a separate process-global holder when `AUTH_DATABASE_URL` is distinct; [src/lib/auth.ts](../../src/lib/auth.ts) passes it to Better Auth's Drizzle adapter. | At most one auth socket per initialized runtime process, if that process initializes auth DB. |
| Roles | Deployment runbook records app role `meptor_app`, auth role `meptor_auth`, migration role `meptor_migrator`; owner URL is not for the web server. | App and auth are separate least-privilege credentials. Distinct role names mean distinct Supavisor user+database+mode combinations if the actual URLs use the same database and session pooler. Actual connection URLs were not inspected. |
| Postgres.js timeouts/lifetime | `idle_timeout: 5` seconds; `max_lifetime: 120` seconds; `connect_timeout: 15` seconds. | Idle pool sockets are eligible to close after five seconds; a live client is rotated at max lifetime; initial acquisition/connect can take up to 15 seconds before failure. These settings do not cap the number of Vercel processes. |
| Prepared statements | `prepare` is true only when `DATABASE_PREPARE === "true"`; deployment notes historically record false. | Session mode supports prepared statements; current mode is documented in the local runbook as shared session pooler. This does not change pool capacity. |
| Connection creation elsewhere | Web runtime Postgres.js clients are created in `src/db/index.ts`; `src/db/bootstrap.ts` can make a short-lived owner client only when migration URL is present. Separate Postgres.js connections exist in local/admin/seed/backup scripts and guarded PG tests. | Non-web scripts do not ordinarily add Vercel runtime clients. `DATABASE_MIGRATION_URL` is explicitly prohibited on the web server by the env audit. A running operator script, preview, or other service could still consume project capacity. |
| RLS transaction behavior | `withUserContext()` opens a Drizzle transaction, sets transaction-local identity and timeout settings, then scopes `getDb()` through AsyncLocalStorage. Nested same-user contexts reuse it. | Each concurrent user-context transaction holds its app connection for the callback duration. A pool max of one per runtime serializes concurrent DB work on that runtime's app pool; longer callbacks increase queuing and transaction connection hold time. |
| Better Auth requests | `getCurrentUser()` calls `getAuth().api.getSession()` (React request-cached). Auth has database-backed rate limits and daily session refresh. | Login/session/rate-limit traffic uses the auth pool; app data and RLS use the app pool. Concurrent auth work can queue behind the one auth socket per process. |
| Vercel region config | [vercel.json](../../vercel.json) contains `regions: ["sin1"]`. The checked-in deployment runbook's Nov 21 snapshot says project default `iad1`, overridden by this file. | Region is pinned in repo to Singapore; project/account settings and current deployment state were not queried. |
| Vercel instance ceiling | No maximum-instance setting appears in `vercel.json` or checked Next config. | Repo does not establish an instance ceiling. Vercel's documented concurrent execution limits are not a DB-connection budget or a global instance cap. |

### Historical evidence, not current verification

`docs/DEPLOYMENT.md` includes a read-only snapshot dated **Nov 21, 2026** reporting: Vercel Hobby; Supabase PostgreSQL `max_connections=60`; `DATABASE_POOL_MAX=3`; and 22 pooled backend connections after a light sweep. These are historical documentation facts, not values verified for Dec 2. Current code now forces `poolMax` to one for both pools on Vercel, so the historical pool setting no longer describes app runtime behavior. The snapshot does not state the actual Supavisor pool-size setting, pooler client count, or current active connections. The logged errors in the user-provided request (5 `EMAXCONNSESSION`, 4 `CONNECT_TIMEOUT`) are treated as prior reported evidence; this audit did not reproduce them.

## 2. What Supabase limits mean

Supabase distinguishes:

1. **Pooler client limit:** maximum simultaneous client connections the pooler accepts, determined by compute size. This is separate from pool size.
2. **Pool size:** maximum Postgres backend connections the pooler maintains for each unique `user + database + mode` combination. Supavisor creates a separate backend pool for each distinct combination.
3. **Postgres max connections:** aggregate server-side limit shared by direct connections, shared-pooler backends, dedicated-pooler backends, and Supabase services. It must retain headroom for managed services.
4. **Session mode behavior:** one connected client holds one backend connection until disconnect. Session clients are therefore constrained by the backend pool size for their combination, even if the compute's pooler client limit is much higher.

Therefore, if the app and auth URLs both connect to the same database via the shared session pooler but authenticate as distinct `meptor_app` and `meptor_auth` roles, they receive **separate per-combination pool-size ceilings**, not one shared 15-client ceiling. Their backend connections still add together against PostgreSQL's total connection capacity. Other clients using the same role/database/mode combination share that combination's pool; other clients also consume the pooler's overall client ceiling. The exact URLs and role mappings were not live-verified, so the separation conclusion is conditional on the documented role setup being current.

Supabase's current compute table lists Nano and Micro as DB max 60 / pooler max clients 200 / default pool size 15; Small 90 / 400 / 15; Medium 120 / 600 / 15; Large 160 / 800 / 20; XL 240 / 1,000 / 20; 2XL 380 / 1,500 / 25; 4XL 480 / 3,000 / 32; 8XL 490 / 6,000 / 64; 12XL 500 / 9,000 / 96; 16XL 500 / 12,000 / 128. The project's compute size and any customized settings are unknown. [Supabase compute and disk limits](https://supabase.com/docs/guides/platform/compute-and-disk)

Supabase documentation also says Vercel/serverless commonly uses transaction mode, but this app's Postgres.js and Drizzle transaction path is documented in the existing evaluation as incompatible with Supavisor's transaction-mode query-pipelining restriction. This plan does **not** recommend switching this runtime to transaction mode. [Supabase connection modes and limitations](https://supabase.com/docs/guides/database/connecting-to-postgres)

### Misleading capacity guidance in code

`src/lib/release/production-env.ts` currently warns: “Supavisor pool_size is 15 across all clients” and derives a seven-instance ceiling from app+auth sockets. That warning is materially misleading:

- It treats the per-combination pool size as one aggregate client count.
- The two distinct DB roles may create separate per-role pools.
- It uses a default pool size as though the project's actual setting were verified.
- It suggests a Vercel project-level instance limit, but the checked-in config has no such setting and the official docs reviewed describe automatic scaling and concurrency, not a general max-instance setting for this project.

Do not use this warning to establish a safe limit. Correcting the validator is an implementation change and is outside this investigation-only task; proposed correction is to report the per-combination scope and require owner-supplied actual pool/compute values rather than assert a fixed 15 or seven instances.

## 3. Vercel scaling constraints

Vercel Functions scale automatically, reuse warm function instances, and scale down to zero. Fluid Compute allows multiple invocations on one instance and scales existing resources before adding instances. The published concurrency ceiling is up to 30,000 concurrent executions on Hobby/Pro and 100,000+ on Enterprise; that is a platform execution ceiling, **not** a safe database-client cap. [Vercel Functions](https://vercel.com/docs/functions), [Vercel Function limits](https://vercel.com/docs/functions/limitations), [Fluid Compute](https://vercel.com/docs/fluid-compute)

The checked-in config pins `sin1`. Neither repo settings nor the docs reviewed provide an app-specific maximum Vercel instance count. No Vercel project/dashboard was accessed. Fluid concurrency may reduce the instance count for a given request load, but it does not promise a fixed aggregate count; higher per-instance request concurrency can instead queue on the app/auth pools capped at one socket each. So **Vercel's maximum concurrent executions cannot be substituted for the unknown number of warm DB-initialized instances**.

## 4. Connection budget scenarios

Let `N` be the number of distinct warm runtime instances that initialize both DB pools; `P_app = P_auth = 1` from the current Vercel runtime code. Scenario totals are therefore a conservative active-maximum model if both pools are initialized on every such instance. In practice they are lazy, so an instance may hold only one or neither pool. This table counts app/auth **client sockets**, not request count, backend query concurrency, or other clients.

| Runtime instances N | App clients N × 1 | Auth clients N × 1 | App + auth clients | If pool size is 15 per role: headroom per role before same-combination clients |
|---:|---:|---:|---:|---:|
| 1 | 1 | 1 | 2 | 14 |
| 3 | 3 | 3 | 6 | 12 |
| 5 | 5 | 5 | 10 | 10 |
| 7 | 7 | 7 | 14 | 8 |
| 10 | 10 | 10 | 20 | 5 |
| 15 | 15 | 15 | 30 | 0 |
| 20 | 20 | 20 | 40 | Exceeds by 5 per role |

The 15-per-role column is **illustrative only** because 15 is the current Nano/Micro/Small/Medium published default and the historical log refers to `pool_size: 15`; neither proves today's project setting. At 20 instances, the Supavisor per-role session pool could reject or queue client connections before the overall pooler client ceiling is reached. At 15, this leaves no room for any other session client on either same role/database/mode pool. At 10, five slots per role remain only if no other client consumes those combinations. Other direct/back-end use and Supabase services must separately fit Postgres max connections.

### Safe operating budget

There is no verified safe numeric budget yet. The owner must provide actual `S_app` and `S_auth` (pool size per role/database/mode), `C_pooler` (pooler client cap), and `C_db` (Postgres max connections), then current observed non-app usage and required administrative reserve. A planning ceiling can then be computed as:

```text
N_safe <= min(
  floor((S_app - reserve_app_same_combination) / 1),
  floor((S_auth - reserve_auth_same_combination) / 1),
  floor((C_pooler - reserve_all_pooler_clients) / 2),
  floor((C_db - reserve_backend_and_service_connections) / 2)
)
```

This conservative formula assumes each instance may initialize one socket for each role. Use measured peaks and an explicit burst reserve; do not target the exact limit. The Supabase connection-management guide suggests keeping pooler backend allocation around 40% of DB max when heavily using PostgREST, otherwise up to around 80% as a rule of thumb, with room for services; actual safe values depend on usage. [Supabase connection management](https://supabase.com/docs/guides/database/connection-management)

### Normal vs burst behavior

- **Normal:** the pools are lazy and idle sockets can expire after five seconds. Actual client counts may be below the table. Concurrent `withUserContext()` work on one process can queue behind one app socket.
- **Burst/cold scale-out:** many newly initialized processes can each open one app and/or auth session socket. A session socket pins a server connection until closed; `idle_timeout: 5` limits idle retention but does not constrain how many processes can be created during a burst.
- **Slow DB / long callback:** longer waits keep requests and transactions active, increasing queued app work and the number of warm instances Vercel may need. This can cause connection acquisition timeouts and the reported `EMAXCONNSESSION` pattern even when each process has a max-one pool.

## 5. Solution comparison

No option below is enabled or configured by this audit.

| Option | Benefit | Cost / complexity | Compatibility and residual risk |
|---|---|---|---|
| **A. Keep Postgres.js + session pooler; reduce consumption** | Preserves working driver, RLS and auth architecture. The per-process max-one cap is already in source. Reducing needless DB work and ensuring lazy pools stay lazy can lower peak sockets and queue time. | Low/medium code and observability work; no direct subscription cost. Must measure application contention and actual idle/client behavior. | Fully compatible with current Postgres.js, Drizzle, Better Auth and session pooling. Does not cap total Vercel instances. A shared session pool can still hit per-combination or aggregate limits. |
| **B. Increase Supabase compute/capacity** | Raises DB max connections and pooler max clients at higher compute sizes. | Recurring Supabase compute cost and possible brief downtime during size change; current tier is unknown. Nano→Micro currently leaves DB max 60, pooler client cap 200 and default pool size 15 unchanged, so it would not by itself solve a 15-per-role session cap. Small is about $15/month and raises global limits to 90/400 but default pool size remains 15. Larger tiers raise limits per official table. | Compatible with current runtime. Raising pool size also increases possible backend consumption and must be checked against Postgres max plus Supabase services. Avoid an upgrade until observed bottleneck and exact target pool are known. Current official compute prices: Nano $0, Micro ~$10, Small ~$15, Medium ~$60, Large ~$110, XL ~$210/month; actual billing, region, disk and plan may differ. [Supabase compute pricing/limits](https://supabase.com/docs/guides/platform/compute-and-disk) |
| **C. Vercel concurrency/instance limit** | A true enforced bound on DB-initializing instances would make connection budgets predictable. Fluid Compute can reuse instances for multiple invocations. | No app-specific max-instance setting was found in repo config or the official docs reviewed. Account/project controls and plan capabilities need owner verification. Vercel concurrency limits are much higher than this database budget and cannot be treated as a cap. | Driver-neutral. Fluid reuse may reduce scale-out but is not a hard bound. Do not plan around a Vercel “instance limit” until Vercel confirms a supported control for this project. |
| **D. Reduce unnecessary auth DB requests** | Fewer auth DB queries reduce auth-pool queueing, especially with a one-socket pool; request-cached session lookup avoids repeated lookups within a render. | Low/medium. Avoid weakening revocation/session freshness, rate limiting, MFA, password reset or auth-role separation. Any new cache needs security review. | Compatible. Auth still needs DB access for sign-in, session and database rate limits; cannot eliminate it. Better Auth's current daily session refresh is recorded in `src/lib/auth.ts`. |
| **E. Reduce query fan-out and transaction duration** | Lowers time a socket/backend is occupied and improves queueing/timeout behavior under bursts. Review `withUserContext()` callback work, parallel independent transactions, slow report/import loops, and unrelated I/O inside a transaction. | Medium targeted profiling/refactoring and realistic staging tests. No platform cost unless added observability. | Compatible with Postgres.js, Drizzle, Better Auth and RLS; preserve transaction identity and money/lead correctness. Does not set a hard instance cap. |
| **F. External persistent connection-pooling architecture** | A separately managed persistent service can centralize DB connectivity and potentially cap upstream Postgres sessions while app traffic scales. | High: new service, network path/private access, credentials, monitoring, failover, TLS, availability, latency, operational ownership and recurring cost. | Could preserve app/Better Auth APIs if a compatible session-oriented proxy is used, but placing a proxy in front of Supavisor session mode does not automatically remove Supavisor client/backend constraints. Requires architecture-specific design and staging proof. Do not use Supavisor transaction mode with current Postgres.js runtime. |

## 6. Recommendation and owner actions

**Recommendation:** retain the current Postgres.js + session-pooler architecture for now, keep the source-enforced max one socket per role per Vercel process, and do not increase Supabase pool size or compute based only on the old error line. However, the available evidence is insufficient to conclude the architecture is currently safe: reported `EMAXCONNSESSION` errors and the lack of an aggregate Vercel instance ceiling leave an unresolved production capacity risk. Do not claim production readiness until the following are verified and load-tested.

Owner-only read-only dashboard collection:

1. In Supabase, record project compute size, Postgres max connections, shared pooler max clients, configured pool size, and pooler mode. In Observability, record peak shared-pooler client connections, active backend connections by role, and DB total connection usage over the error window and a representative busy window.
2. Confirm the app and auth connection strings use the same Supabase project/database and shared pooler host/mode, with distinct `meptor_app` and `meptor_auth` roles. Do not copy or share passwords in the report.
3. From Supabase Dashboard connection observability, inspect current connections grouped by role and application. Account for any preview deployment, scheduled job, admin/backup client, Storage client, or other service using each role or pooler.
4. In Vercel, confirm plan, Fluid Compute enabled/default status, function regions, active concurrent executions and whether support/dashboard offers a hard maximum instance or per-function concurrency control for this project. Do not assume execution limits cap instances.
5. Compare measured busiest-window counts to the formula above and set a conservative target with explicit headroom. If 15 per role is confirmed, a 10-instance planning ceiling would leave at most five slots per role for same-combination clients, before considering other backend/client constraints; it is only an example, not a verified safe value.
6. Correct the misleading fixed “15 across all clients / seven instances” warning in `src/lib/release/production-env.ts` after agreeing the intended validation behavior. Until corrected, treat that warning as unreliable guidance.

## 7. Verification plan

Use a disposable local PostgreSQL/Supavisor setup or an owner-authorized staging project with the same mode, roles, grants, pool-size settings, and similar database compute. Do not use PGlite timings as production capacity estimates. Do not point tests at production.

1. Establish a staging baseline: record pool size/client cap, Postgres max connections, and non-test connection reserve. Tag app/auth connections separately.
2. Warm a known number of app runtime processes and auth runtime processes, then issue dashboard SSR, session lookup/login, reports, candidate creation, payments/invoices, imports, and concurrent transactions.
3. Exercise bursts at increasing instance/request concurrency, including 1/3/5/7/10/15/20 runtime instances if the staging platform can control or observe them. Run separate auth-heavy and app-heavy cases plus mixed traffic.
4. Measure per-role session clients, total Supavisor client connections, Postgres backend connections by role, acquisition time, query latency (p50/p95/p99), failed requests, `EMAXCONNSESSION`, `CONNECT_TIMEOUT`, lock waits, and peak pool use.
5. Run normal traffic and burst traffic with realistic report/import durations. Verify app/auth work queues rather than exceeding the connection ceiling; verify no RLS identity crosses users and no transaction remains open after timeout/error.
6. Repeat after any approved change with the same harness. A passing local PGlite run proves application logic only, not Vercel or Supavisor capacity.

## 8. Unknowns and blockers

- Actual Supabase plan and compute size on Dec 2, 2026.
- Current configured shared pooler pool size and max pooler client limit.
- Current PostgreSQL `max_connections` (the Nov 21 runbook snapshot says 60, but this is historical).
- Actual production URLs' host/database/mode and current `meptor_app`/`meptor_auth` mapping (credentials were not inspected).
- Current shared pooler client count and backend connections by role, plus reserve consumed by Supabase services and non-web clients.
- Current Vercel plan and Fluid Compute status; actual function grouping, warm-instance count/region behavior, and any enforceable per-project instance cap.
- Whether historical `EMAXCONNSESSION`/`CONNECT_TIMEOUT` errors persist after the source pool max was clamped to one.
- A staging load test against the actual compatible session-pooling architecture has not been run as part of this plan.

## Sources

- [Supabase: Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres) — connection modes and limitations.
- [Supabase: Connection pooling and limits](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits) — distinction between pooler client caps, backend pool size and Postgres limits.
- [Supabase: Compute and disk](https://supabase.com/docs/guides/platform/compute-and-disk) — compute sizes, default pool size, client and DB limits, prices.
- [Supabase: Supavisor FAQ](https://supabase.com/kb/troubleshooting/supavisor-faq-YyP5tI) — pool size per user/database/mode combination and session behavior.
- [Supabase: Connection management](https://supabase.com/docs/guides/database/connection-management) — pool sizing and headroom guidance.
- [Vercel: Functions](https://vercel.com/docs/functions) — invocation reuse, autoscaling, scale-to-zero and regions.
- [Vercel: Function limits](https://vercel.com/docs/functions/limitations) — concurrency limits and regions.
- [Vercel: Fluid Compute](https://vercel.com/docs/fluid-compute) — in-instance concurrency and dynamic scale behavior.
