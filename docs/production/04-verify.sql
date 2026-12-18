-- =====================================================================================================
-- Meptor MIS - PRODUCTION (Supabase): verification queries. Read-only. Run as "postgres" in the SQL Editor
-- after steps 1-3 (STEP 4), and again after every migration. Every check must print the expected result.
-- =====================================================================================================

-- 1) Roles: all flag columns must be false.   Expected: 3 rows, every rolsuper/rolbypassrls/... = false
SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
FROM pg_roles WHERE rolname IN ('meptor_migrator','meptor_app','meptor_auth') ORDER BY rolname;

-- 2) Every table has row-level security on.   Expected rows: identity_verification_keys (0013), billing_webhook_events + subscription_plans (0030: privilege-protected / platform-global, no RLS by design); all org-scoped tables incl billing_events have RLS.
SELECT c.relname AS table_without_rls
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;

-- 3) Tables are owned by the migration role, not by postgres or the app.   Expected: only meptor_migrator
SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public';

-- 4) What meptor_auth can read.   Expected: account, rate_limit, session, two_factor (0011), user, verification (nothing else)
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND has_table_privilege('meptor_auth', format('public.%I', table_name), 'SELECT')
ORDER BY 1;

-- 5) The Supabase Data API roles have NO access to any table (any privilege, not only SELECT).   Expected: 0 rows
SELECT table_name, r.rolname
FROM information_schema.tables t CROSS JOIN pg_roles r
WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND r.rolname IN ('anon','authenticated')
  AND has_table_privilege(r.rolname, format('public.%I', t.table_name), 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE');

-- 6) The app role cannot delete Business Development history.   Expected: 0 rows
SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%'
  AND has_table_privilege('meptor_app', format('public.%I', tablename), 'DELETE');

-- 7) The app role can see no sign-in secrets (needs a SQL client logged in AS meptor_app; skip in the SQL Editor).
--    Expected: 0 for all three
-- SELECT (SELECT count(*) FROM "session") AS sessions, (SELECT count(*) FROM "account") AS accounts, (SELECT count(*) FROM "verification") AS tokens;

-- 8) Migrations applied.   Expected (journal head 0051_org_team_members_listing): migrations_applied = 52 (0000 ... 0051),
--    latest_created_at = 1796400000018 (the "when" of 0051 in drizzle/meta/_journal.json). Fewer rows = pending migrations.
--    Update both numbers whenever a migration is added to the journal.
SELECT count(*) AS migrations_applied, max(created_at) AS latest_created_at FROM drizzle.__drizzle_migrations;

-- 9) consultant_budgets (0016): RLS on and exactly five policies (four from 0016 + the restrictive tenant policy from 0020).   Expected: rls_enabled = true, policies = 5
SELECT c.relrowsecurity AS rls_enabled,
       (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = 'consultant_budgets') AS policies
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname = 'consultant_budgets';

-- 10) The runtime/auth roles cannot read the identity key table.   Expected: false, false
SELECT has_table_privilege('meptor_app', 'public.identity_verification_keys', 'SELECT') AS app_can_read_key,
       has_table_privilege('meptor_auth', 'public.identity_verification_keys', 'SELECT') AS auth_can_read_key;

-- 11) The runtime role has data access on the new table but no TRUNCATE; the auth role has none.   Expected: true, true, false, false
SELECT has_table_privilege('meptor_app', 'public.consultant_budgets', 'SELECT') AS app_select,
       has_table_privilege('meptor_app', 'public.consultant_budgets', 'INSERT') AS app_insert,
       has_table_privilege('meptor_app', 'public.consultant_budgets', 'TRUNCATE') AS app_truncate,
       has_table_privilege('meptor_auth', 'public.consultant_budgets', 'SELECT') AS auth_select;

-- ---- Release candidate (0017-0041) additions. All read-only. ----

