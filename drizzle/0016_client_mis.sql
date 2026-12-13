-- Client MIS (recruitment): structured HR-service status fields, target-shortfall reasons, consultant assignment on
-- income and consultant budgets / feedback. Additive only: no existing column, row or policy is changed.
-- Uses only core functions (no pgcrypto - see 0013). New tables get runtime grants from the default privileges
-- (docs/production/03-grants-after-migration.sql).
ALTER TABLE "hr_service_leads" ADD COLUMN IF NOT EXISTS "consultation_status" text;
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ADD COLUMN IF NOT EXISTS "commercial_details" text;
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ADD COLUMN IF NOT EXISTS "proposal_agreement_status" text;
--> statement-breakpoint
ALTER TABLE "hr_service_leads" ADD COLUMN IF NOT EXISTS "follow_up_status" text;
--> statement-breakpoint
ALTER TABLE "targets" ADD COLUMN IF NOT EXISTS "shortfall_reason" text;
--> statement-breakpoint
ALTER TABLE "targets" ADD COLUMN IF NOT EXISTS "improvement_suggestion" text;
--> statement-breakpoint
ALTER TABLE "income_entries" ADD COLUMN IF NOT EXISTS "consultant_id" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "income_entries" ADD CONSTRAINT "income_entries_consultant_id_user_id_fk" FOREIGN KEY ("consultant_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "income_consultant_idx" ON "income_entries" USING btree ("consultant_id") WHERE "consultant_id" is not null;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "hr_service_leads" ADD CONSTRAINT "hr_service_leads_text_len" CHECK (char_length(coalesce("commercial_details", '')) <= 2000 AND char_length(coalesce("consultation_status", '')) <= 100 AND char_length(coalesce("proposal_agreement_status", '')) <= 100 AND char_length(coalesce("follow_up_status", '')) <= 100);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "targets" ADD CONSTRAINT "targets_reason_len" CHECK (char_length(coalesce("shortfall_reason", '')) <= 2000 AND char_length(coalesce("improvement_suggestion", '')) <= 2000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
-- One row per consultant, month and currency. The budget is entered by hand (null = not set); nothing is calculated.
CREATE TABLE IF NOT EXISTS "consultant_budgets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "consultant_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
  "period_start" date NOT NULL,
  "currency" text NOT NULL,
  "budget_amount" numeric(16, 2),
  "feedback" text,
  "improvement_suggestions" text,
  "is_demo" boolean DEFAULT false NOT NULL,
  "updated_by" text REFERENCES "public"."user"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "consultant_budgets_amount_chk" CHECK ("budget_amount" IS NULL OR "budget_amount" >= 0),
  CONSTRAINT "consultant_budgets_text_len" CHECK (char_length(coalesce("feedback", '')) <= 4000 AND char_length(coalesce("improvement_suggestions", '')) <= 4000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "consultant_budget_uq" ON "consultant_budgets" USING btree ("consultant_id", "period_start", "currency");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consultant_budget_period_idx" ON "consultant_budgets" USING btree ("period_start");
--> statement-breakpoint
ALTER TABLE "consultant_budgets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "consultant_budgets_verified_select" ON "consultant_budgets";
--> statement-breakpoint
DROP POLICY IF EXISTS "consultant_budgets_verified_insert" ON "consultant_budgets";
--> statement-breakpoint
DROP POLICY IF EXISTS "consultant_budgets_verified_update" ON "consultant_budgets";
--> statement-breakpoint
DROP POLICY IF EXISTS "consultant_budgets_verified_delete" ON "consultant_budgets";
--> statement-breakpoint
-- Same rules as targets (0013): staff and viewers read, only Admin / MIS Manager write; employees have no access.
CREATE POLICY "consultant_budgets_verified_select" ON "consultant_budgets" FOR SELECT USING (public.app_reads_all());
--> statement-breakpoint
CREATE POLICY "consultant_budgets_verified_insert" ON "consultant_budgets" FOR INSERT WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "consultant_budgets_verified_update" ON "consultant_budgets" FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "consultant_budgets_verified_delete" ON "consultant_budgets" FOR DELETE USING (public.app_is_staff());
