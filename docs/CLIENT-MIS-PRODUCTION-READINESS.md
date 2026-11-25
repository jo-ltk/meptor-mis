# Client MIS: production readiness report

Branch `feature/meptor-client-mis`. Commits: `49262ad` (client implementation), `f70f9d4` (review fixes), and the final readiness
commit that contains this file (see section 11).

## Status: READY FOR STAGING

Implementation, security and every local verification pass. It is not **READY FOR PRODUCTION** because three mandatory
production-only steps cannot be done from a development machine and have not been done (section 9): a restore rehearsal on a real copy of
the production database, the Supabase-only parts of the grants script, and the post-promote smoke test on the live site.
Nothing was deployed and no production, Supabase or Vercel resource was touched.

## 1. Issues fixed in this round

| # | Issue | Cause | Fix |
|---|---|---|---|
| 1 | Companies page showed "No companies found." twice (strict-mode failure in the BD browser test) | The empty message was rendered inside both the phone list and the desktop table | The page now renders the empty state once; the list and table render only when there are rows (`src/app/(app)/companies/page.tsx`). Test assertion unchanged |
| 2 | Account menu test found two "Administrator" elements | Role badge **and** the demo role-switcher radio both say Administrator, by design | The test now asserts the badge and the switcher radio separately by role/shape (`e2e/navbar.spec.ts`). Nothing removed from the UI |
| 3 | Default `pnpm test:e2e` picked up `client-profile.spec.ts` and `qa50/**` | They need their own server profile/port. The client spec ran first with no profile, consumed the one-time `/setup`, and every later test failed | `playwright.config.ts` ignores them; each keeps its own config (`playwright.client.config.ts`, `playwright.qa50.config.ts`) |
| 4 | The long BD journey (companies to balances) timed out at 180 s on the dev server, so the rest of the file never ran | One serial test, with every route compiled on first visit (it takes about 2.7 min) | `test.setTimeout(600_000)` on that one test; no assertion changed or removed |
| 5 | Employee/viewer/manager tests failed on the companies, employers and HR pages | Those pages render a phone list and a desktop table, so `getByText(...).first()` could land on the hidden copy | Assertions target the visible copy (`.filter({ visible: true })`); the "must not see" assertions (`toHaveCount(0)`) are untouched and still cover both copies |
| 6 | `04-verify.sql` was out of date | It expected 10 migrations and "0 tables without RLS" | Expects 17 migrations; documents that `identity_verification_keys` is protected by privileges (0013), not RLS; adds checks for `consultant_budgets` RLS, key-table privileges and new-table grants |
| 7 | `pnpm env:check` knew nothing about `MEPTOR_CLIENT_PROFILE` | Not part of the audit | Warns on an unknown value (the app silently falls back to the full app) and on `recruitment` ("client deployment only"). Tested; secrets are never echoed. Variable documented in `.env.example` |
| 8 | Lint warning in `scripts/seed-recruitment-showcase.ts` | Unused loop index `i` from `.entries()` | Plain `for (const asOf of snapshots)`; behaviour unchanged. Lint is now 0 problems |
| 9 | No test proved the 0014 to 0016 upgrade | Only 0000/0009 to latest upgrades were covered | New `tests/pg/rehearsal.suite.ts` (section 6) |

## 2. Approved client decisions: verified in code

| Decision | Where it is enforced |
|---|---|
| Consultant feedback: Administrator and MIS Manager only | `saveConsultantBudget` / `saveTargetReasons` require `targets:manage` (admin, manager). The UI shows the edit controls only with the same permission. RLS: staff write, Viewer reads, Employee and banned users see nothing (PG suites) |
| Blank milestone date keeps the old date | `readLeadDates` drops blanks, and `recordMilestoneEvents` only writes the dates present. A typed date replaces the old confirmed event (audited). PG test "a blank date keeps it" |
| HR status lists and "Not recorded" | `HR_*_STATUSES` in `src/lib/domain.ts`; unchanged |
| "Other" uses Notes / Remarks | Candidate/Employer forms label the Notes field "Other / notes"; HR Service labels it "Remarks"; the same column is exported |
| Paid Ads = Google + Meta only | `PAID_PLATFORMS = [google, meta]`. Paid totals sum only those; everything else is counted as Other (`paidAds()`) |
| Conversion = final configured outcome | One `won` stage per type in `src/lib/config/defaults.ts`: Candidate **Joined**, Employer **Joining Confirmed**, HR Service **Converted**. `conversions()` counts leads that reached that stage |

## 3. Browser test results (real runs, final code)

