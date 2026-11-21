# Staging release readiness

**Review date:** 21 November 2026 (Asia/Calcutta)  
**Branch:** `codex/business-development-module`  
**Decision:** **BLOCKED**. Local verification passed, but no staging database, storage buckets, application URL, or staging credentials were supplied. Production was not accessed or changed.

Only the statuses PASS, FAIL, BLOCKED, and NOT TESTED are used below.

## 1. Verified

- **PASS** — Branch is `codex/business-development-module`; `HEAD` and `origin/codex/business-development-module` are both `4a063e0f14fddb6a35d780326812cf0449774d2c`.
- **BLOCKED** — Working tree has 130 changed/untracked paths. This count includes preserved implementation changes and test artifacts; it is not a clean/reviewed release commit. No changes were discarded.
- **PASS** — Drizzle journal orders migrations 0010, 0011, 0012, then 0013 after 0009.
- **PASS** — Source review confirms migration 0013 and server code use a short-lived signed identity token, DB-side role/banned lookup, owner-only key storage, and transaction-local identity context. Existing local PostgreSQL tests cover restricted runtime roles, invalid/expired tokens, banned users, no-context denial, roles and RLS.
- **PASS** — Storage restore now validates a source manifest and restores/verifies into a separately selected destination bucket; unit tests cover a different bucket, hashes, sizes, duplicates, unsafe keys and non-overwrite behavior.
- **PASS** — Staging Playwright configuration requires explicit staging URL/host allow-list and staging credentials; it rejects the production host and fails before browser startup when required staging configuration is missing. Production Playwright configuration was not run.
- **NOT TESTED** — Search-key inspection, scanning, rotation, or validation was explicitly excluded. No secret values were printed. `.env.local` and `.env.test.local` were not displayed; only exact test DB variable names were extracted in a temporary test copy for host/DB/role checks.
- **PASS** — No deploy, production access, DNS/domain change, production migration, commit, or push was performed. No existing backup or source user data was deleted or overwritten.

## 2. Exact local test results

All commands ran in a disposable temporary checkout. PostgreSQL tests used only the guarded local `meptor_mis_test` database. These results are not staging evidence.

| Check | Result | Evidence/scope |
|---|---|---|
| `pnpm typecheck` | **PASS** | Rerun after the final local test assertion edits |
| `pnpm lint` | **PASS** | Rerun after the final local test assertion edits |
| `pnpm test` | **PASS** | 187/187 unit tests |
| `pnpm test:pg` | **PASS** | 71/71, restricted roles on local disposable `meptor_mis_test` |
| `pnpm test:e2e` | **PASS** | 12/12, local isolated app/data paths |
| `pnpm test:e2e:pg` | **PASS** | 32/32, local disposable PostgreSQL; includes role matrix and recruitment/BD checks |
| `pnpm exec vitest run tests/release-checks.test.ts tests/staging-url.test.ts` | **PASS** | 22/22, storage restore and staging URL safety |
| `pnpm audit --prod` | **PASS** | No known vulnerabilities reported |
| `DATABASE_URL=pglite:memory pnpm build` | **PASS** | Next production build and static generation completed; build emitted expected warning that `BETTER_AUTH_URL` was unset in the isolated environment |
| `pnpm test:e2e:staging -- --list` without staging configuration | **PASS** | Negative safety check: rejected missing `STAGING_BASE_URL` before starting browser; no endpoint contacted |
| Staging browser journey | **NOT TESTED** | No staging URL or account credentials were supplied |
| `.env` secret-content scan | **NOT TESTED** | Search-key instruction forbids it; ignored env files were not printed or broadly scanned |

## 3. Staging checks completed

- **PASS** — Reviewed migration 0013, role grants, server identity implementation, CSP configuration, storage backup/restore code, and staging target validation locally.
- **PASS** — Prepared isolated staging URL validation and browser smoke test. It requires `STAGING_BASE_URL`, exact `STAGING_ALLOWED_HOSTS`, `STAGING_QA_EMAIL`, and `STAGING_QA_PASSWORD`; it has no production fallback.
- **PASS** — Prepared source/destination bucket restore semantics and local regression coverage. The real bucket upload/download/restore cycle was not run.
- **NOT TESTED** — No staging migration, key provisioning, live DB query, storage operation, app login, CSP response, integration callback, MFA operation, or hosted load/log check was performed.

