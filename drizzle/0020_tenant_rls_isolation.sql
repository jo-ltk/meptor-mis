CREATE OR REPLACE FUNCTION public.app_current_org_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.app_verified_claims() IS NULL THEN NULL
    WHEN NULLIF(public.app_verified_claims()->>'org_id', '') IS NULL THEN '00000000-0000-4000-8000-000000000001'::uuid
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
REVOKE ALL ON FUNCTION public.app_current_org_id() FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_current_org_id() TO meptor_app;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "organisations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "organisations_member_select" ON "organisations" FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.organisation_members om WHERE om.organisation_id = "organisations"."id" AND om.user_id = (public.app_verified_claims()->>'sub'))
);
--> statement-breakpoint
ALTER TABLE "organisation_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "organisation_members_self_select" ON "organisation_members" FOR SELECT USING (
  "user_id" = (public.app_verified_claims()->>'sub')
);
--> statement-breakpoint
ALTER TABLE "organisation_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "organisation_settings_member_select" ON "organisation_settings" FOR SELECT USING (
  "organisation_id" = public.app_current_org_id()
);
--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "stage_definitions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stage_definitions_tenant_isolation" ON "stage_definitions" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "stage_aliases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stage_aliases_tenant_isolation" ON "stage_aliases" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "lead_sources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lead_sources_tenant_isolation" ON "lead_sources" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "source_aliases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "source_aliases_tenant_isolation" ON "source_aliases" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "lookup_values" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lookup_values_tenant_isolation" ON "lookup_values" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "exchange_rates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "exchange_rates_tenant_isolation" ON "exchange_rates" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "import_mappings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "import_mappings_tenant_isolation" ON "import_mappings" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "import_batches_tenant_isolation" ON "import_batches" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "import_rows" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "import_rows_tenant_isolation" ON "import_rows" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "import_row_issues" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "import_row_issues_tenant_isolation" ON "import_row_issues" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "leads_tenant_isolation" ON "leads" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "hr_service_leads_tenant_isolation" ON "hr_service_leads" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "lead_snapshots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lead_snapshots_tenant_isolation" ON "lead_snapshots" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "lead_stage_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lead_stage_events_tenant_isolation" ON "lead_stage_events" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "income_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "income_entries_tenant_isolation" ON "income_entries" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "income_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "income_payments_tenant_isolation" ON "income_payments" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "targets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "targets_tenant_isolation" ON "targets" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "consultant_budgets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "consultant_budgets_tenant_isolation" ON "consultant_budgets" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "audit_logs_tenant_isolation" ON "audit_logs" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_companies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_companies_tenant_isolation" ON "bd_companies" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_service_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_service_types_tenant_isolation" ON "bd_service_types" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_lead_sources_tenant_isolation" ON "bd_lead_sources" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_enquiries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_enquiries_tenant_isolation" ON "bd_enquiries" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_follow_ups_tenant_isolation" ON "bd_follow_ups" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_followup_tasks_tenant_isolation" ON "bd_followup_tasks" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_quotations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_quotations_tenant_isolation" ON "bd_quotations" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_quotation_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_quotation_items_tenant_isolation" ON "bd_quotation_items" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_company_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_company_history_tenant_isolation" ON "bd_company_history" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_enquiry_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_enquiry_history_tenant_isolation" ON "bd_enquiry_history" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_quotation_history_tenant_isolation" ON "bd_quotation_history" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_work_orders_tenant_isolation" ON "bd_work_orders" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_work_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_work_history_tenant_isolation" ON "bd_work_history" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_invoices_tenant_isolation" ON "bd_invoices" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_payments_tenant_isolation" ON "bd_payments" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "bd_payment_allocations_tenant_isolation" ON "bd_payment_allocations" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
