INSERT INTO "organisations" ("id", "name", "slug", "status", "plan")
VALUES ('00000000-0000-4000-8000-000000000001', 'Meptor', 'meptor', 'active', 'enterprise')
ON CONFLICT ("slug") DO NOTHING;
--> statement-breakpoint
INSERT INTO "organisation_settings" ("organisation_id", "currency", "fiscal_year_start", "data_mode", "ai_enabled")
SELECT "id", 'INR', 4, 'live', true FROM "organisations" WHERE "slug" = 'meptor'
ON CONFLICT ("organisation_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "organisation_members" ("organisation_id", "user_id", "role", "is_default")
SELECT o."id", u."id", COALESCE(NULLIF(u."role", ''), 'viewer'), true
FROM "user" u
CROSS JOIN "organisations" o
WHERE o."slug" = 'meptor'
ON CONFLICT ("organisation_id", "user_id") DO NOTHING;
--> statement-breakpoint
UPDATE "session"
SET "active_organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "active_organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "stage_definitions"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "stage_definitions" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "stage_definitions" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "stage_aliases"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "stage_aliases" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "stage_aliases" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "lead_sources"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "lead_sources" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "lead_sources" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "source_aliases"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "source_aliases" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "source_aliases" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "lookup_values"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "lookup_values" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "lookup_values" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "exchange_rates"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "exchange_rates" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "exchange_rates" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "import_mappings"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "import_mappings" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "import_mappings" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "import_batches"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "import_batches" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "import_batches" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "import_rows"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "import_rows" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "import_rows" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "import_row_issues"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "import_row_issues" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "import_row_issues" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "leads"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "hr_service_leads"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "lead_snapshots"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "lead_snapshots" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "lead_snapshots" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "lead_stage_events"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "lead_stage_events" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "lead_stage_events" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "income_entries"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "income_entries" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "income_entries" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "income_payments"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "income_payments" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "income_payments" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "targets"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "targets" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "targets" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "consultant_budgets"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "consultant_budgets" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "consultant_budgets" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "audit_logs"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "bd_companies"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_companies" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_companies" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_service_types"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_service_types" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_service_types" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_lead_sources"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_enquiries"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_enquiries" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_enquiries" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_follow_ups"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_followup_tasks"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_quotations"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_quotations" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_quotations" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_quotation_items"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_quotation_items" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_quotation_items" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_company_history"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_company_history" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_company_history" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_enquiry_history"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_enquiry_history" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_enquiry_history" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_quotation_history"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_work_orders"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_work_history"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_work_history" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_work_history" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_invoices"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_invoices" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_invoices" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_payments"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_payments" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_payments" ALTER COLUMN "organisation_id" SET NOT NULL;
--> statement-breakpoint
UPDATE "bd_payment_allocations"
SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "slug" = 'meptor')
WHERE "organisation_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ALTER COLUMN "organisation_id" SET DEFAULT '00000000-0000-4000-8000-000000000001';
--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ALTER COLUMN "organisation_id" SET NOT NULL;
