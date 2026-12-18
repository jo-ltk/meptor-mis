# Meptor MIS: hosting portability (18 Dec 2026)

Basis: code inspection of branch `fix/a11y-hydration-e2e-deps` (HEAD `676b60e` + this audit's uncommitted changes), a run of all 51 migrations on a plain local PostgreSQL 18 server (`pnpm test:pg`), and read-only probes of the live deployment. Nothing was deployed or reconfigured.

## Summary

The app is a standard Next.js 16 Node server on standard PostgreSQL. It does not depend on Vercel to run, and it depends on Supabase in only one place: Supabase Storage, when `STORAGE_DRIVER=supabase` is set. The nightly backups run in GitHub Actions and are written for Supabase; they are plain `pg_dump` and need only the connection secret changed.

| Area | Current provider | Portable? | What changes on a move |
|---|---|---|---|
| App runtime | Vercel (region `sin1`, `vercel.json`) | Yes. `pnpm build` then `pnpm start` (`next start`). CI uses Node 22, this audit used Node 24; `package.json` pins pnpm 11 but no Node engine | Delete `vercel.json`. Put a reverse proxy in front that sets `x-forwarded-for` (see "Client IP") |
| Database | Supabase Postgres (pooler) | Yes. All 51 migrations ran on vanilla PostgreSQL 18 locally; references to Supabase roles (`anon`, `authenticated`) sit inside `IF EXISTS` guards (0046) | Create the roles `meptor_migrator`, `meptor_app`, `meptor_auth`, `meptor_webhook` and apply `docs/production/03-grants-after-migration.sql`. `public.app_hmac_sha256` replaces pgcrypto, so no extension is needed |
| File storage | Supabase Storage, private bucket (`STORAGE_DRIVER=supabase`) | Partly | `STORAGE_DRIVER=local` (`STORAGE_LOCAL_DIR`) works on any host with a persistent disk. It is refused on Vercel (`src/lib/storage.ts:155`). **No S3/R2 driver exists**: on another serverless host you would have to keep Supabase Storage or add a driver behind the same interface in `src/lib/storage.ts` |
| Auth | Better Auth in-app, tables in the same Postgres | Yes | Set `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL` and `BETTER_AUTH_TRUSTED_ORIGINS` to the new domain. Sessions survive a move only if `BETTER_AUTH_SECRET` and the database move with it |
| Email | Resend (`RESEND_API_KEY`) | Provider-specific, optional | Used only for demo-request and invitation mail. Leave unset to switch it off, or replace `src/lib/email` |
| AI assistant | OpenRouter (`OPENROUTER_*`) | Provider-agnostic URL (`OPENROUTER_BASE_URL`) | Optional |
| Payments | Razorpay | Optional; hidden behind `feature-availability.ts` | Not used in daily office work |
| Error monitoring | Sentry (`SENTRY_*`, `NEXT_PUBLIC_SENTRY_DSN`) | Optional | Unset means off |
| Backups | GitHub Actions `supabase-backup.yml` (daily 20:17 UTC) | Mostly | The job runs `pg_dumpall`/`pg_dump` against `SUPABASE_DB_URL` and lists storage objects through the Supabase Storage API. A new DB host needs only the secret changed; a new storage provider needs the storage job rewritten |
| Background jobs | None in the app | n/a | No cron routes, queues or `waitUntil`. The only scheduled job is the GitHub backup workflow |

## Hosting-specific code (complete list from `grep`)

- `src/lib/storage.ts`: Supabase Storage REST client plus a local driver; Vercel guard.
- `src/lib/auth.ts:160`, `src/lib/rate-limit.ts:62`: read `x-vercel-forwarded-for` first, then `x-forwarded-for`, then `x-real-ip`. **On another host the proxy must overwrite `x-forwarded-for`.** If clients can set it, the sign-in limit of 5 per minute per client can be dodged by spoofing the header.
- `src/lib/session.ts:70`: uses `x-vercel-id` as a request id when present (logging only).
- `src/app/api/assistant/route.ts:104`: `VERCEL_ENV` is one of three conditions for the staging-only AI mock. Elsewhere it is undefined, so the mock still needs `MEPTOR_ENV=staging` and `STAGING_AI_MOCK=true`.
- `src/lib/release/csp.ts`: allows the Supabase Storage origin in the CSP. Update it if storage moves.
- `next.config.ts`: `outputFileTracingIncludes` bundles `drizzle/**` and the invoice PDF fonts. This is harmless on other hosts; `next start` from the full checkout needs nothing extra.

## Required environment variables (names only)

Required in production: `DATABASE_URL` (runtime role `meptor_app`), `AUTH_DATABASE_URL` (`meptor_auth`), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`, `DATABASE_IDENTITY_HMAC_KEY`, `DATABASE_IDENTITY_KEY_ID` (**never change these two**: they key the search/identity hashes), `STORAGE_DRIVER`, plus `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_STORAGE_BUCKET` when the driver is `supabase`, or `STORAGE_LOCAL_DIR` when it is `local`.

Operator-only, never on the web runtime: `DATABASE_MIGRATION_URL` (`meptor_migrator`), `SETUP_TOKEN` (only while creating the first admin).

Optional: `WEBHOOK_DATABASE_URL`, `DATABASE_POOL_MAX`, `DATABASE_PREPARE` (set `false` behind a transaction pooler such as Supabase/PgBouncer), `AUTO_MIGRATE`, `AUTH_COOKIE_PREFIX`, `BETTER_AUTH_TRUSTED_ORIGINS`, `PLATFORM_ADMIN_EMAILS`, `INTEGRATIONS_ENCRYPTION_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, `DEMO_REQUEST_*`, `GOOGLE_CLIENT_ID/SECRET`, `NEXT_PUBLIC_GOOGLE_SIGNIN`, `OPENROUTER_*`, `PAYMENT_PROVIDER`, `RAZORPAY_*`, `SENTRY_*`, `NEXT_PUBLIC_SENTRY_DSN`, `MEPTOR_ENV`, `MEPTOR_CLIENT_PROFILE`, `LICENCE_PUBLIC_KEY`.

Validate any environment file with `pnpm env:check <file>`.

## Build, migrate, start

```
pnpm install --frozen-lockfile
DATABASE_MIGRATION_URL=<owner url> pnpm db:migrate     # trusted shell, never from the web host
psql <owner url> -f docs/production/03-grants-after-migration.sql   # first time / after new tables
pnpm build
pnpm start            # PORT env sets the port; put TLS + x-forwarded-for overwrite in the proxy
```

Health checks for a load balancer: `GET /api/health/live` (process) and `GET /api/health/ready` (database + schema head; 503 if migrations are behind).

## Verified, locally tested, unverified

| Claim | Status | Evidence |
|---|---|---|
| Production app serves; DB reachable; schema at least at migration 0049 | **Verified on production (read-only)** | `GET /api/health/ready` returned `{"status":"ready","database":"ok","schema":"ok"}` on 18 Dec; the probe checks `public.ad_spend` (0049) |
| Production migration 0050 applied | **Unverified** | 0050 adds indexes only; the health probe cannot see it. Needs `select count(*) from drizzle.__drizzle_migrations` (expect 51) |
| Production grants/RLS on the 3 no-RLS tables | **Unverified** | No production DB credentials on this PC. Run `docs/production/04-verify.sql` read-only |
| Nightly DB + storage backup and restore | **Verified on real infrastructure** | GitHub run 50116147989 (17 Dec): encrypt, decrypt round trip and restore test into a disposable DB all `success`; artifacts expire 16 Jan 2027 |
| Fresh migration of 0000-0050 on plain PostgreSQL | **Tested locally** | `pnpm test:pg` on PostgreSQL 18 (see `MEPTOR-FUNCTIONAL-TEST-RESULTS.md`) |
| Runs with `next start` outside Vercel | **Tested locally** | Production build plus browser tests against a local server (see functional results) |
| Local storage driver | **Tested locally** | Browser tests run with `STORAGE_DRIVER=local` |
| A real move to another provider (DNS, TLS, proxy headers, storage) | **Unverified** | Not attempted (out of scope: no purchases or hosting changes) |
| Staging Supabase project | **Unreachable** | See `MEPTOR-REMAINING-ISSUES.md` #1 |
