-- Additive permissive RLS policy for organisation_integrations.
--
-- Migration 0023 created only a RESTRICTIVE policy. In PostgreSQL a table with restrictive policies and
-- no permissive policy has no path that grants access, so the runtime role (meptor_app) could never read or
-- write an integration row even inside a verified organisation context. This adds the missing permissive
-- policy while keeping the restrictive tenant isolation policy intact: both must pass, so the effective rule
-- is exactly "organisation_id = app_current_org_id()".
CREATE POLICY "organisation_integrations_tenant_access" ON "organisation_integrations"
  AS PERMISSIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());