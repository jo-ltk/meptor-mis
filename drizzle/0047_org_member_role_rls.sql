-- The database role check follows the role held in the ACTIVE organisation, like the application (src/lib/session.ts) already does.
-- Until now app_user_role() returned the platform-wide user.role. A self-serve sign-up is created with platform role "viewer" and
-- owns its workspace through organisation_members.role = 'owner', so the app let them set up the workspace while RLS refused every
-- settings write (onboarding marker, company, branding, modules) on PostgreSQL. Local PGlite runs as superuser and hid this.
-- Now: membership role in app_current_org_id() (owner counts as admin); without such a membership, the platform role as before.
-- Banned users still get no role. Additive and reversible (recreate the 0013 definition).
CREATE OR REPLACE FUNCTION public.app_user_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    (SELECT CASE m.role WHEN 'owner' THEN 'admin' ELSE m.role END
       FROM public.organisation_members m
      WHERE m.user_id = u.id
        AND m.organisation_id = public.app_current_org_id()
        AND m.role IN ('owner','admin','manager','employee','viewer')
      LIMIT 1),
    u.role)
  FROM public."user" u
  WHERE u.id = public.app_user_id() AND coalesce(u.banned, false) = false
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_user_role() FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_user_role() TO meptor_app;
  END IF;
END $$;
