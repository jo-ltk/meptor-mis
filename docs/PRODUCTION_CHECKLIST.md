# Production deployment checklist (simple English)

**Current release status (21 Nov 2026): NOT READY FOR PRODUCTION CUTOVER.** This checklist contains historical observations below; their live values were not re-verified during the latest local-only work. The authoritative current local results and outstanding gates are in `docs/archive/artifacts/release-qa/FINAL_REMAINING_ISSUES_REPORT.md`. Do each step in order and tick only after recording evidence. Deployment details are in `docs/DEPLOYMENT.md`; backups are in `docs/BACKUP_RESTORE.md`.

**Current gate summary:**

| Gate | Current status |
|---|---|
| Local implementation and release build | PASS: typecheck, lint, unit/PG/browser suites, dependency audit and production build passed locally |
| Migration 0013 and matching server/database identity key | NOT VERIFIED in staging or production; must be applied/provisioned by an authorized operator |
| Restricted production role and user matrix | NOT VERIFIED after migration 0013 outside disposable local PostgreSQL |
| Private storage backup and restore | NOT VERIFIED against an isolated live Supabase bucket; do not infer completion from a database-only restore |
| Production plan, secrets, domain, CSP and integrations | NOT RE-VERIFIED by this local-only task |
| Deployment approval | NOT GRANTED; source tree contains uncommitted local changes and needs release-owner review |

Any historic status below is context only, not proof that the current branch or deployment passed a gate.

Words used here: **role** = a database login with limited rights. **Pooler** = Supabase's shared door to the database.
**Owner** = the role that can change the database structure.

## A. Before you start (decisions and accounts)
- [ ] Meptor has approved hosting, and the plans allow commercial use (Vercel **Pro**, Supabase **Pro** or higher).
- [ ] Domain chosen, for example `mis.meptor.com`.
- [ ] A password manager is ready. Nothing secret goes into chat, e-mail, Git or screenshots.
- [ ] The code is reviewed and merged by you. (I did not push, merge or deploy anything.)
- [ ] On your computer: `pnpm install`, then `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm test:pg`, `pnpm test:e2e:pg` all pass.

## B. Supabase
- [ ] Create the project in **Mumbai (ap-south-1)**. Turn on daily backups (and Point-in-Time Recovery if possible).
- [ ] SQL Editor: run `docs/production/01-create-roles.sql` after replacing the 3 passwords. Save them in the password manager.
- [ ] From your computer, set the owner connection (session pooler, port 5432) in the PowerShell window and run `pnpm db:migrate`.
      It must end with "Done: schema is up to date".
- [ ] Run `docs/production/03-grants-after-migration.sql` as `meptor_migrator` (use `psql`).
- [ ] SQL Editor: run `docs/production/04-verify.sql`. Every answer must match the "Expected" line above it.
- [ ] Settings -> API: remove `public` from the Data API schemas.
- [ ] Storage: create bucket `mis-imports`, **Public bucket OFF**, 10 MB limit. No storage policies.
- [ ] Run `pnpm storage:check --roundtrip` (with the three SUPABASE values set in that window only). Every line must say PASS.

## C. First administrator
- [ ] Create the admin with `pnpm admin:create` exactly as in `docs/DEPLOYMENT.md` section 2.7 (uses the app and auth roles).
- [ ] Do **not** put `SETUP_TOKEN` in Vercel. (It was already removed from the local `.env.local`.)

## D. Vercel
- [ ] Import the repository. Framework Next.js. Region **sin1** (pinned in vercel.json; use the region nearest your Supabase project). Max function duration 60 s.
- [ ] Add the Production variables listed in `docs/DEPLOYMENT.md` section 1 (and nothing else).
      Most important: `DATABASE_URL` (app role, **session pooler port 5432**), `AUTH_DATABASE_URL` (auth role), `DATABASE_PREPARE=false`,
      `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (https), `STORAGE_DRIVER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- [ ] Do **not** add: `SETUP_TOKEN`, `DATABASE_MIGRATION_URL`, `AUTO_MIGRATE`, any `DEMO_`, `TEST_`, `E2E_` value.
