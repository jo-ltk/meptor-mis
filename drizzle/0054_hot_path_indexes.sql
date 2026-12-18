-- Performance: composite indexes for the hottest staff list queries.
-- Candidate/employer/enquiry lists always filter organisation (RLS) + lead_type and sort/filter by enquiry_date;
-- duplicate checks search phone within the organisation. Additive and idempotent.
CREATE INDEX IF NOT EXISTS "leads_org_type_enquiry_idx" ON "leads" USING btree ("organisation_id", "lead_type", "enquiry_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_org_phone_idx" ON "leads" USING btree ("organisation_id", "phone") WHERE "phone" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_org_email_idx" ON "leads" USING btree ("organisation_id", "email") WHERE "email" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_org_type_phone_digits_idx" ON "leads" USING btree ("organisation_id", "lead_type", (right(regexp_replace("phone", '[^0-9]', '', 'g'), 10))) WHERE "phone" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_org_type_email_lower_idx" ON "leads" USING btree ("organisation_id", "lead_type", (lower(trim("email")))) WHERE "email" IS NOT NULL;
