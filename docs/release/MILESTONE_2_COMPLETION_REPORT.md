# Milestone 2 completion report: core completion and database reliability

Branch `feature/phase-8-production-readiness`. Nothing committed, pushed, merged or deployed. Production untouched. Razorpay excluded.
All database results below ran against the disposable database `meptor_mis_test` (guarded by `tests/pg/env.ts`). The only shared database touched was one **read-only** session on the staging project (section 6).

**Verdict: all code work is done and verified. Milestone 2 is NOT closed: one external blocker remains, which is the staging migration (section 6).** I stopped there on purpose because the environment could not be positively identified as safe.

## 1. Final results

| Check | Result |
|---|---|
| `pnpm test:e2e:pg` (real PostgreSQL, restricted roles), **one full run from a freshly migrated database (0000-0038)** | **44 passed, 0 failed, 0 skipped (25.3 min)**, includes the 3 new pagination tests |
| `pnpm test:pg` | **13 files, 200 tests passed** (was 12 files, 6 failing) |
| `pnpm test` (Vitest, in-memory) | 44 files passed, 1 skipped; **408 passed**, 19 skipped |
| `tsc --noEmit` | clean |
| `pnpm lint` | 0 errors, 35 warnings (unused variables, mostly existing) |
| Production build | not re-run this session (last result in the previous report: exit 0) |

## 2. The six failing PostgreSQL integration tests: pre-existing test-harness defect, not regressions

Failing: 2 in `m25-organisation-invitations-rbac`, 4 in `platform-admin-security`. The stack traces showed `PglitePreparedQuery` and FK violations: the application's database layer (`withUserContext`, `createOrganisationForUser`, ...) silently fell back to **embedded PGlite** because nothing set `DATABASE_URL`, while the test's seed client wrote to real PostgreSQL. So the test saw two different databases.
- They do not depend on any code I changed: with the environment pointed at the test database they pass unmodified in logic.
- Fix: `tests/pg/setup-env.ts`, registered in `vitest.pg.config.ts`. It points `DATABASE_URL`, `AUTH_DATABASE_URL`, `WEBHOOK_DATABASE_URL` and the public disposable identity key at the disposable database, but only after the offline target check passes. No assertion was changed or removed.
- Caveat: I did not run them on a clean checkout of the last commit, so "pre-existing" is established by cause (they can only fail when the app layer is not pointed at PostgreSQL), not by a baseline run.

## 3. Pagination (keyset, bidirectional, `src/lib/pagination.ts`)

Done this session, in addition to companies, enquiries, quotations, work, invoices, payment register, import history and audit logs from before:

| List | Change |
|---|---|
| BD follow-up queues (due / overdue / upcoming) | was `limit(500)`; now 50 per page on (scheduled date, id), cursor `qcursor` |
| Company, enquiry and work-order change histories | were `limit(100/200)`; now 25 per page on (changed at, id), cursor `hcursor` |
| Unallocated payments | was "newest 300, then filter in memory" (could miss payments). Now the unallocated balance is computed in SQL, filtered before paging, per company, cursor `ucursor`. Excludes reversals and already-reversed payments, same as the payment register |
| Company balance invoice table | now paged; the per-currency totals still read all invoices of that one company (sum only, nothing rendered) because totals need every row |
| Recruitment records (Candidates, Employers, HR services, Ads) | table receives 100 records per page (newest first, id tiebreaker), search applied on the server before paging, cursor `lcursor`. Client-side search box replaced by a server search; charts and KPIs still use the full period |
| Recruitment follow-ups page | overdue / upcoming were cut to the first 200; now 100 per page each, cursors `ocursor` / `ucursor` |
| Archived records (admin) | was `limit(500)`; now 50 per page |

