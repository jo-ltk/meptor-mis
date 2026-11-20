-- Keep direct Supabase Data API roles from reading Business Development data.
-- The MIS server uses DATABASE_URL and enforces end-user permissions in the application.
ALTER TABLE "bd_companies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_service_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_lead_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_enquiries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_follow_ups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_followup_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_quotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_quotation_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_work_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_work_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bd_payment_allocations" ENABLE ROW LEVEL SECURITY;