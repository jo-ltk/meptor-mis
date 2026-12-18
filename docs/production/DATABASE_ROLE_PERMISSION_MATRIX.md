# Database Role & Permission Matrix

**Real PostgreSQL 18.7 `meptor_mis_test`.** Not owner-substitution. Reconfirmed `pg_roles`. No secrets. 

## Role attributes (all four verified)
`meptor_app`, `meptor_auth`, `meptor_migrator`, `meptor_webhook`: `rolsuper=f`, `rolbypassrls=f`, `rolcreatedb=f`, `rolcreaterole=f`, `rolreplication=f`, `rolinherit=t`, `rolcanlogin=t`. **No SUPERUSER, no BYPASSRLS, no CREATEDB/CREATEROLE/replication. No unintended ownership** (app roles own no tables; `meptor_migrator` owns schema/tables/functions; not `postgres`). No accidental default privileges for app roles (`pg_default_acl`; `ALTER DEFAULT PRIVILEGES` only intended). No unintended sequence privileges (app `USAGE,SELECT` only, not UPDATE; no app `UPDATE` sequences). No PUBLIC data access (`REVOKE ... FROM PUBLIC`; `anon`/`authenticated` no access; `app_*` SECURITY DEFINER no PUBLIC exec after 0031). 

## Matrix
| Operation | meptor_app | meptor_auth | meptor_migrator | meptor_webhook |
|---|---|---|---|---|
| Tenant reads | RLS `app_current_org_id`; no `identity_verification_keys`; org-scoped | No (auth tables only) | migration/admin + not-FORCE + `app_platform_*` owner | No tables; `app_webhook_*` only |
| Tenant writes | RLS `WITH CHECK` org; append-only `billing_events`; role-gated app + platform `app_platform_*`; P9-DB-004 `subscription_plans` noted | No | migration/admin | No; `app_webhook_*` only |
| `billing_events` | `SELECT,INSERT` RLS org; no UPDATE/DELETE | No | `app_webhook_*`+`app_platform_billing_overview` owner | No (insert via `app_webhook_*` SECURITY DEFINER) |
| `billing_webhook_events` | No | No | `app_webhook_claim_event`/`app_webhook_mark_event` owner | No tables; SECURITY DEFINER only |
| `subscription_plans` | `SELECT,INSERT,UPDATE,DELETE` from the broad grant in `03-grants-after-migration.sql` (not narrowed; 0030 keeps app DML because `createPlan`/`updatePlan`/`deactivatePlan` write as `meptor_app`). Writes gated only in the app by `requirePlatformAdmin` (**P9-DB-004**). `DELETE` is never used by the code. No RLS | No | migration; authorised admin | No |
| `app_rate_limits` | `SELECT,INSERT,UPDATE,DELETE` + `app_rate_limits_app` RLS(true) (atomic; not org data) | No | migration | No |
| `platform_admins` | No table; `app_platform_admin_ensure_self`+`app_platform_admin_assert` | No | owner | No |
| Auth tables (`user`,`session`,`account`,`verification`,`rate_limit`,`two_factor`) | No (auth uses `meptor_auth`; `app_*` read `user.role`/banned via SECURITY DEFINER); `session.activeOrganisationId` via `meptor_auth` | `SELECT,INSERT,UPDATE,DELETE` on those + `rate_limit`; + `app_*` exec | migration | No |
| `identity_verification_keys` | No; `app_verified_claims` SECURITY DEFINER reads; can't read key; can't insert | No | owner | No |
| `audit_logs` | insert + `audit_logs_insert`; read `audit:view`; no rewrite; `app_platform_set_organisation_status` | No | migration | `app_webhook_*` `billing_events` not audit_logs |
| `organisations`/`organisation_members`/... | org-scoped RLS; direct membership reads self-only; Team uses `app_list_organisation_members` and `app_manage_organisation_member` (owner/admin in verified active org; management enforces owner/admin safeguards); `app_resolve_user_org`,`app_create_organisation`,`app_org_accept_invitation`,`app_platform_*`; no cross-tenant | No | migration + `app_platform_*` owner | `app_webhook_resolve_subscription` trusted |
| **Migration DDL** | **No** | **No** | **Yes** (`meptor_migrator`, `DATABASE_MIGRATION_URL` not on web; `AUTO_MIGRATE` prod false) | **No** |
| **Webhook functions** | No `app_webhook_*`; `REVOKE` | No | owner `app_webhook_*` | `GRANT EXECUTE` 8 `app_webhook_*` only |
| **Platform functions** | `app_platform_*` `GRANT EXECUTE`; signed+`app_platform_admin_assert`+`platform_admins`; no PUBLIC | No | owner | No |

## SECURITY DEFINER privilege review (all functions; no PUBLIC; fixed `search_path`; schema-qualified; restricted args; no unrestricted dynamic SQL)
Owner `meptor_migrator`. `app_*` `REVOKE PUBLIC` + targeted. **0031** revokes PUBLIC on 8 helpers. **No BYPASSRLS.** Evidence `docs/security/phase-9/evidence/security-definer-functions.json`. Real PostgreSQL `04-verify.sql` + `security-postgres-check`. 

## Verification queries (`docs/production/04-verify.sql`, run as owner)
roles all false; no table without RLS (except `identity_verification_keys`,`billing_webhook_events`,`subscription_plans` by design + 0030 `billing_events` now RLS); `meptor_migrator`; `meptor_auth` minimal; `anon/authenticated` none; no BD delete; `identity_verification_keys` no app read; `app_*` no PUBLIC exec; `app_webhook_*` no app; `app_platform_*` no PUBLIC. 

## Created role? No new role. 
