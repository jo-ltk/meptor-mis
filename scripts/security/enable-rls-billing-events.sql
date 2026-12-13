-- Phase 9 remediation (finding P9-DB-001/003/004): restore DB-level tenant isolation + least privilege on billing tables.
-- SAFE FORM: preserves A-04 webhook SECURITY DEFINER inserts (app_webhook_* run as owner meptor_migrator on a
-- connection with NO app.identity_token, so a restrictive org check on INSERT would block webhook billing events).
-- Apply as schema owner on a disposable database first, re-run tests/pg (A-04 webhook-security + billing) + scripts/security,
-- then apply as a reviewed migration. NOT applied to Phase-8 source automatically.
BEGIN;

-- ---- billing_events: org-scoped append-only audit ----
ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
-- app role: tenant-scoped read/insert, NOT update/delete
DROP POLICY IF EXISTS billing_events_app_tenant ON public.billing_events;
CREATE POLICY billing_events_app_tenant ON public.billing_events
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
-- core org-filter additionally applies to app; webhook SECURITY DEFINER path uses trusted org + owner policy
DROP POLICY IF EXISTS billing_events_owner_full ON public.billing_events;
CREATE POLICY billing_events_owner_full ON public.billing_events
  FOR ALL TO meptor_migrator USING (true) WITH CHECK (true);
REVOKE ALL ON TABLE public.billing_events FROM meptor_app;
GRANT SELECT, INSERT ON TABLE public.billing_events TO meptor_app;   -- no UPDATE/DELETE for app
REVOKE ALL ON TABLE public.billing_events FROM meptor_webhook;        -- webhook inserts via SECURITY DEFINER app_webhook_*

-- ---- billing_webhook_events: not org-scoped; only meptor_webhook SECURITY DEFINER ----
ALTER TABLE public.billing_webhook_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS billing_webhook_events_owner_full ON public.billing_webhook_events;
CREATE POLICY billing_webhook_events_owner_full ON public.billing_webhook_events
  FOR ALL TO meptor_migrator USING (true) WITH CHECK (true);
REVOKE ALL ON TABLE public.billing_webhook_events FROM meptor_app;
REVOKE ALL ON TABLE public.billing_webhook_events FROM meptor_auth;
REVOKE ALL ON TABLE public.billing_webhook_events FROM meptor_webhook;  -- app_webhook_* SECURITY DEFINER only

-- ---- subscription_plans: platform-global reference; app reads, owner/platform-admin mutates ----
REVOKE ALL ON TABLE public.subscription_plans FROM meptor_app;
GRANT SELECT ON TABLE public.subscription_plans TO meptor_app;

COMMIT;
