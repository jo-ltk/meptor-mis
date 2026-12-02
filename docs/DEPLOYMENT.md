# Deployment (Vercel + Supabase) - production runbook

> **Status (21 Nov 2026): deployed** at https://meptor-mis.vercel.app. See `docs/production/DEPLOYMENT_RECORD.md` for the
> first deployment, and the live verification below. Simple step-by-step version: `docs/PRODUCTION_CHECKLIST.md`.
> Backups: `docs/BACKUP_RESTORE.md`.

### Live configuration verified 21 Nov 2026 (read-only; values never displayed)

| Item | Observed | Result |
|---|---|---|
| Vercel plan | **Hobby** (personal account and team `joels-projects-…`) | **FAIL** for commercial use: upgrade to Pro (current price is shown in the Vercel dashboard under Settings → Billing; not purchased) |
| Production deployment | `READY`, target production, regions `[sin1]`, commit `28a7bd5`, **built from a dirty working tree** (`gitDirty=1`) | PARTIAL (redeploy from a clean commit) |
| Project default function region | `iad1` in project settings; overridden by `vercel.json` → deployed functions run in `sin1` | PASS (consider setting the project default to `sin1` too) |
| Deployment protection | `ssoProtection: all_except_custom_domains` (preview deployments require Vercel login) | PASS |
| Runtime log retention | Hobby: about 1 hour; older ranges are refused by the API | Limitation |
| Production env var **names** | `DATABASE_URL`, `DATABASE_PREPARE`, `DATABASE_POOL_MAX`, `DATABASE_IDENTITY_HMAC_KEY`, `DATABASE_IDENTITY_KEY_ID`, `AUTH_DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `STORAGE_DRIVER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENROUTER_FALLBACK_MODELS` — all `sensitive`, Production only. Not present: `SETUP_TOKEN`, `DATABASE_MIGRATION_URL`, `AUTO_MIGRATE` | PASS |
| Database connection | `DATABASE_URL` user `meptor_app`, `AUTH_DATABASE_URL` user `meptor_auth`, both on the Supabase **session pooler, port 5432**; `DATABASE_PREPARE=false`; `DATABASE_POOL_MAX=3`; client `idle_timeout 5 s`, `max_lifetime 120 s`, `connect_timeout 15 s` | PASS (config) |
| Database server | PostgreSQL 17.12, `max_connections 60`, `statement_timeout 120 s`, `idle_in_transaction_session_timeout 0` (off) | Note: consider a role-level `idle_in_transaction_session_timeout` (e.g. 30 s) for the runtime roles |
| Pooler stability | 1 Ã— `CONNECT_TIMEOUT` and 2 Ã— statement-timeout errors on Better Auth lookups in one hour of logs; 22 pooled server connections held by app/auth after a light sweep | **FAIL** (open, see SECURITY_AUDIT.md finding 5) |
| Supabase region | `ap-southeast-1` (Singapore), next to `sin1` | PASS |
| Storage | `mis-imports` private, 10 MB, 3 MIME types; leftover private `meptor-files` bucket (no limits) | PASS / Low |
| Migrations | 10 applied (0000–0009) | PASS |
| Supabase backups / PITR | not visible without dashboard access | NOT TESTED |

**Transaction-pooling compatibility.** The runtime and Better Auth currently use Postgres.js through Drizzle. Postgres.js pipelines queries, and Supabase documents that query pipelining is incompatible with its transaction poolers; its documented `max_pipeline: 0` workaround breaks transactions. Keep both runtime URLs on a direct or session-mode connection (Supabase shared session pooler port 5432) until both clients are replaced with a compatible driver and validated against an isolated transaction pooler. The environment audit rejects port 6543 for both URLs. See `docs/audits/NODE_POSTGRES_TRANSACTION_POOLING_EVALUATION.md` for the driver evaluation.

Choose paid plans suitable for a commercial client (backups, uptime, support, commercial-use terms). Free tiers pause
inactive projects and have limited backups; Vercel Hobby is personal / non-commercial only.

## 0. How the pieces fit

| Piece | Runs where | Database role | Secret it holds |
|---|---|---|---|
| Web app (Vercel) | Vercel functions | `meptor_app` (restricted) for all business data | `DATABASE_URL` |
| Sign-in (Better Auth, inside the web app) | Vercel functions | `meptor_auth` (users, sessions, rate limits only) | `AUTH_DATABASE_URL` |
| Migrations + default settings | **Your trusted computer** (never Vercel) | `meptor_migrator` (owns the tables) | used only in your shell |
| Spreadsheet files | Supabase Storage, private bucket | service-role key (server only) | `SUPABASE_SERVICE_ROLE_KEY` |

Why three roles: if the web app's credentials ever leak, the attacker still cannot change the schema, cannot read
password hashes or sessions with the app role, and cannot read business data with the auth role. The owner role is
kept off the internet-facing server entirely.

**Start-up behaviour (changed for production).** On PostgreSQL the app no longer tries to migrate or seed when it
starts, unless `AUTO_MIGRATE=true` or `DATABASE_MIGRATION_URL` is set. The restricted role cannot seed (row-level
security) and the web server must not get the owner URL. Schema and default settings are applied by `pnpm db:migrate`
on your computer (step 2.3). PGlite (local development) is unchanged.

## 1. Environment variables (audited against the source code)

Every variable the code reads (`process.env.*` in `src/`, `scripts/`, `next.config.ts`, `playwright*.ts`, `tests/pg`).
Set them in **Vercel -> Settings -> Environment Variables -> Production only**. Check a draft file with
`pnpm env:check <file>` (prints names and problems only, never values; keep the file outside Git).

### Set in Vercel Production

| Variable | Required | Value / rule | Read in |
|---|---|---|---|
| `DATABASE_URL` | **yes** | Supabase **session pooler**, port **5432**, user `meptor_app.<project-ref>`. **Not 6543** with the current Postgres.js runtime: transaction mode does not support query pipelining used by Drizzle transactions. Secret. | `src/db/index.ts` |
| `DATABASE_PREPARE` | **yes** | `false` (current driver setting; optional for session mode, but it does not make transaction mode safe) | `src/db/index.ts` |
| DATABASE_IDENTITY_HMAC_KEY | **yes** | Random server-only hex, at least 32 bytes. Also install the matching bytes in the owner-only PostgreSQL verification-key table. | src/db/rls.ts |
| DATABASE_IDENTITY_KEY_ID | optional | 1 by default; must match the verification key row. | src/db/rls.ts |
| `DATABASE_POOL_MAX` | recommended | `3` (each serverless instance opens its own pool on the session pooler; keep it small) | `src/db/index.ts` |
| `AUTH_DATABASE_URL` | **yes** | Same direct/session-mode pooler, user `meptor_auth.<project-ref>`. Must differ from `DATABASE_URL`; port 6543 is rejected while Better Auth uses Postgres.js. Secret. | `src/db/index.ts`, `src/lib/auth.ts` |
| `BETTER_AUTH_SECRET` | **yes** | 32+ random characters: `openssl rand -base64 32`. Signs sessions **and** storage links. Changing it signs everyone out. Secret. | `src/lib/auth.ts`, `src/lib/storage.ts` |
| `BETTER_AUTH_URL` | **yes** | Exact public address, `https://mis.<your-domain>`. The app **refuses to start** in production if it is http:// (localhost excepted). | `src/lib/auth.ts` |
| `AUTH_COOKIE_PREFIX` | optional | Default `mis`. Cookie becomes `__Secure-mis.session_token`. Change only if two environments share a domain. | `src/lib/auth.ts`, `src/proxy.ts` |
| `STORAGE_DRIVER` | **yes** | `supabase` (`local` is refused on Vercel) | `src/lib/storage.ts` |
| `SUPABASE_URL` | **yes** | `https://<project-ref>.supabase.co` | `src/lib/storage.ts` |
| `SUPABASE_SERVICE_ROLE_KEY` | **yes** | Server-only secret. Never prefix with `NEXT_PUBLIC_`. | `src/lib/storage.ts` |
| `SUPABASE_STORAGE_BUCKET` | recommended | `mis-imports` (the code default if unset) | `src/lib/storage.ts` |
| `OPENROUTER_API_KEY` | optional | Without it the assistant still answers from MIS data, just without AI wording. Secret. | `src/lib/assistant/openrouter.ts` |
| `OPENROUTER_MODEL` | with key | e.g. `google/gemma-4-31b-it:free` | same |
| `OPENROUTER_FALLBACK_MODELS` | optional | up to 2 more, comma separated | same |
| `OPENROUTER_BASE_URL` | optional | default `https://openrouter.ai/api/v1`; must be https | same |
| `OPENROUTER_ALLOW_PAID_MODELS` | optional | leave unset (free models only, $0 price cap) | same |

