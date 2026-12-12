-- Per-user dashboard preferences (widget visibility, order, layout, density). One row per organisation and user; absent row means the
-- user follows the organisation default (settings key 'dashboard'). A person can only read and write their OWN row, and only inside the
-- active organisation: both policies must pass.
CREATE TABLE IF NOT EXISTS "dashboard_preferences" (
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "config" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dashboard_preferences_pkey" PRIMARY KEY ("organisation_id", "user_id")
);
--> statement-breakpoint
ALTER TABLE "dashboard_preferences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "dashboard_preferences_tenant_isolation" ON "dashboard_preferences"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "dashboard_preferences_own_row" ON "dashboard_preferences"
  AS PERMISSIVE FOR ALL
  USING ("user_id" = (public.app_verified_claims()->>'sub'))
  WITH CHECK ("user_id" = (public.app_verified_claims()->>'sub'));
