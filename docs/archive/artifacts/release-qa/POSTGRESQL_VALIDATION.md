# PostgreSQL Validation

> **Update 20 Nov 2026:** `pnpm test:pg` re-run after the application fixes: **50/50 passed** (PostgreSQL 18.7). Additionally the real app was driven in a browser against the same database with all three roles: **29/29 passed** (`pnpm test:e2e:pg`, which prepares `meptor_mis_test` with `tests/pg/prepare-browser-db.ts`). See `REAL_POSTGRES_APP_QA.md`.

## Current status (20 Nov 2026): **PASSED — 44/44 on real PostgreSQL 18.7**

- Server: PostgreSQL 18.7 (x86_64-windows), local, database `meptor_mis_test` (disposable marker present). Roles: `meptor_migrator` (owner, runs migrations) and `meptor_app` (restricted runtime role: no superuser, no BYPASSRLS, owns nothing, cannot CREATE).
- Command: `pnpm test:pg` → **exit 0, 1 file, 44 tests passed** (about 8 s). Full verbose output: `postgresql-tests.stdout.txt`.
- Covered: fresh + upgrade migrations (journal/SQL/history agree, re-run is a no-op, schema matches Drizzle, bigint money, timestamptz, constraints, rollback); RLS under the restricted role (role design, default deny, Admin, Manager, Employee isolation incl. cross-employee read/write denial, Viewer read-only, finance append-only, pool/transaction identity isolation); real server actions end to end; financial concurrency (15 parallel payments, idempotency keys, duplicate references, invoice ceiling, overpayment/over-allocation, rollback on partial failure, concurrent reversals, payment/reversal races).
- Safety guard verified active: refuses unless both URLs are postgres:// on localhost, target `meptor_mis_test`, use different roles, the database carries the disposable marker, the owner is not a superuser and the app role has no superuser/BYPASSRLS.
- Setup: `setup-test-db.ps1` ran PART 1 of `postgres-test-setup.sql` once; the harness applies PART 2 after each migration run. No other database was touched.

### First real runs found and fixed 3 genuine problems (the earlier "not run" state hid them)
1. **Harness bug**: the disposable-marker lookup used `obj_description`, which cannot read database comments (shared catalog), so the guard wrongly refused. Now `shobj_description`. The guard is no less strict.
2. **Missing runtime-role policies (real product gap)**: `audit_logs` and `"user"` had RLS enabled in `0001` with no policy, so `meptor_app` could not write the audit trail or look up an assignee. New migration `0007_runtime_role_policies`: `audit_logs` INSERT only as yourself (append-only, admin-read), `"user"` read-only directory for signed-in active users, and lock-only UPDATE policies (`WITH CHECK (false)`) on `bd_invoices` / `bd_payments`.
3. **Grant gaps in `postgres-test-setup.sql` PART 2**: `bd_companies` was wrongly treated as append-only although the app updates it; and the money code's `SELECT … FOR UPDATE` row locks on append-only `bd_invoices`/`bd_payments` need an UPDATE privilege, now granted on column `id` only. Real UPDATEs on those tables still fail (policy `WITH CHECK (false)`).

Progress of the fix loop: 9/44 failing (audit_logs denied) → 9/44 (companies lock) → 6/44 (user lookup) → 6/44 (invoice/payment lock) → **44/44**.

## Addendum 20 Nov 2026 (later): auth/runtime role separation — `pnpm test:pg` now **50/50**
- New role `meptor_auth` (Better Auth only, via `AUTH_DATABASE_URL`; falls back to `DATABASE_URL` locally). Migration `0008_legacy_and_auth_role_policies` gives it full access to `user`/`session`/`account`/`verification` only. `meptor_app` gets **no** policy on session/account/verification (cannot read tokens or password hashes) and an explicit allow-all on the legacy business tables, which remain authorised in the application layer, not per row in the database.
- Six new real-PostgreSQL tests cover this (auth role safe and confined; runtime role denied on auth tables; legacy tables usable; audit log still cannot be altered).
- Production needs `meptor_auth` created, `AUTH_DATABASE_URL` set, and the PART 2 grants applied. **Still unverified:** a full browser sign-in flow against PostgreSQL as these roles, hosted DB, backups, HTTPS headers.

