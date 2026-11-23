-- =====================================================================================================
-- Meptor MIS — disposable PostgreSQL TEST database: roles, ownership, grants.
-- Do NOT run against any development, production or client database. It refuses to run unless the
-- connected database is named meptor_mis_test.
--
-- HOW TO RUN (see POSTGRES_TEST_SETUP.md): connect to the EMPTY database meptor_mis_test as a PostgreSQL
-- superuser (usually "postgres") and run PART 1 once. Replace both CHANGE_ME_* passwords first
-- (choose long random passwords; never commit or paste them). PART 2 is applied automatically by the
-- test harness after migrations (and may be run manually by meptor_migrator after any migration).
-- =====================================================================================================

-- ===== PART 1 (superuser, once) =======================================================================
DO $$
BEGIN
  IF current_database() <> 'meptor_mis_test' THEN
    RAISE EXCEPTION 'Refusing to run: connected to "%", expected the disposable database meptor_mis_test.', current_database();
  END IF;
  IF NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Run PART 1 as a PostgreSQL superuser.';
  END IF;
  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','S','p')) > 0 THEN
    RAISE EXCEPTION 'Refusing to run: schema public is not empty, so this does not look like a fresh disposable database.';
  END IF;
END $$;

-- Migration / owner role: owns the schema and all tables, applies migrations. Not a superuser, no BYPASSRLS.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_migrator') THEN
    CREATE ROLE meptor_migrator LOGIN PASSWORD 'CHANGE_ME_MIGRATOR_PASSWORD'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  -- Runtime application role: no ownership, no superuser, no BYPASSRLS, cannot create objects or policies.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    CREATE ROLE meptor_app LOGIN PASSWORD 'CHANGE_ME_APP_PASSWORD'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF (SELECT rolpassword FROM pg_authid WHERE rolname = 'meptor_migrator') IS NULL THEN
    RAISE EXCEPTION 'meptor_migrator has no password set.';
  END IF;
END $$;

-- Make sure the roles keep the safe attributes even if they pre-existed.
ALTER ROLE meptor_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE meptor_app      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The disposable marker the test harness requires before it will reset the schema.
ALTER DATABASE meptor_mis_test OWNER TO meptor_migrator;
COMMENT ON DATABASE meptor_mis_test IS 'meptor-disposable-test-database';

REVOKE ALL ON DATABASE meptor_mis_test FROM PUBLIC;
GRANT CONNECT ON DATABASE meptor_mis_test TO meptor_migrator, meptor_app;

ALTER SCHEMA public OWNER TO meptor_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO meptor_app;       -- usage only: the runtime role cannot CREATE in public

-- Objects the migration role creates later are usable by the runtime role (DML only; no DDL, no TRUNCATE).
ALTER DEFAULT PRIVILEGES FOR ROLE meptor_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO meptor_app;
ALTER DEFAULT PRIVILEGES FOR ROLE meptor_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO meptor_app;
ALTER DEFAULT PRIVILEGES FOR ROLE meptor_migrator IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO meptor_app;

-- ===== PART 2 (meptor_migrator, after migrations; the harness runs this automatically) ================
-- (marker line used by the harness: PART-2-BEGIN)
-- Explicit grants for tables that already exist, and least privilege for Business Development history:
-- the append-only bd_* tables never need DELETE or TRUNCATE (RLS has no DELETE policies either).
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO meptor_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO meptor_app;
-- The database verifier can read this only through its SECURITY DEFINER function.
REVOKE ALL ON TABLE identity_verification_keys FROM PUBLIC, meptor_app, meptor_auth;
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%' LOOP
    EXECUTE format('REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON %I FROM meptor_app', t);
  END LOOP;
END $$;
-- Only these bd_* tables are ever UPDATEd by the application; every other bd_* table is append-only
-- (history, quotations history, follow-ups, invoices, payments, allocations), so UPDATE is not granted.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%'
           AND tablename NOT IN ('bd_companies','bd_enquiries','bd_followup_tasks','bd_quotations','bd_work_orders','bd_service_types','bd_lead_sources') LOOP
    EXECUTE format('REVOKE UPDATE ON %I FROM meptor_app', t);
  END LOOP;
END $$;
-- bd_invoices / bd_payments are append-only, yet the money code locks rows with SELECT ... FOR UPDATE, which needs an UPDATE
-- privilege. Grant it on the single column "id" only; the "_lock" RLS policies (WITH CHECK (false)) make real updates impossible.
GRANT UPDATE (id) ON bd_invoices, bd_payments TO meptor_app;
-- 0015: unpaid invoices can be corrected (number, dates, amount); RLS + the bd_invoices_correction_guard trigger
-- still block every change once a payment is allocated, and every other column.
GRANT UPDATE (invoice_number, invoice_date, due_date, amount_minor) ON bd_invoices TO meptor_app;
-- Auth role (created by add-auth-role.ps1 / setup): Better Auth tables only. No-op if the role does not exist.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN
    GRANT USAGE ON SCHEMA public TO meptor_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "user", "session", "account", "verification" TO meptor_auth;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limit" TO meptor_auth;
  END IF;
END $$;
