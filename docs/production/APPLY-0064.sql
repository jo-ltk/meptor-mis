-- =====================================================================================================
-- Meptor MIS - APPLY migration 0064 only (security rules check the user once per query)
-- =====================================================================================================
-- WHY: every rule verified the signed identity again for each row, so reports and imports took minutes or failed with much data.
-- HOW: take or confirm a backup, then paste this whole file into Supabase > SQL Editor > Run (as "postgres").
-- SAFE TO RE-RUN. No business data is read, changed or deleted, and no rule gives more or less access than before.
-- It works with the app version before and after this release. It records 0064 in drizzle.__drizzle_migrations; that migrator skips
-- every migration older than the newest recorded one: apply any pending earlier migration (APPLY-0062.sql, APPLY-0063.sql) first.
-- AFTER RUNNING: the final SELECT must show rules_still_checked_per_row = 0 and recorded = 1.
-- =====================================================================================================

BEGIN;
-- Changing a rule needs a short exclusive lock on its table: give up rather than queue behind a long query. If it does, run it again.
SET LOCAL lock_timeout = '10s';

-- Security rules check who is asking once per query instead of once per row.
--
-- A policy that calls app_current_org_id(), app_is_staff(), app_reads_all() ... directly runs that call for every row it looks at, and
-- each call verifies the signed identity token again (an HMAC in PL/pgSQL). A report over 1,000 leads took seconds and one over 4,500
-- ran into the 25 s statement limit. `(SELECT app_...())` gives the same answer, but PostgreSQL works it out once per statement.
--
-- Only the calls WITHOUT arguments are wrapped: they depend on nothing but the token and are all STABLE. Calls about a row, such as
-- app_assigned_enquiry(id), stay as they are. No rule is added, removed or loosened, and running this again changes nothing.
DO $$
DECLARE
  p record;
  bare constant text := '(?<!SELECT )\m(app_[a-z_]+\(\))';
  previous_path text := current_setting('search_path');
BEGIN
  -- Without a schema prefix in the stored rule text, so that one pattern finds every call; put back below.
  PERFORM set_config('search_path', 'public', true);
  FOR p IN
    SELECT pol.polname, pol.polrelid::regclass AS tbl,
           pg_get_expr(pol.polqual, pol.polrelid) AS using_rule,
           pg_get_expr(pol.polwithcheck, pol.polrelid) AS check_rule
    FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    WHERE c.relnamespace = 'public'::regnamespace
    ORDER BY c.relname, pol.polname
  LOOP
    CONTINUE WHEN concat_ws(' ', p.using_rule, p.check_rule) !~ bare;
    EXECUTE format('ALTER POLICY %I ON %s', p.polname, p.tbl)
      || coalesce(' USING (' || regexp_replace(p.using_rule, bare, '(SELECT \1)', 'g') || ')', '')
      || coalesce(' WITH CHECK (' || regexp_replace(p.check_rule, bare, '(SELECT \1)', 'g') || ')', '');
  END LOOP;
  PERFORM set_config('search_path', previous_path, true);
END $$;

DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT '5e58433625928742c240949341117083a32d61557c440452a328c64358cc1b8a', 1798000000004 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798000000004);
  END IF;
END $$;

COMMIT;

SELECT
  (SELECT count(*) FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid WHERE c.relnamespace = 'public'::regnamespace
     AND concat_ws(' ', pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) ~ '(?<!SELECT )(?<!SELECT public\.)\m(app_[a-z_]+\(\))') AS rules_still_checked_per_row,
  (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE created_at = 1798000000004) AS recorded;
