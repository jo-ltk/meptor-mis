CREATE OR REPLACE FUNCTION public.app_current_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.app_verified_claims() IS NULL THEN NULL
    WHEN NULLIF(public.app_verified_claims()->>'org_id', '') IS NULL THEN NULL
    WHEN EXISTS (
      SELECT 1
      FROM public.organisation_members om
      JOIN public.organisations o ON o.id = om.organisation_id
      WHERE om.user_id = (public.app_verified_claims()->>'sub')
        AND om.organisation_id = (public.app_verified_claims()->>'org_id')::uuid
        AND o.status = 'active'
    ) THEN (public.app_verified_claims()->>'org_id')::uuid
    ELSE NULL
  END
$$;
--> statement-breakpoint
ALTER TABLE "stage_definitions" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "stage_aliases" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "lead_sources" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "source_aliases" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "lookup_values" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "exchange_rates" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "import_mappings" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "import_batches" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "import_rows" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "import_row_issues" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "lead_snapshots" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "lead_stage_events" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "income_entries" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "income_payments" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "targets" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "consultant_budgets" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_companies" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_service_types" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_enquiries" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_quotations" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_quotation_items" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_company_history" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_enquiry_history" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_work_history" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_invoices" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_payments" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ALTER COLUMN "organisation_id" DROP DEFAULT;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_resolve_user_org(p_user_id text, p_org_id uuid DEFAULT NULL)
RETURNS TABLE(organisation_id uuid, slug text, name text, role text, is_default boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT o.id, o.slug, o.name, om.role, om.is_default
  FROM public.organisation_members om
  JOIN public.organisations o ON o.id = om.organisation_id
  WHERE om.user_id = p_user_id
    AND o.status = 'active'
    AND (p_org_id IS NULL OR om.organisation_id = p_org_id)
  ORDER BY om.is_default DESC, om.created_at ASC
  LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_resolve_user_org(text, uuid) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_resolve_user_org(text, uuid) TO meptor_app;
  END IF;
END $$;