## 4. Blocked staging checks and operator inputs

Supply these only through the organization's approved secret manager/access process. Never substitute production values.

| Check | Status | Required staging-only provision |
|---|---|---|
| Migration 0013 and extension | **BLOCKED** | Dedicated staging Supabase project and disposable database at migrations 0000–0012 (or fresh staging DB); staging migrator connection and project ref |
| Matching signing key | **BLOCKED** | Generate a fresh random staging key; staging-only `DATABASE_IDENTITY_HMAC_KEY` and non-secret `DATABASE_IDENTITY_KEY_ID`; owner/migrator ability to insert decoded key bytes into the staging key table without printing them |
| Restricted DB roles/grants | **BLOCKED** | Staging `meptor_app`, `meptor_auth`, and migrator connections; privileged read-only inspection access; permission to apply reviewed grant script |
| Verified identity and roles | **BLOCKED** | Staging app URL; disposable Admin, Manager, Viewer, Employee A/B users; matching staging DB key and staging app/auth DB URLs |
| Recruitment RLS and BD permissions | **BLOCKED** | Same test accounts plus disposable records and staging browser access |
| Private upload/download and token expiry | **BLOCKED** | Separate private staging upload bucket, scoped staging service credential, staging app URL and disposable test files |
| Backup and separate-bucket restore | **BLOCKED** | Source staging bucket, distinct empty private restore bucket, scoped access to both, encrypted off-repository staging backup destination |
| MFA recovery and lockout | **BLOCKED** | Controlled test accounts with MFA, recovery codes and a coordinated test window |
| CSP and integrations | **BLOCKED** | Staging HTTPS URL, supported browser, configured staging-only integration credentials/callbacks and browser network diagnostics |
| Pool/concurrency, logs and monitoring | **BLOCKED** | Staging DB pool/metrics, app logs and error monitoring access, expected-load profile and disposable data |
| Desktop/mobile workflows | **BLOCKED** | Staging test accounts, supported desktop/tablet/mobile browsers and agreed critical workflow list |

## 5. Staging-only validation procedure

First confirm the app URL, database host/project ref, storage bucket names, and current operator credential context all identify staging. Stop if any value is ambiguous. Preserve a staging pre-test backup. Never use the production URL, production DB, production bucket or production credential.

1. Apply migrations through `0013_verified_identity_recruitment_rls.sql` using the staging migrator only. Confirm `pgcrypto` is installed. Review and apply `docs/production/03-grants-after-migration.sql` to staging only.
2. Generate a fresh staging-only HMAC secret in the approved secret manager. Set the staging application’s `DATABASE_IDENTITY_HMAC_KEY` and matching non-secret `DATABASE_IDENTITY_KEY_ID`. Insert exactly the decoded key bytes into `public.identity_verification_keys` as the owner/migrator. Do not echo or log the key.
3. Using a staging privileged inspection connection, verify extension, key metadata (never secret bytes), role flags, grants, RLS flags/policies and table ownership. Using `meptor_app`, confirm SELECT/INSERT/UPDATE/DELETE on the key table are denied and runtime cannot create/replace tokens or assume another user. Keep connection strings out of shell history and logs.
4. Run `pnpm test:pg` with only staging-scoped `DATABASE_URL`, `DATABASE_AUTH_URL`, and explicitly approved test controls, after reviewing the test harness so it targets only the disposable staging DB. Confirm absent, forged, wrong-signature, altered, expired, wrong-audience and banned identity contexts fail closed and return no protected rows. Verify Admin/Manager write, Viewer read-only, Employee denied recruitment access, and BD role/ownership rules.
5. Set `STAGING_BASE_URL` to the staging origin, `STAGING_ALLOWED_HOSTS` to its exact hostname, and staging-only QA email/password via secret manager environment injection. Run `pnpm test:e2e:staging`. Confirm it does not follow redirects to production; test Admin login/session and then critical role-specific workflows.
6. Use disposable objects only in the private staging source bucket. Test authenticated upload/download, wrong-owner and wrong-role denial, anonymous denial, invalid/expired upload token denial. Back up to encrypted staging storage; validate manifest source bucket, safe keys, sizes and SHA-256; restore to the distinct empty private bucket; verify restored hashes/sizes and authenticated downloads, and confirm the original source bucket is unchanged.
7. Exercise MFA recovery-code use/rotation and repeated failure lockout on test accounts; document the human lost-device process without adding a bypass. Inspect staging CSP and third-party requests/callbacks in browsers. Review sanitized logs/error monitoring, pool saturation and concurrent requests. Walk desktop and mobile critical paths and retain evidence without secrets or bearer URLs.
8. Record command versions, timestamps, staging project/bucket identifiers (non-secret), test accounts by role (not passwords), hashes, query results, screenshots with sensitive content removed, and every PASS/FAIL/BLOCKED result in the release evidence packet.

