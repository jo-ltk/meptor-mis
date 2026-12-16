-- Renumbered from 0047 (never journalled, so never applied). Milestone 4 performance: indexes for the reporting query patterns used by loadEngine.
--
-- loadEngine filters leads on is_demo + archived_at IS NULL (+ optionally platform / lead_type),
-- income_entries on is_demo, and income_payments by income_entry_id IN (subquery).
-- None of those filter columns had a supporting index, so every reporting request scanned
-- the full table. Organisation id is added by RLS on every query; including it as the leading
-- column lets the planner use an index scan instead of a sequential scan.
--
-- Additive and idempotent (IF NOT EXISTS). On very large tables create CONCURRENTLY outside a
-- transaction first; IF NOT EXISTS then makes this migration a no-op for those indexes.

CREATE INDEX IF NOT EXISTS "leads_demo_archived_idx" ON "leads" USING btree ("organisation_id", "is_demo", "archived_at") WHERE "archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_platform_idx" ON "leads" USING btree ("organisation_id", "platform") WHERE "platform" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "income_entries_demo_idx" ON "income_entries" USING btree ("organisation_id", "is_demo");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "income_payments_entry_idx" ON "income_payments" USING btree ("income_entry_id");--> statement-breakpoint
