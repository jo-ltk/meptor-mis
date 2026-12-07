-- Supports keyset (cursor) pagination: each list is read in (sort key, id) order, newest first for dated lists.
CREATE INDEX IF NOT EXISTS "bd_companies_org_name_id_idx" ON "bd_companies" USING btree ("organisation_id","name","id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_enquiries_org_date_id_idx" ON "bd_enquiries" USING btree ("organisation_id","enquiry_date" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_quotations_org_date_id_idx" ON "bd_quotations" USING btree ("organisation_id","quote_date" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_work_orders_org_created_id_idx" ON "bd_work_orders" USING btree ("organisation_id","created_at" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_invoices_org_date_id_idx" ON "bd_invoices" USING btree ("organisation_id","invoice_date" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_payments_org_date_id_idx" ON "bd_payments" USING btree ("organisation_id","payment_date" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "import_batches_org_uploaded_id_idx" ON "import_batches" USING btree ("organisation_id","uploaded_at" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_logs_org_created_id_idx" ON "audit_logs" USING btree ("organisation_id","created_at" DESC,"id" DESC);
