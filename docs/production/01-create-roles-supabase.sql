-- =====================================================================================================
-- Meptor MIS - PRODUCTION (Supabase-managed PostgreSQL): STEP 1 - create the three application roles.
-- Supabase variant of 01-create-roles.sql. Run ONCE in Supabase > SQL Editor (role "postgres"), BEFORE the first migration.
-- Replace the three CHANGE_ME_* values (letters/digits only, 32+ chars). Never paste real passwords into chat/Git.
--
-- Why this differs from 01-create-roles.sql: on Supabase the "postgres" role is NOT a superuser. PostgreSQL only lets a
-- superuser run ALTER ROLE ... [NO]SUPERUSER / NOREPLICATION / NOBYPASSRLS, so the three "keep the safe attributes"
-- ALTER ROLE statements were refused (permission denied to alter role). They are removed. CREATE ROLE already defaults to
-- NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS, so the roles are created with exactly those attributes,
-- and the checks at the end show every flag. No built-in role is touched.
--
-- Fresh-setup rule: this script STOPS if any of the three roles already exists. An existing role could have an unknown
-- password, LOGIN disabled, or memberships, so it is never silently reused. If it stops, investigate before going on.
-- Because of that rule the script is meant to succeed exactly once; a second run stops at the guard by design.
-- =====================================================================================================

DO $$
DECLARE existing text;
BEGIN
  -- Guard: none of the three application roles may exist yet.
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO existing
  FROM pg_roles WHERE rolname IN ('meptor_migrator','meptor_app','meptor_auth');
  IF existing IS NOT NULL THEN
    RAISE EXCEPTION 'Role(s) already exist: %. This script is for a fresh setup only. Stop and investigate; do not reuse them.', existing;
  END IF;

  -- Only LOGIN and the password are set; the defaults are NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS.
  CREATE ROLE meptor_migrator LOGIN PASSWORD 'CHANGE_ME_MIGRATOR_PASSWORD';
  CREATE ROLE meptor_app      LOGIN PASSWORD 'CHANGE_ME_APP_PASSWORD';
  CREATE ROLE meptor_auth     LOGIN PASSWORD 'CHANGE_ME_AUTH_PASSWORD';
END $$;

-- The migration role creates the "drizzle" bookkeeping schema and the tables in "public".
GRANT CREATE ON DATABASE postgres TO meptor_migrator;
GRANT USAGE, CREATE ON SCHEMA public TO meptor_migrator;

-- Runtime roles may use the schema but never create anything in it.
GRANT USAGE ON SCHEMA public TO meptor_app, meptor_auth;
REVOKE CREATE ON SCHEMA public FROM meptor_app, meptor_auth;

-- Check: 3 rows, every flag column must be false (rolcanlogin is true).
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls, rolcanlogin
FROM pg_roles WHERE rolname IN ('meptor_migrator','meptor_app','meptor_auth') ORDER BY rolname;

-- Check: the three roles must be members of NO other role. Expected: 0 rows.
SELECT member.rolname AS meptor_role, parent.rolname AS member_of
FROM pg_auth_members m
JOIN pg_roles member ON member.oid = m.member
JOIN pg_roles parent ON parent.oid = m.roleid
WHERE member.rolname IN ('meptor_migrator','meptor_app','meptor_auth');
