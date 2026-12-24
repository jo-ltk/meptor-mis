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
