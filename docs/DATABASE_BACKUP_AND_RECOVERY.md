# Database Backup and Recovery

## Automated Backups

Daily encrypted backups are configured in `.github/workflows/supabase-backup.yml` (schedule: `17 20 * * *` UTC / `01:47 IST`).

- **Scope**: PostgreSQL roles, schema, and data + Supabase Storage bucket.
- **Encryption**: GPG-encrypted `.tar.gz.gpg` artifacts with SHA-256 checksums.
- **Retention**: Configurable via `BACKUP_RETENTION_DAYS` (default 30 days, max 90 days).
- **Automated Restore Test**: Workflow supports `restore_test: true` into a disposable database.

See `docs/AUTOMATED_BACKUPS.md` for full secret configuration (`SUPABASE_DB_URL`, `BACKUP_ENCRYPTION_PASSPHRASE`).

## Proposed Recovery Objectives (Requires Approval)

- **RPO (Recovery Point Objective)**: 24 hours (daily automated backup; or PITR if enabled on Supabase Pro).
- **RTO (Recovery Time Objective)**: 2 hours for full database + storage restoration.

## Recovery Procedure

1. **Never restore over the live production database** without explicit incident commander approval.
2. Provision or target an isolated recovery database.
3. Download the latest verified `.tar.gz.gpg` artifact and `.sha256` from GitHub Actions.
4. Verify checksum and decrypt using `BACKUP_ENCRYPTION_PASSPHRASE`.
5. Restore roles, schema, and data into the target database.
6. Run post-restoration validation:
   - Verify row counts on `organisations`, `user`, `subscriptions`, `billing_invoices`.
   - Verify PostgreSQL RLS policies are enabled and enforced.
   - Verify `meptor_app` and `meptor_auth` roles cannot bypass RLS.