The local regression commands that can be reused after credentials are provided are `pnpm test:pg`, `pnpm test:e2e:staging`, and `pnpm storage:backup` with explicit staging-only bucket/destination settings. Inspect each command and resolved target before execution. Do not run `playwright.production.config.ts`.

## 6. Security findings

- **PASS** — Local source and restricted-role tests support signed identity verification, key-table denial to runtime, banned-user denial, transaction-local context clearing, and Admin/Manager/Viewer/Employee policy behavior.
- **PASS** — Migration 0013 includes recruitment table RLS and runtime key-table revocations. Employee recruitment access is intentionally denied because legacy free-text assignment is not a trustworthy ownership relation.
- **PASS** — Storage restore now supports a distinct destination bucket without changing the source manifest; regression tests passed. Live storage ACL and restored-download behavior remain unverified.
- **PASS** — Production-targeted Playwright config now has an explicit opt-in guard; it was not run. Staging config rejects the production hostname and missing configuration.
- **BLOCKED** — Staging role/grant and cryptographic key provisioning must be verified against actual staging services before release.
- **BLOCKED** — Staging CSP, integrations, private storage ACLs, application logs, monitoring, pool/load behavior and MFA recovery operations have no hosted evidence.
- **NOT TESTED** — Broad secret scanning was intentionally not done because the search key must remain untouched. A release owner must review tracked environment examples and other changed files without examining the search key.

## 7. Remaining production blockers

- **BLOCKED** — All staging checks above, especially migration/key/grants, role-based DB and app access, and separate private bucket restore, must pass and be recorded.
- **BLOCKED** — No clean, owner-reviewed release commit exists; current branch has 129 local changed/untracked paths and must be reviewed as a complete diff before release.
- **BLOCKED** — Release owner must review environment/configuration hygiene without inspecting or changing the search key.
- **BLOCKED** — Production rollout approval and change window are absent. No production readiness is inferred from local tests.

## 8. Exact operator actions

1. Provision the dedicated staging app, DB, separate private source/restore buckets, scoped staging credentials, secret-manager entries and five disposable role accounts listed above.
2. Send only non-secret access instructions and staging host/project/bucket identifiers to the release operator. Deliver credentials through the approved secret manager; do not place them in Git, chat or artifacts.
3. Run the ordered staging procedure in section 5 and retain evidence. Resolve every FAIL; repeat failed checks after fixes.
4. Have the release owner review all 130 paths, generated artifacts, migration sequence, environment examples and secret hygiene. Do not inspect or touch the search key. Produce a clean reviewed release commit separately; this task did not commit or push.
5. Only after staging PASS and explicit release approval, schedule the production runbook. Production migration, key provisioning and rollout are outside this authorization.

## 9. Recommended release and rollback sequence

**Release sequence:** staging backup; apply/review migration and grants on staging; provision matching staging key; run SQL privilege and token-denial checks; run role/RLS suites; run staging browser workflows; perform private storage upload/backup/separate-bucket restore/download; verify MFA/CSP/integrations/monitoring/pool/mobile checks; review evidence and complete diff; obtain release approval; then follow the separately approved production deployment/migration procedure with production backups and the production key provisioned by its operator.

