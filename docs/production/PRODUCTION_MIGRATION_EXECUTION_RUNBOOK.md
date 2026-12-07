# Production Migration Execution Runbook

**PREPARED, NOT EXECUTED. No production migration run. Human DBA authorisation required.** 

## Required DBA privileges
`meptor_migrator` (non-superuser owner; `DATABASE_MIGRATION_URL`, **not on web**); can `CREATE/ALTER` schema + `REVOKE/GRANT`; use the one-time `01-create-roles(-supabase)` script only for a fresh database before its first migration, and never if any target roles already exist; run `03-grants` after migrations and `04-verify`. **No `BYPASSRLS`.**

## 1. Pre-migration snapshot
Verified disposable; **production: authorised snapshot** (`pg_dump`/Supabase backup `supabase-backup`, `restore_test`, GPG, SHA256) to recovery point; `04-verify` before. `RPO/RTO`. 
## 2. Migration set and target ledger
The current source journal has **42 contiguous migrations, `0000`–`0041`**. A historical rehearsal note recorded production at `0014`; a later catalog-only observation inferred `0016`. Neither is a current read of `drizzle.__drizzle_migrations`. The authorised DBA must read and record the target ledger before determining the pending set. If `0016` is confirmed, the expected pending range is `0017`–`0041` (25 migrations); if `0014` is confirmed, it is `0015`–`0041` (27). Do not use either estimate without confirming the actual target and ledger. A fresh database target is `0000`–`0041`, 42 journal entries.
## 3. Ordered steps
1. Confirm project identity, current migration ledger, required roles, and approval; do not infer these from historical reports.
2. Take and verify the authorised pre-migration database and storage backups.
3. Build the reviewed release without promoting it.
4. If this is a genuinely fresh database and required roles are absent, have the DBA create them **before migrations** using the applicable one-time role-creation script. Do not run that script against existing roles; stop and investigate any existing or unexpected role.
5. Run `pnpm db:migrate` from a trusted operator machine as `meptor_migrator` (`DATABASE_MIGRATION_URL` only on that machine; `AUTO_MIGRATE` must not be enabled in production).
6. Run `docs/production/03-grants-after-migration.sql` after migrations; re-apply and verify the revocations/grants for `0030`/`0031`, `app_webhook_*`, `app_platform_*`, `app_rate_limits` (`0032`), and `identity_verification_keys`.
7. Run `docs/production/04-verify.sql`, `pnpm schema:check` against the intended database, and record results.
8. Provision/verify the matching identity-key row and production environment; run approved health and smoke checks; obtain DBA, security, and release-owner sign-off before promotion.
## 4. Identity key registration
`DATABASE_IDENTITY_HMAC_KEY` server-only hex≥32 even + `DATABASE_IDENTITY_KEY_ID`; insert owner-only `identity_verification_keys(key_id,secret octet_length>=32)`; `kid` match; app can't read; `app_verified_claims`. `auditProductionEnv`. `key` never printed. 
## 5. Webhook database role
`meptor_webhook`; `docs/production/04-webhook-and-platform-admin-roles.md`; `scripts/pg/create-test-webhook-role.sql`; no tables; no BYPASSRLS; 8 `app_webhook_*`; `WEBHOOK_DATABASE_URL`; `Razorpay` `RAZORPAY_WEBHOOK_SECRET` (not printed); prod `getWebhookDb`. 
## 6. Integration encryption key
`INTEGRATIONS_ENCRYPTION_KEY` prod required (`auditProductionEnv`+`primaryEncryptionKey`); no `dev-only`; key-separated; `encryptSecret` new key; `decryptSecret` tries list + legacy `BETTER_AUTH_SECRET`; rotation; re-encrypt; no print. 
## 7. Platform admin allowlist
`PLATFORM_ADMIN_EMAILS` **non-empty prod** (`auditProductionEnv`+`isPlatformAdmin` prod fail-closed); `platform_admins` owner; `app_platform_admin_ensure_self` `role=admin`; `app_platform_admin_assert`. 
## 8. Rate-limit table verification
`app_rate_limits` `0032`; `pk`; atomic; `app_rate_limits_app`; `REVOKE PUBLIC`; `04-verify`; cleanup optional; `app_rate_limits` not org; trusted keys. 
## 9. RLS verification
`04-verify`; no table without RLS except documented; `app_current_org_id`; `app_verified_claims`; `app_user_role`; `billing_events` `0030`; `append-only`; `meptor_*`. 
## 10. Billing verification
`billing_events` RLS append-only; `billing_webhook_events`; `subscription_plans` (P9-DB-004 note); `app_webhook_*`; `app_platform_*`; `organisation_subscriptions`; `app_webhook_apply_payment_captured` org-match+amount+currency+not-paid-without-sig+no invoice-ownership; P9-RBAC-BILLING-001 `org:members:manage`. 
## 11. Health endpoint verification
`/api/health{,/live,/ready}`; no internals; 503; **`proxy` auth note**; `auditProductionEnv`. 
## 12. Rollback / forward recovery
**No invented reverse and never disable RLS.** For a failed release, prefer the approved snapshot/restore procedure or a reviewed forward fix. After a restore or approved migration, re-apply `migrate`+`03-grants`+`04-verify` and verify the `0030/0031/0032` restrictions. **Not safe-reverse without a tested snapshot.**
## 13. Post-migration smoke tests
Run `pnpm test:pg` and `pnpm test:e2e:pg` only against the positively verified local disposable `meptor_mis_test`; both suites prepare/reset that database and are **not staging or production tests**. Run `pnpm test` on the reviewed release commit. Staging validation requires a separately authorised, isolated staging target and its own non-destructive smoke procedure (`04-verify`, health, sign-in, organisation isolation, imports, and approved integration checks). This runbook records no current passing result for those gates.
## 14. Human sign-off
Go/No-Go `PRE_PRODUCTION_GO_NO_GO.md`; DBA + security + release approval. 

**Not executed on production.** 
