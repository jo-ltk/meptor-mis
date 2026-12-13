-- 0010: itemised quotations, company/enquiry change history, work progress notes, and database-level money checks.
--
-- Backward compatibility:
--  * Existing quotations keep their single description and amount_minor. They get subtotal_minor = amount_minor,
--    discount_minor = 0, tax_minor = 0 and no rows in bd_quotation_items ("legacy single-amount quotation").
--    No existing amount is recalculated or replaced.
--  * New quotations always have one or more items; amount_minor stays the grand total so every existing consumer
--    (work orders, invoices, reports) keeps working unchanged.
--  * The new tables are bd_* history tables: the PART-2 grant loop leaves them append-only for meptor_app
--    (no UPDATE/DELETE/TRUNCATE). Run docs/production/03-grants-after-migration.sql after this migration.
--  * The CHECK constraints fail loudly if any existing row violates them (production had 0 BD rows on 21 Nov 2026).

ALTER TABLE "bd_quotations" ADD COLUMN IF NOT EXISTS "subtotal_minor" bigint;
--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD COLUMN IF NOT EXISTS "discount_minor" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD COLUMN IF NOT EXISTS "tax_minor" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE "bd_quotations" SET "subtotal_minor" = "amount_minor" WHERE "subtotal_minor" IS NULL;
--> statement-breakpoint
ALTER TABLE "bd_quotations" ALTER COLUMN "subtotal_minor" SET NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bd_quotation_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "quotation_id" uuid NOT NULL REFERENCES "bd_quotations"("id") ON DELETE RESTRICT,
  "line_no" integer NOT NULL,
  "description" text NOT NULL,
  "quantity_milli" bigint NOT NULL,
  "unit_price_minor" bigint NOT NULL,
  "discount_minor" bigint DEFAULT 0 NOT NULL,
  "tax_rate_bp" integer DEFAULT 0 NOT NULL,
  "gross_minor" bigint NOT NULL,
  "tax_minor" bigint NOT NULL,
  "total_minor" bigint NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "bd_quote_item_line_uq" UNIQUE ("quotation_id", "line_no"),
  CONSTRAINT "bd_quote_item_line_ck" CHECK ("line_no" BETWEEN 1 AND 50),
  CONSTRAINT "bd_quote_item_desc_ck" CHECK (length(btrim("description")) > 0),
  CONSTRAINT "bd_quote_item_qty_ck" CHECK ("quantity_milli" > 0),
  CONSTRAINT "bd_quote_item_price_ck" CHECK ("unit_price_minor" >= 0),
  CONSTRAINT "bd_quote_item_discount_ck" CHECK ("discount_minor" >= 0 AND "discount_minor" <= "gross_minor"),
  CONSTRAINT "bd_quote_item_tax_rate_ck" CHECK ("tax_rate_bp" BETWEEN 0 AND 10000),
  CONSTRAINT "bd_quote_item_tax_ck" CHECK ("tax_minor" >= 0),
  CONSTRAINT "bd_quote_item_total_ck" CHECK ("total_minor" = "gross_minor" - "discount_minor" + "tax_minor")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_quote_items_quote_idx" ON "bd_quotation_items" ("quotation_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bd_company_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "bd_companies"("id") ON DELETE RESTRICT,
  "changes" jsonb NOT NULL,
  "actor_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_company_history_company_idx" ON "bd_company_history" ("company_id", "changed_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bd_enquiry_history" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "enquiry_id" uuid NOT NULL REFERENCES "bd_enquiries"("id") ON DELETE RESTRICT,
  "changes" jsonb NOT NULL,
  "actor_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_enquiry_history_enquiry_idx" ON "bd_enquiry_history" ("enquiry_id", "changed_at");
--> statement-breakpoint
ALTER TABLE "bd_work_history" ADD COLUMN IF NOT EXISTS "note" text;
--> statement-breakpoint
-- Money columns: positive integers in minor units. Reversal rows carry the positive reversed amount and a reversal link.
ALTER TABLE "bd_quotations" ADD CONSTRAINT "bd_quotations_amount_ck" CHECK ("amount_minor" > 0 AND "subtotal_minor" >= 0 AND "discount_minor" >= 0 AND "tax_minor" >= 0 AND "amount_minor" = "subtotal_minor" - "discount_minor" + "tax_minor");
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_amount_ck" CHECK ("agreed_amount_minor" > 0);
--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD CONSTRAINT "bd_invoices_amount_ck" CHECK ("amount_minor" > 0);
--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD CONSTRAINT "bd_invoices_due_ck" CHECK ("due_date" IS NULL OR "due_date" >= "invoice_date");
--> statement-breakpoint
ALTER TABLE "bd_payments" ADD CONSTRAINT "bd_payments_amount_ck" CHECK ("amount_minor" > 0);
--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ADD CONSTRAINT "bd_allocations_amount_ck" CHECK ("amount_minor" > 0);
--> statement-breakpoint
ALTER TABLE "bd_quotations" ADD CONSTRAINT "bd_quotations_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$');
--> statement-breakpoint
ALTER TABLE "bd_work_orders" ADD CONSTRAINT "bd_work_orders_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$');
--> statement-breakpoint
ALTER TABLE "bd_invoices" ADD CONSTRAINT "bd_invoices_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$');
--> statement-breakpoint
ALTER TABLE "bd_payments" ADD CONSTRAINT "bd_payments_currency_ck" CHECK ("currency" ~ '^[A-Z]{3}$');
--> statement-breakpoint
ALTER TABLE "bd_quotation_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bd_company_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "bd_enquiry_history" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotation_items_select" ON "bd_quotation_items";
--> statement-breakpoint
CREATE POLICY "bd_quotation_items_select" ON "bd_quotation_items" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_quote(quotation_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotation_items_insert" ON "bd_quotation_items";
--> statement-breakpoint
CREATE POLICY "bd_quotation_items_insert" ON "bd_quotation_items" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_company_history_select" ON "bd_company_history";
--> statement-breakpoint
CREATE POLICY "bd_company_history_select" ON "bd_company_history" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_company(company_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_company_history_insert" ON "bd_company_history";
--> statement-breakpoint
CREATE POLICY "bd_company_history_insert" ON "bd_company_history" FOR INSERT WITH CHECK (app_is_staff() AND actor_id = public.app_user_id());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_enquiry_history_select" ON "bd_enquiry_history";
--> statement-breakpoint
CREATE POLICY "bd_enquiry_history_select" ON "bd_enquiry_history" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_enquiry_history_insert" ON "bd_enquiry_history";
--> statement-breakpoint
CREATE POLICY "bd_enquiry_history_insert" ON "bd_enquiry_history" FOR INSERT WITH CHECK ((app_is_staff() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id))) AND actor_id = public.app_user_id());
