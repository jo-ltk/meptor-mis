# Meptor MIS Demo Release Report

**Date:** 21 November 2026 (Asia/Calcutta)  
**Branch:** `codex/business-development-module`  
**Release decision:** **BLOCKED — not deployed**

## 1. Features activated

The working tree contains the recruitment, business development, authentication, authorization, storage, import/export, reporting, and migration implementation described in the accompanying QA artifacts. This does not establish hosted activation: there is no verified temporary Supabase project configured, and no hosted workflow was exercised.

The browser tests exposed an unresolved income workflow failure. The regular E2E suite timed out while navigating to the income page during recruitment CRUD; the PostgreSQL E2E suite timed out requesting the income Excel export. The remaining dependent browser cases were skipped. Treat end-to-end activation as incomplete until these failures are resolved and rerun.

## 2. Supabase demo configuration

- **Status: BLOCKED / NOT CONFIGURED.** No temporary Supabase project reference, staging URL, private source and restore buckets, or approved staging credentials were identified for this run.
- Local tests used the guarded local `meptor_mis_test` database or isolated PGlite data. The production build used in-memory PGlite and local-only Better Auth settings.
- No remote migration, identity signing-key provisioning, role/grant configuration, storage upload/download, or backup/restore operation was performed.
- Migration files 0010–0013 are present in the working tree and their order is documented; they were not applied to a hosted database.
- The excluded search key was not inspected, searched, changed, or included in this report.

## 3. Migration results

- **Local source review:** migration journal orders 0010, 0011, 0012, and 0013 after 0009.
- **Disposable local PostgreSQL browser database:** prepared with 42 tables and grants for the browser suite.
- **Temporary Supabase migration:** NOT RUN; no verified demo project or scoped credentials were available.

## 4. Test results

| Command/check | Result |
|---|---|
| `pnpm typecheck` | PASS |
| `pnpm lint` | PASS |
| `pnpm test` | PASS — 187 passed, 0 failed |
| `pnpm test:pg` | PASS — 71 passed, 0 failed on guarded local disposable PostgreSQL |
| `pnpm test:e2e` | FAIL — 5 passed, 1 failed, 6 skipped. Recruitment CRUD timed out; first run aborted navigating to `/income?period=last_12_months`. |
| `pnpm test:e2e:pg` | FAIL — 12 passed, 2 failed, 18 skipped. Recruitment CRUD timed out on `/api/exports/income?format=xlsx`; a later missing-viewer assertion cascaded after prerequisite browser setup was skipped. |
| `pnpm exec vitest run tests/release-checks.test.ts tests/staging-url.test.ts` | PASS — 22 passed, 0 failed |
| `pnpm audit --prod` | PASS — no known vulnerabilities reported |
| `pnpm build` | PASS with `DATABASE_URL=pglite:memory`, `AUTH_DATABASE_URL=pglite:memory`, and local-only Better Auth settings |
| `pnpm test:e2e:staging -- --list` | Safety check PASS: exited before browser startup because `STAGING_BASE_URL` was not configured; no endpoint was contacted |

The full browser gates did not pass. No production-targeted Playwright configuration was run.

## 5. GitHub commit and branch

- **Branch:** `codex/business-development-module`
- **HEAD:** `4a063e0f14fddb6a35d780326812cf0449774d2c`
- **Commit/push:** NOT DONE. E2E failures remain, and the complete release diff has not been approved as a clean release set. The branch was not force-pushed or overwritten.
- The existing working-tree changes were preserved. The final review and secret hygiene gate are incomplete; no broad secret scan was run because the search key must remain untouched.
- This QA run added three untracked local output directories (`.next-codex-release-build`, `.next-codex-release-e2e`, and `.next-codex-release-pg-e2e`). Exclude generated build/test output from any release commit; the current tree contains 134 changed/untracked paths including this report and those outputs.

## 6. Vercel demo deployment

- **Status: NOT DEPLOYED.** No separate demo deployment was created or verified.
- **Demo URL:** none. `https://meptor-mis.vercel.app` was not visited, redeployed, or changed.
- No Vercel environment variables, Git integration, DNS, or domain settings were changed.

## 7. Demo roles and secure credential handoff

Admin, Manager, Viewer, Employee A, and Employee B demo accounts were not provisioned because no isolated hosted demo environment was verified. No demo passwords were generated or included in Git, source code, or this report.

After the temporary demo environment is provisioned, create fictional test users and provide each temporary password through the organization’s approved password manager or secret manager. Do not send credentials through GitHub, source files, or this report. Rotate or expire temporary credentials after the demo.

## 8. Remaining limitations and production status

- Resolve and rerun the failing recruitment CRUD and income Excel export browser workflow; rerun both browser suites to completion.
- Provide and verify a separate temporary Supabase project, database roles, signing key, private source/restore buckets, staging URL, and disposable role accounts before hosted validation.
- Apply migrations 0010–0013 to that demo database in order, verify grants and identity/RLS behavior, and perform a real private-storage upload/download and separate-bucket restore drill.
- Complete hosted role/workflow, upload/download, CSP, responsive, and report/export checks before release.
- Review the full diff and environment/configuration hygiene without inspecting the excluded search key, then commit and push only after release gates pass.
- Configure and verify a separate Vercel demo deployment only after the GitHub branch and demo Supabase target are confirmed.

**Production confirmation:** no production database was connected to or modified; no production deployment, domain, or DNS setting was changed. No hosted deployment occurred.
