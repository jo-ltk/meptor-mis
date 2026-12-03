# Meptor MIS – Staging Setup, Isolation & Synthetic Seeding Guide

> [!CAUTION]
> **Never run load tests against production.**
> **Never copy real candidate, employer, or client data into staging.**
> **Never commit passwords, API keys, or connection strings.**

---

## 1. Supabase Staging Setup (`meptor-staging`)

1. **Create a separate Supabase project** named `meptor-staging` in the same region as Vercel (`sin1` / Singapore, matching `vercel.json`).
2. **Record PostgreSQL & Supavisor limits** from the Supabase Dashboard → Project Settings → Database:
   - Direct Postgres `max_connections`
   - Supavisor Session Pooler (`:5432`) `pool_size`
   - Supavisor Transaction Pooler (`:6543`) `pool_size`
3. **Apply existing database migrations** against `meptor-staging` only:
   - Set `DATABASE_URL` in your local shell to the `meptor-staging` direct/session connection string.
   - Run `npm run db:migrate` (or `npx drizzle-kit migrate`).
4. **Configure database roles & permissions**:
   - Ensure the `meptor_auth` (or equivalent restricted auth role used by `AUTH_DATABASE_URL`) exists and has access only to Better Auth tables (`user`, `session`, `account`, `verification`, `rate_limit`, `two_factor`).
   - Note: [`src/db/index.ts`](file:///d:/works/IT/meptor/Meptor%20MIS/src/db/index.ts) creates **two** `postgres()` pools (`getDb()` and `getAuthDb()`) when `AUTH_DATABASE_URL` differs from `DATABASE_URL`. Each warm Vercel instance can therefore hold **2** connections.

---

## 2. Vercel Staging Setup

1. **Create a dedicated `staging` branch** in Git.
2. **Configure a separate Vercel Preview/Staging deployment** (or separate Vercel project) connected to the `staging` branch.
3. **Set staging-only environment variables** (scoped to Preview / `staging` branch only — **never** modify Production variables):
   - `DATABASE_URL`: `meptor-staging` Supavisor connection string
   - `AUTH_DATABASE_URL`: `meptor-staging` restricted auth role connection string
   - `DATABASE_POOL_MAX`: `1`
   - `AUTH_DATABASE_POOL_MAX`: `1`
   - `BETTER_AUTH_URL`: `https://<your-staging-domain>`
   - `BETTER_AUTH_SECRET`: unique staging-only random secret
   - `MEPTOR_ENV`: `staging`
   - `STAGING_AI_MOCK`: `true`
   - `VERCEL_ENV`: (set automatically by Vercel to `preview` on non-production branches)
   - Leave `OPENROUTER_API_KEY` unset (or empty) in staging.

---

## 3. Database Isolation Verification Checklist

Before sending any load-test request:
1. **Staging URL check**: Confirm `STAGING_BASE_URL` is the staging/preview URL and does **not** match production.
2. **Supabase project identity**: In Supabase Dashboard, verify `meptor-staging` has its own Project Ref distinct from production.
3. **Credential isolation**: Confirm `meptor-staging` database password and `BETTER_AUTH_SECRET` are unique and cannot authenticate against production.
4. **Migration target**: Confirm `drizzle-kit migrate` ran against `meptor-staging` Project Ref.
5. **Synthetic data only**: Confirm all seeded records use `@staging.invalid` emails and `LoadTest` / `STAGING-` prefixes.
6. **k6 hostname guard**: [`tests/load/k6/config.js`](file:///d:/works/IT/meptor/Meptor%20MIS/tests/load/k6/config.js) rejects production hostnames (`app.meptor`, `mis.meptor`, `meptor.com`, `meptor.in`) and requires `STAGING_CONFIRMATION=staging` + `STAGE_VUS <= 50`.

---

## 4. Synthetic Data Seeding Procedure (Staging Only)

Create synthetic-only records in `meptor-staging` (never copy from production):
1. **Role Test Accounts** (4 separate accounts, all `@staging.invalid`):
   - `admin`: `STAGING_QA_EMAIL` / `STAGING_QA_PASSWORD`
   - `manager`: `STAGING_MANAGER_EMAIL` / `STAGING_MANAGER_PASSWORD`
   - `employee`: `STAGING_EMPLOYEE_EMAIL` / `STAGING_EMPLOYEE_PASSWORD`
   - `viewer`: `STAGING_VIEWER_EMAIL` / `STAGING_VIEWER_PASSWORD`
2. **Synthetic Business Records**:
   - Candidate leads (`source: "LoadTest"`, `@staging.invalid`)
   - Employer leads (`companyName: "STAGING Employer ..."`, `@staging.invalid`)
   - HR service enquiries (`STAGING-HR-...`)
   - Meta Ads & Google Ads leads (`platform: "meta"` / `"google"`)
   - Income entries & consultant targets
   - Weekly & Monthly reporting data across recent weeks/months

---

## 5. Installing k6 on Windows

`k6` is not currently installed on this machine. Install it using one of:

```powershell
winget install k6 --source winget
```
or with Chocolatey:
```powershell
choco install k6
```

Verify installation:
```powershell
k6 version
```
