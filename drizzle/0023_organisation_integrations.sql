-- Tenant-aware external integration credentials and configuration.
CREATE TABLE IF NOT EXISTS "organisation_integrations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "status" text DEFAULT 'configured' NOT NULL,
  "encrypted_secret" text,
  "secret_hint" text,
  "config_json" text,
  "updated_by_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "organisation_integrations_org_provider_unique" ON "organisation_integrations" ("organisation_id", "provider");
--> statement-breakpoint
ALTER TABLE "organisation_integrations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "organisation_integrations_tenant_isolation" ON "organisation_integrations"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