### Must NOT be set in Vercel Production

| Variable | Why |
|---|---|
| `SETUP_TOKEN` | Obsolete once the first admin exists; keeps `/setup` closed. (Removed from the local `.env.local` on 20 Nov 2026 after confirming an active admin account exists.) |
| `DATABASE_MIGRATION_URL` | Owner password. Only for the computer that runs `pnpm db:migrate` (and there it is simply `DATABASE_URL`). |
| `AUTO_MIGRATE` | Migrations are a controlled step, not a start-up side effect. |
| `MIS_ENVIRONMENT`, `DEMO_*`, `ADMIN_PASSWORD`, `E2E_*`, `TEST_DATABASE_*`, `NEXT_DIST_DIR`, `MIGRATIONS_DIR`, `OPENROUTER_RETRY_DELAY_MS`, `STORAGE_LOCAL_DIR` | Demo / test / development only. |
| any `NEXT_PUBLIC_*` secret | Everything `NEXT_PUBLIC_` is sent to every browser. The app uses none. |

Set by the platform (never by you): `NODE_ENV=production`, `NEXT_RUNTIME`, `NEXT_PHASE`, `VERCEL`.

**Preview deployments:** do not copy production secrets into the *Preview* environment. Turn preview deployments off for
this project, or give Preview its own separate Supabase project and credentials and enable Vercel Authentication on
previews. A preview that points at the production database would expose real data.

