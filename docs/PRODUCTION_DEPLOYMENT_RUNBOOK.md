# Production Deployment Runbook

Status (2026-12-07): **procedure only; not executed on staging or production.** The current source journal contains 42 contiguous migrations, `0000`–`0041`. Prior rehearsal evidence covers earlier ranges only. The production level `0016` is an older inference from catalog objects, not a verified current migration ledger; staging acceptance through `0041` is also unverified. Confirm the target database and its ledger with the authorised DBA before calculating pending migrations. See `release/DATABASE_MIGRATION_COMPATIBILITY.md` and `release/ROLLBACK_AND_RECOVERY_RUNBOOK.md`. Detailed DBA steps: `production/PRODUCTION_MIGRATION_EXECUTION_RUNBOOK.md`.

## Hosting Architecture

- **Platform**: Vercel (`vercel.json` pinned to `sin1` region), project `meptor-mis`
- **Database**: Supabase PostgreSQL (session pooler on port `5432`, restricted runtime roles `meptor_app` and `meptor_auth`, plus `meptor_webhook`; migrations as `meptor_migrator`)
- **Storage**: Supabase Storage (`STORAGE_DRIVER=supabase`)

## Go / no-go gates (all must be true)

1. Owner has confirmed which Supabase project production uses (Vercel hides Sensitive variables; check the dashboard) and that staging is `cgswknpladbtlwzfyxby` only.
2. Staging has been migrated through `0041` and accepted. **Not yet done; no staging database was verified for this release.**
3. A fresh production dump exists outside the repository **and** has been restored once into a scratch database with equal row counts.
4. The release is a **reviewed commit built from a clean worktree** (never the shared main folder: it holds other people's uncommitted work). Commit order proposal: `release/MILESTONE_3_COMMIT_MANIFEST.md`.
5. CI is green on that commit (`.github/workflows/ci.yml`), and `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:pg`, `pnpm test:e2e:pg` pass on it.

## Pre-deployment checklist

1. Validate production environment variables: `pnpm env:check <file>`. Required in production: `BETTER_AUTH_URL` (https), `BETTER_AUTH_SECRET`, `DATABASE_IDENTITY_HMAC_KEY` + key id (never change them), `INTEGRATIONS_ENCRYPTION_KEY`, non-empty `PLATFORM_ADMIN_EMAILS`, `WEBHOOK_DATABASE_URL` (role `meptor_webhook`).
2. `DATABASE_MIGRATION_URL` must **not** be set in Vercel runtime variables; `AUTO_MIGRATE` must not be `true`.
3. Remove staging-profile variables from Vercel Production (`MEPTOR_ENV`, `STAGING_AI_MOCK` were seen there on 2026-12-06).
4. Production has its own `BACKUP_DATABASE_URL`; a production backup must never run with the staging value.

## Controlled Migration Sequence

1. Backup: `pg_dump --format=custom --schema public --schema drizzle` through `BACKUP_DATABASE_URL` (or the backup workflow `.github/workflows/supabase-backup.yml`); verify the file restores.
2. Build the deployment without promoting it: `vercel deploy --prod --skip-domain` from the clean worktree.
3. Read the migration ledger and verify the database identity before choosing the pending set. Confirm required roles first; `01-create-roles-supabase.sql` is a one-time fresh-setup script and must not be run if any of its roles already exist. From a trusted operator machine with `DATABASE_MIGRATION_URL` (role `meptor_migrator`) set, run `pnpm db:migrate` only after approval. The source target is `0000`–`0041`; migration `0041` revokes older duplicate pending invitations before adding the unique index, so it has a data effect as well as a schema change.
4. Run `docs/production/03-grants-after-migration.sql`, then `docs/production/04-verify.sql`.
5. `pnpm schema:check --database-url-env <VAR>` must report COMPATIBLE.
6. Promote the deployment.

## Post-Deployment Verification

1. `GET /api/health/live` returns `200`; `GET /api/health/ready` returns `200` with `"database":"ok"`.
2. Sign in, switch organisation, open one list per module, one import preview.
3. **Two-organisation check** (new in Milestone 3): as an administrator of organisation A, User management must list only A's members; an administrator of B must not see them.
4. Monitor Sentry for new exceptions for the first hours.

## If something goes wrong

Do not improvise a down-migration and never disable RLS. Follow `release/ROLLBACK_AND_RECOVERY_RUNBOOK.md` (promote the previous deployment; restore the dump into a new project only if needed).
