# Meptor MIS — Operations and recovery guide (17 Dec 2026)

Practical procedures. Nothing here was executed against production this session.

## Monitoring (existing, no new paid services)

| Signal | Where |
|---|---|
| App errors / server logs | Vercel function logs; Sentry when `NEXT_PUBLIC_SENTRY_DSN`/`SENTRY_DSN` configured (`@sentry/nextjs` in deps) |
| DB errors | Supabase dashboard logs; app logs safe DB error details since `2081437` (no secrets/PII in logs by design) |
| Auth failures | Rate-limited sign-in; failures visible in Vercel logs (`[api]` lines) |
| Payments (manual BD payments) | Audit log table (`payment.record`/`payment.reverse` with company/amount/allocations) — query per organisation |
| Import failures | Import history page + rejected-rows download (`imports:manage` only, audited) |
| Backup failures | GitHub Actions opens/comments `backup-failure` issues; repo-owner email |

Never log passwords, tokens, session cookies, or full customer records. Incident triage: Vercel logs by route → Sentry issue → Supabase `pg_stat_statements`/logs → audit-log table for the organisation.

## Backups — what exists (verify, don't assume)

- **Database:** nightly GitHub-Actions job (`.github/workflows/supabase-backup.yml`, documented in `docs/AUTOMATED_BACKUPS.md`): three `supabase db dump`s (roles/schema/data for `public`+`drizzle`), validated, checksummed, GPG-encrypted artifacts, **restore-tested every run** on a disposable local Supabase Postgres. Requires the `production-backup` GitHub environment + secrets (`SUPABASE_DB_URL`, `BACKUP_ENCRYPTION_PASSPHRASE`, storage keys). **Owner must confirm this environment is configured and recent runs are green** — not verifiable from the repo.
- **Storage:** same workflow backs up bucket `mis-imports` via `pnpm storage:backup` (manifest + SHA-256 per file, encrypted artifact, decrypt round-trip check).
- **Supabase PITR:** depends on project plan (Dashboard → Backups). Check plan tier; do not claim PITR unless enabled. Daily logical dumps above are the portable fallback.
- **Local "Back up now" UI:** writes to local disk only; hidden on hosted deployments by design.

## Restore procedure (database)

1. Download the encrypted artifact for the target timestamp; decrypt with `BACKUP_ENCRYPTION_PASSPHRASE` (from password manager — without it, no restore).
2. Verify `SHA256SUMS` inside the archive.
3. Restore into a **new empty** Supabase project/database first (never directly over production): roles → schema → data in one transaction per `docs/BACKUP_RESTORE.md`; row counts must equal `COPY` counts (the workflow's restore test does exactly this).
4. Point a staging deployment at the restored DB; run `pnpm test:pg`-style smoke (sign-in, org switch, BD balances) before cutover.
5. Cutover = repoint `DATABASE_URL`/`AUTH_DATABASE_URL` (session pooler, correct roles) + storage keys; keep old project until verified.

Storage restore: `pnpm storage:backup --restore` against the target bucket, then verify manifest hashes.

## Migration plan (staging → production)

1. Backup verified (above) + read target's `drizzle.__drizzle_migrations`.
2. From a trusted machine (never Vercel): owner URL in shell `DATABASE_MIGRATION_URL`, run `pnpm db:migrate`. Current head 0050 = additive indexes only (`IF NOT EXISTS`); no destructive statements in 0047–0050. For very large tables pre-create 0050 indexes `CONCURRENTLY` first.
3. Verify: journal tail = 0050; `pnpm schema:check`; app smoke.
4. Rollback: indexes need no rollback (drop only if they harm). For data migrations, rollback = restore pre-migration backup (hence step 1) — there are no down-migrations; never hand-edit the journal.

## Incident quick actions

- **Bad deploy:** Vercel → Instant Rollback to previous deployment (code only; DB unchanged if no migration ran with it).
- **Auth outage:** check `BETTER_AUTH_SECRET`/`BETTER_AUTH_URL` unchanged; session cookies are host-scoped — a domain change logs everyone out (expected, safe).
- **Suspected cross-tenant exposure:** preserve logs/audit immediately; RLS is the boundary (`test:pg` suite proves isolation); rotate `BETTER_AUTH_SECRET` + `DATABASE_IDENTITY_HMAC_KEY` only with a re-provision plan (identity keys are matched in `identity_verification_keys` — rotating without re-provisioning breaks RLS identity checks).
- **Payment dispute:** BD payments are manual records with audit trail + reversals (reason required); Razorpay/subscriptions are **not live** — there is nothing to refund in-provider.
