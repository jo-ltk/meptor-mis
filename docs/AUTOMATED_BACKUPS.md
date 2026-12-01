# Automated backups (GitHub Actions)

Workflow: [`.github/workflows/supabase-backup.yml`](../.github/workflows/supabase-backup.yml) · scripts: [`scripts/backup/`](../scripts/backup/)
Manual procedures, Supabase PITR and disaster recovery stay in [BACKUP_RESTORE.md](BACKUP_RESTORE.md).

Based on [slowfound/supabase-database-backup](https://github.com/slowfound/supabase-database-backup). It uses the same three
Supabase CLI dumps, but with these differences:
- Dumps are **never committed** to the repo.
- It does **not** run on push or pull request.
- Every backup is validated, checksummed, compressed and encrypted, then kept as a private workflow artifact.

## What runs

| When | Daily at 20:17 UTC (01:47 IST), and manually via *Actions → Supabase backup → Run workflow* |
|---|---|
| **Database job** | `supabase db dump` three times → `roles.sql`, `schema.sql`, `data.sql` → validate → `SHA256SUMS` → tar.gz → GPG AES-256 → artifact `meptor-db-<UTC stamp>` → restore test |
| **Storage job** | `pnpm storage:backup` (bucket `mis-imports`, writes `manifest.json` with a SHA-256 per file) → offline re-hash → encrypt → decrypt round trip → artifact `meptor-storage-<UTC stamp>` |
| **On failure** | Opens a GitHub issue labelled `backup-failure`, or comments on the open one. Optionally posts to a chat webhook. GitHub also e-mails the workflow owner. |

Each artifact contains the following, and nothing in plaintext SQL:
- `<name>.tar.gz.gpg`: the encrypted archive
- `<name>.tar.gz.gpg.sha256`: its checksum
- for the database only, `<name>.manifest.json` with counts, hashes and the CLI version

**Validation** fails the run when any of these is true:
- a dump file is empty
- `pg_dump` errors appear in the output
- `schema.sql` has fewer than `BACKUP_MIN_TABLES` public tables
- `data.sql` has no or unterminated `COPY` blocks

**Restore test** (every scheduled run; optional when running manually):
1. The runner decrypts the archive it just uploaded and checks `SHA256SUMS`.
2. `supabase db start` starts a **disposable** local Supabase Postgres on the runner. This uses the same image as hosted
   projects, set by `SUPABASE_PG_MAJOR`.
3. The runner restores roles, schema and data in one transaction, with triggers off, as Supabase documents.
4. Every table's row count must equal its `COPY` block, and the public policy count must equal `schema.sql`.

The disposable database is deleted with the runner. Production is only read: by `pg_dump` and by the Storage download.

The database data dump holds only the app's schemas (`public` and `drizzle`). Supabase-managed schemas such as
`storage` and `auth` are left out on purpose: their tables belong to platform roles, so a restore would be refused, and
`storage.objects` rows without their files would make the Storage restore skip every file. Uploaded files, together with
their records, are covered by the separate Storage job and restored with `pnpm storage:backup --restore`.

## One-time setup (repository owner)

1. Create a GitHub **environment** named `production-backup` (Settings → Environments). Limit its deployment branches to
   `main`, and put the secrets there rather than at repository level. Do **not** add required reviewers: they would block the
   nightly schedule.
2. Add the **secrets**:

   | Secret | Value |
   |---|---|
   | `SUPABASE_DB_URL` | Session-pooler connection string, port **5432**: `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`. The runners have only IPv4, so the direct `db.<ref>.supabase.co` host does not work. Use the `postgres` role: the CLI's role dump needs it, and the app roles cannot see every row because of RLS. |
   | `BACKUP_ENCRYPTION_PASSPHRASE` | At least 24 characters; a random 40+ character passphrase is recommended. **Store it in the password manager too: without it no backup can be restored.** |
   | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | For the Storage job. |
   | `BACKUP_ALERT_WEBHOOK_URL` | Optional. Slack or Teams incoming webhook, or Discord; the payload sends both `text` and `content`. |

3. Optional **variables** (Settings → Variables):

   | Variable | Default | Meaning |
   |---|---|---|
   | `BACKUP_ENABLED` | on | `false` skips all jobs |
   | `BACKUP_STORAGE_ENABLED` | on | `false` skips the Storage job |
   | `BACKUP_RETENTION_DAYS` | `30` | Artifact retention, 1 to 90. A manual run can override it. |
   | `BACKUP_MIN_TABLES` | `20` | Validation threshold; raise it as the schema grows |
   | `SUPABASE_CLI_VERSION` | `3.5.0` | Supabase CLI version. It is pinned because `latest` changed the local config format (`config.toml` → `config.jsonc` in 3.x). Test a newer version with a manual run before raising it. |
   | `SUPABASE_PG_MAJOR` | `17` | Must match the production PostgreSQL major version |
   | `SUPABASE_STORAGE_BUCKET` | `mis-imports` | Bucket to back up |

4. Under Settings → Actions → General, check the **artifact retention** limit: the repository limit caps the value above.
5. Run the workflow once by hand and read the job summary.

**Who can download backups:** anyone with read access to the repository can download its artifacts, and on a public
repository that means anyone signed in. That is why every artifact is encrypted. Keep the passphrase out of GitHub, apart
from the secret itself.

GitHub turns off scheduled workflows after 60 days without repository activity. If that happens, re-enable the workflow on
the Actions tab.

## "Back up now" button (this PC only)

Administration → **Backups** has a **Back up now** button. It writes the same kind of encrypted backup to a folder on the
computer that runs the app: `meptor-db-<stamp>.tar.gz.gpg`, its `.sha256` and a `.manifest.json`. You can tick a box
to include the uploaded files as well.

It calls `pg_dumpall` and `pg_dump` directly: the Supabase CLI wraps the same tools but needs Docker. It saves
`roles.sql` (application roles with the `meptor_` prefix only, no passwords), `schema.sql` (schemas `public` and
`drizzle`, no owners or grants) and `data.sql`. The archive layout is identical to the nightly backup, so it restores
with the same `unpack.sh` and `db-restore.sh` steps below. Run `docs/production/03-grants-after-migration.sql` after a
restore to put the grants back.

The button works only when **all** of these are true. Otherwise the page lists what is missing:
- the app is opened as `http://localhost`;
- the app is not running on Vercel;
- the following settings are in `.env.local` (never commit them):

| Setting | Value |
|---|---|
| `LOCAL_BACKUP_ENABLED` | `1` |
| `BACKUP_DATABASE_URL` | Session-pooler URL (port 5432, `postgres` role), the same value as the GitHub secret `SUPABASE_DB_URL` |
| `BACKUP_ENCRYPTION_PASSPHRASE` | The **same** passphrase as the GitHub secret, so every backup opens with one passphrase |
| `BACKUP_LOCAL_DIR` | Optional output folder, outside the repository; default `<home>\meptor-backups` |
| `PG_BIN_DIR`, `BACKUP_GPG_PATH` | Optional tool locations. The defaults are `C:\Program Files\PostgreSQL\18\bin` and Git for Windows' `gpg.exe` |

Restart the app after editing `.env.local`. The production environment check (`pnpm env:check`) rejects these settings,
so the button can never be switched on for the live site. Each run is written to the Audit log (`backup.local_run`, or
`backup.local_failed` if it fails).

## Restore from an artifact

Do this on Linux, macOS or Git Bash. You need `gpg`, `sha256sum` and `psql`, plus the Supabase CLI to start a local target.

1. Download the artifact (Actions → run → Artifacts, or `gh run download <run-id> -n meptor-db-<stamp>`) into a folder
   **outside the repository**.
2. Decrypt and verify:
   ```bash
   read -rs BACKUP_ENCRYPTION_PASSPHRASE && export BACKUP_ENCRYPTION_PASSPHRASE
   bash scripts/backup/unpack.sh ~/restore/meptor-db-<stamp>.tar.gz.gpg ~/restore/db
   unset BACKUP_ENCRYPTION_PASSPHRASE
   ```
   This checks the outer `.sha256`, decrypts (GPG rejects a wrong passphrase or a modified file), then checks every file
   against `SHA256SUMS`.
3. Pick a target. It must be **new and empty**: a new Supabase project, or a local one started with `supabase start`.
   **Never use production.** The script enforces this:
   - it refuses the backup source URL;
   - it refuses any database whose `public` schema already has tables;
   - for a hosted Supabase target it also requires `ALLOW_SUPABASE_TARGET=1`.
4. Restore and verify:
   ```bash
   bash scripts/backup/db-restore.sh ~/restore/db "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
   # new hosted project (session pooler):
   ALLOW_SUPABASE_TARGET=1 bash scripts/backup/db-restore.sh ~/restore/db "postgresql://postgres.<new-ref>:<pw>@aws-0-<region>.pooler.supabase.com:5432/postgres"
   ```
5. The role dump has **no passwords**. Set new passwords for `meptor_app`, `meptor_auth` and `meptor_migrator`, then run
   `docs/production/03-grants-after-migration.sql` and `04-verify.sql` (see BACKUP_RESTORE.md, sections 4 and 5).
6. Files: download `meptor-storage-<stamp>` and `unpack.sh` it to `~/restore/files`. Create a **new, empty private** bucket,
   then run `pnpm storage:backup ~/restore/files --restore --bucket <new-bucket>`. This never overwrites a file, and it
   re-downloads each upload to check its hash.
7. Point a local app at the restored copy and sign in, as in BACKUP_RESTORE.md section 4 step 5.
8. Delete the plaintext `~/restore` folder: it holds personal data and password hashes.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `Secret ... is not set` | Add the secret to the `production-backup` environment (setup step 2). |
| Connection refused or timeout during the dump | Use the session pooler on port 5432, not the direct host (IPv6) or the transaction pooler on 6543. |
| `VALIDATION FAILED: ... public tables` | The dump is incomplete, or `BACKUP_MIN_TABLES` is set too high. |
| Restore test: `can't read supabase/config.toml` | The CLI was upgraded to 3.x, which writes `config.jsonc`. The workflow handles both formats; pin `SUPABASE_CLI_VERSION` to a version you have tested. |
| Restore test: `role ... does not exist` or permission errors | The disposable image's major version differs from production (`SUPABASE_PG_MAJOR`), or the CLI changed its dump format. Pin `SUPABASE_CLI_VERSION`. |
| Restore test: `MISMATCH` | A table lost rows during the restore. Treat that backup as unusable and investigate before the next run. |
