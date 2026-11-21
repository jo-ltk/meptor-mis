# Security Audit — Release QA

## Live production security review — 21 Nov 2026 (IST)

Target: https://meptor-mis.vercel.app (deployment `dpl_5XazB2…`, commit `28a7bd5`, Vercel `sin1`, Supabase `ap-southeast-1`, PostgreSQL 17.12).
All database checks were read-only (`BEGIN READ ONLY` … `ROLLBACK`). No secret value was printed or written to any report.

### Credential exposure status

| Credential | Exposed | Status 21 Nov | Evidence |
|---|---|---|---|
| QA admin password | chat | **ROTATED — PASS** | Reset via Administration → User Management → Reset password (the supported UI). Old password → HTTP 401, new → 200 `admin`. New value stored only in the local secrets folder (`qa-login.env`, and the two other local files that held the old value). |
| Leftover/old sessions | — | **REVOKED — PASS** | The reset revoked all sessions (16 unexpired rows existed); verification session revoked via `revoke-sessions`. Production `session` table: **0 rows**. |
| Supabase secret key (`SUPABASE_SERVICE_ROLE_KEY`) | chat | **NOT ROTATED — FAIL** | Vercel value created 20 Nov 13:46 UTC and never updated; identical to the local copy; still accepted by Storage. Blast radius checked: `service_role` has **0** table grants and the Data API answers 403 on app tables, so it exposes Storage (both buckets) and Supabase Auth admin, not the database. |
| `meptor_app` / `meptor_auth` / `meptor_migrator` passwords | screenshot (per owner) | **UNVERIFIED — PARTIAL** | All three current passwords work and match Vercel. PostgreSQL records no password-change time, and the old screenshot values are not available here, so rotation cannot be proven. Treat as exposed until rotated. |
| Git history | — | **PASS** | Every value in the local secrets folder (22 values) checked against the full `git log -p --all` and the working tree: none present. No `sb_secret_`, JWT, OpenRouter key or credentialed `postgres://` URL in history. Only `.env.example` was ever committed. `.gitignore` covers `.env*`, `.vercel`, `/.data/`. (The only match was the commit-author e-mail address, which is not a secret.) |

### Findings (classified)

**Critical — none found.**

**High**
1. **Supabase secret key not rotated** after exposure (see above). Rotate before real data is uploaded.
2. **Database role passwords: rotation unproven.** If the screenshot showed them, anyone with it plus the pooler host could read all recruitment data as `meptor_app`. Rotate all three.
3. **Vercel Hobby plan** (user and team): personal/non-commercial terms and 1-hour runtime-log retention (logs older than that are refused by the API). Not acceptable for commercial operation.
4. **Supabase backups / PITR / retention unverified** (plan not visible without dashboard access). A manual logical backup and a restore drill **did** pass (see `docs/BACKUP_RESTORE.md`).
5. **Intermittent production database errors** in the runtime logs within one hour of very low traffic: one `CONNECT_TIMEOUT` to the session pooler (5432) and two `57014 canceling statement due to statement timeout` on single-row Better Auth lookups (`session` by token, `user` by id). Affected requests fail (sign-in bounce or error). 22 pooled server connections were held by the app/auth roles minutes after a light sweep; session-pooler pool exhaustion is the leading hypothesis, **not proven**.

**Medium**
6. Recruitment, income and import tables: employee isolation is **application-layer only** (allow-all RLS policy for `meptor_app`, migration 0008). Unchanged; remediation plan below.
7. No Content-Security-Policy header (confirmed live; HSTS, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy and Permissions-Policy are present).
8. No MFA for any role.
9. No database CHECK constraints on money columns (`amount_minor` on quotations/invoices/payments/allocations, `agreed_amount_minor`). Negative and zero amounts are rejected by application validation only. (Append-only finance **is** enforced in the database: `meptor_app` has no DELETE/TRUNCATE on any `bd_*` table and only a lock-only UPDATE(`id`) on invoices and payments.)
10. Better Auth error logging writes the failed query's parameters to Vercel logs, which for the session lookup is the **session token**. All sessions that existed have since been revoked. Mitigation: configure Better Auth's `logger` to drop query params, or reduce its level in production.
11. Production deployment was built from a dirty working tree (`gitDirty=1`). The code is believed equal to `28a7bd5` + docs, but provenance is not exact. Redeploy from a clean, committed tree.
12. Drill backup files (database dump with the admin password hash, and the uploaded workbook) are stored unencrypted in the local secrets folder.