**Rollback:** for staging, stop validation traffic and restore only into a separate staging recovery project/bucket from the recorded pre-test backup; do not overwrite source evidence. If a production release is later authorized and fails, follow `docs/DEPLOYMENT.md` and `docs/BACKUP_RESTORE.md`: roll back application code only when schema compatibility is confirmed; migrations have no automatic down migration. Otherwise restore database and files into new isolated recovery resources and switch configuration only under the approved incident procedure. Never disable RLS or overwrite the original backup/source as a shortcut.

## 10. Final readiness decision

**BLOCKED — not ready for production release.** Local source review and local test gates pass, and staging safety checks are prepared. The actual staging database, identity key, grants, role/RLS behavior, private storage restore, hosted CSP/integrations, observability and critical workflows remain BLOCKED or NOT TESTED because staging access was not available. Production was untouched.


### Staging SQL checks (run only on the dedicated staging database)

Connect with a staging owner/inspection role for metadata checks. Never select or print the `secret` column. Replace nothing with production identifiers. These statements are read-only:

```sql
SELECT current_database() AS database_name, current_user AS inspection_role;
SELECT extname FROM pg_extension WHERE extname = 'pgcrypto';
SELECT key_id, octet_length(secret) >= 32 AS key_length_ok
FROM public.identity_verification_keys;
SELECT has_table_privilege('meptor_app', 'public.identity_verification_keys', 'SELECT') AS can_select,
       has_table_privilege('meptor_app', 'public.identity_verification_keys', 'INSERT') AS can_insert,
       has_table_privilege('meptor_app', 'public.identity_verification_keys', 'UPDATE') AS can_update,
       has_table_privilege('meptor_app', 'public.identity_verification_keys', 'DELETE') AS can_delete;
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
FROM pg_roles WHERE rolname IN ('meptor_app','meptor_auth','meptor_migrator') ORDER BY rolname;
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, pg_get_userbyid(c.relowner) AS owner
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN
 ('identity_verification_keys','leads','hr_service_leads','import_batches','income_entries','targets')
ORDER BY c.relname;
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname='public'
 AND tablename IN ('leads','hr_service_leads','import_batches','income_entries','targets')
ORDER BY tablename, policyname;
```

Expected: `pgcrypto` exists; the expected staging key ID is present and `key_length_ok=true`; all four `meptor_app` key-table privilege booleans are false; the runtime role is neither superuser nor BYPASSRLS; listed protected tables have RLS enabled and expected policies. If any result differs, stop and do not proceed. As `meptor_app`, also run the following denial check; SQLSTATE 42501 is expected and the statement must not return key material:

```sql
SELECT key_id FROM public.identity_verification_keys;
```

Use the staging app and the restricted-role test suite to exercise identity. Do not handcraft or log signed tokens. `pnpm test:pg` must be run only after the test DB URL is set to the confirmed disposable staging DB and the suite target has been reviewed. It checks forged/invalid/expired contexts and banned/no-context users as well as role behavior. Do not set any remote-test override that bypasses the harness safety guard.

### Staging storage commands

Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_STORAGE_BUCKET` in a staging-only shell through the approved secret manager. Use an encrypted external folder such as `$env:STAGING_BACKUP_DIR` (never inside the repository). After confirming the source bucket name, create the source manifest:

```powershell
pnpm storage:backup $env:STAGING_BACKUP_DIR --bucket $env:STAGING_SOURCE_BUCKET
pnpm storage:backup $env:STAGING_BACKUP_DIR --verify --bucket $env:STAGING_SOURCE_BUCKET --source-bucket $env:STAGING_SOURCE_BUCKET
pnpm storage:backup $env:STAGING_BACKUP_DIR --restore --bucket $env:STAGING_RESTORE_BUCKET --source-bucket $env:STAGING_SOURCE_BUCKET
pnpm storage:backup $env:STAGING_BACKUP_DIR --verify --bucket $env:STAGING_RESTORE_BUCKET --source-bucket $env:STAGING_SOURCE_BUCKET
```

The destination bucket must be a distinct empty private staging bucket. The restore code skips rather than overwrites existing objects. Record manifest validation, counts and hashes; then verify authenticated download and anonymous/wrong-owner denial in the application. Do not run these commands until staging credentials/bucket names have been provided and checked.