- [ ] Save the same list in a text file **outside the project folder** and run `pnpm env:check <that file>`. It must say "No errors".
- [ ] Preview deployments: off, or a separate test database. Never the production one.
- [ ] Add the domain. Check `BETTER_AUTH_URL` is exactly the same address.
- [ ] Deploy.

## E. Test the live site (about 15 minutes)
- [ ] The address opens with the padlock (https). Opening `http://` jumps to `https://`.
- [ ] Sign in as the admin. Browser developer tools -> Application -> Cookies: the session cookie is named `__Secure-mis.session_token`
      and is marked **HttpOnly** and **Secure**.
- [ ] Type a wrong password 6 times in a row: the 6th attempt is refused with "too many requests". Try the same from a phone on mobile
      data: it still works (proves addresses are counted separately).
- [ ] Dashboard opens. Upload a small test CSV in Imports, then use "download original". Open the link again after 10 minutes: it no longer works.
- [ ] Business Development: create a test company, enquiry and quotation (then clear it in agreement with Meptor).
- [ ] Create an **Employee** user: they see only Business Development, only their own assigned work, and cannot open `/weekly`,
      `/candidates`, `/imports`.
- [ ] Sign out in one tab; in another tab click anything: you are sent to sign-in (and API calls answer 401).
- [ ] Vercel logs show no passwords, keys or connection strings.

## F. Backups and safety net
- [ ] First `pg_dump` taken and listed with `pg_restore --list` (BACKUP_RESTORE.md section 2).
- [ ] First file backup taken: `pnpm storage:backup` (section 3).
- [ ] **Restore drill done** into isolated, new database and private-storage destinations; validate data, hashes, downloads and app sign-in. Date/operator/evidence: ________
      A database-only restore does not verify private-file recovery. The prior note about a local database copy is historical and is not evidence of a completed live storage restore or a current production backup.
- [ ] Agreed with Meptor: how long uploaded spreadsheets and backups are kept.

## G. Current release blockers and operator follow-up

- Migration 0013 implements database-verified identity and recruitment RLS locally. It still requires staging migration, matching owner-provisioned key and server-only secret, grants, and restricted-role verification before release.
- MFA enrollment, recovery-code rotation and lockout have local implementation and test coverage. Establish a support identity-proofing procedure for an administrator who loses the factor and all recovery codes.
- Complete a real private-storage upload/download and backup/restore drill against a separate staging bucket; validate object hashes and authorization behavior.
- Verify production CSP and third-party integrations in staging, review application logs, and perform expected-load checks against the chosen serverless PostgreSQL pooler.
- Complete a human visual and interactive review of key flows on supported screen sizes; the local route smoke test only sampled routes for overflow.
- Confirm hosting plans, domain, production secrets, backup retention/PITR, and preview isolation with the release owner. This task did not re-verify live configuration.
- No production deploy is authorized by this checklist. The operator and release owner must record explicit approval and cutover evidence before deployment.
## H. Routine after go-live
- Every migration: backup, `pnpm db:migrate` (owner), re-run `03-grants-after-migration.sql`, deploy.
- Every quarter: restore drill. Every 90 days: rotate the database passwords and the service-role key (update Vercel, redeploy).
  Rotating `BETTER_AUTH_SECRET` signs everyone out.

## Revalidation — 21 November 2026

This addendum supersedes prior pending-feature status above. Locally implemented slices include recruitment CRUD, resumable chunk imports, admin-only demo record separation, token expiry, MFA flows, and dry-run-only storage inventory. Latest checks: typecheck PASS; lint PASS with 0 warnings; unit tests 167/167 PASS; PostgreSQL tests 63/63 PASS; standard E2E is in progress; full PostgreSQL browser suite is queued after an audit-RLS defect was fixed (targeted CRUD test: 2/2 PASS); `pnpm audit --prod` reports no known vulnerabilities; build PASS (42 routes).

Recruitment database-level isolation remains an explicit blocker; do not release on application checks alone. No production changes were made. The live read-only header check found no CSP on the served production response. Orphan inventory is report-only; actual deletion requires owner approval and is not implemented. Existing unmarked records were not reclassified. Production release is not approved.

Final browser revalidation: `pnpm test:e2e` 11/11 PASS and `pnpm test:e2e:pg` 31/31 PASS against disposable `meptor_mis_test`. Full gate counts: unit 167/167, PostgreSQL 63/63, browser 42/42, build 42 routes, production dependency audit no known vulnerabilities. Recruitment DB-level isolation is still explicitly incomplete, and production remains not approved.

