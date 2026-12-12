-- Read-only helper for the team page: how many active organisations a person belongs to. Deactivating a sign-in is platform-wide, so
-- an organisation administrator may only do it for someone who belongs to no other organisation, and row level security would hide
-- the other memberships from them. Returns a count only (no ids or names). Mirrors app_is_org_member (0039).
CREATE OR REPLACE FUNCTION public.app_member_organisation_count(p_user_id text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT count(*)::int
    FROM public.organisation_members m
    JOIN public.organisations o ON o.id = m.organisation_id AND o.status = 'active'
   WHERE m.user_id = p_user_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_member_organisation_count(text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_member_organisation_count(text) TO meptor_app;
  END IF;
END $$;