**Low**
13. `/api/assistant` has no per-user rate limit (sign-in + role required; free models).
14. A second private bucket, `meptor-files`, from an earlier setup has no size or MIME limit and is unused. It should be removed or restricted.
15. Only one administrator account exists, and its e-mail is unverified. There is no break-glass second admin (recovery is via `pnpm admin:create`).
16. Seven-day session expiry is configured and the cookie expiry was verified. Expiry by elapsed time was not observed.

### Verified controls (current, 21 Nov)
- Roles: `meptor_migrator`, `meptor_app`, `meptor_auth` — no superuser, createdb, createrole, replication or bypassrls; no memberships except Supabase's `postgres` admin. Runtime roles cannot CREATE in `public` or the database; only the migrator can use the `drizzle` schema.
- RLS enabled on all 37 tables, 61 policies, no table without a policy; all tables owned by `meptor_migrator`; `anon`/`authenticated`/`service_role` have 0 table grants.
- `meptor_auth` reads only `account, rate_limit, session, user, verification`.
- 10 migrations applied (0000–0009); 65 foreign keys; unique constraints on invoice/quote/work-order numbers, payment idempotency key, payment reference per company, reversal uniqueness.
- Database-backed rate limit table present and in use.
- Storage buckets private; anonymous list and public URL refused.

### Recruitment database-level isolation — safe remediation plan (not implemented)
1. Write migration `0010` that replaces the allow-all `meptor_app` policies on `leads`, `hr_service_leads`, `lead_stage_events`, `lead_snapshots`, `income_entries`, `income_payments`, `targets`, `import_*` with policies that allow access only when `app_user_role()` is admin, manager or viewer (viewer read-only). This uses the same `app.user_id` mechanism as Business Development.
2. Route every recruitment query through `withUserContext()`. This is the same pattern as `service.ts`, and code outside a context fails closed.
3. Extend `tests/pg/` with an employee-denial matrix for each table, and run `test:pg` and `test:e2e:pg` against the local test database.
4. Deploy behind a backup, verify with `04-verify.sql`, and keep the application checks in place.
This is an architecture change and is out of scope for the final QA run. It needs separate approval and testing.

---

