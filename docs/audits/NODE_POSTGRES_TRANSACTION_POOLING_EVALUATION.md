# Node-postgres and Supabase Transaction Pooling Evaluation

**Date:** 2026-12-02  
**Decision:** **Keep Postgres.js and session pooling for now.** The isolated node-postgres prototype passed meaningful adapter and auth checks, but the production runtime has not been migrated and no Supavisor endpoint was available for the required pooler-specific validation.

## Scope and safety

This investigation used source review, official documentation, and a disposable in-memory PGlite database exposed locally over the PostgreSQL wire protocol. It did not contact production Supabase, Vercel, or any external database; did not inspect `.env*` files or credentials; did not change deployment variables; and did not run production migrations or change production data. No branch, commit, or push was created. Pre-existing worktree edits were preserved.

The local PostgreSQL 18 service accepted TCP connections, but the credential-free probe did not authenticate and no `.env.test.local` profile was available. There was no local PgBouncer/Supavisor executable, and the machine notes say Docker is unavailable. Therefore the prototype used PGlite Socket, explicitly **not** a Supavisor substitute.

## Current architecture inventory

| Concern | Current implementation | Migration impact |
|---|---|---|
| Runtime database | `src/db/index.ts` lazily creates global process-wide app/auth holders. PostgreSQL uses Postgres.js (`postgres` 3.4.9) and Drizzle `drizzle-orm/postgres-js` 0.45.4. PGlite remains a separate local/test adapter. | Replace only the PostgreSQL holder with `pg.Pool` and `drizzle-orm/node-postgres`; preserve PGlite and the shared Drizzle-facing `Db`/`Tx` types. |
| Pooling | `poolMax()` defaults to 1 and caps each Vercel process at 1. App and auth clients are separate when configured. Postgres.js options are `max`, `prepare`, `idle_timeout`, `max_lifetime`, and `connect_timeout`. | Map to `Pool({ max, idleTimeoutMillis, maxLifetimeSeconds, connectionTimeoutMillis, pipeline: false })`. Keep pool singletons at module/process scope, not per request. Aggregate client counts still depend on Vercel instances and both roles. |
| Drizzle transaction helpers | `Db` and `Tx` are derived from generic `PgDatabase`; app transactions use `db.transaction()`. Nested operations use Drizzle savepoints. | The node-postgres Drizzle adapter supports these APIs. Its transaction path checks out one Pool client for the full transaction; nested calls use savepoints. This must stay true through `withUserContext`. |
| RLS context | `src/db/rls.ts` uses `AsyncLocalStorage`, starts one transaction, sets the signed identity JWT and timeout GUCs with transaction-local `set_config(..., true)`, then runs the callback. Nested same-user contexts reuse the transaction; identity switching throws. `getDb()` is routed to the scoped `Tx` through `withScopedTransaction`. | ALS is driver-independent. Transaction-local GUCs are compatible in principle with transaction pooling because the backend remains pinned until the transaction ends. The actual HMAC verifier and restricted production role still require a real PostgreSQL test. |
| Better Auth | `src/lib/auth.ts` passes `getAuthDb()` to `drizzleAdapter(..., { provider: "pg", schema })`. `getAuthDb()` creates a distinct Postgres.js pool for `AUTH_DATABASE_URL` and role `meptor_auth`; auth includes sessions, email/password, database rate limits, admin roles, and two-factor support. | Better Auth's Drizzle adapter accepts a Drizzle database object, including one from node-postgres. Separate role and pool wiring must be preserved and tested with provisioned roles. |
| Migrations/bootstrap | `src/db/bootstrap.ts` uses `drizzle-orm/postgres-js/migrator`; `withOwnerDb()` creates a temporary Postgres.js owner client when `DATABASE_MIGRATION_URL` is configured, then ends it. | Switch Drizzle migrator imports and owner client for node-postgres if migrating the project. Keep owner/migration URL direct or session mode, outside the transaction pooler. No migration was run here. |
| Application import surface | **43** source files import `@/db`; consumers use Drizzle APIs, not the raw Postgres.js tagged-template client. Main groups are auth/session/permissions, App Router layouts/actions/pages and API routes, reporting, imports, business-development, settings, assistant, audit, and `src/lib/page-data.ts`. | Central DB factory swap is viable for app queries; validate the whole app with the production Node runtime and RLS policies. |
| Postgres.js-specific calls | `src/db/index.ts` uses `require("postgres")`, `postgres(url, options)`, and `sql.end()`. `src/db/bootstrap.ts` uses `postgres(url)`, `drizzle-orm/postgres-js`, its migrator, and `client.end()`. | These are the production implementation points to replace. `prepare` has no direct node-postgres equivalent; node-postgres named statements are only enabled by giving a query a `name`. |
| Support scripts | `scripts/seed-bd-showcase.ts` and `scripts/seed-income-showcase.ts` create Postgres.js clients and use tagged SQL, `begin`, and unsafe SQL. Their PGlite branches access Drizzle `$client`. | These standalone tools can remain Postgres.js if they use direct/session connections, or be ported separately. They are not runtime app imports. |
| PostgreSQL test harness | `tests/pg/env.ts` uses Postgres.js role clients and destructive database reset helpers; the migration/rehearsal/browser preparation suites use `drizzle-orm/postgres-js` migrators; suites use `.unsafe()` and `.begin()`. `tests/pg/suite.pg.test.ts` must only target its guarded disposable DB. | Porting test infrastructure is migration work. Do not run the full `pnpm test:pg` suite as it resets the QA database. PGlite tests use `drizzle-orm/pglite` and remain driver-independent. |