New helper `pageInMemory` (same cursor format) for lists the reporting engine already holds in memory. Tests: 3 new unit tests (every row once, Previous returns the same page, last page, tampered cursor). `tests/pg/actions.suite.ts` and other callers updated to the paged shapes.
**UI tests (Playwright, `e2e/pg-pagination.spec.ts`)**: companies (Showing 50 of 60, Next to 10, Previous back to the same first/last rows, filter survives), company history (25 / 5 / 25), candidates (100 / 20 / 100 of 120). All passed in the full run.
**Not paginated, by design:** reports and exports. The Reports page is a fixed set of download links, and exports are whole-period files; weekly/monthly MIS are fixed-size aggregates. No unbounded record list remains there. Sort-change-between-requests is not tested (each list has one fixed sort). The `*Cursor`/`list*` service helpers that are unused were left alone.
Found and fixed while testing: I had exported a constant from a `"use server"` file, which broke the Candidates page; the browser test caught it.

## 4. Cross-tenant uniqueness: migration `0038_org_scoped_business_keys_and_settings`

Previously globally unique, now unique **per organisation** (composite with `organisation_id`):
- `bd_quotations.quote_number`, `bd_work_orders.order_number`, `bd_invoices.invoice_number`, `bd_payments.idempotency_key`
- found by sweeping all remaining global unique indexes: `leads (lead_type, external_id)`, `income_entries.external_id`, `exchange_rates`, `import_mappings`, `targets`, `consultant_budgets`. Four `ON CONFLICT` targets (targets x2, import mappings, exchange rates, consultant budgets) were updated; without that the second tenant could not save targets or mappings at all.
- Not changed on purpose: platform billing numbers and billing payment keys (`billing_invoices`, `billing_payments`) are issued by the platform across tenants.
- Compatibility: every existing row already satisfied the old stricter key, so the new keys cannot fail on current data. Plain `CREATE UNIQUE INDEX` takes a short write lock per table. Rows with `organisation_id IS NULL` would no longer be deduplicated (the runtime role cannot create them under RLS).

## 5. Organisation-scoped settings (same migration)

`settings` was one global table: an administrator of any organisation changed settings for all. Now: `organisation_id` added, existing rows assigned to the original organisation (`...0001`, created by 0019), **each other existing organisation gets its own copy** so nothing changes for it today, primary key `(organisation_id, key)`, FK with cascade, and a RESTRICTIVE tenant policy. Organisations created later start from application defaults.
Code: `getSettings`, `getDataMode`, `setSetting` (new optional organisation argument), `ensureDefaults`. With no request context (CLI seeds, PGlite dev) they use the original organisation; under RLS that fallback sees nothing, never another tenant's rows.
**Owner decision to confirm:** copying means existing organisations inherit the original organisation's current values, including invoice issuer details, exactly as they effectively did before.
Tests updated for the intentional change: m21 (settings is no longer "global"), rls and legacy suites, rehearsal migration list, `invoice-pdf`.

## 6. Staging: STOPPED before any database change

Checks performed (references only; no secret, URL, host or row content printed; `.env.production.local` was not read in full):

| Item | Finding |
|---|---|
| Production ref, from `.env.production.local` | **Not extractable**: its database and Supabase URL values are 11-character placeholders |
| Production ref, from `.env.local` runtime config (`DATABASE_URL`, `AUTH_DATABASE_URL`, `SUPABASE_URL`) | `ctazrgfjmvgyyurvdcre` (agrees with my notes of the 2026-12-01 move to Singapore) |
| Staging ref (`.env.staging.local`) | `cgswknpladbtlwzfyxby` |
| Refs differ? | yes |
| Backup target (`BACKUP_DATABASE_URL` in `.env.local`) | `cgswknpladbtlwzfyxby`: **the staging project, not production**. A backup using this setting would silently back up the wrong database if run for production |
| Read-only look at staging (READ ONLY transaction) | PostgreSQL 17.12, connected as role **`postgres`** (a privileged role, not `meptor_migrator`); ledger **17 rows (0016)**; no `organisations` table; 5 users. The runbook's "journal 33" is wrong for this project |

