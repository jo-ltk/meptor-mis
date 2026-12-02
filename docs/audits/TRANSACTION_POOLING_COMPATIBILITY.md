# Supabase Transaction Pooling Compatibility Investigation

**Audit date:** 2026-12-02  
**Decision:** **NOT SAFE** to switch the current application/auth runtime to Supabase shared Transaction Pooler (port 6543) by changing connection URLs alone.

## Scope and safety

This is a local, read-only compatibility investigation. No production URL was requested or read, no requests were sent to Supabase or the production site, no migrations were run, and no environment variables were changed. No secrets or `.env*` contents are included. Existing worktree changes predate this report and were left untouched; the only file created for this investigation is this report.

The repository's deployment notes historically describe Supabase Session Pooler connections on port 5432, with `DATABASE_PREPARE=false`. This is repository history, not a live verification of current production configuration. Production logs, URLs, pooler client limits, and current Vercel environment were not inspected for this investigation.

## Current architecture

| Area | Current implementation | Pooling implication |
|---|---|---|
| Application database | `postgres` (Postgres.js) 3.4.9 with Drizzle `drizzle-orm/postgres-js` 0.45.4 in `src/db/index.ts`; process-wide singleton | The client is shared within a process; each Vercel process caps its app client pool at one socket. |
| Auth database | Better Auth 1.7.25 uses a second Postgres.js + Drizzle client via `AUTH_DATABASE_URL`; it can fall back to the app DB outside configured deployments | A separate pool/role is expected in production; its driver has the same transaction-pooling concern. |
| Runtime preparation | Postgres.js `prepare` is enabled only when `DATABASE_PREPARE === "true"` | Defaults off, which matches Supabase transaction mode's no-prepared-statements requirement, but an explicit `true` would be incompatible. |
| TLS | No explicit `ssl` option is passed to Postgres.js | Whether TLS is required depends on the URL/connection configuration, which was intentionally not inspected. Verify TLS separately before any deployment change. |
| RLS context | `withUserContext` opens a Drizzle transaction and sets identity, statement timeout, and idle transaction timeout with transaction-local `set_config(..., true)` | Transaction-local identity is compatible in principle because the pooler pins a backend for the transaction. |
| Migrations | `DATABASE_MIGRATION_URL` creates a short-lived owner client for migration/bootstrap work | Keep migrations on a separate direct/session connection. Do not point the owner URL at a shared transaction pooler. |
| Limits | App pool defaults to 1 and Vercel forces it to at most 1; auth pool configuration is separate | Per-instance max=1 does not establish aggregate instance count or prove compliance with a pooler's client cap. Pooler client limits and backend `pool_size` are different limits. |

## Compatibility review

| Check | Result | Evidence / consequence |
|---|---|---|
| Prepared statements | **Conditionally compatible** | Runtime defaults to `prepare:false`; `DATABASE_PREPARE=true` must not be used with shared transaction mode. |
| Postgres.js pipelining | **Blocking incompatibility** | Postgres.js pipelines queries by default. Supabase's Postgres.js guidance reports that this can hang or return mismatched rows through the shared transaction pooler, and that Postgres.js does not provide a working way to disable pipelining for `sql.begin()` transactions. This app relies heavily on `withUserContext` transactions. URL-only adoption is therefore unsafe. |
| RLS identity | **Structurally compatible; not tested through Supavisor** | RLS claims are transaction-local and installed inside the transaction before application queries. The local Postgres connection-cap suite passes, but it is not a transaction-pooler simulation. |
| Nested contexts | **Structurally compatible; partial local coverage** | Nested `withUserContext` reuses the current transaction and rejects identity changes. Existing RLS suite source also covers savepoint context, but the full suite was not run as part of this investigation. |
| Session features | **No application use found in inspected source** | Search found no application `LISTEN`/`NOTIFY`, temp-table, session advisory-lock, or session `SET`/`RESET` use. Advisory locks found are transaction-scoped (`pg_advisory_xact_lock`). This is a source scan, not proof of every runtime dependency. |
| Parallel operations | **High-risk with this driver/pooler combination** | Many `Promise.all` groups run inside authenticated transactions, including page-context/reporting and settings loads. These are precisely the transaction/pipelining paths that require a compatible driver and real pooler validation. |
| Better Auth | **Not proven compatible** | Better Auth uses a separate Postgres.js/Drizzle adapter. Local auth tests pass on PGlite; no Supavisor transaction-mode auth flow was exercised. Do not migrate auth URL independently. |
| Pool capacity | **Unverified** | A local max=1 pool test cannot establish aggregate Vercel socket count. Supabase distinguishes client connection caps from backend pool size; changing pooling mode does not by itself prove the reported limit is resolved. |

