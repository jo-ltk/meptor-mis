# Meptor MIS — Production QA continuation

**Run date:** 20 Nov 2026 (Asia/Kolkata)  
**Production URL:** https://meptor-mis.vercel.app  
**Intended application commit:** `28a7bd5c98610245e7bfbce63afe3bce6c9716c1`  
**Result:** Partial. Safe signed-out checks passed. Authenticated workflows remain untested because the configured local QA credential file is absent. Supabase administrative checks also remain unverified.

No production records, credentials, permissions, Vercel settings, or application code were changed. No test suite, migration, import, or synthetic business transaction was run.

## Final QA run — 21 Nov 2026 (IST, started 20 Nov 23:30)

Everything in this section was **executed in this run**. Historical results are labelled as historical. No secret value, cookie, token or connection string was printed or written. No production business record was created, changed or deleted. The only production writes were the QA admin password reset, session revocations, and the app's own audit/rate-limit rows (the export audit entries).

### Executed results

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | QA admin password rotation | **PASS** | Via Admin → User Management → Reset password. New value written to `qa-login.env.pending` *before* submitting. Then: old password 401, new 200 with role `admin`, and only after that were `qa-login.env` (plus `vercel-production.env`/`admin-login.txt`, which held the old value) replaced and the pending file removed. |
| 2 | Revoke leftover QA sessions | **PASS** | The reset revoked all 16 unexpired sessions. The verification session was revoked with `revoke-sessions`. DB: `session` = 0 rows. |
| 3 | Supabase secret key rotated? | **FAIL** | Not rotated. The Vercel value is unchanged since 20 Nov 13:46 UTC, equals the local copy, and Storage still accepts it. Blast radius: Storage and Auth admin only (service_role has 0 table grants; Data API → 403). |
| 4 | DB role passwords rotated? | **PARTIAL** | All three current passwords work and match Vercel. Rotation relative to the screenshot cannot be proven. |
| 5 | Secrets in Git history / `.gitignore` | **PASS** | 22 secret values and 4 patterns checked against `git log -p --all` and the tree: none found. |
| 6 | Vercel plan | **FAIL** (commercial) | Hobby on the user and the team. |
| 7 | Vercel deployment and config | **PASS** / PARTIAL | READY, `sin1`, `28a7bd5`. The 13 env var names are correct, all sensitive, Production only. Preview deployments are protected. Built with `gitDirty=1` (PARTIAL). |
| 8 | Supabase config (region, pooler, bucket, migrations) | **PASS** | ap-southeast-1. Session pooler 5432 for both roles, `PREPARE=false`, pool max 3. Bucket private, 10 MB, anonymous refused. 10 migrations. |
| 9 | Supabase backups / PITR | **NOT TESTED** | Dashboard access needed. |
| 10 | Database roles, memberships, grants, schema/db privileges, RLS, FKs, constraints, append-only, rate-limit table | **PASS** with Medium finding | See SECURITY_AUDIT.md (21 Nov). Finding: no CHECK constraints on money columns. |
| 11 | Runtime role cannot migrate/own | **PASS** | `meptor_app`/`meptor_auth`: no CREATE on db, public or drizzle; own nothing; no DELETE/TRUNCATE on `bd_*`. |
| 12 | All 22 authenticated pages (admin) | **PASS** | 200, correct headings, no error text, **0 browser console/page errors**, 1.7–3.5 s cold. |
| 13 | Exports: weekly, monthly, income, candidate leads, weekly CSV, import template | **PASS** | Valid `.xlsx`/CSV. Filenames e.g. `Meptor Weekly MIS 2026-11-09.xlsx`. Expected sheets and headers. Numeric cells stored as numbers. Totals 0 consistent with an empty database. Invalid `leads?type=` → 400. |
| 14 | Security headers | **PARTIAL** | HSTS, XFO DENY, nosniff, Referrer-Policy, Permissions-Policy present. **CSP absent.** |
| 15 | Light concurrency (8 parallel authenticated GETs) | **PASS** | All 200, 2.4 s total, max 2.44 s each. |
| 16 | Runtime logs | **FAIL** | 9 error lines in 1 h: 1 `CONNECT_TIMEOUT` to the pooler and statement timeouts (57014) on Better Auth lookups. Better Auth logs session-token query params. No secret patterns otherwise. Hobby retention ≈ 1 h. |
| 17 | `pg_dump` backup | **PASS** | 19 s, 165 KB, listable. |
| 18 | Restore into separate database + verify | **PASS** | Throw-away local PG18 cluster; 42-line fingerprint (row counts + content MD5 of all 37 tables, migrations, policies, constraints, functions) identical to production. |
| 19 | File backup | **PASS** | After fixing a crash in `scripts/backup-storage.ts`: 1 file, 40,477 bytes, valid xlsx. |
| 20 | File restore / app sign-in on restored copy | **NOT TESTED** | Needs an approved target bucket. |
| 21 | Local regression suite | see below | — |