Why I stopped: my project notes record that `cgswknpladbtlwzfyxby` was **production until 2026-12-01 and remains the rollback ("Sydney fallback") project** that an old deployment points at. Its state (0016, 5 users) matches that. It may have been repurposed as staging since (a staging-user seeder exists), but I cannot verify that from here, and the authoritative production environment values are not available locally. Migrating it would break that rollback path. Per your rule, an environment that cannot be positively identified means no changes. **Not done:** fresh backup, ledger review on a migrator role, applying 0017-0038, schema compatibility check against staging, staging acceptance.
Migration review (static): 0017-0038 are additive. 0019 backfills into one organisation; 0020/0021 make rows without `organisation_id` invisible; 0035/0038 only widen unique keys (superset), 0036 only adds indexes, 0037 only a function, 0038 also backfills `settings`. The same sequence was already rehearsed from the "production at 0014" state on the disposable database (`rehearsal.suite`, passing, now including 0038).
**Needed from the owner (one reply unblocks it):** confirm that project `cgswknpladbtlwzfyxby` is staging and no longer the production rollback target (or give another staging project), and supply a migrator-role URL for it. Then: `pg_dump --schema public --schema drizzle` + restore test, read the ledger, `pnpm env:check`, `with-env staging` migrate, `03-grants`, `04-verify`, `pnpm schema:check`. Do **not** use `pnpm test:pg` against it (it wipes). Also fix `BACKUP_DATABASE_URL` so production backups target `ctazrgfjmvgyyurvdcre`, and consider a non-superuser role in `.env.staging.local`.

## 7. Two-organisation acceptance (`tests/pg/m28-two-organisation-acceptance.pg.test.ts`, 8 tests, real PostgreSQL, restricted role, passing)

Both organisations use **identical** quote, order and invoice numbers, payment idempotency key and recruitment ID. Verified: all of that inserts (it failed before 0038); duplicates inside one organisation still fail; each organisation sees only its own leads, quotations, work orders, invoices, payments and companies; cross-organisation update/delete/insert is blocked (payments are append-only: delete is refused outright); settings are independent per organisation and the other organisation's rows are invisible and unwritable; reports built by the engine contain only own leads; audit logs (and paged audit/import-history views, including a cursor taken from the other organisation) never cross; an invoice cursor from A applied in B returns only B's rows. Earlier suites (m21-m27, billing RLS, e2e per-organisation tests) also pass.
Not covered: cross-organisation checks through the full HTTP stack for every route, and any test against staging.

## 8. Documentation and references

`CLAUDE.md`: latest migration **0038 (39 migrations, 0000-0038)**, plus the per-organisation key rule. Note: the brief said 0037; 0038 exists because settings and the document keys needed a further migration. Updated: `DATABASE_MIGRATION_COMPATIBILITY.md` (ledger table, 22 pending), `REMAINING_WORK_AND_BLOCKERS.md`, `STAGING_VALIDATION_RUNBOOK.md` (journal 39, identity warning). Other phase reports and runbooks under `docs/production` and `docs/audit` still carry older counts (0032/0034); they are point-in-time records and were not rewritten.

## 9. Remaining blockers

1. **Staging identity and migration** (section 6): external, needs owner confirmation and a migrator credential.
2. Billing prerender log noise in the production build (unchanged, not investigated).
3. Worktree holds 195 changed paths (earlier work, test artifacts, `test-results/`); nothing reset, stashed, deleted or committed.
4. Migrations 0035-0038 exist only in this worktree and the disposable database; `.vercelignore`/deploy must use a clean worktree of a reviewed commit.

## 10. Environment re-verification (2026-12-06): still STOPPED, no database writes

Read-only checks done with the Vercel CLI (account authorised; no secret, URL or host printed; temporary env pulls were deleted immediately):

| Item | Finding |
|---|---|
| Vercel project | `meptor-mis` (`prj_xY6cYJ7uxTnsixM7I4J4ajWVIV4a`) |
| Production domain's active deployment | `meptor-7vddq7e7v` (Production, Ready, created 2026-12-04), alias `meptor-mis.vercel.app` |
| Rollback candidate | previous Production deployment `meptor-oedfmt2d2` (Ready, 2026-12-04) |
| Database connection of either deployment | **Not obtainable.** `DATABASE_URL`, `AUTH_DATABASE_URL`, `SUPABASE_URL` are Vercel *sensitive* variables: `vercel env pull` returns `[SENSITIVE]` placeholders for production and preview. Public health endpoints return 401 and expose no identity |
| Supabase | No Supabase CLI or access token on this machine, so no project list, ref or status can be read independently |
| Is `cgswknpladbtlwzfyxby` still used by production or rollback? | **Unknown** |
| Is `ctazrgfjmvgyyurvdcre` production? | **Unconfirmed** (only from `.env.local`, which you told me not to rely on) |

