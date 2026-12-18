# Backup and restore (production)

Two things hold Meptor's data, and they are backed up **separately**:

| What | Where | Backed up by |
|---|---|---|
| Database (all records, users, audit log) | Supabase PostgreSQL | Supabase backups **plus** your own `pg_dump` file |
| Uploaded spreadsheets (may contain personal data) | Supabase Storage bucket `mis-imports` | **Not** included in database backups. Use `pnpm storage:backup` |

Never commit, e-mail or paste backup files or passwords; keep backups encrypted and outside Git and outside the web host.

**Drill record — 21 Nov 2026 (IST), production project `tbhrexboazmkfhfwbjxz`:**

| Step | Result | Evidence |
|---|---|---|
| `pg_dump` (section 2) from production as `meptor_migrator`, session pooler 5432, pg_dump 18 against server 17.12 | **PASS** | 19 s, 165 KB custom-format archive; `pg_restore --list`: 37 tables + data, 61 policies, 65 FKs, 13 functions |
| Restore into a separate database (section 4) | **PASS** | Throw-away local PostgreSQL 18 cluster (`initdb`, port 55432, database `meptor_restore_drill`), never production and never `meptor_mis_test`. `pg_restore` exit 0 in 2 s, then `03-grants-after-migration.sql` exit 0 |
| Restored data equals production | **PASS** | 42-line fingerprint identical on both sides: 10 migrations, 61 policies, 0 tables without RLS, 114 constraints, 13 functions, and for every one of the 37 tables the exact row count **and** an MD5 of all row contents (UTC, `COLLATE "C"`) |
| File backup `pnpm storage:backup` (section 3) | **PASS** | After fixing a crash (below): 1 file, 40,477 bytes, valid `.xlsx` |
| File **restore** into a bucket | **NOT TESTED** | Needs an empty target bucket/project; awaiting approval |
| App signed in against the restored copy (section 4 step 5) | **NOT TESTED** | Database-level equality was verified instead |
| Supabase automatic backups / PITR / retention (section 1) | **NOT TESTED** | Needs the Supabase dashboard (no management access from this machine) |

Defects the drill found (both fixed in this document/script, not yet committed):
1. **Section 4 step 2 failed as written.** A `--schema public` dump contains `CREATE SCHEMA public`, which already exists in every new
   database, so `pg_restore --exit-on-error` stopped at the first statement. Use the restore list shown in section 4.
2. **`pnpm storage:backup` crashed** (top-level `await` under CommonJS — the same bug fixed earlier in `storage:check`). Fixed by
   wrapping `scripts/backup-storage.ts` in `main()`.

