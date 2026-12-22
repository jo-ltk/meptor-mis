-- =====================================================================================================
-- Meptor MIS - APPLY migration 0062 only (rename the organisation in Settings > General)
-- =====================================================================================================
-- WHY: without it the organisation NAME cannot be changed in the app. All other settings save without it.
-- HOW: take or confirm a backup, then paste this whole file into Supabase > SQL Editor > Run (as "postgres").
-- SAFE TO RE-RUN. No business data is read, changed or deleted. It records 0062 in
-- drizzle.__drizzle_migrations, so a later `pnpm db:migrate` does not apply it again. That migrator skips every
-- migration older than the newest recorded one: apply any pending earlier migration (up to 0061) first.
-- AFTER RUNNING: the final SELECT must show policy = 1, app_can_rename = true, app_can_change_status = false.
-- =====================================================================================================

BEGIN;

-- Let an organisation owner/admin rename their own organisation (Settings > General) through the runtime role.
--
-- Migration 0020 enabled RLS on organisations with only a member SELECT policy, so an UPDATE by meptor_app always matched
-- zero rows and the settings page answered "The organisation name could not be saved". Same shape as 0055 for
-- organisation_settings: the active organisation only, administrators only (owner counts as admin, 0047).
-- Status and every other column stay out of reach: the runtime role may write the name and updated_at only (platform
-- administration uses its own SECURITY DEFINER functions). No INSERT or DELETE policy is added.
DROP POLICY IF EXISTS "organisations_admin_update" ON "organisations";
CREATE POLICY "organisations_admin_update" ON "organisations"
  AS PERMISSIVE FOR UPDATE
  USING ("id" = public.app_current_org_id() AND public.app_is_admin())
  WITH CHECK ("id" = public.app_current_org_id() AND public.app_is_admin());
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    REVOKE UPDATE ON TABLE public.organisations FROM meptor_app;
    GRANT UPDATE (name, updated_at) ON TABLE public.organisations TO meptor_app;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT '0d6eb249d344683cae142456cf5152fdf6e6b16abc59a0d5c4cc03bf95887e05', 1798000000002 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = '0d6eb249d344683cae142456cf5152fdf6e6b16abc59a0d5c4cc03bf95887e05');
  END IF;
END $$;

COMMIT;

SELECT
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname = 'organisations_admin_update') AS policy,
  has_column_privilege('meptor_app', 'public.organisations', 'name', 'UPDATE') AS app_can_rename,
  has_column_privilege('meptor_app', 'public.organisations', 'status', 'UPDATE') AS app_can_change_status;