Backup: `BACKUP_DATABASE_URL` still points at the staging-side project per section 6. Production and staging backup configs were not changed: the production destination cannot be verified, and I won't edit it blind. No fresh staging backup or restore test was made, because I won't touch a database whose identity is unconfirmed.

Settings architecture re-checked against 0038 (section 5): per-organisation copies, PK `(organisation_id, key)`, cascade FK, RESTRICTIVE tenant policy, new organisations get application defaults. This matches the approved design. Covered by `m28` tests (settings independence).

**Milestone 2 is NOT complete.** Staging migration, schema:check, full PG E2E against staging and staging two-organisation acceptance are all unverified.

To unblock, any one of these:
1. A Supabase access token (read-only) or the dashboard project list showing which ref each deployment uses; or
2. Your confirmation that `cgswknpladbtlwzfyxby` is staging only (rollback no longer needed) or a different staging ref; and
3. A `meptor_migrator` URL for staging (supplied outside the chat, e.g. a local env file path).

## 11. Owner-confirmed run (2026-12-06, later): backup and rehearsal done, staging write still blocked

The owner confirmed: production = `ctazrgfjmvgyyurvdcre`, staging = `cgswknpladbtlwzfyxby` (the project created manually), Vercel project `meptor-mis`, active production deployment `meptor-7vddq7e7v`, previous rollback candidate `meptor-oedfmt2d2`. No secret, URL or password was printed. Production was only read through Vercel metadata. Nothing was deployed, committed, or changed in Vercel or Supabase.

### 11.1 Environment identities (verified from this machine)

| Item | Result |
|---|---|
| Vercel production deployments | `meptor-7vddq7e7v` (newest, Ready) and `meptor-oedfmt2d2` (Ready), both Production, about 3 days old. Matches the owner's list |
| Production database ref | `.env.local` runtime roles `meptor_app` / `meptor_auth` and `SUPABASE_URL` all resolve to `ctazrgfjmvgyyurvdcre` (consistent). `.env.production.local` holds placeholders. **What the Vercel deployments themselves use cannot be read**: `DATABASE_URL`, `AUTH_DATABASE_URL`, `SUPABASE_URL` and the other variables are *Sensitive* in Vercel (shown as Hidden). Not bypassed |
| Staging database ref | `.env.staging.local`: `DATABASE_URL` and `AUTH_DATABASE_URL` both resolve to `cgswknpladbtlwzfyxby`, database `postgres`, Supabase session pooler (port 5432), PostgreSQL 17.12. The role is **`postgres`**, not `meptor_migrator` |
| Staging activity (read-only) | Newest audit row 2026-12-03 11:03 UTC, newest session 2026-12-03 13:04 UTC, newest user 2026-12-02. No `meptor_*` connections open now. Nothing for 3 days: fits "not serving production", but is supporting evidence only |
| Staging state | ledger 17 rows (0016), 43 tables owned by `meptor_migrator`, no `organisations` table, 5 users, 179 audit rows |
| Backup destination (`BACKUP_DATABASE_URL`, `.env.local`) | `cgswknpladbtlwzfyxby` (staging, role `postgres`). **Wrong for production backups**, correct for staging. Left unchanged |
| Odd finding | Vercel **Production** has `MEPTOR_ENV` and `STAGING_AI_MOCK` (type Config, 4 days old). The same names exist in `.env.staging.local`. Please check in the dashboard that production is not running a staging profile |

**Owner must inspect manually** (Vercel hides Sensitive values): Vercel > `meptor-mis` > Settings > Environment Variables > `DATABASE_URL` and `AUTH_DATABASE_URL`, Production. Sensitive values cannot be revealed, so compare instead in Supabase > project `ctazrgfjmvgyyurvdcre` > Database > Connections / Reports: the `meptor_app` and `meptor_auth` connections should appear there while someone uses the live site, and not on `cgswknpladbtlwzfyxby`. Also confirm the 2026-12-01 "Sydney fallback" deployment is no longer needed.

