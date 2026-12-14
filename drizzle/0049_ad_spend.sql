-- Ad spend entered by hand per organisation, ad platform and month (no Google/Meta API needed). The Google Ads and Meta Ads pages use it
-- for cost per lead, cost per placement and return on spend. One row per organisation, platform, month and currency.
-- Read: admin, manager, viewer (app_reads_all). Write: admin and manager (app_is_staff). Tenant isolation as on every other table.
CREATE TABLE IF NOT EXISTS "ad_spend" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "platform" text NOT NULL,
  "period_start" date NOT NULL,
  "currency" text NOT NULL,
  "amount" numeric(16, 2) NOT NULL,
  "notes" text,
  "updated_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ad_spend_platform_chk" CHECK ("platform" IN ('google', 'meta')),
  CONSTRAINT "ad_spend_month_chk" CHECK (extract(day FROM "period_start") = 1),
  CONSTRAINT "ad_spend_amount_chk" CHECK ("amount" >= 0),
  CONSTRAINT "ad_spend_notes_len" CHECK (char_length(coalesce("notes", '')) <= 500)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ad_spend_uq" ON "ad_spend" USING btree ("organisation_id", "platform", "period_start", "currency");
--> statement-breakpoint
ALTER TABLE "ad_spend" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "ad_spend_tenant_isolation" ON "ad_spend"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "ad_spend_select" ON "ad_spend" FOR SELECT USING (public.app_reads_all());
--> statement-breakpoint
CREATE POLICY "ad_spend_insert" ON "ad_spend" FOR INSERT WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "ad_spend_update" ON "ad_spend" FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "ad_spend_delete" ON "ad_spend" FOR DELETE USING (public.app_is_staff());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ad_spend TO meptor_app;
  END IF;
END $$;
