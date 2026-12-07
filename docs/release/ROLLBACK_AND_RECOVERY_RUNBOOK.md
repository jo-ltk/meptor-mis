# Rollback and recovery runbook

Status: **written and locally rehearsed; never executed against staging or production.** Date 2026-12-06 (Milestone 3), branch `feature/phase-8-production-readiness`.
It consolidates `docs/BACKUP_RESTORE.md` (sections 4-6), `docs/production/FINAL_BACKUP_RECOVERY_RUNBOOK.md`, `docs/production/PRODUCTION_MIGRATION_EXECUTION_RUNBOOK.md` (section 12) and the staging dump/restore done in Milestone 2 (`MILESTONE_2_COMPLETION_REPORT.md` section 11.2). The current source migration set is **0000–0041 (42 entries)**; earlier rehearsal evidence below remains historical and does not establish the current staging or production ledger.

## Ground rules

1. Migrations are additive. **There is no down-migration** and none should be improvised. Recovery is either "promote the previous code" or "restore the pre-migration dump".
2. Never turn row-level security off, drop policies, or delete `drizzle.__drizzle_migrations` rows as a quick fix.
3. Take a fresh dump **immediately before** any migration, on the project that is about to change. Never use a backup configuration pointing at another project (`BACKUP_DATABASE_URL` must name the same project ref as the target; staging and production use separate values).
4. The dump contains personal data and password hashes: keep it outside the repository and private.

## What can go wrong and the matching response

| Situation | Response | Data loss |
|---|---|---|
| Bad code, **no** migration in the release | Vercel: previous Production deployment -> *Promote to Production* (candidate on 2026-12-06: `meptor-oedfmt2d2`; the active one was `meptor-7vddq7e7v`). Re-check `GET /api/health/ready`. | none |
| Bad code, release **included** migrations 0039–0041 only | Promoting the previous deployment is expected to remain schema-compatible: 0039 narrows `user` directory visibility, 0040 adds indexes, and 0041 adds a partial unique index. However, 0041 also revokes older duplicate pending invitations; promoting old code does not restore those invitation statuses. Restore from the pre-migration backup only if restoring that data is required. | No schema rollback; 0041 invitation status updates persist unless restored |
| Bad code, release included 0017-0038 and old code cannot run on the new schema | Restore the pre-migration dump into a **new** project (below), point the old deployment at it. | writes since the dump |
| Migration failed half-way | Drizzle runs each file in a transaction; a failed file leaves the ledger at the previous number. Fix forward (re-run after the cause is removed) or restore the dump. Do not edit files that were already applied anywhere. | none |
| Data deleted/corrupted by a user or bug | Supabase point-in-time recovery to a time before the damage into a **new** project, compare, copy back only the affected rows. | depends |
| Suspected cross-tenant exposure | `docs/INCIDENT_RESPONSE_RUNBOOK.md` playbook 5: revoke sessions (`session` table via the auth role), rotate `BETTER_AUTH_SECRET` and `DATABASE_IDENTITY_HMAC_KEY` **only** with the owner (changing the identity key invalidates search keys, see CLAUDE.md), review `audit_logs`. | none |

## Order of operations for a production release (and its reverse)

Forward: backup -> build with `--skip-domain` from a clean worktree of the reviewed commit -> `pnpm db:migrate` as `meptor_migrator` -> `docs/production/03-grants-after-migration.sql` -> `04-verify.sql` -> `pnpm schema:check --database-url-env <VAR>` -> promote.

Reverse, step by step:
1. Do **not** promote (or promote the previous deployment) - stops the exposure to new code at once.
2. Decide: is the new schema harmless to the old code? 0039–0041 add/restrict schema behavior without requiring the old code to call new APIs, but 0041 changes duplicate invitation statuses. If either compatibility or the data effect is uncertain, test the old build against a restored copy first.
3. If a restore is needed: create a new Supabase project, `pg_restore --no-owner --schema public --schema drizzle` the pre-migration dump, recreate roles with `docs/production/01-create-roles-supabase.sql`, re-run `03-grants-after-migration.sql`, run `04-verify.sql`.
4. Update `DATABASE_URL`, `AUTH_DATABASE_URL`, `WEBHOOK_DATABASE_URL`, `SUPABASE_URL` and keys in Vercel (Sensitive variables cannot be read back; set them again), redeploy. `BETTER_AUTH_SECRET` and `DATABASE_IDENTITY_HMAC_KEY` stay the same so sessions and search keys keep working.
5. Smoke test (health, sign-in, organisation switch, one list per module), then tell users and review the audit log for the window between the dump and the incident.

## Backup and restore recipe (verified locally on 2026-12-06 against a copy of the staging project)

```
pg_dump --format=custom --schema public --schema drizzle --file <outside-repo>/meptor-<env>-<ref>-<timestamp>.dump "$BACKUP_DATABASE_URL"
createdb meptor_restore_test            # disposable local database only
pg_restore --no-owner --dbname meptor_restore_test <dump>
```
Expected restore noise: `supabase_admin` default-privilege statements fail on a local server (the role does not exist). Everything else must restore, and **table row counts must equal the source**. The staging restore and 0017–0038 rehearsal were historical; they do not prove the current 0041 state. Rehearse the exact target ledger through 0041 on a disposable copy before release. The current source journal should contain 42 entries; do not claim 0041 verification without fresh evidence.

## Recovery objectives

No RPO/RTO has been approved by the owner. Supabase automatic backups and PITR depend on the plan of the production project, which has not been checked from this machine. **Open item for the owner.**

## Not verified (blocked on external access)

- A production dump and restore (no production migrator credential; `BACKUP_DATABASE_URL` currently names the staging project).
- A Supabase PITR restore.
- Promotion and rollback in Vercel (read-only metadata was checked; nothing was promoted).
- That the old deployment still works against the 0039 policy on a real hosted database (verified by reasoning and on the local disposable database only).