> **Update 20 Nov 2026 (production preparation).**
> - **Expired sessions:** Business Development service wrapper threw a plain `PermissionError` (HTTP 403) when the session had ended. It now throws `SessionEndedError`, so every API answers **401** for no/expired/revoked/banned session and **403** only for a signed-in user lacking permission. Covered by `tests/business-development-access.test.ts` and `e2e/pg-auth-roles.spec.ts`.
> - **Cookies:** `Secure` + `HttpOnly` + `SameSite=Lax` and the `__Secure-` name are now explicit whenever `BETTER_AUTH_URL` is https; production refuses to start with an http:// URL (localhost excepted); HSTS header added. Proven in `tests/auth-hardening.test.ts`. Real HTTPS behaviour on Vercel is **[verify live]**.
> - **Rate limiting:** the previous default stored counters in instance memory — ineffective on serverless. Now database-backed (`rate_limit`, migration 0009, `meptor_auth` only): sign-in 5/min per address, reset request 3/5 min, others 100/min; 429 verified. `/api/assistant` and other APIs have **no** per-user limit (sign-in + role only) — accepted risk.
> - **Start-up seeding:** the restricted runtime role cannot seed under RLS; the app now seeds/migrates on start-up only with PGlite, `AUTO_MIGRATE=true` or an owner URL. Production keeps the owner credential off the web server.
> - **Env audit and storage:** `pnpm env:check`, `pnpm storage:check`; local storage refused on Vercel. See `docs/DEPLOYMENT.md`.
>
> ## Recruitment employee access (review, 20 Nov 2026)
> **Who can see recruitment data (candidates, employers, HR services, income, imports, weekly/monthly MIS, assistant, exports):** roles holding `reports:view` / `reports:export` / `imports:manage` — admin, manager, viewer (viewer read-only). **Employee holds only `bd:view` + `bd:assigned:write`.**
>
> **Enforcement points reviewed (all server-side):**
> - Pages: every recruitment page reaches `reportContext()` → `requirePage("reports:view")`, or calls `requirePage(...)` directly (`/imports`, `/candidates/new`, `/reports`, `/income` actions, admin pages). Employees are redirected to Business Development (no redirect loop, tested).
> - Server actions (`imports`, `income`, `leads-actions`, `candidate-actions`, admin settings/users): each begins with `requirePermission(...)`.
> - API routes: `/api/exports/*` (`reports:export`), `/api/template`, `/api/imports/*` (`reports:view`/`imports:manage`), `/api/assistant` (`reports:view`) all return 401/403 to employees.
> - Better Auth admin endpoints are refused for non-admins (tested).
> - The real-PostgreSQL browser role matrix exercises every page and API as admin, manager, employee and viewer.
>
> **Remaining risk (not fixed, by design of the current architecture):**
> 1. The legacy recruitment/income/import tables have RLS enabled with an **allow-all policy for `meptor_app`** (migration 0008). Employee isolation for them rests **only on application code**. A future missing `requirePermission`/`requirePage` call, or a SQL-injection flaw, would expose all recruitment data to any signed-in user, and the database would not stop it. Business Development, in contrast, is enforced by per-row RLS.
> 2. Anyone holding the `meptor_app` credential can read all recruitment data (and could set any BD user id). Keep it only in Vercel's encrypted settings; rotate every 90 days.
> 3. Original uploaded spreadsheets contain personal data; downloads need `imports:manage` and are audit-logged, but there is no automatic retention/deletion — agree a policy with Meptor.
> 4. New pages/actions must follow the pattern above; consider a CI check that every `page.tsx`/`route.ts` under `src/app/(app)` references a permission helper.
> 5. Employees can still see BD companies reached through an assigned enquiry or work order (documented BD limitation below).
>
> **Mitigation if Meptor wants database-level isolation for recruitment data:** replace the allow-all policies with per-table policies keyed on the same `app.user_id` mechanism BD uses (a separate project; not done here).

---
*Earlier updates below.*

> **Update 20 Nov 2026 — real PostgreSQL application review.** Authentication connection separation (`meptor_auth`), session handling, the four roles, BD RLS and financial append-only protection were verified in real browser sessions on PostgreSQL 18.7 (29/29). Six defects found and fixed (audit inserts without user context, `/setup` never locking, empty user directory, Employee redirect loop, unguarded `/business-development/settings`, 403-instead-of-401 on expired sessions). Legacy recruitment/income/import tables remain application-layer-only (allow-all policy for `meptor_app`): **no database-level employee isolation is claimed for them.** Not covered: `Secure` cookie flag and rate limiting (production/HTTPS only), hosted PostgreSQL. See `REAL_POSTGRES_APP_QA.md`.

**Status: Local checks pass; PostgreSQL and hosted-environment sign-off is open.**

## Database-level authorisation (RLS) — validated on real PostgreSQL 18.7 for Business Development (20 Nov 2026: 44/44)

**20 Nov update.** Real-server testing exposed that `audit_logs` and `"user"` had RLS but no policy for the runtime role; migration `0007` adds append-only audit INSERT (self-attributed, admin-read), a read-only user directory, and lock-only UPDATE policies on invoices/payments. Open: other legacy tables still have no runtime-role policy (see POSTGRESQL_VALIDATION.md).