## Local tests run

| Test | Result | What it establishes |
|---|---:|---|
| `node scripts/with-env.mjs pg pnpm exec vitest run --config vitest.pg.config.ts tests/pg/connection-cap.pg.test.ts --reporter=dot` | **Passed, 3/3** | Local PostgreSQL profile only: concurrent authenticated reads through the configured local app pool, access denial, and context behavior. No migration command was invoked. |
| `pnpm exec vitest run tests/auth-hardening.test.ts --reporter=dot` | **Passed, 4/4** | In-memory PGlite Better Auth login/rate-limit/cookie behaviors. This does not test Supavisor or Postgres.js transaction pooling. |

No local PgBouncer/Supavisor executable was available, so no genuine transaction-mode proxy was used. The prescribed `pnpm test:pg` suite was not run. No 15/30/50-client transaction-pool bursts, sign-in/reset/session operations through a pooler, or concurrent same-lead/invoice saves through a pooler were tested. No pooler timeout/error measurements can be claimed.

## Session vs. transaction pooling

| Topic | Shared Session Pooler | Shared Transaction Pooler |
|---|---|---|
| Backend assignment | Backend is retained for the client session | Backend is assigned for a transaction and can change between transactions |
| Session state | Preserved for the session | Must not be relied on across transactions |
| Prepared statements | Supported by the session-mode connection | Unsupported; client must disable them |
| Serverless connection pressure | A client socket can pin a backend while idle | Allows backend reuse across short transactions; still has a client connection limit |
| Current Postgres.js usage | Avoids the documented transaction-mode pipeline failure | Unsafe with current Postgres.js pipeline behavior and the app's transaction use |
| Suitability today | Matches repository's historical deployment notes; current deployment not verified | Do not adopt until app and auth use a driver/client path proven not to pipeline transactions, then run end-to-end compatibility tests |

## Recommendation

**Do not change `DATABASE_URL` or `AUTH_DATABASE_URL` to port 6543 with the current Postgres.js clients.** Keep the currently deployed connection mode until a driver change is selected and validated. The connection settings in `src/lib/release/production-env.ts` currently recommend the transaction pooler and enforce `DATABASE_PREPARE=false` on port 6543, but that validation does not check the Postgres.js pipelining incompatibility. Treat that as misleading operational guidance until the runtime driver issue is resolved.

Before a future transaction-pooling migration:

1. Select a PostgreSQL client/Drizzle adapter documented to work through Supavisor transaction mode without query pipelining. Validate both application and Better Auth clients; `max_pipeline: 0` is not a safe workaround for `sql.begin()` according to Supabase's Postgres.js guidance.
2. Keep prepared statements disabled and explicitly verify TLS settings without exposing credentials.
3. Keep `DATABASE_MIGRATION_URL` on a direct or session-pooler owner connection, separate from runtime roles.
4. Provision/measure aggregate Vercel client sockets for app and auth roles and compare against the applicable pooler client cap; do not confuse that with backend `pool_size`.
5. Use an isolated local/staging Supavisor-compatible environment (never production for the first pass) to test RLS isolation across successive transactions, Better Auth sign-in/session/reset, parallel reads, and concurrent lead/invoice writes, then run realistic connection bursts and collect errors/latency.
6. Only after all checks pass, update deployment guidance and consider a controlled production connection change.

## Sources

- [Supabase: Connect to your database](https://supabase.com/docs/guides/database/connecting-to-postgres) — pooler modes, serverless setup, transaction-mode constraints.
- [Supabase: Postgres.js client](https://supabase.com/docs/guides/database/postgres-js) — Postgres.js pipelining behavior and transaction-pooler warning.
- [Supabase: Pooling and connection limits](https://supabase.com/docs/guides/database/pooler) — client vs backend connection limits and pool sizing.
- [Supabase: Prepared statements with transaction pooling](https://supabase.com/docs/guides/troubleshooting/disabling-prepared-statements-qL8lEL) — disable prepared statements for transaction pooling.

## Files changed

- Added `docs/audits/TRANSACTION_POOLING_COMPATIBILITY.md` only. Existing unrelated worktree changes were not modified.
