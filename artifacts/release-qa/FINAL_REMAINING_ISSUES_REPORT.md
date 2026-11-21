# Meptor MIS - Final Remaining Issues Report

Date: 21 November 2026

## 1. Issues found

- Supabase signed upload links could be replayed as bearer capabilities during their validity period; upload authorization needed to remain bound to the authenticated application session and import workflow.
- Storage backup manifests and object keys needed strict validation against path traversal, unexpected buckets and mismatched integrity metadata.
- MFA recovery-code rotation needed a user-facing reauthentication flow and test coverage for single-use recovery, rotation and lockout.
- Responsive route coverage and post-upload original-file retrieval needed explicit browser coverage.
- Migration 0013 and its database-verified identity requirement impose coordinated production configuration: the owner-provisioned database key and server-side signing secret must match before the new app code can authenticate database identity.

## 2. Issues fixed

- Added a session- and permission-gated server upload endpoint with user-bound, expiring upload tokens; validated declared content type, size, empty bodies and file signatures before writing. Storage writes do not overwrite an existing object.
- Protected local storage downloads with authenticated permission and matching import-batch checks. The existing import file endpoint performs authorization before issuing the short-lived download response/link.
- Added storage backup manifest and key validation, including traversal, bucket, duplicate, hash and size checks.
- Added password-reauthenticated MFA recovery-code rotation and coverage of invalid TOTP, one-use recovery, invalidation after rotation and lockout.
- Added authenticated route layout checks at desktop, tablet and mobile widths, and verified original-file retrieval through the import history flow.
- Preserved migration 0013 and the verified database identity/recruitment RLS design. No employee ownership was inferred from legacy free-text assignments.

## 3. Tests executed and exact pass/fail counts

- `pnpm typecheck`: PASS.
- `pnpm lint`: PASS.
- `pnpm test`: 174 passed, 0 failed.
- `pnpm test:pg`: 71 passed, 0 failed on the disposable PostgreSQL test database.
- `pnpm test:e2e`: 12 passed, 0 failed.
- `pnpm test:e2e:pg`: 32 passed, 0 failed on disposable `meptor_mis_test`.
- `pnpm audit --prod`: PASS, no known vulnerabilities found.
- `DATABASE_URL=pglite:memory pnpm build`: PASS (Next.js production build, type generation and static page generation completed).

The viewport test samples authenticated routes at 1440, 768 and 390 pixels. It is a layout/overflow smoke check, not a full visual or interactive review of every form and record detail page.

## 4. Remaining issues

- A real Supabase private-bucket upload, signed download, inventory and backup/restore drill was not performed. Complete it using an isolated staging project and separate disposable bucket, then verify object hashes and restored downloads.
- Production migration 0013, matching key provisioning, least-privilege grants and restricted-role verification remain operator actions. No production database was accessed or modified.
- Verify CSP headers and all configured third-party integrations in the deployed staging environment, including browser console/network behavior on authenticated pages.
- The role matrix and application tests are not a production-like capacity/load test. Confirm the actual serverless PostgreSQL pooler and connection budget under expected workload.
- The browser responsive check samples routes and widths; complete a human visual/interactive check of key workflows and remaining forms/details in staging.
- If an administrator loses the MFA device and exhausts recovery codes, recovery still requires a documented support identity-proofing procedure. Do not add an authentication bypass.
- A short-lived provider download URL is a bearer link until it expires. Keep its lifetime restricted and do not log or expose it; staging should verify the final download behavior.

## 5. Production-only actions still required

1. Obtain explicit release approval and schedule a maintenance window with an operator who can access the production database and secret manager.
2. Validate the migration, identity secret/key matching, grants and rollback procedure on a separate staging database first; do not point this branch at production during validation.
3. Complete and verify separate database and private-file backups, and restore both into isolated destinations before the window.
4. Apply migration 0013 and matching key provisioning in the ordered procedure below, then verify the runtime role and user-role matrix.
5. Deploy compatible application code and server-only environment configuration together during the planned window; run smoke checks before restoring normal writes.
6. Complete the live private storage, CSP, integration, and operational monitoring checks. Record operator, timestamp, migration result, and backup/restore evidence without recording secret values.

