-- Phase 9.1 remediation.
-- P9-DB-001 billing_events: restore DB-level tenant isolation + append-only audit (no RLS + broad app grants).
-- P9-DB-003 billing_webhook_events: restrict to webhook/owner SECURITY DEFINER path (role revokes in grant scripts).
-- P9-DB-004 subscription_plans: global catalogue; app-level requirePlatformAdmin; NOT revoked here (src/lib/billing/plans.ts uses meptor_app DML).
-- Safe form: does NOT FORCE RLS on owner; preserves A-04 meptor_webhook SECURITY DEFINER + meptor_app org-scoped inserts;
-- organisation resolved from verified context (app_current_org_id)/trusted refs, never caller-supplied org.
-- Role grant/revoke adjustments are applied by docs/production/03-grants-after-migration.sql + test PART2 (run AFTER migrations),
-- guarded with to_regclass / pg_roles so this migration applies on roles-less PGlite and real PostgreSQL. Re-run tests/pg incl A-04.

-- ---- billing_events: organisation-scoped append-only audit ----
ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS billing_events_app_tenant ON public.billing_events;
--> statement-breakpoint
DROP POLICY IF EXISTS billing_events_app_select ON public.billing_events;
--> statement-breakpoint
DROP POLICY IF EXISTS billing_events_app_insert ON public.billing_events;
--> statement-breakpoint
CREATE POLICY billing_events_app_select ON public.billing_events
  FOR SELECT USING (organisation_id = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY billing_events_app_insert ON public.billing_events
  FOR INSERT WITH CHECK (organisation_id = public.app_current_org_id());
