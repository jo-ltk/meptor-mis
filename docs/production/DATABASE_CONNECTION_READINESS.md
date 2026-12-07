# Database Connection Readiness

**No production change.** `src/db/index.ts`, `src/db/rls.ts`. Real PG `meptor_mis_test` verified; production Supavisor not inspected. 

## Connection factories (correct roles; separate pools; no leak)
- **`getDb()`** `meptor_app`, `DATABASE_URL`, scoped-tx via `withScopedTransaction`, `withUserContext`. 
- **`getAuthDb()`** `meptor_auth`, `AUTH_DATABASE_URL`, separate holder; falls back to `getDb` only non-prod. 
- **`getWebhookDb()`** `meptor_webhook`, `WEBHOOK_DATABASE_URL`, separate holder; **prod `NODE_ENV==='production'` throws if unset**; no pglite prod; no app fallback prod. 
- `meptor_migrator` `DATABASE_MIGRATION_URL`, **not on web**; `AUTO_MIGRATE` prod false. 

## Pooling (no oversubscription; no global pool oversubscription)
`postgres` (postgres.js) `max: poolMax(kind)`. `poolMax`. **`VERCEL==='1'`→1**; non-Vercel `Math.min(requested,3)`. `DATABASE_POOL_MAX`,`AUTH_DATABASE_POOL_MAX`,`WEBHOOK_DATABASE_POOL_MAX`; `AUTH...` cap in `auditProductionEnv`. `idle_timeout:20`,`max_lifetime:120`,`connect_timeout:15`. `DATABASE_PREPARE` default false; **port 6543 transaction-pooler NOT supported** (pipelining + `auditProductionEnv` err); **session pooler 5432**. `docs/audits/NODE_POSTGRES_TRANSACTION_POOLING_EVALUATION`,`PRODUCTION_CONNECTION_CAPACITY_PLAN`,`TRANSACTION_POOLING_COMPATIBILITY`. Supavisor session mode `pool_size` per user+db+mode + max clients + max_connections. **Vercel cap + `VERCEL` + `instance limit` + `pool` proposed.** `app_rate_limits`. 

## Transactions + identity context
`getDb().transaction`, `withScopedTransaction`, `withUserContext`. `app.identity_token` transaction-local (`set_config(...,true)`). `statement_timeout=25s`,`idle_in_transaction_session_timeout=30s`. Nested guard no identity switch. `app_current_org_id`. No `app.user_id`. 

## No connection leak / close
singleton `globalThis`; `closeDb()` closes webhook/auth/app; `postgres end`. `app_rate_limits`. `setDbForTests`. `resetSchema`. `PGlite acquireLock`. No pooled-secret logging. 

## Errors not credentials
`friendlyError`,`sanitizeAuthLog`,`production-env` no echo,`health` no internals. `WEBHOOK...`. 

## Health
`/api/health`,`/live`,`/ready` `SELECT 1` + `not_ready`503; `proxy` note. 

## Limitations
Production Supavisor settings not inspected; capacity proposed. `app_rate_limits`. 