No production migration, key provisioning, secret rotation, deployment, DNS change, commit or push was performed in this task.

## 6. Exact safe order for provisioning migration 0013 and the matching identity signing secret after explicit approval

1. Use an isolated staging environment first. Confirm it is a separate database and separate private bucket, with no production credentials in local shells or test logs.
2. Put writes into the approved maintenance/quiesced state for the cutover. Capture a database dump and a separate private-file backup with a hash manifest. Restore each into isolated destinations and verify the restored database and files before proceeding.
3. Generate a high-entropy identity HMAC secret using the organization's approved secret-management process. Store it only in the server-side secret manager as `DATABASE_IDENTITY_HMAC_KEY`; select and record the matching non-secret `DATABASE_IDENTITY_KEY_ID`. Never put the secret in source control, client configuration, shell history or logs.
4. Apply the reviewed additive migrations through the migrator role, including `0013_verified_identity_recruitment_rls.sql`. Confirm `pgcrypto`, the verifier function, policies and owner-only `public.identity_verification_keys` table are present.
5. As the database owner only, insert the key ID and the exact secret bytes from the approved secret manager into `public.identity_verification_keys`, using the schema's expected encoding. Do not provision via `meptor_app` or the runtime role.
6. Run `docs/production/03-grants-after-migration.sql` with the approved grant process. Verify that `meptor_app` cannot select or modify the key table and cannot create a valid identity token using caller-settable PostgreSQL settings.
7. Configure the matching key ID and HMAC secret in the server-only runtime environment. Check that the key ID, database row and secret-manager version match without printing the secret value.
8. Deploy the application version that signs the matching identity context while writes remain quiesced. Verify authenticated session identity, banned-user denial, Admin/Manager/Viewer/Employee permissions, no-context denial, recruitment access and audit behavior through restricted runtime paths.
9. Run import upload/download and business workflow smoke checks, monitor database/auth/storage errors, then clear maintenance only after the release owner accepts the evidence.
10. Keep the verified pre-change backups and rollback build available through the agreed observation period.

## 7. Backup and rollback procedure

- Before cutover, create a database dump and a separate private-storage backup plus manifest. Record hashes, sizes, bucket identity and timestamps. Do not rely on a database dump to include storage objects.
- Restore both backups into separate isolated destinations and verify database integrity, representative object hashes, and file downloads before the production window.
- Keep writes quiesced if migration, key matching, grants, role checks, or smoke checks fail. Do not disable RLS, grant broad access, or restore over the live database as an improvised fix.
- Migration 0013 changes the identity contract. A code-only rollback to code that does not provide verified identity is incompatible with the migrated RLS policies. If rollback is required, follow the approved operator recovery plan: keep maintenance active, preserve the failed state for diagnosis, restore the database and storage backups into isolated destinations, validate the known-compatible code/database pair, and switch traffic only after the release owner approves the verified recovery target.
- Preserve audit and migration logs, but redact all secret values and bearer download links.

## 8. Final release readiness assessment

Local implementation and verification are complete for the scope above. The local test and build gates all passed. The branch is **not production-ready for deployment yet**: production approval, staging migration/key validation, isolated live-storage restore evidence, production-like connection/load review, and coordinated operator cutover remain outstanding. No production change was made.
## Staging blocker revalidation - 21 November 2026

This addendum supersedes the prior storage restore FAIL above: the source/destination bucket contract has been corrected locally, and regression tests cover a separate destination bucket, manifest source assertion, SHA-256/size validation, and no-overwrite behavior. The staging Playwright path now validates an explicit staging URL and host allow-list and fails closed without staging configuration. Local isolated results: typecheck/lint PASS; unit 187/187; restricted PostgreSQL 71/71; browser 12/12; PostgreSQL browser 32/32; focused storage/staging URL 22/22; dependency audit PASS; build PASS. No staging endpoint or production service was contacted.

Live staging checks remain BLOCKED because no separate staging database, key/roles, application URL, private source/restore buckets, or credentials were supplied. Do not treat local test gates as staging or production evidence. Current exact operator instructions and SQL are in `STAGING_RELEASE_READINESS.md`; current decision is BLOCKED.