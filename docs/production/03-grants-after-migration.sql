-- =====================================================================================================
-- Meptor MIS - PRODUCTION (Supabase): STEP 3 - table grants. Run AFTER `pnpm db:migrate`, and AGAIN after
-- every future migration (new tables need their grants).
--
-- Where: connect as meptor_migrator (see docs/DEPLOYMENT.md, "Connect as the migration role"). Supabase SQL Editor
-- runs as "postgres", so use psql or another SQL client for this file. It is safe to run repeatedly.
-- It is the same rule set the real-PostgreSQL test suite proves (artifacts/release-qa/postgres-test-setup.sql, PART 2).
-- =====================================================================================================

-- Tables created by FUTURE migrations (run by this same role) give the app data access only: no DDL, no TRUNCATE.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO meptor_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO meptor_app;

-- Runtime role: data access on every table; sessions/passwords stay invisible to it because row-level security
-- gives it no policy on user-secrets tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO meptor_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO meptor_app;

-- Business Development history is append-only: the app never deletes, truncates or (mostly) updates these rows.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%' LOOP
    EXECUTE format('REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON %I FROM meptor_app', t);
  END LOOP;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%'
           AND tablename NOT IN ('bd_companies','bd_enquiries','bd_followup_tasks','bd_quotations','bd_work_orders','bd_service_types','bd_lead_sources') LOOP
    EXECUTE format('REVOKE UPDATE ON %I FROM meptor_app', t);
  END LOOP;
END $$;
-- Money code locks invoice/payment rows with SELECT ... FOR UPDATE, which needs an UPDATE privilege. Grant it on the
-- single column "id" only (row-level policies make real updates impossible).
GRANT UPDATE (id) ON bd_invoices, bd_payments TO meptor_app;
-- 0015: unpaid invoices can be corrected (number, dates, amount); RLS + the bd_invoices_correction_guard trigger
-- still block every change once a payment is allocated, and every other column.
GRANT UPDATE (invoice_number, invoice_date, due_date, amount_minor) ON bd_invoices TO meptor_app;

-- The verified-identity key is never readable by runtime/auth roles, even after this broad grant pass.
REVOKE ALL ON TABLE identity_verification_keys FROM PUBLIC, meptor_app, meptor_auth;

-- Auth role: Better Auth tables only (+ the login rate-limit counters).
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", "session", "account", "verification", "rate_limit" TO meptor_auth;

-- Defence in depth: Supabase's own Data API roles must never reach these tables (the app does not use the Data API).
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