**Design**
- **Roles.**
  - `meptor_migrator` owns the schema and tables.
  - `meptor_app` is the runtime role. It is not a superuser, has no `BYPASSRLS`, owns nothing and cannot `CREATE`. It has no `DELETE`/`TRUNCATE` on `bd_*`, and no `UPDATE` on the append-only `bd_*` tables (follow-ups, quotation and work history, invoices, payments, allocations).
- **User context.**
  - The user id comes only from the verified Better Auth session. It is set with `set_config('app.user_id', $1, true)` as the first statement of each Business Development transaction.
  - The setting is transaction-local, so it is discarded at commit or rollback and cannot leak across pooled connections.
  - Nested calls reuse the transaction; a nested call with a different user throws.
  - Code outside a context fails closed.
- **Role resolution.**
  - The role is never read from the client or from a setting. `app_user_role()` (`SECURITY DEFINER`, pinned `search_path`) reads it from `"user"` and ignores banned users.
  - A forged `app.user_role` setting has no effect.
- **FORCE RLS: not used, by design.** The runtime role is a non-owner, so RLS always applies to it. The owner must bypass RLS for migrations and for the definer helper functions.
- **Policies mirror `src/lib/permissions.ts` and `service.ts`:**
  - Admin: everything.
  - Manager: pipeline and finance, but not the settings lists.
  - Employee:
    - reads only their own enquiries and work orders, plus records reached through them (companies, follow-ups, tasks, quotations and their history, work history, invoices, allocations, and payments allocated to their invoices);
    - writes only to their own enquiries, tasks and work orders, without reassigning them;
    - adds follow-ups and work history only on their own records, attributed to themselves.
  - Viewer: read-only.
  - Finance writes (invoices, payments, allocations): Admin and Manager only.

**Residual limitations, not hidden**
- RLS is row-level. An employee updating their own enquiry or work order is not column-restricted at the database level. Application code still limits which fields change.
- `bd:reopen` (admin-only reopen) is enforced in the application only; Managers can update enquiries at the database level.
- Employees can see a company through an assigned work order as well as an assigned enquiry. This is slightly broader than `listCompanies`, and is needed for the work-order joins.
- Identity is only as trustworthy as the server. Anyone holding `meptor_app` credentials can set any `app.user_id`, so those credentials must stay server-side.
- PGlite and local development connect as a superuser, so RLS is bypassed there by design. Only a deployment using `meptor_app` gets the database layer.

**Validation status:** real PostgreSQL RLS tests are prepared but **BLOCKED** (no disposable database configured). The PGlite pre-check passed 33/33; this is not release evidence.

---
*Earlier history below.*

## Dependency audit

The three previously reported moderate transitive advisories were addressed with scoped pnpm overrides:

| Package path | Resolution |
|---|---|
| `@esbuild-kit/core-utils` → `esbuild` | `0.25.12` |
| `exceljs` → `uuid` | `11.1.1`; ExcelJS UUID v4 CommonJS call path has a regression test |
| `@ts-morph/common` / `@typescript-eslint/typescript-estree` → `minimatch` | `11.0.1` |

`shadcn` was moved to `devDependencies`. Both `pnpm audit` and `pnpm audit --prod` now exit successfully and report no known vulnerabilities. See `full-dependency-audit.*` and `dependency-audit.*`.

## Application controls reviewed

- Existing server routes/actions use server-side session and permission checks; the local suite covers role grants and Viewer write denial.
- New service-level tests verify assigned-employee filtering, cross-owner record ID denial, ownership checks on attempted writes, employee finance denial, and Manager/Viewer distinctions.
- These tests use PGlite and mocked sessions. They do not prove route-level coverage or database RLS isolation in PostgreSQL.
- Migration `0005_bd_enable_rls` enables RLS on BD tables without client-facing policies. PostgreSQL table owners, superusers, and `BYPASSRLS` roles can bypass RLS unless forced. Actual deployed roles and policies remain uninspected.
- Secrets are server-only by documented configuration. `.env.local` is ignored and untracked; no secret values were emitted.
- Existing headers include `nosniff`, `Referrer-Policy`, `X-Frame-Options`, and `Permissions-Policy`. HSTS/CSP and secure-cookie behavior still need verification on the hosted HTTPS origin.