### Application DB import consumers (43 files)

`src/app/api/assistant/route.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/api/exports/[report]/route.ts`, `src/app/api/imports/[id]/file/route.ts`, `src/app/api/imports/[id]/rejected/route.ts`, `src/app/api/storage/local/route.ts`, `src/app/api/storage/upload/route.ts`, `src/app/api/template/route.ts`; `src/app/(app)/admin/backups/actions.ts`, `src/app/(app)/admin/settings/actions.ts`, `src/app/(app)/admin/settings/page.tsx`, `src/app/(app)/admin/users/actions.ts`, `src/app/(app)/admin/users/page.tsx`, `src/app/(app)/candidate-actions.ts`, `src/app/(app)/candidates/new/page.tsx`, `src/app/(app)/demo-role-actions.ts`, `src/app/(app)/enquiries/[id]/page.tsx`, `src/app/(app)/imports/[id]/page.tsx`, `src/app/(app)/imports/actions.ts`, `src/app/(app)/imports/page.tsx`, `src/app/(app)/income/actions.ts`, `src/app/(app)/income/page.tsx`, `src/app/(app)/layout.tsx`, `src/app/(app)/leads-actions.ts`, `src/app/(app)/leads/new/page.tsx`, `src/app/(app)/monthly/page.tsx`, `src/app/(app)/payments/new/page.tsx`, `src/app/(app)/reports/page.tsx`, `src/app/setup/actions.ts`; `src/lib/api.ts`, `src/lib/audit.ts`, `src/lib/auth.ts`, `src/lib/business-development/invoice-document.ts`, `src/lib/business-development/service.ts`, `src/lib/imports/service.ts`, `src/lib/lead-milestones-db.ts`, `src/lib/page-context.ts`, `src/lib/page-data.ts`, `src/lib/reporting/load.ts`, `src/lib/session.ts`, `src/lib/settings.ts`, `src/lib/assistant/rate-limit.ts`, `src/lib/assistant/retrieve.ts`.

## node-postgres compatibility assessment

