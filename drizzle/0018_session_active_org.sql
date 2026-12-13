ALTER TABLE "session" ADD COLUMN "active_organisation_id" uuid REFERENCES "public"."organisations"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX "session_active_org_idx" ON "session" USING btree ("active_organisation_id");