## Open security gates

1. Verify PostgreSQL roles, ownership, RLS flags/policies, and direct access boundaries using a disposable real database.
2. Test employee cross-owner reads/writes via HTTP routes and server actions, not only service calls.
3. Verify hosted HTTPS, cookies, headers, secret configuration, storage permissions, and sanitized logs.
4. Confirm retention and deletion behavior for uploaded recruitment files containing personal data.

No push, deploy, production database access, or hosted security scan was performed.

## Addendum 2026-11-19: database-level isolation finding

`drizzle/0005_bd_enable_rls.sql` enables RLS on the 13 `bd_*` tables but defines **no policies**, no `FORCE ROW LEVEL SECURITY`, and nothing in `src/` sets a per-request user (`set_config` / `current_setting` not used).
Effect: RLS only blocks non-owner roles (e.g. Supabase Data API roles). The app's own connection (table owner / BYPASSRLS) is unaffected, so Employee A vs Employee B isolation, Viewer read-only and Finance restriction are enforced **in application code only**, not by the database.
Real-PostgreSQL RLS tests: **BLOCKED** (no disposable database). Proper DB-level isolation would need a non-owner runtime role, transaction-local user context (`SET LOCAL` inside every request transaction) and policies. This is an architectural change and has not been implemented pending approval.

## Code and deployment status after pending-feature continuation � 21 Nov 2026

The current uncommitted branch adds an expiring upload-validation token bound to user, key and expiry; demo marker filters for the reporting engine plus lead and income exports; admin-only `records=demo` lead/income export mode; and CSP/security header configuration. These changes are local and not deployed. The live production review above remains the accurate statement for production. The branch still has no database-level recruitment RLS/context isolation, no MFA implementation, no orphan cleanup, and only the existing application permission checks for recruitment. `pnpm typecheck`, `pnpm test` (167) and `pnpm test:pg` (63) passed locally; other release checks have not been rerun after this continuation.

Verification update after this audit addendum: `pnpm typecheck`, unit tests (167), PostgreSQL tests (63), PGlite browser tests (9), build and lint completed locally. Lint has two warnings. These are local branch checks, not production deployment evidence. The production CSP/header state remains the live 21 Nov review above.

## Security revalidation � 21 November 2026

Local code now includes Better Auth two-factor enrollment and recovery flows, expiry-bound upload validation tokens, server-only storage credentials, and additional generic error logging. The local CSP configuration is tested, but a safe read-only request to the served production URL returned no Content-Security-Policy header; production settings were not changed. `pnpm audit --prod` reports no known vulnerabilities. Typecheck, lint (0 warnings), unit 167/167 and PostgreSQL 63/63 pass. Targeted PG recruitment CRUD passed 2/2 after routing audit inserts through the user-context-aware helper; the full PostgreSQL browser suite is still pending rerun.

Recruitment access remains application-only at the database layer: the runtime role can directly read legacy recruitment tables without an authenticated transaction context. No ownership mapping is trustworthy for existing records, so no RLS migration was fabricated and no existing record was changed. Two-employee recruitment isolation is not verified. MFA enrollment/recovery-code sign-in are covered, but lockout, recovery-code rotation and full secure account recovery lack complete automated coverage. Previously recorded exposed production credentials remain unrotated by explicit instruction; rotation is a production approval task. No production permissions or settings were changed.