| Suite | Command | Result |
|---|---|---|
| Existing suite (PGlite, 21 tests) | `pnpm test:e2e` | **21 passed** (12.8 min): setup, MFA, import, CRUD, assistant, **full BD journey** (companies, company details, enquiries, follow-ups, quotation, work order, invoice, partial payment and later allocation, balances), BD viewer, dashboard, loading indicator, all routes at desktop/tablet/phone, navbar and profile menu |
| Client profile | `playwright test --config playwright.client.config.ts` | **1 passed** (1.3 min): focused navigation, client pages, hidden modules refused |
| Real PostgreSQL browser suite (restricted roles, 34 tests) | `pnpm test:e2e:pg` | **34 passed** (23.0 min): real PostgreSQL with `meptor_app` / `meptor_auth` / `meptor_migrator`, the full BD journey, role matrices for admin, manager, employee and viewer, employee-scoped BD records, user management, banned user, append-only financial protection |
| Staging identity browser test | `playwright test --config playwright.qa50.config.ts -g "staging identity"` | **passed**, against a production-mode server (`next build` + `next start`, pg profile) on the disposable `meptor_mis_test`; checks DB name, disposable marker and migration table |
| Staging auth smoke | `STAGING_BASE_URL=http://localhost:3003 STAGING_ALLOW_LOCAL=1 ... pnpm test:e2e:staging` | **passed** (admin sign-in and session check). The same config **refuses** `meptor-mis.vercel.app` before any browser starts (verified) |

The "staging" server was not available, so the identity and auth tests were pointed at an isolated local production-mode server
with real PostgreSQL, the restricted roles and the verified-identity key. Nothing was skipped or marked passed without running.
`e2e/production/**` was deliberately not run: it targets the live site.

One run of the CRUD test failed once at a transient "Record updated." toast while an unrelated heavy command was loading the machine.
It passed in the isolated rerun, in the final full run recorded above and in every PostgreSQL-browser run. It is noted rather than hidden.

## 4. Unit and integration tests (Vitest, in-memory PG)

`pnpm typecheck` clean, `pnpm lint` 0 problems, `pnpm test`: **27 files, 308 tests passed** (307 before, plus the env-audit test).

## 5. PostgreSQL suite

Guard review (`tests/pg/env.ts`, unchanged): refuses to run unless all three URLs are postgres, on localhost (unless explicitly
allowed), database exactly `meptor_mis_test` with the disposable marker comment, roles `meptor_migrator` / `meptor_app` /
`meptor_auth`, none superuser, app/auth without BYPASSRLS. `pnpm test:pg` wipes only that database.
The connection file was not opened. The guards verify the target themselves, and the suite fails (BLOCKED) rather than falling back.

`pnpm test:pg`: **124 passed** (115 before, plus 9 rehearsal tests). Covers migration history (journal, files and applied history agree,
re-run is a no-op), `consultant_budgets` and its four RLS policies, Admin/Manager write, Viewer read-only, Employee and banned user
no access, server actions under the restricted role with the verified identity, foreign keys and constraints, and existing records.

## 6. Migration rehearsal (0014 to 0016)

**What was done:** `tests/pg/rehearsal.suite.ts` (part of `pnpm test:pg`) rebuilds the production state in the isolated database:
migrations 0000 to 0014 only, the real `docs/production/03-grants-after-migration.sql`, then representative records (recruitment leads
incl. an archived one, stage events, income with payments, targets, settings, and the full Business Development chain: companies,
enquiries, quotations, work orders, invoices, payments, allocations). It fingerprints every table, applies 0015 and 0016, re-runs the grants
script, and proves:

- 0015 and 0016 are applied in order and recorded (17 migrations); a second migrate and a second grants run are no-ops.
- Every pre-existing row is identical (row count and content hash for 15 tables).
- New columns are NULL for old rows; old values (service type, conversion status) are untouched.
- `consultant_budgets` exists, owned by `meptor_migrator`, RLS on, exactly four policies (select, insert, update, delete), two FKs to `user`;
  `meptor_app` has select/insert/update/delete but not TRUNCATE; `meptor_auth` has none.
- `04-verify.sql` checks 2, 3, 6 and the new key/table checks hold (only `identity_verification_keys` lacks RLS, by design).
- Through the restricted runtime role with the verified identity: old leads, income and invoices are readable; the manager saves a budget,
  an HR status, target reasons and a consultant assignment; the viewer is refused writes; employee and banned users see nothing; no token
  gives no rows; TRUNCATE and reading the key table are refused.

