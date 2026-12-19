-- Let an organisation owner/admin actually save organisation_settings (including the AI
-- assistant switch, ai_enabled) through the runtime role.
--
-- Migration 0020 enabled RLS on organisation_settings with only a member SELECT policy, and
-- the table was created after 0008's runtime-role policies, so meptor_app had no INSERT or
-- UPDATE path at all: PATCH /api/organisations/current silently changed zero rows. The app
-- already requires org:settings:manage (owner/admin) before writing; these policies mirror
-- that at the database layer — same organisation as the verified context, and app_is_admin()
-- follows the role in the active organisation (owner counts as admin, migration 0047).
-- No DELETE policy: settings rows are never deleted by the app.
CREATE POLICY "organisation_settings_admin_insert" ON "organisation_settings"
  AS PERMISSIVE FOR INSERT
  WITH CHECK ("organisation_id" = public.app_current_org_id() AND public.app_is_admin());
--> statement-breakpoint
CREATE POLICY "organisation_settings_admin_update" ON "organisation_settings"
  AS PERMISSIVE FOR UPDATE
  USING ("organisation_id" = public.app_current_org_id() AND public.app_is_admin())
  WITH CHECK ("organisation_id" = public.app_current_org_id() AND public.app_is_admin());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public.organisation_settings TO meptor_app;
  END IF;
END $$;