## Final local verification and preparation - 21 November 2026

Final gates: typecheck PASS; lint PASS (0 warnings); unit 167/167; PostgreSQL 63/63; PGlite browser 11/11; PostgreSQL browser 31/31; production audit PASS; build PASS (42 routes using pglite:memory). A browser HTTP assertion checks CSP on the local /login response. Production remains not approved.

Recruitment RLS remains a release blocker. app.user_id is transaction-local but caller-settable through the shared meptor_app role; do not treat it as authenticated direct-SQL identity. The free-text assignment and import uploader fields do not establish legacy ownership. Require database-verified signed context or per-user database principals and explicit mappings before adding employee policies.

Credential rotation order (never print secret values): rotate Supabase service-role key, update Vercel SUPABASE_SERVICE_ROLE_KEY; rotate meptor_app password and update DATABASE_URL; rotate meptor_auth and update AUTH_DATABASE_URL; rotate meptor_migrator and update operator-only DATABASE_MIGRATION_URL/secret store. Verify each credential by its intended role before revoking the old one; redeploy only after approved maintenance. Do not place DATABASE_MIGRATION_URL in Vercel runtime settings. No credential was rotated.

After approved deployment, use Invoke-WebRequest -Uri $env:BETTER_AUTH_URL and assert the Content-Security-Policy header on / and /login, then check authenticated dashboard, MFA, imports/downloads and reports in browser console/network. This local response check is not live evidence.

## Verified identity release gate - 21 November 2026

Local migration `0013_verified_identity_recruitment_rls.sql` and signed application context are implemented and passed real PostgreSQL direct-role tests. This does not mean production is migrated. Before an approved release, provision a random key in the server secret store as `DATABASE_IDENTITY_HMAC_KEY`, choose the matching `DATABASE_IDENTITY_KEY_ID` (default `v1`), apply additive migrations with the migrator, insert the same key bytes into `public.identity_verification_keys` as the owner, and run `docs/production/03-grants-after-migration.sql`. Verify `meptor_app` cannot read the key table and use the production checklist queries only on a disposable copy before release. Never use the runtime role to provision the key.

The local real PostgreSQL gate passed 69/69 on `meptor_mis_test`, including forged identity denial and Admin/Manager/Viewer/Employee recruitment access tests. No production database, permission, key, credential, domain or DNS was changed here. Do not enable the new code in production before the database key row and matching server secret are configured.
## Final identity and recruitment RLS gate - 21 November 2026

The prior checklist entries describing recruitment RLS as absent are superseded for the current local branch. Migration `0013_verified_identity_recruitment_rls.sql` implements database-verified signed identity and RLS across recruitment tables. Direct real-PostgreSQL tests passed 71/71 as restricted `meptor_app`; the PostgreSQL browser suite passed 31/31. Full local gates also passed: unit 167/167, standard browser 11/11, typecheck, lint, dependency audit and PGlite build.

Before production release, an operator must generate and store a strong server-only `DATABASE_IDENTITY_HMAC_KEY`, choose the matching key ID, apply additive migrations with the migrator, provision the identical key bytes in `public.identity_verification_keys` as owner, reapply the grants script, and confirm runtime access is denied to the key table on a disposable copy. Deploy code only after database and secret configuration agree. Production was not migrated or modified here; release is not approved. No ownership was inferred from existing free-text assignment fields.
## Final remaining-issues gate - 21 November 2026

Local verification is complete: build, typecheck, lint, dependency audit, 174 unit tests, 71 restricted PostgreSQL tests, 12 standard browser tests and 32 PostgreSQL browser tests passed. Production remains NOT READY until an approved operator completes the staging and production-only actions in `docs/archive/artifacts/release-qa/FINAL_REMAINING_ISSUES_REPORT.md`. In particular, test migration 0013 and matching identity secret provisioning on an isolated copy, verify restricted roles, and execute an isolated private-storage backup/restore drill before scheduling a maintenance window. No production changes were made during this work.
## Current staging disposition — 21 November 2026

