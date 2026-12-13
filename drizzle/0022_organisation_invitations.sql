-- Organisation member invitations with hashed expiring tokens.
CREATE TABLE IF NOT EXISTS "organisation_invitations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "role" text DEFAULT 'viewer' NOT NULL,
  "token_hash" text NOT NULL,
  "invited_by_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "status" text DEFAULT 'pending' NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "organisation_invitations_token_unique" ON "organisation_invitations" ("token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "organisation_invitations_org_email_idx" ON "organisation_invitations" ("organisation_id", "email");
--> statement-breakpoint
ALTER TABLE "organisation_invitations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "organisation_invitations_tenant_isolation" ON "organisation_invitations"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
