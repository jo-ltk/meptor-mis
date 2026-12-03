-- Additive permissive RLS policy for organisation_invitations.
-- Keeps the existing RESTRICTIVE tenant isolation policy intact.
CREATE POLICY "organisation_invitations_member_access" ON "organisation_invitations"
  AS PERMISSIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