**What this is not:** a restore of a production backup. No production data, backup or credential was available or used, so this proves the
migration chain and grants on a faithful 0014 schema with representative data, not on the client's actual rows.
**Not testable locally:** the last two statements of the grants script revoke from the Supabase roles `anon` and `authenticated`; those
roles do not exist on a plain PostgreSQL server, so the harness drops exactly those two lines when the roles are absent (the log says so).
They must be confirmed by `04-verify.sql` check 5 on the real Supabase project.

**Rollback / recovery:** migrations are additive, so rolling back the code needs no database change (re-promote the previous deployment;
the old code ignores the new columns and table). Restore the pre-release backup only if data was corrupted. Do not drop the new columns.
Unsetting `MEPTOR_CLIENT_PROFILE` restores full navigation immediately.

## 7. Security and RLS

Row-level security, permission and identity checks all pass (sections 3 to 6): Admin/Manager write; Viewer read-only; Employee has no access
to recruitment, income, targets or `consultant_budgets` and sees only assigned BD records; banned users lose access, including an open
session; the runtime role cannot read `identity_verification_keys`, session, account or verification rows; no TRUNCATE on the new table; BD
history stays append-only. The identity/search key and key id were not changed, and no pgcrypto call was added (0016 uses core functions only).
No secrets were read, printed or committed.

## 8. Client profile isolation

- `MEPTOR_CLIENT_PROFILE` is a runtime switch: only the exact value `recruitment` (trimmed, case-insensitive) enables it; unset or any other
  value is the full application. It is **not** set in any repository file, including `.env.example` (commented).
- Client profile: sidebar and "+ New" and search show only Dashboard, Candidate/Employer/HR, Income, Weekly, Monthly, Imports/Exports (+ admin);
  `/business-development`, `/companies`, `/enquiries`, `/quotations`, `/work`, `/invoices`, `/payments` redirect to the dashboard,
  `/api/business-development` returns 404 and the assistant is refused (`pathHiddenForProfile`, Vitest); the redirects and the 404 on `/api/exports/bd-balances` are browser-verified.
- Profile off: the full BD journey and all routes pass in the existing suite (21 tests); the client Vitest tests assert the unset and
  unknown-value fallbacks.
- `pnpm env:check` now flags the variable (section 1, item 7). Required production variables are audited by name only
  (`DATABASE_URL`, `AUTH_DATABASE_URL`, `DATABASE_IDENTITY_HMAC_KEY` / key id, `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL`, `STORAGE_DRIVER=supabase`
  + Supabase keys; the migration URL, setup token and test/demo variables must be absent). It has **not** been run against the real
  production environment: the file lives outside the repository and was not opened.

## 9. Build

`MIS_PG_DIST_DIR=.next-qa50 pnpm exec node scripts/with-env.mjs pg next build`: **succeeded** (Next.js 16.4.6, all routes including the client
pages and the Proxy). `tsconfig.json` was edited by the build and reverted. The build artefacts were deleted.
The Vercel `--skip-domain` build is a deployment action and was not run.

## 10. Remaining deployment requirements (not done: need your approval or production access)

1. Choose the deployment that gets `MEPTOR_CLIENT_PROFILE=recruitment` (dedicated client deployment recommended) and the release commit.
2. Take and record the production backup (`docs/BACKUP_RESTORE.md`, `pnpm storage:backup`).
3. **Restore that backup to an isolated database and re-run the rehearsal against it** (section 6 proved the chain on a synthetic 0014 database).
4. `pnpm env:check <production env file>` against the real environment file.
5. Release order, from a clean worktree of the release commit (`docs/CLIENT-MIS-DEPLOYMENT.md`): backup, build `--skip-domain`, `pnpm db:migrate` as
   `meptor_migrator` (applies 0015 and 0016), re-run `03-grants-after-migration.sql`, run `04-verify.sql` (expect 17 migrations, the `consultant_budgets`
   RLS row, no access for `anon`/`authenticated`, `meptor_app` cannot read the key table), set `MEPTOR_CLIENT_PROFILE=recruitment` on the client
   deployment only, promote.
6. Post-promote smoke test and the rollback steps in `docs/CLIENT-MIS-DEPLOYMENT.md` sections 4 and 5.

## 11. Git

Branch `feature/meptor-client-mis`; earlier commits `49262ad` and `f70f9d4` preserved (no reset, no force push). Final readiness commit: see
`git log -1` on the branch. Not pushed, not merged, not deployed. No credentials, `.env*`, local databases or build output are committed.

## 12. Unresolved blockers

None for **staging**. For **production**: items 3, 4 and 6 of section 10, and the Supabase-role grants check in section 6.
