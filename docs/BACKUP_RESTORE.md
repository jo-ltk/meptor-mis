# Backup and restore (production)

Two things hold Meptor's data, and they are backed up **separately**:

| What | Where | Backed up by |
|---|---|---|
| Database (all records, users, audit log) | Supabase PostgreSQL | Supabase backups **plus** your own `pg_dump` file |
| Uploaded spreadsheets (may contain personal data) | Supabase Storage bucket `mis-imports` | **Not** included in database backups. Use `pnpm storage:backup` |

Everything on this page is **prepared, not yet rehearsed on the real project**. The restore drill in section 4 must be done
once before go-live **[verify live]**. Never commit, e-mail or paste backup files or passwords; keep backups encrypted and
outside Git and outside the web host.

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
2. Restore as the owner role:
   ```powershell
   $env:PGPASSWORD = "<TARGET MIGRATOR PASSWORD>"
   pg_restore --no-owner --no-acl --exit-on-error `
     --host <target host> --port 5432 --username meptor_migrator.<target-ref> --dbname postgres "meptor-<stamp>.dump"
   Remove-Item Env:PGPASSWORD
   ```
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
