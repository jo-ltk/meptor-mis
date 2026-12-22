-- Let an organisation owner/admin rename their own organisation (Settings > General) through the runtime role.
--
-- Migration 0020 enabled RLS on organisations with only a member SELECT policy, so an UPDATE by meptor_app always matched
-- zero rows and the settings page answered "The organisation name could not be saved". Same shape as 0055 for
-- organisation_settings: the active organisation only, administrators only (owner counts as admin, 0047).
-- Status and every other column stay out of reach: the runtime role may write the name and updated_at only (platform
-- administration uses its own SECURITY DEFINER functions). No INSERT or DELETE policy is added.
DROP POLICY IF EXISTS "organisations_admin_update" ON "organisations";
--> statement-breakpoint
CREATE POLICY "organisations_admin_update" ON "organisations"
  AS PERMISSIVE FOR UPDATE
  USING ("id" = public.app_current_org_id() AND public.app_is_admin())
  WITH CHECK ("id" = public.app_current_org_id() AND public.app_is_admin());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    REVOKE UPDATE ON TABLE public.organisations FROM meptor_app;
    GRANT UPDATE (name, updated_at) ON TABLE public.organisations TO meptor_app;
  END IF;
END $$;