Final real PostgreSQL browser regression: **31/31 passed** against disposable `meptor_mis_test`, with the two discovered test/application defects fixed before the final run. The suite also asserts that legacy recruitment tables remain directly readable by `meptor_app` without user context; this is the verified outstanding database-isolation vulnerability, not evidence of isolation. Across final browser runs: 42/42 pass, 0 skipped. Lint has 0 warnings; dependency audit reports no known vulnerabilities. Recruitment DB-level isolation and live CSP remain security blockers.

### Final local security review - 21 November 2026

Final gates: typecheck PASS; lint PASS (0 warnings); unit 167/167; PostgreSQL 63/63; PGlite browser 11/11; PostgreSQL browser 31/31; production dependency audit PASS; build PASS (42 routes). Local browser HTTP coverage confirms CSP on /login; the live response remains unverified.

Additional identity-context concern: app_user_role() trusts app.user_id, but that custom GUC is caller-settable by a client holding the shared meptor_app login. Transaction-local SET LOCAL behavior prevents connection-pool leakage but does not authenticate a direct SQL caller; such a caller can claim another user's ID. Do not extend this design to recruitment policies. Existing Business Development policies using the same mechanism also need review against this threat model. A signed database-verifiable context with a key unavailable to meptor_app or separately authenticated database principals is needed.

Recruitment ownership remains unproven: assigned_to is free text and uploader metadata is not a complete ownership relation. Employee direct SQL isolation is not implemented or tested. File restore and full adversarial upload/download, MFA lockout/rotation/lost-device recovery, and live CSP remain open. No production settings, data, permissions or credentials were changed.

## Verified identity and recruitment RLS revalidation - 21 November 2026

The shared `meptor_app` caller-settable `app.user_id` weakness is corrected locally. Runtime context is now a short-lived HS256 JWT signed server-side with `jose` after a verified Better Auth session. Migration `0013_verified_identity_recruitment_rls.sql` installs an independent PostgreSQL verifier using `pgcrypto` HMAC. The signing key is held in `public.identity_verification_keys`, readable by the table owner only; the runtime role cannot select the key and no database token-minting function exists. The verifier pins its search path, checks `alg`, `kid`, `iss=meptor-mis`, `aud=meptor-mis-db`, `sub`, `iat`, `exp`, maximum lifetime, and signature. Role and banned status come from `user` after verification. Tokens are installed with transaction-local `set_config('app.identity_token', ..., true)`; rollback and commit clear the context.

Recruitment tables covered by RLS: `settings`, `stage_definitions`, `stage_aliases`, `lead_sources`, `source_aliases`, `lookup_values`, `exchange_rates`, `import_mappings`, `import_batches`, `import_rows`, `import_row_issues`, `leads`, `hr_service_leads`, `lead_snapshots`, `lead_stage_events`, `income_entries`, `income_payments`, and `targets`. Admin and Manager receive authorized access; Viewer can read and cannot write; Employee receives no recruitment access. This deliberately protects all unmapped legacy rows. No values in `assigned_to` were used to establish ownership and no data was changed.

### Direct PostgreSQL evidence

`pnpm test:pg` passed **69/69** using the actual restricted `meptor_app` connection on the guarded disposable `meptor_mis_test` PostgreSQL database. The suite verifies:

- Employee A sets the legacy `app.user_id` setting to the Admin ID while carrying only Employee A's signed token: PostgreSQL returns Employee A and role `employee`; no Admin identity is granted.
- A random fake signature, a modified token, an expired token, and a token with another audience produce `app_verified_claims() IS NULL` and zero visible recruitment/BD rows.
- `meptor_app` is denied access to `identity_verification_keys` (SQLSTATE `42501`).
- Admin/Manager recruitment reads and writes work, Viewer reads but writes are denied, Employee cannot read/write a recruitment lead even where legacy `assigned_to` resembles a name.
- Existing BD Admin/Manager/Viewer policies, Employee A/B record isolation, and related-row checks pass under signed tokens.
- Pooled concurrent users, commit, rollback, nested savepoint use and context clearing pass.