## 2. Supabase

### 2.1 Project
1. Create the project in Mumbai (`ap-south-1`) for latency and data residency. Paid plan with daily backups and
   (recommended) Point-in-Time Recovery.
2. Settings -> Database: note the **project ref** and region host. You need two address forms:
   - **Session pooler** (port 5432) - runtime AND migrations. Do not use transaction-pooling mode (6543) with the current Postgres.js runtime; Supabase documents that query pipelining is unsupported there.
   - **Session pooler** (port 5432, same host, IPv4 friendly) - migrations and backups from your computer.
   (The direct address `db.<ref>.supabase.co:5432` also works if your network has IPv6.)
   Pooler user names carry the project ref: `meptor_app.<project-ref>`.

### 2.2 Create the roles (STEP 1)
Open Supabase -> **SQL Editor** (runs as `postgres`). Paste `docs/production/01-create-roles.sql`, replace the three
`CHANGE_ME_*` passwords (letters/digits only, 32+ characters; `openssl rand -hex 24`), run it. Expected output: three rows,
every flag `false`. Save the three passwords in a password manager.
**Do this before the first migration**: migrations 0007-0009 only create policies for roles that already exist.

### 2.3 Migrate (STEP 2) - from your computer
```powershell
# This PowerShell window only; nothing is saved to disk.
$env:DATABASE_URL = "postgresql://meptor_migrator.<project-ref>:<MIGRATOR_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres"
pnpm db:migrate
Remove-Item Env:DATABASE_URL
```
Use the **session pooler (5432)** or the direct address for migrations, never 6543. Expected last line:
`Done: schema is up to date and default configuration is present.` It creates the tables, turns on RLS, creates the
policies and loads the default settings. It never creates business or demo data. **Back up first**
(`docs/BACKUP_RESTORE.md`); for the very first run the database is empty, so a backup is only a formality.

### 2.4 Grants (STEP 3) - as `meptor_migrator`
Run `docs/production/03-grants-after-migration.sql` connected as `meptor_migrator` (the dashboard SQL Editor cannot
switch role, so use `psql` or any SQL client):
```powershell
psql "postgresql://meptor_migrator.<project-ref>:<MIGRATOR_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres" -f docs/production/03-grants-after-migration.sql
```
Safe to repeat. **Run it again after every future migration** (new tables need grants).

Migration  013 requires PostgreSQL pgcrypto. Before enabling the new application version, provision a random key outside this repository and set the same hex value as DATABASE_IDENTITY_HMAC_KEY in the server secret store. As meptor_migrator, add the verification bytes (never use meptor_app):

