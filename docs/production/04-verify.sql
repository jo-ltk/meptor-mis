-- =====================================================================================================
-- Meptor MIS - PRODUCTION (Supabase): verification queries. Read-only. Run as "postgres" in the SQL Editor
-- after steps 1-3 (STEP 4), and again after every migration. Every check must print the expected result.
-- =====================================================================================================

-- 1) Roles: all flag columns must be false.   Expected: 3 rows, every rolsuper/rolbypassrls/... = false
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
FROM pg_roles WHERE rolname IN ('meptor_migrator','meptor_app','meptor_auth') ORDER BY rolname;

-- 2) Every table has row-level security on.   Expected: 0 rows
SELECT c.relname AS table_without_rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;

-- 3) Tables are owned by the migration role, not by postgres or the app.   Expected: only meptor_migrator
SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public';

-- 4) What meptor_auth can read.   Expected: account, rate_limit, session, user, verification (nothing else)
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND has_table_privilege('meptor_auth', format('public.%I', table_name), 'SELECT')
ORDER BY 1;

-- 5) The Supabase Data API roles have NO access to any table.   Expected: 0 rows
SELECT table_name, r.rolname
FROM information_schema.tables t CROSS JOIN pg_roles r
WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND r.rolname IN ('anon','authenticated')
  AND has_table_privilege(r.rolname, format('public.%I', t.table_name), 'SELECT');

-- 6) The app role cannot delete Business Development history.   Expected: 0 rows
SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%'
  AND has_table_privilege('meptor_app', format('public.%I', tablename), 'DELETE');

-- 7) The app role can see no sign-in secrets (needs a SQL client logged in AS meptor_app; skip in the SQL Editor).
--    Expected: 0 for all three
-- SELECT (SELECT count(*) FROM "session") AS sessions, (SELECT count(*) FROM "account") AS accounts, (SELECT count(*) FROM "verification") AS tokens;

-- 8) Migrations applied.   Expected: 10 rows (0000 ... 0009)
SELECT count(*) AS migrations_applied FROM drizzle.__drizzle_migrations;
