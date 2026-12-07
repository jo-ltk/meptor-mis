-- Milestone 3 performance: foreign keys that are filtered or joined on in hot paths had no supporting index.
--  * bd_work_orders.assignee_id: Employee scope ("my work orders") and the app_assigned_* row-level-security helpers filter on it.
--  * bd_quotations.enquiry_id, bd_work_orders.enquiry_id, bd_enquiries.lead_source_id: enquiry detail, funnel and source reports.
--  * leads.source_id, leads.created_batch_id, leads.updated_batch_id: source reports and "what did this import change" lookups.
--  * income_entries.related_lead_id: income per lead.
-- Additive and idempotent. Plain CREATE INDEX holds a short write lock; these tables are small. On a very large table, create
-- the same index with CREATE INDEX CONCURRENTLY outside a transaction first (IF NOT EXISTS then makes this a no-op).
CREATE INDEX IF NOT EXISTS "bd_work_orders_assignee_idx" ON "bd_work_orders" USING btree ("assignee_id") WHERE "assignee_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_work_orders_enquiry_idx" ON "bd_work_orders" USING btree ("enquiry_id") WHERE "enquiry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_quotations_enquiry_idx" ON "bd_quotations" USING btree ("enquiry_id") WHERE "enquiry_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_enquiries_lead_source_idx" ON "bd_enquiries" USING btree ("lead_source_id") WHERE "lead_source_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_source_idx" ON "leads" USING btree ("source_id") WHERE "source_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_created_batch_idx" ON "leads" USING btree ("created_batch_id") WHERE "created_batch_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_updated_batch_idx" ON "leads" USING btree ("updated_batch_id") WHERE "updated_batch_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "income_entries_related_lead_idx" ON "income_entries" USING btree ("related_lead_id") WHERE "related_lead_id" IS NOT NULL;
