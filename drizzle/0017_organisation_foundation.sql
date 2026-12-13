CREATE TABLE "organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"region" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_slug_unique" ON "organisations" USING btree ("slug");
--> statement-breakpoint
CREATE INDEX "organisations_status_idx" ON "organisations" USING btree ("status");
--> statement-breakpoint
CREATE TABLE "organisation_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL REFERENCES "public"."organisations"("id") ON DELETE cascade,
	"user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
	"role" text DEFAULT 'viewer' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_members_org_user_unique" ON "organisation_members" USING btree ("organisation_id","user_id");
--> statement-breakpoint
CREATE INDEX "organisation_members_user_idx" ON "organisation_members" USING btree ("user_id");
--> statement-breakpoint
CREATE TABLE "organisation_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL REFERENCES "public"."organisations"("id") ON DELETE cascade,
	"currency" text DEFAULT 'INR' NOT NULL,
	"fiscal_year_start" integer DEFAULT 4 NOT NULL,
	"data_mode" text DEFAULT 'live' NOT NULL,
	"ai_enabled" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_settings_org_unique" ON "organisation_settings" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "stage_definitions" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "stage_definitions_org_idx" ON "stage_definitions" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "stage_aliases" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "stage_aliases_org_idx" ON "stage_aliases" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "lead_sources" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "lead_sources_org_idx" ON "lead_sources" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "source_aliases" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "source_aliases_org_idx" ON "source_aliases" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "lookup_values" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "lookup_values_org_idx" ON "lookup_values" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "exchange_rates" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "exchange_rates_org_idx" ON "exchange_rates" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "import_mappings" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "import_mappings_org_idx" ON "import_mappings" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "import_batches_org_idx" ON "import_batches" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "import_rows" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "import_rows_org_idx" ON "import_rows" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "import_row_issues" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "import_row_issues_org_idx" ON "import_row_issues" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "leads_org_idx" ON "leads" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "hr_service_leads_org_idx" ON "hr_service_leads" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "lead_snapshots" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "lead_snapshots_org_idx" ON "lead_snapshots" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "lead_stage_events" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "lead_stage_events_org_idx" ON "lead_stage_events" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "income_entries" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "income_entries_org_idx" ON "income_entries" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "income_payments" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "income_payments_org_idx" ON "income_payments" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "targets" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "targets_org_idx" ON "targets" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "consultant_budgets" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "consultant_budgets_org_idx" ON "consultant_budgets" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX "audit_logs_org_idx" ON "audit_logs" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_companies" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_companies_org_idx" ON "bd_companies" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_service_types" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_service_types_org_idx" ON "bd_service_types" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_lead_sources_org_idx" ON "bd_lead_sources" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_enquiries" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_enquiries_org_idx" ON "bd_enquiries" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_follow_ups_org_idx" ON "bd_follow_ups" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_followup_tasks_org_idx" ON "bd_followup_tasks" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_quotations_org_idx" ON "bd_quotations" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_quotation_items" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_quotation_items_org_idx" ON "bd_quotation_items" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_company_history" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_company_history_org_idx" ON "bd_company_history" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_enquiry_history" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_enquiry_history_org_idx" ON "bd_enquiry_history" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_quotation_history_org_idx" ON "bd_quotation_history" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_work_orders_org_idx" ON "bd_work_orders" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_work_history" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_work_history_org_idx" ON "bd_work_history" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_invoices_org_idx" ON "bd_invoices" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_payments" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_payments_org_idx" ON "bd_payments" USING btree ("organisation_id");
--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ADD COLUMN "organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE cascade;
--> statement-breakpoint
CREATE INDEX "bd_payment_allocations_org_idx" ON "bd_payment_allocations" USING btree ("organisation_id");
