# Final Backup & Recovery Runbook

**Disposable verification done; production restore BLOCKED (no authorised prod).** RPO/RTO proposed (not guaranteed). 

## RPO / RTO (proposed, pending approval)
**RPO 24h** daily backup + optional Supabase PITR (Pro); **RTO 2h** full DB+storage restore. **Not a guarantee.** App-local `meptor-*`. 
## Backup cadence
GitHub `supabase-backup.yml` daily `17 20 * * *` + dispatch; `restore_test:true`; `include_storage`; `BACKUP_RETENTION_DAYS` 30(1-90); `meptor-`; `production-backup` env. App `local-backup` (`LOCAL_BACKUP_ENABLED`, local-only, GPG AES-256+SHA256, `pg_dump`, refuses Vercel/non-localhost, `settings:manage`, `mkdtemp`+`finally rm`, `redact`, `PGPASSWORD` env, `no-role-passwords`, `not committed`). 
## Encryption / retention
GPG symmetric **AES-256** + `s2k-digest SHA512` + `s2k-count`, `SHA256SUMS`, `sha256` proof, `gpg --pinentry-mode loopback` + `--passphrase-file`, not committed, private artifacts, `BACKUP_ENCRYPTION_PASSPHRASE`, `SUPABASE_DB_URL`, GitHub secrets, `persist-credentials:false`, `contents:read`. Retention docs. `docs/AUTOMATED_BACKUPS.md`. 
## Backup commands (documented, NOT production-run)
`scripts/backup/{db-dump,db-restore,db-validate,pack,unpack,verify-storage-manifest}`; `local-backup`; `pg_dump`/`pg_dumpall --no-role-passwords --no-owner --no-privileges public,drizzle`. 
## Restore responsibilities + escalation
DBA owner; `docs/INCIDENT_RESPONSE_RUNBOOK.md`; `docs/DATABASE_BACKUP_AND_RECOVERY.md`. Snapshot before restore; restore to **disposable** first; verify then promote. **No production restore here.** 
## Recovery validation + migrations consistent
`pg_restore --list`; `04-verify.sql`; `migrate()` no-op only after applying the approved pending set; current source `_journal` is **42 contiguous entries (`0000`–`0041`)**. Older journal counts are historical, not the current release target. Confirm the restored target's ledger, run migrations through `0041` where approved, then re-apply `03-grants` and verify (including the `0030/0031/0032` restrictions). Migration `0041` can revoke duplicate pending invitations, so retain the pre-migration backup and review its data effect.
## Disposable test evidence (this task; reproducible)
- `pg_dump` snapshot pre-test (no secrets). 
- full logical SQL snapshot (546KB) + custom `-Fc`. 
- `pg_restore --list` **799** entries. 
- reversible scratch restore `leads` 11↔11 `data_match`; scratch dropped; cleaned. 
- `local-backup` `pack` gpg-decrypt+sha256; `tests/local-backup`,`tests/backup-workflow`. 
- restored app health would require running app against restored disposable (documented; **not claimed**). 
- `meptor_migrator` no CREATEDB → scratch-schema restore; not second DB. 
## Production restore (BLOCKED)
Needs authorised prod snapshot + disposable target + `meptor_migrator` + keys + `auditProductionEnv` + `03-grants` + `04-verify` + app health + **human sign-off. NOT TESTED.** 
## Failure reporting
`app-webhook...`,`audit backup.local_failed`,`Sentry`,`LocalBackupError` safe,`redact`. 