| Area | Assessment |
|---|---|
| Drizzle adapter | Supported by Drizzle's PostgreSQL integration. `drizzle({ client: pool, schema })` provides the same Drizzle query and transaction interface used by application libraries. |
| Query execution order | node-postgres does not pipeline by default: it waits for each query's response before sending the next query on that client. Its current Pool API has an opt-in `pipeline` setting; set `pipeline: false` explicitly. That makes awaited Drizzle transactions serial on their checked-out client, including existing `Promise.all` call sites. Parallel work on one transaction still queues and executes serially. |
| Transactions | Drizzle owns a checked-out Pool client for `BEGIN` through `COMMIT`/`ROLLBACK`. Nested Drizzle transactions are savepoints on that same client. The POC confirmed rollback, nested savepoint rollback, and continued outer commit. |
| Prepared statements | node-postgres sends unnamed statements unless a query configuration includes a `name`. Drizzle's node-postgres adapter did not create named statements in the POC; `pg_prepared_statements` returned zero. Keep query names disabled and verify the exact driver/adapter versions on upgrades. Transaction mode still requires testing on the actual Supavisor endpoint. |
| RLS identity | Transaction-local settings are not tied to a client session after commit. The POC used a forced-RLS test table and two different transaction-local identities concurrently; each saw only its own row. This tested generic GUC isolation, **not** Meptor's signed JWT HMAC verification function, key table, or actual `meptor_app` grants/policies. |
| TLS | node-postgres accepts TLS options. For Supabase, configure TLS in the `Pool` connection options or URL; strongest verification needs Supabase's CA and hostname verification (`verify-full` equivalent). The POC used local loopback without TLS, so no certificate behavior was tested. Do not assume the current URL or driver option is secure without checking it in a non-secret-safe manner. |
| Serverless lifecycle | Use one module-scope Pool per role, max 1 initially, `min: 0`, short `idleTimeoutMillis`, finite `connectionTimeoutMillis`, and a bounded `maxLifetimeSeconds`; attach a Pool `error` listener for errors from idle clients. Call `pool.end()` in scripts/shutdown, not per Vercel request. Warm instance count and app+auth pools still determine aggregate Supavisor client pressure. |
| Compatibility verdict | node-postgres is a technically credible way to remove the specific Postgres.js pipeline conflict. It does not by itself prove correct production RLS, auth role grants, SSL, pool sizing, or Supavisor behavior. |

## Better Auth evaluation

The existing Better Auth configuration already depends on the Drizzle adapter interface and provider `pg`, not a Postgres.js-specific API. The POC supplied a `drizzle-orm/node-postgres` database to Better Auth's current Drizzle adapter and exercised the same schema tables for users, sessions, verification/reset values, rate limits, and two-factor data.

The POC passed local checks for successful login, session retrieval, logout, password-reset callback and reset, two-factor enrollment/verification/challenge, and database-backed rate limiting (five bad logins followed by HTTP 429). The POC used a temporary public signup route only to create a disposable test account; the production configuration's disabled-public-signup rule was not changed or verified in this harness. The `nextCookies()` App Router integration and a session-backed admin user provisioning flow were not exercised. The POC also used one local pool/role; it did not validate the production `meptor_auth` connection or its grants. Therefore the adapter compatibility is **confirmed locally**, while production role separation remains **unverified**.

## Isolated proof of concept and results

Prototype source: [poc.mts](prototypes/node-postgres/poc.mts) with its isolated dependency manifest [package.json](prototypes/node-postgres/package.json). It runs real project Drizzle migrations against disposable in-memory PGlite via `@electric-sql/pglite-socket`, then connects using node-postgres 8.23.1 and Drizzle 0.45.4. The Pool uses `pipeline:false`, `max:50` for the stress harness, and finite connection/idle/lifetime settings. No root app dependency or runtime database factory was replaced.

Run in this workspace with the POC dependencies installed and the temporary `node_modules/pg` peer-resolution link available:

```powershell
pnpm exec tsx --conditions=react-server docs/audits/prototypes/node-postgres/poc.mts
```