### Still open (superseded by the addendum above where noted)
- Only `audit_logs` and a read-only `"user"` policy were added for the restricted role. The other legacy tables (`session`, `account`, `verification`, `leads`, imports, targets, income, settings, …) still have RLS enabled with **no policy**, so the **whole app** (sign-in, legacy modules) is **not yet verified to run as `meptor_app`**. Deploy with `meptor_app` only after those policies are designed and tested; Better Auth needs access before any user context exists.
- Hosted environment, backup/restore, HTTPS headers and route-level HTTP isolation remain unverified.

---
*Earlier history below.*

**Status: NOT RUN — release blocker.**

The environment has no configured `DATABASE_URL`, `TEST_DATABASE_URL`, `POSTGRES_URL`, or `DEMO_DATABASE_URL`. The local `.env.local` configuration uses PGlite, and that file is ignored by Git. `psql`, `postgres`, and Docker are unavailable. No connection string or secret value was printed or copied. PostgreSQL-dependent validation was stopped rather than aimed at local PGlite or an unknown database.

## Completed without PostgreSQL

- Fresh in-memory PGlite migration integration passes, including migration `0005_bd_enable_rls`.
- Vitest checks for BD financial rules and employee service authorization pass.
- The full local suite and production build pass.

These results do not establish real PostgreSQL migration behavior, RLS enforcement, PostgreSQL role attributes, transaction isolation, or concurrency correctness.

## Required against a disposable PostgreSQL database

1. Apply migrations to a fresh database and to a disposable copy of the supported prior schema; inspect migration history, constraints, indexes, and RLS flags.
2. Verify application and Data API database roles, table ownership, `BYPASSRLS`, and policy behavior. Confirm no client credential can access tables directly.
3. Verify Better Auth user/session persistence, setup flow, and transactions against PostgreSQL.
4. Run cross-employee direct read and write attempts through routes/actions and directly through permitted database roles.
5. Run parallel invoice creation/update and payment allocation/reversal cases. Verify work-order invoice ceilings, allocation totals, and history remain correct under contention.
6. Exercise historical reporting, date boundaries, currencies, reversals, and allocation edge cases.
7. Capture sanitized commands, database version, migration state, and results; never include credentials or customer data.

Use a connection supplied explicitly for this purpose through a secret environment variable. Do not point the suite at `.env.local`, development, demo, or production. Until these steps pass, PostgreSQL migration, RLS, and concurrency sign-off remains open.

## Addendum 2026-11-19 (second pass): environment inspection

Read-only checks, no database was connected to and nothing was modified.

| Check | Result |
|---|---|
| Branch | codex/business-development-module (unchanged, 64 working-tree entries preserved) |
| PostgreSQL Windows service | `postgresql-x64-18` Running; install dir `C:\Program Files\PostgreSQL\18` |
| TCP 5432 on localhost | Reachable |
| psql / pg_ctl on PATH | Not available (binaries exist under the install dir) |
| `TEST_DATABASE_URL` | **Not set** (process env) |
| Node driver | `postgres` ^3.4.9 present; `drizzle-orm` ^0.45.4; migrate via `scripts/migrate.ts` |
| Disposable test database | **None identified.** The local server's contents and credentials are unknown, so it was not touched. |

**Status: BLOCKED.** Migration, RLS and concurrency tests against real PostgreSQL were NOT run and are NOT passed.
The reachable server cannot be confirmed as disposable. A dedicated empty database (e.g. `meptor_mis_test`) and a role are required, supplied via `TEST_DATABASE_URL`.