Backups from the drill are kept outside the repository in the local secrets folder (`backups\`). They contain the admin
password hash and must be encrypted or deleted once a password manager / encrypted store is in place. The throw-away cluster is
stopped but its folder is not deleted (deletion awaits approval).

## 0. Automated daily backups (GitHub Actions)
A nightly GitHub Actions workflow dumps roles/schema/data, encrypts them, keeps them as private artifacts and test-restores them into a disposable database; it also backs up the Storage bucket separately. Setup, secrets and the restore-from-artifact steps: [AUTOMATED_BACKUPS.md](AUTOMATED_BACKUPS.md). The manual procedures below remain valid (e.g. before a migration).

## 1. Automatic backups (Supabase)
1. Use a paid plan. Settings -> Database -> Backups: confirm **daily backups** are listed.
2. Recommended: enable **Point-in-Time Recovery** (restore to any minute, not just the last night).
3. Write down the retention period you actually have (plan dependent) in the go-live checklist.

## 2. Your own database backup (before every migration, and weekly)
Use the owner role over the **session pooler (5432)** from your computer. The owner is not blocked by row-level security,
so it sees every row (the app role would not). Use a `pg_dump` at least as new as the server (Supabase -> Settings -> Database
shows the PostgreSQL version).

```powershell
$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$env:PGPASSWORD = "<MIGRATOR_PASSWORD>"
pg_dump --format=custom --no-owner --no-acl `
  --host aws-0-<region>.pooler.supabase.com --port 5432 --username meptor_migrator.<project-ref> --dbname postgres `
  --schema public --schema drizzle --file "meptor-$stamp.dump"
Remove-Item Env:PGPASSWORD
```
Then check the file is not empty and can be listed: `pg_restore --list "meptor-$stamp.dump" | more`.
Encrypt it (for example 7-Zip with AES-256 and a long passphrase, or your company's backup tool) and store it off the laptop.
The `drizzle` schema is included so the migration history comes back with the data.

## 3. File backup (spreadsheets)
```powershell
$env:SUPABASE_URL = "https://<project-ref>.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<service-role key>"
$env:SUPABASE_STORAGE_BUCKET = "mis-imports"
pnpm storage:backup D:\meptor-backups\files
Remove-Item Env:SUPABASE_URL, Env:SUPABASE_SERVICE_ROLE_KEY, Env:SUPABASE_STORAGE_BUCKET
```
It copies every file into the folder, keeping `imports/YYYY/MM/<id>.xlsx` paths, and prints only counts. Run it with the
database backup. The copy/restore logic is unit-tested against a fake server; **[verify live]** run it once for real.
Retention: files hold personal data, so agree with Meptor how long originals are kept and delete old backups accordingly.

## 4. Restore drill (do once before go-live, then every quarter)
**Never restore into the live project.** Restore into a brand-new empty Supabase project (or an empty local PostgreSQL),
and never into the test database `meptor_mis_test`.

1. Create the empty target. On it, run `docs/production/01-create-roles.sql` (the dump contains policies that name the
   three roles, so the roles must exist first).
2. Restore as the owner role. The dump contains `CREATE SCHEMA public`, which already exists on the target, so first make a
   restore list without that one entry (otherwise `--exit-on-error` stops immediately):
   ```powershell
   pg_restore --list "meptor-<stamp>.dump" | Select-String -NotMatch '^\d+; \d+ \d+ SCHEMA - public ' | Set-Content -Encoding ascii restore.list
   $env:PGPASSWORD = "<TARGET MIGRATOR PASSWORD>"
   pg_restore --no-owner --no-acl --exit-on-error --use-list restore.list `
     --host <target host> --port 5432 --username meptor_migrator.<target-ref> --dbname postgres "meptor-<stamp>.dump"
   Remove-Item Env:PGPASSWORD
   ```
   On a plain (non-Supabase) PostgreSQL target, also create `anon` and `authenticated` as `NOLOGIN` roles before step 3,
   because `03-grants-after-migration.sql` revokes from them.
   Do **not** use `--clean` against anything that holds data. (`--no-owner` makes the restoring role, `meptor_migrator`, the owner.)
3. Run `docs/production/03-grants-after-migration.sql` as `meptor_migrator`, then `docs/production/04-verify.sql`.
4. Create a bucket `mis-imports` (private) on the target and run `pnpm storage:backup D:\meptor-backups\files --restore`
   with the target's `SUPABASE_*` values.
5. Point a local copy of the app at the target (`DATABASE_URL` = app role, `AUTH_DATABASE_URL` = auth role), sign in as the
   admin, and check: Dashboard numbers, an import's "download original", Business Development invoices and payments.
6. Delete the drill project and the dump copies you no longer need. Record the date, who did it, how long it took.

## 5. Disaster recovery - if production data is lost or damaged
1. Put the site in maintenance: in Vercel, promote a deployment of a static "back soon" page, or pause the project.
2. Decide the recovery point: Supabase PITR to a time just before the damage (preferred), or your latest `pg_dump`.
3. Restore into a **new** Supabase project as in section 4 (do not overwrite the damaged one - keep it for investigation).
4. Restore the files (section 4, step 4).
5. In Vercel, change `DATABASE_URL`, `AUTH_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` to the new project and
   redeploy. `BETTER_AUTH_SECRET` stays the same, so sessions and storage links keep working.
6. Tell users, then review the Audit log for what happened between the recovery point and the incident.

## 6. Rolling back a bad release
- **Code only** (no migration in the release): Vercel -> Deployments -> previous deployment -> *Promote to Production*.
- **With a migration:** migrations are additive and there is no automatic down-migration. If the old code still works with the
  new schema, promote the old deployment. If not, restore the pre-migration dump into a new project (section 5). Never turn off
  row-level security and never delete migration history as a quick fix.

## 7. Storage orphan cleanup status

No automated object deletion is configured. A dry-run inventory and retention policy must be implemented and reviewed
before any cleanup is enabled. The deployment must treat database lookup failures as an indeterminate result and retain
the file; no production file or backup may be removed solely because a reference lookup failed.

## Local verification update — 21 November 2026

Local backup utilities and integrity checks are present, but a complete database-plus-file restore drill with row counts, hashes and a successful sign-in against the restored copy was not completed in this revalidation. The storage inventory is dry-run only, retains files on database lookup errors, and performs no deletion. Any cleanup implementation must first be reviewed and explicitly approved; production files and backups are out of scope. Do not treat this note as evidence that a production backup was restored.

Final browser verification (21 November 2026): PGlite browser suite **11/11 passed** and real PostgreSQL browser suite **31/31 passed** on disposable `meptor_mis_test`. Two defects discovered during the revalidation were fixed (audit RLS insert context and user-directory test search/pagination assumption). Full direct database evidence still shows no recruitment row policies or verified employee ownership relation. No recruitment RLS migration was created/applied and no production changes were made.

## Final local backup status - 21 November 2026

A prior drill restored the database into a separate local PostgreSQL database and matched row-content fingerprints. The complete requested file recovery workflow remains unverified: no separate private storage restore with hashes and ACL checks, restored-file app download, or sign-in against the restored copy was performed. Supabase PITR/retention also remains unverified. Do not treat the backup utility unit test or a successful file copy as restore evidence.

Local regression gates pass: typecheck, lint (0 warnings), unit 167, PostgreSQL 63, browser 11+31, production audit and build (42 routes). Storage inventory is dry-run/report-only and retains files when database lookups fail. No production restore or deletion occurred.

For the next approved drill: create database and file backups separately; calculate SHA-256 hashes; restore into a new disposable database and private bucket; compare row counts/content fingerprints and file hashes; sign in against the restored copy; verify authorized download and unauthorized/anonymous denial; record commands, versions, hashes, counts and results. Never restore over production or delete existing backups as part of this drill.

## Current production release condition - 21 November 2026

A local database test restore or a database backup alone does not prove production private-file recovery. Before cutover, capture a separate private-storage backup and manifest, restore both database and files into isolated destinations, verify hashes and downloads, and retain the evidence. No live storage restore was performed in the latest local-only work. Keep production untouched until this drill and the migration 0013 identity/grants staging checks pass. See `docs/archive/artifacts/release-qa/FINAL_REMAINING_ISSUES_REPORT.md` for the ordered cutover and rollback procedure.
## Current staging restore status - 21 November 2026

The staging release review at `docs/archive/artifacts/release-qa/STAGING_RELEASE_READINESS.md` supersedes earlier drill claims for this release decision. No staging bucket restore, restored download, manifest/hash verification, or staging DB/key/RLS drill was performed in this task because isolated staging access was not available. The historical drill entries above describe earlier reported activity only; they are not evidence for the current branch's migration 0013 or current staging release. Do not use production resources for the missing checks.

## Separate destination bucket behavior - 21 November 2026

`scripts/backup-storage.ts` now supports restoring a source-bucket manifest into a separately named destination bucket. The manifest continues to record its source bucket; the destination is explicit via `--bucket`, and `--source-bucket` can assert the expected source. Restore refuses existing objects and verifies destination hashes and sizes. Local regression tests passed, including different source/destination names and no-overwrite behavior. This is implementation/test evidence only: no real storage bucket was contacted. The staging operator must use a separate empty private restore bucket and verify authenticated download before any release decision. Never restore over or delete the source files/backups during the drill.