`docs/archive/artifacts/release-qa/STAGING_RELEASE_READINESS.md` is the current handoff for this branch and supersedes older checklist statements about migration 0013, MFA, and prior production observations. Current branch local gates are recorded in that report. Staging-only migration/key/RLS checks, live private storage restore, MFA, CSP/integration, operational and interactive workflow checks are **BLOCKED** because no staging access was supplied. Production remains untouched and is not approved for release. Never substitute production credentials.
## Staging blocker revalidation - 21 November 2026

The source/destination bucket restore contract and staging Playwright target guard are now fixed locally and covered by regression tests. Local isolated gates passed: typecheck, lint, unit 187/187, PostgreSQL 71/71, browser 12/12, PostgreSQL browser 32/32, focused storage/staging URL 22/22, audit, and build. No staging service was available, so no remote migration, signing-key provisioning, grant/RLS, storage, MFA, CSP/integration, monitoring, pool/load, or hosted workflow check passed. Release status remains BLOCKED until staging evidence and full working-tree owner review are complete. See `docs/archive/artifacts/release-qa/STAGING_RELEASE_READINESS.md`; never substitute production credentials or inspect/touch the search key.

## Release candidate: exact external approvals (7 Dec 2026)

Scope: migrations 0017-0041 in original order, invitations, tenant isolation, rate limiting, security fixes. Razorpay, billing UI, payment integrations and platform billing pages are excluded. Full analysis: `docs/release/RELEASE_CANDIDATE_REPORT.md`. Status: **NOT APPROVED. Nothing below has been done by Claude.** Each box needs the named person's evidence.

- [ ] **A1 DBA / database owner:** confirm the target project identity, then read `drizzle.__drizzle_migrations` as `meptor_migrator` (read-only). Record the row count and last hash. Production is only *inferred* at 0016 (17 rows); the pending range is 0017-0041 only if this is confirmed.
- [ ] **A2 DBA:** if 0022 or 0025 were ever applied on the target, run the 0041 and 0033 pre-checks in the report (section 2 and 3). Both must return 0 rows, otherwise stop and escalate.
- [ ] **A3 Release owner:** approve the 0038 and 0041 data effects and their rollback limits (not reversible without the backup; old app code is incompatible with 0038). Choose a window that ends before the first organisation write.
- [ ] **A4 DBA:** verified backup (dump with `--schema public --schema drizzle`, plus a restore test on a disposable database) taken immediately before migrating. Record where it is stored.
- [ ] **A5 DBA:** rehearse exactly 0017-0041, then `03-grants-after-migration.sql` and `04-verify.sql` (edited in this task, never executed) on a disposable copy of production data. Every `04-verify.sql` check must print its expected result.
- [ ] **A6 DBA:** create the roles `meptor_migrator`, `meptor_app`, `meptor_auth` only. **Do not create `meptor_webhook`** while Razorpay is excluded; `03` now tolerates its absence.
- [ ] **A7 Release owner:** confirm Razorpay exclusion in production configuration: `RAZORPAY_*`, `WEBHOOK_DATABASE_URL`, `PAYMENT_PROVIDER` left unset (unset or `test` already throws in production); `PLATFORM_ADMIN_EMAILS` unset or an owner-approved list. Decide whether to accept the compiled-in but unreachable billing pages and APIs, or order an explicit `BILLING_ENABLED` kill switch / removal as a separate change.
- [ ] **A8 Release owner (git):** review and approve the four proposed commits, in order (migrations, invitations, tests, docs). Keep the staged onboarding rename and add the new `onboarding/page.tsx` in commit 2. Unrelated work and stray logs stay out.
- [ ] **A9 Deployer:** deploy only from a clean worktree of the approved commit. Order: backup, build `--skip-domain`, migrate, grants, `04-verify`, `pnpm schema:check --database-url-env <VAR>` against the target, promote. Never `pnpm test:pg` against staging or production.
- [ ] **A10 Staging owner:** supply a `meptor_migrator` URL for staging (none exists today) so the same sequence can be rehearsed there first.
- [ ] **A11 Release owner:** accept the session-expiry E2E as **unverified**, or have it rerun against staging. It was not rerun or claimed.
- [ ] **A12 Release owner:** the production domain, secrets and email provider for invitations (invitation e-mail needs a configured sender, otherwise the admin shares the link manually) are confirmed by the owner. Not verified by Claude.
