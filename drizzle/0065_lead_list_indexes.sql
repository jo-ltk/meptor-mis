-- Candidates, Employers, HR services: the newest 50 are read straight from the index instead of sorting every lead.
CREATE INDEX IF NOT EXISTS "leads_org_newest_idx" ON "leads" USING btree ("organisation_id", "lead_type", "enquiry_date" DESC, "created_at" DESC, "id" DESC) WHERE "archived_at" IS NULL;--> statement-breakpoint
-- The follow-up count in the sidebar, which every page asks for.
CREATE INDEX IF NOT EXISTS "leads_org_follow_up_idx" ON "leads" USING btree ("organisation_id", "next_follow_up_date") WHERE "archived_at" IS NULL AND "next_follow_up_date" IS NOT NULL;