`sql
INSERT INTO public.identity_verification_keys (key_id, secret) VALUES ('v1', decode('<64-or-more-hex-characters>', 'hex'));
` 

Keep the key value in the secret manager only. Run docs/production/03-grants-after-migration.sql; it restores broad table grants and then explicitly revokes this key table from runtime/auth roles. Confirm meptor_app cannot select it and pgcrypto is available before deploying code that depends on verified RLS. This session did not apply migration  013 or provision a production key.

### 2.5 Verify (STEP 4)
Run `docs/production/04-verify.sql` in the SQL Editor. Each query has its expected result written above it
(3 safe roles; 0 tables without RLS; owner `meptor_migrator`; auth role sees exactly `account, rate_limit, session, user,
verification`; `anon`/`authenticated` see nothing; app cannot delete BD history; 10 migrations applied).
Also: Settings -> API -> remove `public` from the Data API exposed schemas (the MIS does not use the Data API).

### 2.6 Storage - private bucket
1. Storage -> New bucket -> name `mis-imports`, **Public bucket: OFF**, file size limit **10 MB**, allowed MIME types
   `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `text/csv`, `application/octet-stream`.
2. Add **no** storage policies. The server uses the service-role key to create short-lived signed links after its own
   permission check; no browser ever holds a key.
3. Prove it (section 5): `pnpm storage:check --roundtrip`.

### 2.7 First administrator
`/setup` needs `SETUP_TOKEN`, which must not stay in production. Create the first admin from your computer instead, with
the same two connections Vercel uses (app role for the audit row, auth role for the user):
```powershell
$env:DATABASE_URL = "postgresql://meptor_app.<project-ref>:<APP_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres"
$env:AUTH_DATABASE_URL = "postgresql://meptor_auth.<project-ref>:<AUTH_PASSWORD>@aws-0-<region>.pooler.supabase.com:5432/postgres"
$env:DATABASE_PREPARE = "false"
$env:BETTER_AUTH_SECRET = "<the same value as in Vercel>"
$env:ADMIN_PASSWORD = "<a strong password, 12+ characters>"
pnpm admin:create --email you@company.com --name "Your Name" --role admin
Remove-Item Env:DATABASE_URL, Env:AUTH_DATABASE_URL, Env:DATABASE_PREPARE, Env:DATABASE_IDENTITY_HMAC_KEY, Env:DATABASE_IDENTITY_KEY_ID, Env:BETTER_AUTH_SECRET, Env:ADMIN_PASSWORD
```
This is the same code path the real-PostgreSQL tests use for `/setup` (admin created through the auth role, audit row written
by the app role). **[verify live]** run it once against the real project and sign in. Then add the other users in
Administration -> User Management. (Alternative: temporarily set `SETUP_TOKEN` in Vercel, create the admin at `/setup`,
then **delete the variable and redeploy**. `/setup` locks itself as soon as one user exists.)

## 3. Vercel

1. Import the Git repository (after you merge/push - not done here). Framework **Next.js**, install `pnpm install`,
   build `pnpm build`, Node.js **22.x or 24.x**. The package manager is pinned by `packageManager` in `package.json`.
2. Project Settings -> Functions: region next to the database (`vercel.json` pins `sin1` for the Singapore project used in production); **max duration 60 s** (Pro plan),
   because spreadsheet imports are parsed on the server and can outlast the default.
3. Add the Production variables from section 1 (paste values only into Vercel's encrypted fields).
4. Run `pnpm env:check <your-draft-file>`; it must end with `No errors`.
5. Domain: add `mis.<your-domain>`; `BETTER_AUTH_URL` must match it exactly (https, no trailing slash). Vercel serves
   HTTPS and redirects http to https; the app also sends `Strict-Transport-Security`.
6. Deploy, then run the smoke test in `docs/PRODUCTION_CHECKLIST.md` (sign in, dashboard, upload and download a small
   CSV, Business Development, sign out and confirm the old tab is sent to sign-in).
7. **Rollback:** Vercel -> Deployments -> previous deployment -> *Promote to Production*. Only safe if that build works
   with the current schema (migrations are additive; there is no automatic down-migration).

### Release order for later updates
1) backup, 2) `pnpm db:migrate` as `meptor_migrator`, 3) re-run `03-grants-after-migration.sql`, 4) deploy the new build.
A migration must stay compatible with the build that is still live during steps 2-4.

## 4. Security settings in the code (reviewed 20 Nov 2026)

| Topic | State |
|---|---|
| Session cookie | `Secure`, `HttpOnly`, `SameSite=Lax`, name `__Secure-<prefix>.session_token` whenever `BETTER_AUTH_URL` is https. Explicit in `src/lib/auth.ts`; proven by `tests/auth-hardening.test.ts`. The route guard (`src/proxy.ts`) already accepts the `__Secure-` name. |
| HTTPS | Production refuses to start with an http:// `BETTER_AUTH_URL` (localhost excepted). HSTS `max-age=31536000` (no includeSubDomains/preload, on purpose). |
| Login rate limit | **Fixed.** Better Auth's default keeps counters in instance memory, which does nothing on serverless. Counters now live in the database (`rate_limit` table, migration 0009, auth role only). Sign-in: 5 attempts/min per address; password reset request: 3 per 5 min; reset: 5 per 5 min; all other auth calls 100/min. Proven (429 after 5 wrong passwords; other addresses unaffected). The client address is read from `x-vercel-forwarded-for` then `x-forwarded-for`, which Vercel sets. If no address can be read, all visitors share one bucket per path: check the sign-in page still works from two different networks after deploy **[verify live]**. |
| Not rate limited | `/api/assistant` and the BD / export APIs rely on sign-in and role only. A signed-in user could spam the assistant (free models, $0 price cap). Accepted risk; add a per-user limit if abuse appears. |
| Expired sessions | Every API route, including Business Development, answers **401** for a missing, expired, revoked or banned session, and **403** only for a signed-in user without permission. |
| Content-Security-Policy | The uncommitted app config now sets a restrictive policy with same-origin scripts/styles and the configured Supabase origin for uploads. It has not been browser-tested or deployed; production currently remains on the deployed policy until a reviewed release. |
| MFA / SSO | Not implemented. Better Auth two-factor requires schema migration, enrollment/recovery UX and enforcement policy; it remains open. |
| Recruitment data and employees | See `artifacts/release-qa/SECURITY_AUDIT.md`, section "Recruitment employee access". |

## 5. Storage verification

`pnpm storage:check` (read-only) and `pnpm storage:check --roundtrip` read `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
`SUPABASE_STORAGE_BUCKET` from your shell and print PASS/FAIL only: bucket exists, **bucket is private**, size limit set,
anonymous public URL refused, anonymous listing returns nothing. With `--roundtrip` it also checks: signed upload works,
signed download works, the same file **without** a signature is refused, the same file through the public URL is refused,
and the test file is deleted. Set the variables in the shell only for the run, then clear them. The logic is unit-tested
against a fake server (`tests/release-checks.test.ts`); **[verify live]** the real round trip needs the real project.

