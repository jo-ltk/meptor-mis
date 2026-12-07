# A-04 Webhook / A-05 Platform-Admin DB Role Setup (Manual DBA)

This document covers the **manual DBA steps** required for real-role verification of A-04 (`meptor_webhook`).  
No passwords or connection strings are included. Do not commit secrets.

## Scope / safety
- Run only on the **isolated disposable test database** `meptor_mis_test` for verification.
- Production role creation/migrations require separate human approval and change control.
- Never grant `BYPASSRLS`. Never grant table/sequence/schema ownership to `meptor_webhook`.

## A-04: create `meptor_webhook` (disposable test DB only)

### Prerequisites
- Migration `drizzle/0028_webhook_privileged_functions.sql` has been applied.
- You have an authorised DBA/superuser connection to the disposable DB `meptor_mis_test` (not `meptor_migrator`).

### DBA steps
1. Connect to the disposable database `meptor_mis_test` using an authorised DBA account (psql or an approved SQL client).
2. Execute the script:
   - `scripts/pg/create-test-webhook-role.sql`
   - The script refuses to run unless `current_database()` is `meptor_mis_test`.
   - It creates `meptor_webhook` only if missing; if present, it refuses when attributes are unexpected.
   - It grants only minimum required privileges: `CONNECT` on DB, `USAGE` on `public` schema, `EXECUTE` on the 8 webhook functions only.
   - It revokes PUBLIC/`meptor_app` execute on those 8 functions and revokes table/sequence/schema-create access from `meptor_webhook`.
3. Set a password for `meptor_webhook` using the database client's secure password interface (do not put the password in SQL files, shell history committed to git, or docs).
4. Configure `TEST_DATABASE_WEBHOOK_URL` privately in `.env.test.local` (git-ignored) so it authenticates as `meptor_webhook` and points to the same disposable `meptor_mis_test` database. Do not print or share it.
5. Confirm `scripts/with-env.mjs` passes `TEST_DATABASE_WEBHOOK_URL` as `WEBHOOK_DATABASE_URL` for the `pg` profile (already supported).

### Post-setup verification (run as DBA)
```sql
-- Role attributes
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication, rolcanlogin
FROM pg_roles WHERE rolname = 'meptor_webhook';

-- Function security/ownership (all 8)
SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args,
       pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer,
       p.proconfig AS config
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname LIKE 'app_webhook_%'
ORDER BY p.proname;

-- Effective EXECUTE privileges (includes inherited PUBLIC)
SELECT p.proname,
       has_function_privilege('PUBLIC', p.oid, 'EXECUTE') AS public_exec,
       has_function_privilege('meptor_app', p.oid, 'EXECUTE') AS app_exec,
       has_function_privilege('meptor_webhook', p.oid, 'EXECUTE') AS webhook_exec
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname LIKE 'app_webhook_%'
ORDER BY p.proname;

-- Explicit routine grants (distinguishes explicit grants from inherited PUBLIC)
SELECT grantee, routine_name, privilege_type
FROM information_schema.role_routine_grants
WHERE routine_schema='public' AND routine_name LIKE 'app_webhook_%'
ORDER BY routine_name, grantee;

-- No table/sequence privileges for webhook role
SELECT table_schema, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee='meptor_webhook';
SELECT sequence_schema, sequence_name, privilege_type
FROM information_schema.role_usage_grants
WHERE grantee='meptor_webhook' AND object_type='SEQUENCE';
```

Expected:
- role: nosuperuser/nobypassrls/nocreatedb/nocreaterole/noreplication/login=true.
- 8 functions present, owner `meptor_migrator` (or migration owner), `security_definer=true`, `search_path=public`.
- `public_exec=false`, `app_exec=false`, `webhook_exec=true` for all 8.
- explicit routine grants show only `meptor_webhook` EXECUTE on the 8 webhook functions (no PUBLIC/meptor_app).
- no table/sequence privileges.

### Real-role tests (after local env configured)
```sh
node scripts/with-env.mjs pg pnpm exec vitest run --config vitest.pg.config.ts tests/pg/webhook-security.pg.test.ts
node scripts/with-env.mjs pg pnpm exec vitest run --config vitest.pg.config.ts tests/pg/billing-rls.pg.test.ts
node scripts/with-env.mjs pg pnpm exec vitest run --config vitest.pg.config.ts tests/pg/suite.pg.test.ts
```

## A-05 note
A-05 uses signed DB-verified identity + `platform_admins` membership (migration 0029). No dedicated platform DB role is required by the current design; do not add one unless security review proves the signed-identity boundary insufficient.

