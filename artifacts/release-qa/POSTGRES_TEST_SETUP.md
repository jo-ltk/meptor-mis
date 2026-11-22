# Real PostgreSQL test setup (disposable `meptor_mis_test`)

These steps get the release-gate suite (`pnpm test:pg`) running against a real PostgreSQL server. The suite covers migrations, Row-Level Security (RLS) and financial concurrency.
Never paste passwords or connection strings into chat, tickets or reports.

## What gets created

| Role | Purpose | Attributes |
|---|---|---|
| `meptor_migrator` | Owns the database, the `public` schema and every table. Runs migrations and default seeding. | Login. Not a superuser. No `CREATEDB`, `CREATEROLE` or `BYPASSRLS`. |
| `meptor_app` | Runtime application role, used for every request. | Login. Not a superuser. No `BYPASSRLS`. Owns nothing. Can't `CREATE` in `public`. DML only on tables. Has no `DELETE`/`TRUNCATE` on `bd_*`, and no `UPDATE` on the append-only `bd_*` tables. |

RLS applies to `meptor_app` because it isn't the table owner and has no `BYPASSRLS`. `FORCE ROW LEVEL SECURITY` is deliberately not used, because the owner must bypass RLS for migrations, seeding and the `SECURITY DEFINER` helper functions. See `drizzle/0006_bd_rls_policies.sql`.

## Steps (Windows, local PostgreSQL 18 service, no Docker)

1. **Create the empty database.** Open pgAdmin (it comes with the PostgreSQL installer) and connect as `postgres`. Right-click *Databases*, choose *Create*, then *Database…*, and name it **`meptor_mis_test`**. Leave everything else at the defaults.
2. **Edit the setup script.** Copy `artifacts/release-qa/postgres-test-setup.sql` to a private location outside the repository. In the copy, replace `CHANGE_ME_MIGRATOR_PASSWORD` and `CHANGE_ME_APP_PASSWORD` with two different long random passwords. Don't save the passwords back into the repository file.
3. **Run PART 1.** In pgAdmin, select the `meptor_mis_test` database, open *Query Tool* and run the whole edited file as `postgres`. The script refuses to run when:
   - the database isn't named `meptor_mis_test`;
   - you aren't a superuser;
   - the `public` schema already has tables.

   It sets the database comment `meptor-disposable-test-database`. The test harness requires that marker before it will reset the schema.
4. **Create `.env.test.local` in the project root.** The file is git-ignored; you can confirm with `git check-ignore -v .env.test.local`. Put these three lines in it, with your values. First add the restricted Better Auth role by running `.\artifacts\release-qa\add-auth-role.ps1`:
   ```
   TEST_DATABASE_URL=postgres://meptor_migrator:<password>@localhost:5432/meptor_mis_test
   TEST_DATABASE_APP_URL=postgres://meptor_app:<password>@localhost:5432/meptor_mis_test
   TEST_DATABASE_AUTH_URL=postgres://meptor_auth:<password>@localhost:5432/meptor_mis_test
   ```
   URL-encode special characters in the passwords. Don't use a `NEXT_PUBLIC_` prefix. `.env.local` and the PGlite development database aren't touched.
5. **Run the gate:** `pnpm test:pg`

## What the harness does, in order

1. **Offline URL checks, with no connection.**
   - All three URLs must be `postgres://` and point at `meptor_mis_test`, using `meptor_migrator`, `meptor_app`, and `meptor_auth`, respectively.
   - All three must use the same host and port.
   - The host must be `localhost`, unless `TEST_DATABASE_ALLOW_REMOTE=true` is set for a disposable managed database.

   If any check fails, the run fails as **BLOCKED** and no database client is created.
2. **Connection checks.**
   - Each connected role must resolve to `meptor_mis_test`; the database must carry the disposable marker.
   - The owner URL must not be a superuser.
   - The app URL must not be a superuser and must not have `BYPASSRLS`.
   - The auth URL must not be a superuser and must not have `BYPASSRLS`.
3. **Migrations.** Resets the test schema, applies the complete migration journal, and applies PART 2 grants. It then checks:
   - the journal against the SQL files and the applied history, and that re-running is a no-op;
   - tables, columns, foreign keys, unique constraints and indexes against the Drizzle schema;
   - that money columns are `bigint` and timestamps are `timestamptz`, with time-zone behaviour;
   - that constraints reject bad rows and that rollback leaves nothing behind;
   - the upgrade path from the previous schema (`0000`–`0001`) with existing data.
4. **RLS under `meptor_app`.** Checks role attributes, ownership and policies. Then covers:
   - Admin, Manager, Employee A/B, Viewer and Finance access;
   - related records;
   - missing, invalid and banned user context;
   - bypass attempts: `row_security=off`, forged settings, `SET ROLE`, `ALTER TABLE`, `DROP POLICY`, `TRUNCATE`, `DELETE`;
   - commit and rollback clearing the context;
   - 60 interleaved transactions on a 3-connection pool.
5. **Server actions through `meptor_app`.** Runs the full workflow: Company, Enquiry, Follow-up, Quotation, Work Order, Invoice, Payment, Balance, then Reports. Then the concurrency tests:
   - competing allocations and duplicate submissions;
   - duplicate references and duplicate invoice numbers;
   - simultaneous invoices against the work-order ceiling;
   - overpayment, over-allocation, wrong company and wrong currency;
   - rollback, concurrent reversals, and reversal racing allocations.
6. **QA50 Business Development data.** Seeds 50 companies, 50 enquiries, 30 quotations, 20 work orders, 20 invoices, and 20 payments. The seeder prints its unique run ID, validates its relationships and financial totals in PostgreSQL, and can be repeated or cleaned by that same ID.

To seed outside the test run, use the same isolated database guard:

```powershell
pnpm qa:bd:seed
pnpm qa:bd:seed -- --run-id <printed-run-id>
pnpm qa:bd:seed -- --run-id <printed-run-id> --cleanup
```

Cleanup deletes only rows carrying the specified QA run ID. It refuses to connect unless all three database URLs and the disposable database marker are verified.

## Running the application itself on these roles (optional)

- `DATABASE_URL`: the `meptor_app` URL. Every request runs as the restricted role.
- `DATABASE_MIGRATION_URL`: the `meptor_migrator` URL. It's used only by `pnpm db:migrate` and for startup migration and seeding, on a short-lived connection.

After every migration, re-run PART 2 of the setup script as `meptor_migrator`, so that new tables get the correct grants.

## Starting over

Drop and recreate `meptor_mis_test` in pgAdmin, then repeat steps 3–5. PART 1 deliberately refuses to run on a non-empty schema.