-- 12) Invitation and tenant objects exist.   Expected: 6 non-null regclass values, then 3 rows (the three functions)
SELECT to_regclass('public.organisations') AS organisations, to_regclass('public.organisation_members') AS members,
       to_regclass('public.organisation_invitations') AS invitations, to_regclass('public.app_rate_limits') AS rate_limits,
       to_regclass('public.organisation_invitations_one_pending_per_email') AS one_pending_idx,
       to_regclass('public.org_subscriptions_org_current_uq') AS subscription_current_idx;
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('app_accept_invitation', 'app_create_organisation', 'app_seed_organisation_defaults', 'app_is_org_member') ORDER BY 1;
--   Expected: 4 rows (app_accept_invitation, app_create_organisation, app_is_org_member, app_seed_organisation_defaults)

-- 13) Privileged functions: not executable by PUBLIC, executable by the runtime role where intended (0026, 0031, 0037, 0039).
--     Expected: every public_exec = false; app_exec = true for onboarding/tenant/platform-admin/0031 helpers; app_exec = false for every app_webhook_*.
SELECT p.proname, has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec, has_function_privilege('meptor_app', p.oid, 'EXECUTE') AS app_exec
FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.proname LIKE 'app\_%' ORDER BY 1;

-- 14) Billing/webhook stays inert: the runtime role cannot run any webhook function.   Expected: 0 rows
SELECT p.proname FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'app\_webhook\_%'
  AND has_function_privilege('meptor_app', p.oid, 'EXECUTE');
--     Razorpay excluded: meptor_webhook should NOT exist.   Expected: 0 rows
SELECT rolname FROM pg_roles WHERE rolname = 'meptor_webhook';
--     Platform-admin table is invisible to the runtime and auth roles.   Expected: false, false
SELECT has_table_privilege('meptor_app', 'public.platform_admins', 'SELECT') AS app_reads_platform_admins,
       has_table_privilege('meptor_auth', 'public.platform_admins', 'SELECT') AS auth_reads_platform_admins;

-- 15) Rate limit table: runtime role has data access, no TRUNCATE.   Expected: true, true, false
SELECT has_table_privilege('meptor_app', 'public.app_rate_limits', 'SELECT') AS app_select,
       has_table_privilege('meptor_app', 'public.app_rate_limits', 'UPDATE') AS app_update,
       has_table_privilege('meptor_app', 'public.app_rate_limits', 'TRUNCATE') AS app_truncate;

-- 16) User directory is tenant-scoped (0039).   Expected: 1 row, qual mentions app_is_org_member
SELECT policyname, qual FROM pg_policies WHERE schemaname = 'public' AND tablename = 'user' AND policyname = 'user_directory_select' AND qual LIKE '%app_is_org_member%';

-- 17) settings is per organisation (0038).   Expected: pk_columns = organisation_id,key ; null_org_rows = 0
SELECT (SELECT string_agg(a.attname, ',' ORDER BY k.ord) FROM pg_constraint c
          CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
         WHERE c.conrelid = 'public.settings'::regclass AND c.contype = 'p') AS pk_columns,
       (SELECT count(*) FROM public.settings WHERE organisation_id IS NULL) AS null_org_rows;

-- 18) One pending invitation per organisation and e-mail (0041).   Expected: 0 rows
SELECT organisation_id, lower(email), count(*) FROM public.organisation_invitations WHERE status = 'pending'
GROUP BY 1, 2 HAVING count(*) > 1;

-- 19) At most one live subscription per organisation (0033).   Expected: 0 rows
SELECT organisation_id, count(*) FROM public.organisation_subscriptions WHERE status IN ('trialing', 'active', 'past_due')
GROUP BY 1 HAVING count(*) > 1;

-- ---- Tables without RLS by design (0013, 0030). All read-only. ----

