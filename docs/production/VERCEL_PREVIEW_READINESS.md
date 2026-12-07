# Vercel Preview Readiness

**No deploy. No push. No production change. No guessed preview URL.** `.env*` in `.vercelignore`. 

## vercel.json
`$schema`, `regions:["sin1"]`. No production secrets. `.vercelignore` excludes `.env*`,`.data`,`.next*`,`.git`,`node_modules`,`artifacts`,`outputs`,`e2e`. 

## Next.js build
`next build` production passed; `poweredByHeader:false`; `cacheComponents`; `partialPrefetching`; `serverExternalPackages`; security headers `/(.*)`; `bodySizeLimit`; `outputFileTracingIncludes`. CI `pnpm install --frozen-lockfile`; `tsc`/`eslint`/`test`/`build`. `pnpm build` 0. 

## Runtime requirements
Node; PostgreSQL via Supavisor session pooler (`DATABASE_URL`/`AUTH_DATABASE_URL`/`WEBHOOK_DATABASE_URL`, `meptor_*`, port 5432 not 6543; `DATABASE_PREPARE` false; pool caps `VERCEL===1`→1); `assertSecureBaseUrl` prod https preview; `auditProductionEnv`; `getWebhookDb` prod `meptor_webhook`; `STORAGE_DRIVER=supabase`. `pnpm start`. `instrumentation` Sentry + `ensureDatabase` (AUTO_MIGRATE prod false). API routes server. 

## Environment validation
`pnpm env:check` `auditProductionEnv`. **Preview must have isolated DB + test Razorpay + non-prod secrets + `meptor_*` + `WEBHOOK_DATABASE_URL` + `DATABASE_IDENTITY_*` + `INTEGRATIONS_ENCRYPTION_KEY` + `BETTER_AUTH_*` + `PLATFORM_ADMIN_EMAILS` non-empty + `STORAGE_DRIVER=supabase` + no prod secrets + no test-only vars.** 

## Health checks
`/api/health`,`/api/health/live`,`/api/health/ready`. **NOTE `proxy` currently blocks unauthenticated `/api/*` not in PUBLIC → 401**; route itself no-auth + no internals + `not_ready` 503. For external unauthenticated probes, add `/api/health*` to `proxy` PUBLIC (documented; **not changed here**; security review). 

## If authorised non-production preview exists (NOT confirmed; nothing deployed)
1. Confirm non-prod; isolated staging DB; test-mode payment; no prod secrets; no prod DB; rate limiting on; health; Sentry `beforeSend`; snapshot. 
2. **Do NOT active-scan** until `STAGING_VALIDATION_RUNBOOK` checklist + disposable + snapshot + exclusions + disposable accounts + rate limits. testssl on authorised preview hostname (no `--noinsecure`). 
3. **Not performed; no preview URL.** 

## Human steps to create preview (not done)
Connect repo to Vercel (human); create Preview env vars (isolated; secrets via Vercel; no prod); `meptor_*` on isolated PG + run migrations + `03-grants` + `04-verify`; `meptor_webhook`; test Razorpay + webhook URL; `WEBHOOK_DATABASE_URL`; `INTEGRATIONS_ENCRYPTION_KEY`; `PLATFORM_ADMIN_EMAILS`; `BETTER_AUTH_*` https preview; `SUPABASE_*` staging; `SENTRY` test; `pnpm env:check`; build; then controlled checks. **No deploy from this task.** 

## Status
LOCAL BUILD VERIFIED. **Vercel preview NOT created/tested; production NOT verified.** 
