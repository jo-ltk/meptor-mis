# Phase 9.13 — Logging, Monitoring, Incident Response & Backup/Recovery

## Logging
- **No passwords in logs.** `sanitizeAuthLog` (Better Auth logger; `params:`→`[redacted]`; `[A-Za-z0-9_-]{24,}`→`[redacted]`; `name`+`code`; ≤500; `console.error/warn/info`). 
- **No HMAC/webhook secrets in logs.** Razorpay secret server-only; signature not logged; `sanitizeAuthLog`; `app-error` digest. 
- **Auth tokens redacted.** session token not logged; `sanitizeAuthLog`; `P9-INFO-SESSION-TOKEN` (not in logs; `/get-session` body returning raw token noted informational, not logged); no `localStorage`. 
- **DB connection strings redacted.** `local-backup.redact()` strips `secretUrl`; `pgEnv` `PGPASSWORD` env not CLI; `console.error` name-only; `friendlyError` no driver detail; `production-env` no echo. `.env*` not committed. 
- **Webhook payloads no unnecessary PII in logs.** `billing_webhook_events.payload_json` stored in DB (audit); `console.error("Error processing Razorpay webhook", error)` server-side; `app_webhook_mark_event` `p_error` DB; `friendlyError`. **P9-DB-003 notes `payload_json` no-RLS read-side hardening.** 
- **Sensitive error details not returned to end users.** `friendlyError`/`apiError`; 500 generic; `app-error` digest; `handleError`; `LocalBackupError` safe. 
- **Critical financial changes auditable.** `audit_logs`,`audit()`,`append-only` history (`bd_*`,`lead_stage_events`,`lead_snapshots`), `app_platform_set_organisation_status`, `app_webhook_*`,`billing_events`,`billing_webhook_events`, backup `backup.local_run`/`backup.local_failed`, `audit` `userId`+`userEmail`+`action`+`entity`+`details`. **P9-DB-001 `billing_events` no RLS.** 
- `audit_logs_insert` requires signed user; `audit` transaction. 
## Monitoring / Sentry
**Sentry `@sentry/nextjs` 11.21.0.** `sentryDsn` `DEFAULT_SENTRY_DSN` public ingest (not secret; `NEXT_PUBLIC_SENTRY_DSN` override; empty disables; `auditProductionEnv` no `NEXT_PUBLIC_*SECRET`; CSP `connect-src` Sentry origin; `buildCsp` adds Sentry origin). `Sentry.init` `tracesSampleRate`; `onRequestError=Sentry.captureRequestError`; `sentry.server`/`edge`. **No `sendDefaultPii:true`.** No `beforeSend` PII scrub added (relies on Sentry defaults + app `sanitizeAuthLog`/`friendlyError`); **recommend `beforeSend` redaction for `Authorization`,`cookie`,`set-cookie`,DB URLs,`app.identity_token`,webhook `x-razorpay-signature`,request body on sensitive routes; server-side release tracking; not a confirmed leak.** `docs/MONITORING_AND_ALERTING.md`. 
**Rate-limit monitoring:** `rate_limit` DB; `rateLimit`; `docs`; `app_webhook_claim_event`; `connection-cap`. 
**Health:** `/api/health`,`live`,`ready` (`P9-INFO-HEALTH`; proxy auth-blocks unauth). `pnpm env:check`,`storage:check`. 
**Security alerts:** `audit`, platform changes, backup failures (`backup.local_failed`), webhook `failed`, `connection-cap`, Sentry. 
## Backup procedures
**`docs/DATABASE_BACKUP_AND_RECOVERY.md`, `docs/AUTOMATED_BACKUPS.md`, `docs/BACKUP_RESTORE.md`, `docs/INCIDENT_RESPONSE_RUNBOOK.md`.** `scripts/backup/{db-dump,db-restore,db-validate,pack,unpack,verify-storage-manifest}`. 
**GitHub `supabase-backup.yml`:** daily schedule + dispatch; `SUPABASE_DB_URL`,`BACKUP_ENCRYPTION_PASSPHRASE`; pg_dumpall `--no-role-passwords`, schema+data `public`+`drizzle`; validate; sha256; **GPG AES-256 + s2k**; not committed; private artifacts; `permissions:contents:read`,`persist-credentials:false`,`environment:production-backup`; `restore_test`. **Not a production claim; not run here.** 
**`src/lib/backup/local-backup.ts`:** `LOCAL_BACKUP_ENABLED=1`, refuse Vercel + non-localhost, `BACKUP_DATABASE_URL`, `BACKUP_ENCRYPTION_PASSPHRASE≥24`, `BACKUP_LOCAL_DIR`, `BACKUP_MIN_TABLES`, `pg_dumpall/pg_dump`, GPG AES-256 + `--pinentry-mode loopback` + `--passphrase-file`, `SHA256SUMS`, `fixSchemaSql`,`filterRolesSql`,`validateDump`, **decrypt + sha256 byte-identical proof**, storage backup `backupBucket`, `redact`, `PGPASSWORD` env, `mkdtemp`+`finally rm`, `settings:manage`. `tests/local-backup`,`backup-workflow`. 
## **Restore test — successful evidence on disposable DB `meptor_mis_test`** (PostgreSQL 18.7 `pg_dump`/`pg_restore`, no production, reversible, no CREATEDB needed)
1. Full logical snapshot `pg_dump --schema-only/--data-only/`-Fc` `--no-owner --no-privileges public` → SQL (**546,276 bytes**) + custom-format `.dump`. 
2. **`pg_restore --list` parses custom dump: 799 entries.** 
3. **Reversible scratch restore:** `CREATE TABLE public.p9_restore_check (LIKE public.leads INCLUDING ALL); INSERT ... SELECT * FROM public.leads;` → `leads` original **11**, restored scratch **11**, **data_match=true**; scratch `DROP TABLE`; cleaned; public schema intact (**60 tables** then back to **59**; my scratch + test artifacts removed; my `p9` sentinels removed). 
4. **App-level:** `local-backup` `pack` gpg-decrypt+sha256 equality; `docs` restore (`scripts/backup/db-restore.sh`); **not** tested against production; **no `meptor_migrator` CREATEDB** so scratch-schema restore used (not second DB) — documented. 
**Conclusion:** logical snapshot + `pg_restore --list` + data round-trip restore **verified on disposable DB**; full GPG/production restore + nightly artifact restore **not run** (no production authorisation / no pg_dump production creds; app local-backup needs `pg_dump`+`gpg`+`BACKUP_*`). **Not claiming production backups reliable merely from scheduled workflow.** 
## Incident response
`docs/INCIDENT_RESPONSE_RUNBOOK.md`. 
## Secrets in this report
None. 