-- 20) Privileges on the three tables that have no RLS.   Expected (one row per table and role that holds anything):
--     identity_verification_keys : only meptor_migrator (owner) and postgres/service_role if Supabase granted them; NO meptor_app, meptor_auth, anon, authenticated
--     billing_webhook_events     : only meptor_migrator (owner) and postgres/service_role; NO meptor_app, meptor_auth, anon, authenticated
--     subscription_plans         : meptor_app = DELETE, INSERT, SELECT, UPDATE (03-grants gives the app CRUD; src/lib/billing/plans.ts inserts/upserts/updates
--                                  plans as meptor_app after requirePlatformAdmin(); DELETE is granted but never used); NO meptor_auth, anon, authenticated
SELECT table_name, grantee, string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND table_name IN ('identity_verification_keys', 'billing_webhook_events', 'subscription_plans')
GROUP BY 1, 2 ORDER BY 1, 2;

-- 21) Same three tables, as booleans for the roles that matter.   Expected: every *_read/_write = false except app_plans_read/app_plans_write = true
SELECT has_table_privilege('meptor_app',    'public.identity_verification_keys', 'SELECT, INSERT, UPDATE, DELETE') AS app_key_any,
       has_table_privilege('meptor_auth',   'public.identity_verification_keys', 'SELECT, INSERT, UPDATE, DELETE') AS auth_key_any,
       has_table_privilege('anon',          'public.identity_verification_keys', 'SELECT')                         AS anon_key_read,
       has_table_privilege('authenticated', 'public.identity_verification_keys', 'SELECT')                         AS authn_key_read,
       has_table_privilege('meptor_app',    'public.billing_webhook_events',     'SELECT, INSERT, UPDATE, DELETE') AS app_webhook_any,
       has_table_privilege('meptor_auth',   'public.billing_webhook_events',     'SELECT, INSERT, UPDATE, DELETE') AS auth_webhook_any,
       has_table_privilege('meptor_app',    'public.subscription_plans',         'SELECT')                         AS app_plans_read,
       has_table_privilege('meptor_app',    'public.subscription_plans',         'INSERT, UPDATE')                 AS app_plans_write,
       has_table_privilege('meptor_auth',   'public.subscription_plans',         'SELECT, INSERT, UPDATE, DELETE') AS auth_plans_any,
       has_table_privilege('anon',          'public.subscription_plans',         'SELECT')                         AS anon_plans_read;

-- 22) Information only: does the Supabase service_role (BYPASSRLS, behind SUPABASE_SERVICE_ROLE_KEY) hold privileges on the key table?
--     Not a failure by itself, but it means anyone with the service-role key can read the identity secret through the Data API.
SELECT has_table_privilege('service_role', 'public.identity_verification_keys', 'SELECT') AS service_role_key_read;

-- 23) Team boundary functions are executable only by meptor_app, not PUBLIC/auth/webhook. Expected: app=true; others=false.
SELECT has_function_privilege('meptor_app', 'public.app_list_organisation_members(uuid, text)', 'EXECUTE') AS list_app_exec,
       has_function_privilege('meptor_auth', 'public.app_list_organisation_members(uuid, text)', 'EXECUTE') AS list_auth_exec,
       has_function_privilege('public', 'public.app_list_organisation_members(uuid, text)', 'EXECUTE') AS list_public_exec,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook')
            THEN has_function_privilege('meptor_webhook', 'public.app_list_organisation_members(uuid, text)', 'EXECUTE')
            ELSE false END AS list_webhook_exec,
       has_function_privilege('meptor_app', 'public.app_manage_organisation_member(uuid, text, text)', 'EXECUTE') AS manage_app_exec,
       has_function_privilege('meptor_auth', 'public.app_manage_organisation_member(uuid, text, text)', 'EXECUTE') AS manage_auth_exec,
       has_function_privilege('public', 'public.app_manage_organisation_member(uuid, text, text)', 'EXECUTE') AS manage_public_exec,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook')
            THEN has_function_privilege('meptor_webhook', 'public.app_manage_organisation_member(uuid, text, text)', 'EXECUTE')
            ELSE false END AS manage_webhook_exec;
