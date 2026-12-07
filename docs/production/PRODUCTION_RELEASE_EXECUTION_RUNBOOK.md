# Production Release Execution Runbook

**PREPARED, NOT EXECUTED. No production. No deploy. Human authorised.** Supersedes/refs `PRODUCTION_MIGRATION_EXECUTION_RUNBOOK`. Razorpay deferred (`RAZORPAY_DEFERRED_INTEGRATION_REGISTER`). 

## 1 Pre-release Git
branch; HEAD; review `git status` + `git diff`; no secrets staged; `.env*` gitignored; no `.env.test.local`/`.env.production.local`. 
## 2 Authorised backup
`FINAL_BACKUP_RECOVERY_RUNBOOK`; `supabase-backup`; `pg_dump`+`SHA256`+GPG; snapshot; `RPO/RTO proposed`. 
## 3 Migration approval
**Human approval required.** The current source journal contains 42 contiguous migrations (`0000`–`0041`). Rehearse the exact release range on an isolated disposable copy (fresh + upgrade + grants + `04-verify`) before any shared database migration. No production migration is authorized here.
## 4 Migration order
First verify the database identity, migration ledger and required roles. If roles are genuinely absent on a fresh setup, create them before migrations using the approved one-time script; never run it against existing roles. Then: **backup → reviewed build without promotion → `pnpm db:migrate` → `03-grants-after-migration.sql` → `04-verify.sql` → `schema:check` → promote after approval.** Run migrations as `meptor_migrator` from a trusted machine; keep `DATABASE_MIGRATION_URL` off the web runtime and `AUTO_MIGRATE` disabled in production. Migration `0041` revokes older pending duplicates before creating its partial unique index; record and approve that data effect.
## 5 Database role verification
`DATABASE_ROLE_PERMISSION_MATRIX`,`04-verify`; no super/bypass/createdb/createrole/replication; no app ownership; `meptor_*`; no PUBLIC. 
## 6 Grant application
`03-grants`; re-apply `0030/31`; `app_webhook_*`;`app_platform_*`;`app_rate_limits` `0032`;`identity_verification_keys`. 
## 7 Identity-key registration
`DATABASE_IDENTITY_HMAC_KEY`+`DATABASE_IDENTITY_KEY_ID`, owner `identity_verification_keys`,`kid`, not printed. 
## 8 Environment validation
`auditProductionEnv`+`pnpm env:check`. `ENVIRONMENT_CONFIGURATION_MATRIX`. `NODE_ENV=production`. 
## 9 Integration encryption
`INTEGRATIONS_ENCRYPTION_KEY` required; no `dev-only`; key sep; rotation. 
## 10 Platform-admin allowlist
`PLATFORM_ADMIN_EMAILS` non-empty prod; `platform_admins`. 
## 11 Webhook connection
`WEBHOOK_DATABASE_URL=meptor_webhook`, no tables,`app_webhook_*`,`proxy` PUBLIC,`RAZORPAY_WEBHOOK_SECRET`(not live; **Razorpay deferred**). 
## 12 Test-mode payment
**Razorpay deferred; prod `PAYMENT_PROVIDER`...; not live; not this phase.** 
## 13 Health
`/api/health{,/live,/ready}` + `proxy` note; `auditProductionEnv`. 
## 14 Auth smoke
sign-in/out, CSRF, cookie, org. 
## 15 Tenant-isolation smoke
`security-postgres-check`,`app_current_org_id`,`0030`,`meptor_*`. 
## 16 Billing permission smoke
`P9-RBAC-BILLING-001`,`app_webhook_*`,`app_platform_*`,`app_current_org_id`,`0033/34`. (provider deferred.) 
## 17 Monitoring verification
Sentry `beforeSend`,`sanitizeAuthLog`,`app-webhook`,`app_rate_limits`,alerts (`MONITORING_AND_ALERTING_READINESS`). 
## 18 Rollback / forward recovery
no invented reverse; snapshot + `migrate`+`03-grants`+`04-verify`+forward; idempotent; **tested forward; not safe-reverse w/o snapshot; not prod.** 
## 19 Incident contact + ownership
`docs/INCIDENT_RESPONSE_RUNBOOK`,`ACCEPTED_RESIDUAL_RISK_REGISTER`. 
## 20 Human approval
Go/No-Go `PRE_PRODUCTION_GO_NO_GO`,`PRE_PRODUCTION_FINAL_REPORT`. 

**Not executed.** 