| Check | Result | Evidence / scope |
|---|---:|---|
| Basic query and migration | Pass | Full current Drizzle migration set applied to a fresh in-memory PGlite instance through the node-postgres Drizzle migrator. This was local disposable state only. |
| Prepared statements | Pass | `pg_prepared_statements` count was 0 after migration and query setup. |
| Rollback / nested transaction | Pass | Failed transaction left 0 rows; nested savepoint rollback discarded the nested row while the outer transaction committed its row. |
| Transaction-local identity isolation | Pass, limited | Two concurrent forced-RLS transactions returned only `admin` and `viewer`'s respective rows. Generic GUC policy only; not the production signed identity verifier. |
| Admin / Viewer permission check | Pass, limited | Existing `can()` returns Admin `users:manage` true, Viewer `users:manage` false, Viewer `reports:view` true. This is the app's pure permission function, not an authenticated App Router request. |
| Candidate and income workflows | Pass, limited | Existing `stageImport` + `commitBatch` inserted one synthetic candidate and one synthetic income row using Drizzle/node-postgres. This does not cover the manual candidate server action or production RLS role. |
| Reports and exports | Pass, limited | Existing `loadEngine`, `weekly`, and `weeklySheets` produced 6 report sections and 4 export sheets from the POC database. |
| Better Auth | Pass, limited | Login 200, session found, logout 200; password reset request/reset 200; 2FA enable/verify passed and invalid-code attempt returned 401; six invalid sign-ins yielded five 401 then 429. No Next `nextCookies()` request context, production auth role, or admin provisioning flow. |
| 15/30/50 query bursts | 15/15, 30/30, 50/50 completed; 0 errors | PGlite Socket single-engine multiplexer, not Supavisor or full PostgreSQL. One run: 15 total 28.01 ms (acquire p50/p95 4.04/19.97 ms, query p50/p95 13.67/14.08 ms); 30 total 53.79 ms (13.10/38.27, 16.77/21.29); 50 total 96.16 ms (20.89/70.16, 40.70/42.32). These numbers measure the local harness only and are not performance or capacity estimates. |
| Production Vercel lifecycle | Not tested | No deployment or Vercel access was used. |
| Supavisor transaction mode | Not tested | No pooler endpoint/proxy available. Must be tested before any migration. |

Additional checks: `pnpm exec vitest run tests/release-checks.test.ts --reporter=dot` passed **17/17** after validation changes; `pnpm typecheck` passed. The POC ran successfully with `pnpm exec tsx --conditions=react-server ...`.

## Comparison

| Dimension | Current Postgres.js | Node-postgres candidate |
|---|---|---|
| Drizzle | Supported; current app adapter | Supported; POC ran application Drizzle operations and migrations |
| Better Auth | Current production configuration | Same Drizzle adapter worked locally with the node-postgres-backed database |
| RLS | Current signed transaction-local context; existing code | ALS/context code can remain, but the real signed verifier and restricted role are not yet tested with new adapter/pooler |
| Transaction correctness | Existing runtime; Supabase documents pipeline incompatibility with transaction mode | Serial by default; explicitly set `pipeline:false`; local rollback/savepoint checks passed |
| Pool management | Postgres.js pool options and client | `pg.Pool` with similar controls; must cap app and auth independently and account for all Vercel instances |
| Performance | No apples-to-apples benchmark was run | PGlite timing is only harness timing; real comparison remains open |
| Vercel | Current module-global clients; current deployment notes say session mode | Compatible pattern is module-global max-1 pools; cold starts, frozen sockets, warm-instance count and pooler limits remain to validate |
| Transaction pooler | Unsafe for this Postgres.js runtime | Promising on static driver behavior, but actual Supavisor behavior unverified |
| Migration complexity | None | Medium/high: app/auth factory, bootstrap migrator/owner client, direct-driver scripts/tests, TLS options, dependency/type updates, and operational env validation need coordinated changes |

## Deployment guidance correction