### Platform-admin authorization model (A-05)

A user is a **platform administrator** only if ALL of the following hold; nothing is taken from caller-supplied email/user-id/admin flag.

**Application layer (`src/lib/platform-admin.ts`).** `requirePlatformAdmin()`:
1. requires an authenticated session (`getRequestUser()`/`getCurrentUser()`), else `SessionEndedError`;
2. `isPlatformAdmin()` requires **global `user.role === "admin"`** (NOT organisation role; `organisation_members.role` owner/admin/member/viewer is separate and is never sufficient); and
3. if `PLATFORM_ADMIN_EMAILS` is set (comma-separated, trimmed, lower-cased, non-empty), the user's email must be in that allowlist; if `PLATFORM_ADMIN_EMAILS` is **unset/empty, any global `admin` passes this app gate** (allowlist then relies on `platform_admins` membership at the DB layer).

**Signed identity.** The app opens a `withUserContext(userId, …)` transaction; the DB receives a short-lived HS256 JWT in transaction-local `app.identity_token`, signed with `DATABASE_IDENTITY_HMAC_KEY`, verified inside PostgreSQL by `app_user_id()` / `app_verified_claims()` (issuer/audience/subject/iat/exp, key id, not-banned user). Caller-supplied identity claims are not trusted. `meptor_app` cannot set the signing key or mint tokens; `meptor_app`/`meptor_auth` have no `BYPASSRLS` and no superuser.

**Database layer (migration `0029`, `SECURITY DEFINER`, fixed `search_path=public`, owned by migration owner, `PUBLIC` revoked, `EXECUTE` granted only to `meptor_app`, not `meptor_auth`/`meptor_webhook`).** Privileged reads/updates require `app_platform_admin_assert()`:
- valid signed identity (`app_user_id()`), user exists, **not banned**, and
- an existing row in `public.platform_admins`. `meptor_app` has **no table privileges** on `platform_admins` (no SELECT/INSERT/UPDATE/DELETE; RLS on; no app policy), so membership cannot be read or forged via normal SQL. Revoking membership or banning the user immediately removes access.
- `app_platform_set_organisation_status(uuid, text)` only sets `organisations.status` to `active|suspended`, writes an `audit_logs` row (`platform.organisation_status_changed`), and performs no other writes; arbitrary cross-tenant writes are denied by RLS/privileges.

**Bootstrap: `app_platform_admin_ensure_self()`.** Called by `requirePlatformAdmin()` **after** the app-layer gate has passed. It takes **no arguments**, uses the trusted signed `app_user_id()`, rejects missing/invalid identity, rejects banned users, requires **DB `user.role='admin'`**, and `INSERT … ON CONFLICT DO NOTHING` into `platform_admins`. `meptor_app` has no direct INSERT on `platform_admins`; insertion happens only inside this `SECURITY DEFINER` function.

**Verdict on the bootstrap authorization question (A-05).** Not every `meptor_app` caller can bootstrap; bootstrap requires a valid signed identity for a **non-banned global `user.role='admin'`** user. Ordinary organisation-level administration (`organisation_members.role`) cannot produce global `user.role='admin'`; only an existing global admin can mint another global admin (Better Auth admin plugin `adminRoles:["admin"]`, `users:manage`, public sign-up disabled). `app_platform_admin_ensure_self` does **not** independently re-check the `PLATFORM_ADMIN_EMAILS` allowlist (app environment is not visible to the database). The allowlist is enforced at the application layer **before** this function is called; the durable DB gate is `platform_admins` membership. **Decision:** accepted authorization boundary — platform admin = global `admin` + (app-layer `PLATFORM_ADMIN_EMAILS` if configured) + `platform_admins` membership + not banned + valid signed identity. Operationally, **set `PLATFORM_ADMIN_EMAILS`** to the intended operators and protect `meptor_app`/`meptor_auth` credentials and `DATABASE_IDENTITY_HMAC_KEY`. Verified by `tests/pg/platform-admin-security.pg.test.ts` (incl. `app_platform_admin_ensure_self` boundary tests). **Residual / Phase-9 recommendation:** if defense-in-depth is required, add a DB-owned allowlist (e.g. `platform_admin_allowlist` table managed only by migration owner) checked inside `app_platform_admin_ensure_self`, and/or stop granting `EXECUTE` on `app_platform_admin_ensure_self` to `meptor_app` in favour of an explicit DBA provisioning path; neither is required for correctness of the current app, which always applies `PLATFORM_ADMIN_EMAILS` first.
