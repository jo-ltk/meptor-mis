# Production Deployment Runbook

## Hosting Architecture

- **Platform**: Vercel (`vercel.json` pinned to `sin1` region)
- **Database**: Supabase PostgreSQL (session pooler on port `5432`, restricted runtime roles `meptor_app` and `meptor_auth`)
- **Storage**: Supabase Storage (`STORAGE_DRIVER=supabase`)

## Pre-Deployment Checklist

1. Confirm CI (`.github/workflows/ci.yml`) is green on the target commit.
2. Validate production environment variables:
   ```bash
   pnpm env:check
   ```
3. Ensure `DATABASE_MIGRATION_URL` is **not** set in Vercel runtime environment variables.
4. Ensure `AUTO_MIGRATE` is **not** set to `true` in production.

## Controlled Migration Sequence

1. Take or verify a recent encrypted backup (`.github/workflows/supabase-backup.yml`).
2. From a trusted operator machine with `DATABASE_MIGRATION_URL` set:
   ```bash
   pnpm db:migrate
   ```
3. Verify migration completion and RLS policies before promoting the Vercel deployment.

## Post-Deployment Verification

1. Check `GET /api/health/live` returns `200 OK`.
2. Check `GET /api/health/ready` returns `200 OK` with `"database":"ok"`.
3. Verify login, organisation switching, and billing overview in a non-destructive smoke check.
4. Monitor Sentry for new exceptions.
