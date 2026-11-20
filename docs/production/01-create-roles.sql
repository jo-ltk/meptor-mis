-- =====================================================================================================
-- Meptor MIS - PRODUCTION (Supabase): STEP 1 - create the three database roles. Run ONCE, BEFORE the first migration
-- (the migrations create row-level-security policies for these roles only if the roles already exist).
--
-- Where: Supabase dashboard > SQL Editor, as the default "postgres" role, on the PRODUCTION project only.
-- Before you run it: replace the three CHANGE_ME_* values with long random passwords
--   (letters and digits only, 32+ characters, so they are safe inside a connection URL).
--   Generate one with:  openssl rand -hex 24
-- Never paste the real passwords into chat, tickets, Git or screenshots. Store them in a password manager.
--
-- Roles
--   meptor_migrator : owns the tables, runs migrations. Used ONLY from a trusted machine. NEVER given to Vercel.
--   meptor_app      : the web app at runtime. Restricted by row-level security. Goes into DATABASE_URL.
--   meptor_auth     : Better Auth only (user/session/account/verification/rate_limit). Goes into AUTH_DATABASE_URL.
-- None of them is a superuser, none can bypass row-level security, none can create roles or databases.
-- =====================================================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_migrator') THEN
    CREATE ROLE meptor_migrator LOGIN PASSWORD 'CHANGE_ME_MIGRATOR_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    CREATE ROLE meptor_app LOGIN PASSWORD 'CHANGE_ME_APP_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN
    CREATE ROLE meptor_auth LOGIN PASSWORD 'CHANGE_ME_AUTH_PASSWORD' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;

-- Keep the safe attributes even if a role already existed.
ALTER ROLE meptor_migrator NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE meptor_app      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE meptor_auth     NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- The migration role needs to create the "drizzle" bookkeeping schema and objects in "public".
GRANT CREATE ON DATABASE postgres TO meptor_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO meptor_migrator;

-- Runtime roles may use the schema but never create anything in it.
GRANT USAGE ON SCHEMA public TO meptor_app, meptor_auth;
REVOKE CREATE ON SCHEMA public FROM meptor_app, meptor_auth;

-- Check: all three roles exist with safe attributes (every flag column must be false).
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls, rolcanlogin
FROM pg_roles WHERE rolname IN ('meptor_migrator','meptor_app','meptor_auth') ORDER BY rolname;