Defects found and fixed locally (uncommitted, not deployed): `pnpm storage:backup` crash; the restore procedure in `docs/BACKUP_RESTORE.md` failing on `CREATE SCHEMA public`.

Functional gap found: **quotations have a single amount and description, with no line items**. "Quotation with two items" cannot be tested as specified.

### Not executed — awaiting approval (production writes)
Business Development end-to-end workflow, Employee A/B isolation, recruitment record creation, Excel/CSV import, file upload/download/expiry/invalid-type/size, and negative-validation submissions. The production database currently holds **no business or recruitment records** (all `bd_*`, `leads`, `income_*`, `import_*` tables have 0 rows; 1 user). Any synthetic records will therefore be the only data on every dashboard.

## Playwright runner prepared

- Local Playwright version: 1.65.1.
- Separate production-only configuration: `playwright.production.config.ts`. It hard-codes the allowed production URL, has no `webServer`, loads only the three named values from the configured external file, rejects a URL mismatch, runs a single auth-smoke spec, uses the installed Edge channel, and disables traces, screenshots, videos, and step recording. Test output is directed to the OS temp directory.
- Auth smoke spec: `e2e/production/auth-smoke.spec.ts`. It checks admin role/session, secure HttpOnly cookie flags and expiry metadata, an Admin page, a read-only protected invoice-balance endpoint with a synthetic nonexistent ID, logout, and post-logout session/API denial. It never prints a cookie value or credential.
- Credential location check: `C:\Users\joelt\meptor-secrets\qa-login.env` is outside the repository root; its parent is not a Git worktree. The file **does not exist**, so its contents and expected variable names could not be verified. No credential value was read or copied.
- Auth smoke invocation: `pnpm exec playwright test --config=playwright.production.config.ts` stopped during configuration with the safe message: **“Production QA credentials are unavailable: required local credential file was not found; no production test was run.”** No browser was launched and no production request was sent by this invocation. This is a preflight block, not an application login failure.
- `pnpm exec tsc --noEmit`: **PASS** for the repository TypeScript check, including the new production QA config/spec.
- Existing `playwright.config.ts` remains unchanged and points at the local disposable test server. It was not used.
- Credential retry after user indicated setup was complete: the secret directory exists, but `qa-login.env` and any `qa-login.env*` file are absent. The Playwright invocation again stopped at preflight with the same safe error. No production request was sent.
- On the subsequent retry, the file and all three required variable names were present. The configured base URL was normalized in memory to the hard-coded production URL; the credential file was not changed.
- Authentication smoke attempt: Playwright launched one test and stopped at sign-in. Safe error: **`TimeoutError: page.waitForResponse: Timeout 20000ms exceeded while waiting for event "response"`**. No matching sign-in response was observed. It is unknown whether the request reached the application; no session/cookie/protected-page/logout assertion completed. No business data or file write was attempted. Per the test stop rule, no retry was made.
- Playwright created a temporary `error-context.md` under `%TEMP%\meptor-production-qa-results\auth-smoke-production-QA-admin-authentication-lifecycle\`. The context file was not opened or copied. The environment rejected the cleanup command, so the file may remain locally and may contain browser form state. The config now uses `preserveOutput: "never"` for future runs. Do not share that temporary file; remove it locally before sharing any diagnostics.

## Authentication root cause and fix — 20 Nov 2026

A previous run had sign-in return `401` (508 ms). This was diagnosed with read-only, parameterised queries against production through the existing `AUTH_DATABASE_URL` (auth role). Only PASS/FAIL and non-secret metadata were printed. No password, hash, cookie, token or connection string was output. The one-off diagnostic script was deleted after use.

**Root cause:** `qa-login.env` contained a stale `QA_PASSWORD` (35 chars) that does not match the stored hash. The account itself was healthy.

**Fix:** `QA_PASSWORD` in `qa-login.env` was replaced with the owner-confirmed value (24 chars). That value also exists in `vercel-production.env` and verifies against the stored hash. No server-side reset was needed or performed. No password hash, schema, permission, rate limit or auth setting was changed. The file has no quotes or surrounding whitespace, and `QA_BASE_URL`/`QA_EMAIL` were already well-formed.

Observations:
- The QA account is currently the **only** admin user in production.
- `QA_EMAIL` differs between `qa-login.env` and `vercel-production.env`; the `qa-login.env` email is the one that matched the production user.
- The sign-in rate limiter was not blocking: one recent sign-in counter row with count 1, outside the 60 s window.
- The account's email is not verified. This does not block sign-in, because email verification is not required by the config.

**Controlled production test (1 run, no retries):** sign-in `POST /api/auth/sign-in/email` → **200**, 526 ms. The spec then failed on its own defect. An unscoped `page.getByRole("alert")` matched Next.js's `<next-route-announcer role="alert">`, which contains the destination page title after a successful `router.push`. The spec now scopes the check to `page.locator("form").getByRole("alert")` and only checks it when the response is not OK. A second (corrected) run was blocked by tool policy and has not been executed.

Side effects: the successful sign-in created one server session that the test did not sign out. It expires within 7 days, or can be revoked from Administration → User Management. Playwright left a local `error-context.md` under `%TEMP%\meptor-production-qa-results\`; do not share it.

| Check | Result | Evidence |
|---|---|---|
| Account exists | **PASS** | One `user` row, exact-case email match |
| Admin role | **PASS** | `role = 'admin'`, `banned = false` |
| Credential account | **PASS** | `provider_id = 'credential'`, `account_id = user_id`, password hash present |
| Password verification | **PASS** | In-memory `verifyPassword`: corrected local value PASS (old local value FAIL) |
| Production login | **PASS** | `POST /api/auth/sign-in/email` → HTTP 200 (576 ms), redirected away from `/login` |
| Session creation | **PASS** | `/api/auth/get-session` returned the QA user with role `admin` |
| Secure cookie | **PASS** | `__Secure-mis.session_token`: Secure, HttpOnly, SameSite=Lax, expiry within the 7-day window |
| Admin page | **PASS** | `/admin/settings` → HTTP 200, not redirected to login |
| Protected API | **PASS** | Invoice-balance API with a nonexistent ID → authenticated 404 |
| Logout | **PASS** | Sign-out from the user menu → `POST /api/auth/sign-out` OK, redirected to `/login` |
| Session invalidation | **PASS** | `/api/auth/get-session` → `null`; protected API → 401 |

**Corrected run (user-requested, same day):** the corrected spec was run once with `pnpm exec playwright test --config=playwright.production.config.ts`. **Result: 1 passed (8.2 s test, 11.1 s total).** The full production admin login → logout lifecycle is verified. No business data or files were written.

**Follow-up:** the working QA password was shared in chat. Rotate it, update `qa-login.env` with the new value, and then revoke the session left by the first run.

## Proposed synthetic production-write plan — approval required

No write has been performed. Proposed unique prefix: `MISQA-20261120-<run-id>`. Any created records and uploaded files will remain in production; cleanup is excluded unless separately approved.

1. Create two synthetic companies, `MISQA-<run-id>-Company-A` and `MISQA-<run-id>-Company-B`, using `.invalid` email addresses and synthetic-only notes.
2. Create two Employee users with `.invalid` addresses, assign Company A's enquiry to Employee A, and assign Company B's enquiry to Employee B. Use no real personal contact details. Verify Employee A cannot access Employee B's enquiry or Company B history while Admin can access both.
3. For Company A, create one synthetic enquiry, one follow-up, and a quotation with two items (2 × INR 5,000 = INR 10,000). Send and accept it, then verify the generated work order.
4. Issue one INR 10,000 invoice, record one INR 10,000 synthetic payment with a `MISQA-PAY-<run-id>` reference, allocate it to the invoice, and verify zero outstanding and the resulting payment status. This is application ledger data only; it does not initiate any real payment.
5. Prepare one recruitment workbook with one valid synthetic candidate row, one missing-required-field row, and a duplicate of the valid row in the same import. Verify mapping, preview, row validation, duplicate handling, confirmation, import history, and original download. Do not repeat the import.
6. Download weekly, monthly, and income exports. Verify workbook sheets, headers, cell data types, filenames, and calculations without saving any sensitive report content to evidence.
7. Upload the same synthetic workbook to private storage and verify authorized download, unauthenticated denial, invalid-type/size rejection, and signed-link expiry. Keep the signed URL only in memory and never print it.
8. Run form validation and duplicate-warning checks with the synthetic companies; cancel duplicate creation before submitting it. Test negative/invalid amounts without committing them.

Please approve or revise this exact write plan before these production records or files are created. Admin and Employee UI login and the read-only auth smoke test can run as soon as the external credential file is present; no write approval is needed for that smoke test.

## Results

| Requested test area | Result | Evidence / limitation |
|---|---|---|
| 1. Admin authentication, cookies, session expiry | **NOT TESTED** | No admin session was available. `/api/auth/get-session` returned `null` signed out; a forged synthetic session cookie did not authenticate and the protected API returned `401`. Admin login, cookie attributes, logout revocation, and timed expiry were not exercised in this run. |
| 2. Employee and admin permissions | **NOT TESTED** | Role-specific tests require authenticated Admin and Employee sessions. |
| 3. Recruitment workflows | **NOT TESTED** | Signed-out requests to Candidate Leads, Employer Leads, HR Services, Income, Weekly, Monthly, Reports, and Imports redirected to `/login`; no signed-in workflow was exercised. |
| 4. Business Development company-to-payment workflow | **NOT TESTED** | No synthetic company, enquiry, quotation, work order, invoice, payment, or allocation was created. Authenticated UI unavailable. |
| 5. Excel import, preview, validation, confirmation, original download | **NOT TESTED** | Requires authenticated upload/import UI. No file was uploaded. |
| 6. Excel exports and workbook content | **NOT TESTED** | Export endpoint returned `401` while signed out. No workbook was generated or opened. |
| 7. Private file upload/download/access/expiry | **PARTIAL** | Signed-out original-file endpoint returned `401`. Upload, successful authorized download, bucket privacy, signed URL expiry, and invalid-file/size behavior were not rechecked. The deployment record separately documents an earlier storage round-trip check. |
| 8. Cross-company data isolation | **NOT TESTED** | Requires authenticated synthetic company/enquiry records and role sessions. |
| 9. Current database roles, grants, migrations | **NOT TESTED** | No current SQL/Supabase admin session or database client was available. The linked Vercel CLI refuses to provide production secret values to `env run`; no secret was printed or downloaded. The existing deployment record reports ten migrations and passing role/grant checks at deployment; that is historical evidence, not a current recheck. |
| 10. Runtime logs and secret exposure | **PARTIAL** | A public-response scan covered the login/setup HTML and 16 linked JavaScript assets (about 1.16 MB); configured connection-string, JWT, service-key, and server-secret assignment patterns had zero matches. Vercel runtime logs were not available for the requested one-hour window because the deployment’s Hobby log retention rejected that range; a default-window query returned no records. Runtime-log exposure is therefore **NOT TESTED**. |
| 11. Safe performance and concurrency | **PARTIAL** | Six simultaneous, unauthenticated requests completed: `/login` 200, session lookup 200, and protected APIs 401. Observed durations were about 0.79–1.98 seconds. This only checks low-volume edge/auth behavior; it does not measure signed-in database workflows or production write concurrency. |
| 12. Supabase backup/PITR | **NOT TESTED** | Supabase dashboard/management access was unavailable. Current backup schedule, PITR, retention, and plan were not verified. |
| 13. Separate-database backup/restore drill | **NOT TESTED** | `supabase`, `psql`, `pg_dump`, and `pg_restore` were unavailable. A real drill also requires a separate temporary database and eventual destructive cleanup; no such resource was created. Per the safety rule, cleanup requires approval. |

## Additional live checks

- HTTPS is active, HTTP redirects to HTTPS, and the production response includes HSTS.
- Signed-out requests to `/`, recruitment pages, Business Development pages, imports, finance pages, and admin settings redirect to `/login`.
- Signed-out Business Development, import, export, and original-file APIs returned `401`.
- Vercel reports the production deployment `READY` at the intended application commit; deployed application lambdas include `sin1`.
- Vercel’s environment-variable **names** include the documented required settings. Values were not read or printed in the report.
- Git working tree had no application changes before this QA addendum.

## Stop conditions and next access needed

The connected browser provider reported that its browser access host was unavailable, so the authenticated QA session was not visible. The browser UI control also stopped because it could not determine Chrome's current URL with enough confidence. The production-only Playwright runner is prepared, but its required external credential file does not exist. The repository's existing Playwright configuration targets a local throw-away database; it was not run against production.

The QA account password was shared in chat. It was not used, copied into a tool command, or added to this report. Password rotation is **NOT TESTED / NOT PERFORMED** because no authorized account session was available; rotate it through the trusted admin interface before reusing the account. Store the new test credential locally (for example in an ignored QA-only credential file or Windows Credential Manager) and tell the runner the local credential source without sending its value.

The backup/restore drill remains stopped until a separate temporary database is available and destructive cleanup is explicitly approved. No credentials or production settings were changed.