`src/lib/release/production-env.ts` now errors if either current `DATABASE_URL` or `AUTH_DATABASE_URL` uses port 6543, with a driver-specific explanation. A low port other than 6543 warns to keep direct/session mode until a compatible driver is deployed and verified. It no longer silently recommends the transaction pooler based only on `DATABASE_PREPARE=false`.

`docs/DEPLOYMENT.md` now says to keep runtime URLs on direct/session mode with Postgres.js, describes why 6543 is unsupported, and clarifies that disabling prepared statements alone does not fix query pipelining. No production values were examined or changed.

## Risks and required next validation

Do not change the app/auth database URLs yet. Before proposing a production migration, create an authorized isolated PostgreSQL database behind the same Supavisor transaction mode and test:

1. Actual migrations on a separate direct/session owner connection, then app/auth least-privilege grants.
2. `withUserContext()` using the production-style signed identity JWT, key table/function, RLS policies, context cleanup after commit/rollback, nested savepoints, and interleaved users on restricted `meptor_app` connections.
3. Better Auth through restricted `meptor_auth`: password sign-in, session retrieval/refresh, logout, reset request/reset, 2FA enable/challenge/lockout, DB rate limit, and admin-created accounts with public sign-up disabled.
4. Real App Router flows for manual candidate creation, imports, income, reports, and exports using both app and auth pools.
5. Concurrent transaction bursts of 15/30/50, acquisition/latency/error measurements, and concurrent saves of the same lead/invoice. Compare against the current driver using the same proxy/database, same query mix, pool caps, warm-instance assumptions, and test data.
6. TLS certificate verification, idle/frozen socket recovery, pool error handling, serverless cold/warm lifecycle, total app+auth socket bounds, and migration/rollback procedure.

Do not use the reported local PGlite burst timings to justify capacity or performance. The current prototype validates driver/API mechanics and Better Auth's Drizzle adapter, not service-level compatibility.

## References

- [Supabase: Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres) — transaction-mode limitations, prepared statements, SSL, and serverless configuration.
- [Supabase: Postgres.js](https://supabase.com/docs/guides/database/postgres-js) — documented Postgres.js pipelining conflict and why `max_pipeline: 0` is not a working transaction fix.
- [Drizzle: PostgreSQL drivers](https://orm.drizzle.team/docs/get-started-postgresql) — supported node-postgres and Postgres.js adapters.
- [Better Auth: Drizzle adapter](https://better-auth.com/docs/adapters/drizzle) — PostgreSQL provider and Drizzle database interface.
- [node-postgres: Pool API](https://node-postgres.com/apis/pool) — pool limits, FIFO acquisition, timeouts, connection lifetime, and opt-in pipelining.
- [node-postgres: Transactions](https://node-postgres.com/features/transactions) — one client per transaction.
- [node-postgres: Pipelining](https://node-postgres.com/features/pipelining) — default sequential behavior and explicit pipeline option.
- [node-postgres: Query prepared statements](https://node-postgres.com/features/queries) — named query statements.
- [Supabase: Pooling and connection limits](https://supabase.com/docs/guides/database/connecting-to-postgres/pooling-and-limits) — client-side and server-side pool distinctions.

## Final recommendation

**Keep Postgres.js and session pooling.** Node-postgres removes the known default-pipelining behavior when configured with `pipeline:false`, and it is compatible with Drizzle and Better Auth at the adapter level. The isolated POC passed core behavior, including current import/report/export code. The remaining Supavisor, signed RLS, production-role, Vercel, and actual workflow validation gaps are release blockers for a migration. Keep port 6543 rejected by environment validation until those checks pass and the runtime is intentionally migrated.

## Files changed for this evaluation

- Added `docs/audits/NODE_POSTGRES_TRANSACTION_POOLING_EVALUATION.md`.
- Added isolated prototype source and manifest under `docs/audits/prototypes/node-postgres/`.
- Updated `src/lib/release/production-env.ts`, `tests/release-checks.test.ts`, and `docs/DEPLOYMENT.md` to reject the incompatible current configuration and correct guidance.

No app database runtime or Better Auth production configuration was replaced.
