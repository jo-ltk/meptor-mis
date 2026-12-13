-- Milestone 2 tenant isolation, part 2. Additive and data-preserving; run after a verified backup.
--
-- (1) Document numbers, payment idempotency keys and recruitment/income business keys were globally unique, so two organisations
--     could collide on (and learn about) each other's "INV-001" or "C-001". Each key becomes unique per organisation. Every existing
--     row already satisfied the old, stricter global key, so the new composite keys cannot fail on current data.
-- (2) `settings` was one global table (key primary key): an administrator of any organisation changed settings for all of them.
--     It gains organisation_id, is backfilled, and gets the same restrictive tenant policy as the other configuration tables.
--
-- Plain CREATE UNIQUE INDEX takes a short write lock per table; run in a maintenance window on large tables.

-- (1) Business Development documents ------------------------------------------------------------------------------------------
ALTER TABLE "bd_quotations" DROP CONSTRAINT IF EXISTS "bd_quotations_quote_number_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "bd_quotations_org_quote_number_uq" ON "bd_quotations" USING btree ("organisation_id","quote_number");--> statement-breakpoint
ALTER TABLE "bd_work_orders" DROP CONSTRAINT IF EXISTS "bd_work_orders_order_number_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "bd_work_orders_org_order_number_uq" ON "bd_work_orders" USING btree ("organisation_id","order_number");--> statement-breakpoint
ALTER TABLE "bd_invoices" DROP CONSTRAINT IF EXISTS "bd_invoices_invoice_number_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "bd_invoices_org_invoice_number_uq" ON "bd_invoices" USING btree ("organisation_id","invoice_number");--> statement-breakpoint
ALTER TABLE "bd_payments" DROP CONSTRAINT IF EXISTS "bd_payments_idempotency_key_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "bd_payments_org_idempotency_key_uq" ON "bd_payments" USING btree ("organisation_id","idempotency_key");--> statement-breakpoint

-- Recruitment and income keys (found by sweeping every remaining global unique index) ------------------------------------------
DROP INDEX IF EXISTS "leads_type_external_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "leads_type_external_uq" ON "leads" USING btree ("organisation_id","lead_type","external_id") WHERE "leads"."external_id" is not null;--> statement-breakpoint
DROP INDEX IF EXISTS "income_external_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "income_external_uq" ON "income_entries" USING btree ("organisation_id","external_id");--> statement-breakpoint
DROP INDEX IF EXISTS "fx_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "fx_uq" ON "exchange_rates" USING btree ("organisation_id","from_currency","to_currency","effective_from");--> statement-breakpoint
DROP INDEX IF EXISTS "mapping_type_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "mapping_type_name_uq" ON "import_mappings" USING btree ("organisation_id","data_type","name");--> statement-breakpoint
DROP INDEX IF EXISTS "target_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "target_uq" ON "targets" USING btree ("organisation_id","period_type","period_start","income_type","currency");--> statement-breakpoint
DROP INDEX IF EXISTS "consultant_budget_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "consultant_budget_uq" ON "consultant_budgets" USING btree ("organisation_id","consultant_id","period_start","currency");--> statement-breakpoint

-- (2) Organisation-scoped settings ----------------------------------------------------------------------------------------------
ALTER TABLE "settings" ADD COLUMN IF NOT EXISTS "organisation_id" uuid;--> statement-breakpoint
-- Existing (global) rows belong to the original organisation created by 0019.
UPDATE "settings" SET "organisation_id" = '00000000-0000-4000-8000-000000000001' WHERE "organisation_id" IS NULL;--> statement-breakpoint
-- Every other organisation that exists today was effectively using those same values: give each its own copy so nothing changes
-- for it, and from now on edits are independent. Organisations created later start from the application defaults.
INSERT INTO "settings" ("organisation_id", "key", "value", "updated_at", "updated_by")
SELECT o."id", s."key", s."value", s."updated_at", s."updated_by"
  FROM "organisations" o
  CROSS JOIN "settings" s
 WHERE s."organisation_id" = '00000000-0000-4000-8000-000000000001'
   AND o."id" <> '00000000-0000-4000-8000-000000000001';--> statement-breakpoint
ALTER TABLE "settings" ALTER COLUMN "organisation_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" DROP CONSTRAINT IF EXISTS "settings_pkey";--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_pkey" PRIMARY KEY ("organisation_id","key");--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- RESTRICTIVE: combines (AND) with the existing role policies, so an Admin can only read and write the active organisation's rows.
DROP POLICY IF EXISTS "settings_tenant_isolation" ON "settings";--> statement-breakpoint
CREATE POLICY "settings_tenant_isolation" ON "settings" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