How private access works (`src/lib/storage.ts`): storage keys are generated by the server
(`imports/YYYY/MM/<uuid>.<ext>`) and checked against a strict pattern; a signed link is created only after
`requirePermission("imports:manage")`, lives 5 minutes, and every original-file download is audit-logged. Uploads go
browser -> Supabase with a signed upload link (tokenised, one object), so the Vercel body limit does not apply; the upload
is bound to the requesting user by an HMAC token, then parsed on the server. Local storage is refused on Vercel.

## 6. Go-live checklist
See `docs/PRODUCTION_CHECKLIST.md`.

## 7. Commercial demo preparation (not yet provisioned)

Use a separate private Vercel project and a separate managed PostgreSQL project for the demo. The
demo database must contain synthetic records only. A client-facing or otherwise commercial demo
must use a Vercel plan whose terms permit commercial use; Vercel's Hobby terms are personal and
non-commercial only ([current terms](https://vercel.com/legal/terms)). Supabase Free projects may
pause after a low-activity week and have no automatic daily database backups; use a suitable paid
plan for a dependable or client-facing demo ([pausing](https://supabase.com/docs/guides/platform/free-project-pausing),
[backups](https://supabase.com/docs/guides/platform/backups)). Verify account, region, residency,
retention, limits, support, and actual plan terms before provisioning.

### Environment variables

Set values in the hosting provider's encrypted environment settings. Do not put real values in this
document, source control, browser bundles, screenshots, or console logs.

| Variable | Demo setting |
|---|---|
| `DATABASE_URL` | Separate demo PostgreSQL direct or session-mode URL; server-only (do not use transaction mode with the current Postgres.js runtime) |
| `DATABASE_POOL_MAX` | `5` to start; tune after load checks |
| `DATABASE_PREPARE` | `false` (current setting; by itself it does not make the Postgres.js runtime transaction-pooler compatible) |
| `BETTER_AUTH_SECRET` | Unique random secret for this demo environment |
| `BETTER_AUTH_URL` | Exact HTTPS demo origin |
| `AUTH_COOKIE_PREFIX` | Unique prefix such as `mis-demo` |
| `STORAGE_DRIVER` | `supabase` |
| `SUPABASE_URL` | Demo project's URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Demo project's server-only key; never `NEXT_PUBLIC_` |
| `SUPABASE_STORAGE_BUCKET` | Private bucket name, for example `mis-imports` |
| `SETUP_TOKEN` | Temporary one-time setup secret; remove immediately after the first admin is created |
| `AUTO_MIGRATE` | `false` or unset; migrations are a separate controlled step |
| `OPENROUTER_API_KEY` | Optional; omit if the demo uses data-only assistant responses |

Do not reuse local, preview, demo, or production credentials across environments. Store a separate
credential set for the demo. Use an isolated bucket as well as an isolated database.

### Migration procedure

1. Confirm the target host, project, database name, environment, and backup destination before setting
   `DATABASE_URL`. Do not run migration experiments against development or production.
2. Take a backup of the disposable demo database before schema changes. Keep the backup encrypted and
   outside Git and the web host.
3. From a trusted runner, provide the demo's direct/session PostgreSQL URL through the local
   `DATABASE_URL` environment variable and run `pnpm db:migrate`. Do not use the pooled runtime URL
   for Drizzle migrations.
4. Check the migration exit code and database migration history. Confirm `0005_bd_enable_rls` is
   applied, then verify tables, indexes, constraints, and RLS flags before deploying app code.
5. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:e2e`, `pnpm audit --prod`, and
   `pnpm build`. Exercise first-admin setup, imports, reports, and the BD workflow using synthetic data.
6. Confirm the site uses HTTPS, authentication redirects to the exact demo origin, browser and server
   logs expose no secrets, and the demo does not share a database or storage bucket with production.

### Backup, restore, and rollback

- For paid Supabase projects, configure the database backup retention and recovery options that meet
  the demo's recovery objectives. Supabase documents daily backups on paid plans; Free projects need
  manual exports and do not receive automatic daily backups.
- For a logical backup from a trusted machine, use a direct/session connection and an encrypted
  destination, for example:

  ```sh
  pg_dump --format=custom --no-owner --no-acl --dbname="$DATABASE_URL" --file="./meptor-demo.dump"
  ```

- Test restore only into a newly created, empty, disposable recovery database. `pg_restore --clean`
  drops objects in its target and must never point to a live environment:

  ```sh
  pg_restore --clean --if-exists --no-owner --no-acl --dbname="$RESTORE_DATABASE_URL" ./meptor-demo.dump
  ```

- Before each migration, retain a verified backup and record the deployed application version and
  migration journal. Application rollback may redeploy the previous Vercel build only if it remains
  compatible with the newer schema. There is no automatic Drizzle down-migration. For an incompatible
  schema/data rollback, restore the verified backup into a separate database, validate it, and then
  change the demo's server-side database setting during a maintenance window. Do not disable RLS or
  erase migration history as an ad hoc rollback.

No hosting or database provider has been provisioned or verified for this project. These are
preparation instructions, not evidence of a completed deployment.

## Local revalidation — 21 November 2026

The current local/uncommitted working tree includes additive migrations 0010–0012 (BD integrity/history, Better Auth two-factor, and import resume state). No recruitment isolation migration was created or applied. Verify that migration list against the eventual release branch and take a verified backup before any deployment. Current checks: typecheck, lint (0 warnings), unit (167), PostgreSQL (63), audit (no known vulnerabilities), build (42 routes) passed. Standard browser E2E is running; the PostgreSQL browser suite must pass after its rerun before release. Do not apply any migration to production from this session.

Recruitment RLS, live CSP, and complete file-storage verification remain blockers. No hosting, production configuration, domain, secret, database or file was changed.

Final browser verification (21 Nov 2026): PGlite browser 11/11 PASS; real PostgreSQL browser 31/31 PASS on disposable `meptor_mis_test` (41 tables). The suite includes the deliberate direct-read limitation check; this does not validate recruitment RLS. Production deployment remains blocked by missing recruitment DB isolation, incomplete restore proof and absent live CSP.

## Final local verification and release blockers - 21 November 2026

Final gates passed: typecheck; lint (0 warnings); unit 167; PostgreSQL 63; PGlite browser 11; PostgreSQL browser 31; production dependency audit; build (42 routes, DATABASE_URL=pglite:memory). Local Playwright checks CSP on /login. The live response still requires an approved deployment for verification.

Do not apply a recruitment RLS migration based only on app.user_id. The shared meptor_app role can set this custom GUC itself; transaction-local scope prevents pool leakage but does not prove identity to PostgreSQL. The existing free-text assignment and import uploader metadata do not prove employee ownership for legacy records. Design a database-verifiable signed context whose key is unavailable to meptor_app, or authenticated per-user DB principals, and obtain explicit access mappings before employee policies and Employee A/B tests.

Credential names/order: SUPABASE_SERVICE_ROLE_KEY; DATABASE_URL (meptor_app); AUTH_DATABASE_URL (meptor_auth); operator-only DATABASE_MIGRATION_URL (meptor_migrator; never a Vercel runtime value). Update in Vercel/secret store during approved maintenance, verify each new credential by role, then revoke the prior credential and redeploy. Do not display or log secret values. No rotation occurred.

Approved release sequence: verified database and private-file backups; review additive migrations 0000-0012; migrate using owner/migrator; run docs/production/03-grants-after-migration.sql and docs/production/04-verify.sql; verify grants, roles, RLS, and functionality against a disposable copy; verify private storage roundtrip; deploy only after approvals; then inspect CSP response header and run auth, MFA, dashboard, recruitment, BD, upload/download and export smoke checks. Roll back only through compatible prior code or a verified restore to a separate database. No production migration, deploy, domain or DNS change occurred.

## Current release gate - 21 November 2026

This section supersedes older local revalidation notes in this file. The current branch includes migrations 0010-0013; migration 0013 adds database-verified signed identity and recruitment RLS. Local release gates passed as recorded in `artifacts/release-qa/FINAL_REMAINING_ISSUES_REPORT.md`. The code remains uncommitted, and no staging or production migration/key setup was performed in the latest local-only verification. Do not deploy until migration 0013, its matching server-only identity key, grants, restricted-role checks, and backup/restore are verified on an isolated staging environment and the release owner approves the cutover. The operator order and rollback are documented in the final remaining-issues report.
## Release status clarification — 21 November 2026

This runbook contains historical production observations and older local revalidation notes; do not treat those as current verification for the uncommitted branch. The current release review is `artifacts/release-qa/STAGING_RELEASE_READINESS.md`. It supersedes older migration counts and implementation status: the current branch contains migrations 0010–0013, including MFA and verified-identity recruitment RLS. The staging database/key/grants, live storage restore, CSP/integrations, and operations checks are **BLOCKED** until separate staging-only access is supplied. Never use production credentials for staging. No production action is authorized by this runbook addendum.
### Staging blocker revalidation - 21 November 2026

`artifacts/release-qa/STAGING_RELEASE_READINESS.md` is the current release handoff. Local checks in an isolated temporary checkout passed: typecheck, lint, unit 187/187, restricted PostgreSQL 71/71, standard browser 12/12, PostgreSQL browser 32/32, focused storage/staging URL 22/22, production dependency audit, and build. These are local results only. The staging Playwright config rejects missing staging URL before browser startup. It requires a staging host allow-list and staging-only credentials; do not set it to production. The production Playwright config was not executed.

The storage restore command now preserves the source bucket identity in the manifest and accepts a separate explicit destination bucket; local regression tests cover different-bucket restore and verification. No live bucket restore was run. Do not use this code change as evidence of a successful staging or production restore. Before release, provide the separate staging resources and complete all checks in the readiness report. The working tree contains 130 changed/untracked paths and still requires full owner review. The search key remains outside this review; do not inspect or change it to complete secret hygiene review.
