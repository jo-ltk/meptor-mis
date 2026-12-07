-- Milestone 3 security fix (cross-tenant user directory).
-- "user_directory_select" (0007) let ANY signed-in role read EVERY row of the global "user" table, so an administrator of one
-- organisation could list the names, e-mail addresses and roles of the people in every other organisation. Scope the directory
-- to the caller themself plus members of the caller's verified active organisation.
-- organisation_members is itself RLS-protected (a member only sees their own row), so membership of ANOTHER user is answered by
-- a narrow SECURITY DEFINER helper that returns only a boolean. Additive and reversible (drop the policy, recreate the old one).
CREATE OR REPLACE FUNCTION public.app_is_org_member(p_user_id text, p_organisation_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT p_user_id IS NOT NULL AND p_organisation_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.organisation_members m
      JOIN public.organisations o ON o.id = m.organisation_id AND o.status = 'active'
     WHERE m.user_id = p_user_id AND m.organisation_id = p_organisation_id
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_is_org_member(text, uuid) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_is_org_member(text, uuid) TO meptor_app;
  END IF;
END $$;
--> statement-breakpoint
DROP POLICY IF EXISTS "user_directory_select" ON "user";
--> statement-breakpoint
CREATE POLICY "user_directory_select" ON "user" FOR SELECT USING (
  public.app_any_role()
  AND (
    "user"."id" = (public.app_verified_claims()->>'sub')
    OR public.app_is_org_member("user"."id", public.app_current_org_id())
  )
);