### 11.2 Backup and recovery (staging, verified)

- Fresh backup: `pg_dump` 18.7, custom format, `--schema public --schema drizzle`, read-only on staging. File `D:\meptor-backups\staging\meptor-staging-cgswknpl-20261206_2041_pre-0017-0038.dump` (outside the repository, 246 KB, 44 tables). It contains personal data and password hashes: keep it private.
- Restore test: restored into the local disposable database with `pg_restore`. Only 7 errors, all `supabase_admin` default-privilege statements (a Supabase platform role that does not exist locally). **Row counts of all 44 tables are identical to the live staging database.** Recovery procedure verified for staging.
- **Rehearsal of 0017-0038 on that restored copy of the real staging data: succeeded.** Ledger 39 rows, `pnpm schema:check --database-url-env` reports `COMPATIBLE`, 39/39 applied, nothing missing, no schema problems. One organisation was created, the 10 existing settings rows moved to it, users (5) and audit rows (179) kept. Existing data does not block the migration.
- Separate backup configuration to adopt (not applied, awaiting owner): staging backups use `BACKUP_DATABASE_URL` = staging session-pooler URL (as now). Production backups need their own `BACKUP_DATABASE_URL` for `ctazrgfjmvgyyurvdcre` (session pooler, port 5432, `postgres` role). Keep the two in separate env files or GitHub secret sets, and never run a production backup with the staging value. I did not create the production value: no credential for it is available to me, and production configuration is not to change without approval.

### 11.3 Staging migration 0017-0038: NOT applied (stopped before any write)

The only credential for staging is the **`postgres`** role, but all 43 existing tables belong to **`meptor_migrator`**. Running the migrations as `postgres` would either fail on `ALTER` of tables it does not own, or create new objects with a different owner than the production convention (the grants script assumes the migrator owns them). Working around that (granting myself membership of `meptor_migrator`, or resetting its password with `ALTER ROLE`) is a privileged change that was not authorised, so I did not do it.

**Exact missing requirement:** a `meptor_migrator` connection URL for `cgswknpladbtlwzfyxby` (session pooler, port 5432), supplied in a local env file outside the repository (for example `DATABASE_URL` in `.env.staging.local`, or a path to such a file). Then: re-check the ledger (17 rows), take a fresh dump, run `pnpm db:migrate` through `scripts/with-env.mjs staging`, run `docs/production/03-grants-after-migration.sql` and `04-verify.sql`, then `pnpm schema:check --database-url-env ...`.

### 11.4 Acceptance results

| Check | Status |
|---|---|
| `pnpm schema:check` against staging | **Not run** on staging (not migrated). Against the restored copy of staging data after 0017-0038: COMPATIBLE, 39/39 |
| 39 migrations verified | On the disposable copy only |
| PostgreSQL integration tests | 200 passed (section 1), disposable database. **Not re-run today.** Must not run against staging (`test:pg` wipes it) |
| Full PostgreSQL Playwright E2E | 44 passed, 0 failed (section 1), disposable database. The suite starts its own server on a freshly migrated database and is not designed for the shared staging project |
| Two-organisation isolation | 8 tests passed on real PostgreSQL with a restricted role (section 7). Not on staging |
| Staging workflows (settings, recruitment/HR, BD, invoices, payments, reports, pagination, audit, auth, onboarding, switching) | **Not verified on staging.** Covered only by the disposable-database suites above |

Note: the local disposable database `meptor_mis_test` now holds the restored staging copy migrated to 0038. The test preparation rebuilds it; nothing else depends on it.

### 11.5 Verdict

**Milestone 2 is NOT complete.** The definition-of-done items that need a migrated staging database are open and wait on the staging migrator credential. Code, tests, backup, restore and the data rehearsal are done.
Remaining issues: the staging migrator URL; the unverified Vercel-to-database link for production (manual dashboard check above); a production `BACKUP_DATABASE_URL`; `MEPTOR_ENV` / `STAGING_AI_MOCK` present in Vercel Production; the items in section 9.
Next milestone plan: `docs/release/MILESTONE_3_PLAN.md`.