PGlite uses a verifier stub that always returns NULL only when the backend reports PGlite; its superuser bypass means it is not security evidence. Real PostgreSQL is the evidence above. Production was not accessed or changed. Production remains blocked until `pgcrypto`, migration 0013, the matching server key, least-privilege grants and direct role checks are reviewed and provisioned through an approved release.
## Final verified-identity and recruitment RLS disposition (21 November 2026)

The prior findings that recruitment tables were readable without identity and that `app.user_id` was trusted are superseded for this local branch. Migration `0013_verified_identity_recruitment_rls.sql` adds signed, short-lived server identity with independent PostgreSQL HMAC verification, owner-only signing-key storage, DB-side role/banned lookup, and policies for recruitment tables. The shared runtime role cannot select the key table or create a valid identity token. `app.user_id` is treated as untrusted legacy input. Context is transaction-local, and `getDb()` resolves to the active scoped transaction in the async request context.

Evidence: real PostgreSQL restricted-role suite 71/71 passed; `meptor_app` tests confirm forged `app.user_id` does not elevate identity, invalid/altered/expired/wrong-audience tokens fail closed, key data is inaccessible, recruitment roles are enforced, and recruitment reads with no verified user return zero rows. PostgreSQL browser suite 31/31 passed, including role-matrix and legacy route checks. Unit tests 167/167, standard browser 11/11, typecheck, lint, audit and local PGlite build also passed. No production database or secret was changed. Production rollout requires a separately generated secret matching the owner-provisioned key row, approved migration/grants, and disposable-copy validation before release.
## Remaining-issues security retest - 21 November 2026

The local branch adds session/permission-gated storage uploads, user-bound expiring upload tokens, content type/size/signature checks, protected local downloads, and storage backup manifest/key validation. MFA recovery codes can be rotated after password reauthentication; lockout behavior is covered by tests. Verified database identity and recruitment RLS from migration 0013 remain covered by restricted-role PostgreSQL checks.

Evidence: unit 174/174; restricted PostgreSQL 71/71; standard browser 12/12; PostgreSQL browser 32/32; typecheck and lint PASS; production dependency audit reports no known vulnerabilities; production build PASS. Remaining security verification includes a real isolated staging Supabase private-bucket upload/download and backup/restore drill, operator provisioning of the identity signing key and migration, and production CSP/integration checks. No production systems or secrets were accessed or changed. See `FINAL_REMAINING_ISSUES_REPORT.md` for rollout and rollback order.
### Staging release preparation - 21 November 2026

Current authoritative status and operator instructions are in `STAGING_RELEASE_READINESS.md`. Migration 0013 and its local restricted-role security evidence are present, but no staging migration, key provisioning, grant verification, staging storage drill, hosted CSP/integration check, or staging workflow/load review was performed because no staging-only access was supplied. Production was not accessed or modified. Do not use production credentials to complete staging checks.

## Staging blocker fix revalidation - 21 November 2026

The storage restore source/destination bucket mismatch has been fixed locally and now has regression tests. Staging Playwright validation now requires an explicit staging URL and exact host allow-list, rejects the production hostname, and fails before browser startup when staging configuration is missing. Local regression evidence from the isolated temporary checkout: unit 187/187; restricted PostgreSQL 71/71; standard browser 12/12; PostgreSQL browser 32/32; storage/staging URL focused tests 22/22; typecheck and lint PASS; production dependency audit reports no known vulnerabilities; production build PASS. No production Playwright run occurred.

The live staging DB/key/grants/RLS checks, private-bucket restore/download, MFA recovery/lockout, hosted CSP/integrations, pool/concurrency, logs/error monitoring and mobile/desktop staging workflows remain BLOCKED because staging-only access was unavailable. This audit does not establish production readiness. Broad secret scanning remains NOT TESTED to honor the instruction that the search key remain completely untouched. See `STAGING_RELEASE_READINESS.md` and `STAGING_BLOCKER_FIX_REPORT.md` for exact operator inputs and commands.