# Database Release Readiness

**Phase 9.2. No production migration executed.** Disposable `meptor_mis_test` only. Branch `feature/phase-8-production-readiness`, HEAD `e8020e3…`. 

## Migration chain
Full `drizzle/0000…0032`. `drizzle/meta/_journal.json` **33 entries** (idx 0–32). `tests/pg/migrations.suite` `migrate()` fresh + no-op + journal/files + schema match. **Fresh database rehearsal + `pnpm test:pg` = 188 passed.** Production upgrade rehearsal 0014→latest preserved (rehearsal.suite + pending list updated incl 0030/0031/0032). 

### Phase 9.1 migrations (inspected)
- **0030** `billing_tables_rls_and_least_privilege`: `billing_events ENABLE RLS` + `app_select`(org=`app_current_org_id`) + `app_insert`(WITH CHECK org=`app_current_org_id`); append-only; `REVOKE UPDATE/DELETE` app + `GRANT SELECT,INSERT`; `REVOKE ALL billing_webhook_events FROM meptor_app/meptor_auth/meptor_webhook`; `billing_events` `REVOKE`+grant; `subscription_plans` **not** touched (P9-DB-004). `--> statement-breakpoint`; conditional roles for PGlite + real PG. **Not FORCE** (owner `app_webhook_*`/`app_platform_*` SECURITY DEFINER preserved). 
- **0031** `revoke_public_security_definer_execute`: `REVOKE ALL ON FUNCTION ... FROM PUBLIC` (8 `app_user_role`,`app_assigned_*`,`app_invoice_has_allocations`); `GRANT EXECUTE ... TO meptor_app` (conditional); not `meptor_auth`/`meptor_webhook`. 
- **0032** `app_rate_limits`: `key text pk`,`count`,`window_start`; `ENABLE RLS`; `app_rate_limits_app TO meptor_app USING(true)`; `REVOKE PUBLIC`+grant app; atomic `INSERT...ON CONFLICT`. 
### Order
Migrations first; **then** `docs/production/03-grants-after-migration.sql` (run after every migration; re-applies revokes after broad grant; `to_regclass`/`pg_roles` guarded); `ALTER DEFAULT PRIVILEGES`; `04-verify.sql`. 

## Migration ordering / idempotency
`_journal` contiguous; `migrate()` no-op re-run; `DROP POLICY IF EXISTS` + `CREATE`; `DO` guards; `IF NOT EXISTS`; `REVOKE` repeatable; no silent privilege removal; no app-role ownership. Fresh + existing verified on disposable. 

## 6.2 billing_events
RLS on; tenant `app_current_org_id`; SELECT org-scoped; INSERT `WITH CHECK` org-scoped; UPDATE/DELETE denied (no policy + revoked); append-only; `meptor_app SELECT,INSERT`; `app_webhook_*` owner `meptor_migrator` preserved; platform `app_platform_billing_overview` preserved; repro cross-tenant→0/denied; **188 + 79**. 
## 6.3 billing_webhook_events
Not org-scoped; `ENABLE` not needed; `REVOKE ALL` app/auth/webhook; only `app_webhook_claim_event`/`app_webhook_mark_event` SECURITY DEFINER (owner); `ON CONFLICT(provider,provider_event_id)` idempotent + retry `FOR UPDATE`; A-04 **10** + **188**. 
## 6.4 subscription_plans
Global catalogue; app `SELECT`; `requirePlatformAdmin` `createPlan`/`updatePlan`/`deactivatePlan` (`src/lib/billing/plans.ts`); no revoke to avoid breaking; **P9-DB-004 accepted**; recommend `app_platform_*_plan` + revoke (`ACCEPTED_RESIDUAL_RISK_REGISTER`). 
## 6.5 PUBLIC EXECUTE
0031 verified `public_exec_security_definer=0`; app-role exec preserved; webhook `app_webhook_*` only; platform `app_platform_*` signed; no anonymous broken; **188 + 79 + A-05**. 
## 6.6 app_rate_limits
atomic; unique key; expiry `window_start`; reset; `app_rate_limits_app`; `REVOKE PUBLIC`; no direct app beyond grant; retention recommend periodic `DELETE WHERE window_start < now()-interval` (cleanup; not required for correctness); index pk; no tenant bypass (trusted keys); **0032 + tests + 188**. 
## 6.7 Fresh rehearsal
`resetSchema` + `migrate` + PART2 + `part2Sql`; `04-verify`; `artifacts/release-qa`; **188**; not production. 
## Role verification
`pg_roles`. See `DATABASE_ROLE_PERMISSION_MATRIX.md`. 
