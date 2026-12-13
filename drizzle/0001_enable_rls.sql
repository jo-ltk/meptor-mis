-- Supabase exposes the public schema through its Data API (anon / authenticated keys).
-- The MIS never uses that API: it connects as the table owner, which bypasses RLS.
-- Enabling RLS with NO policies therefore blocks Data API access while the app keeps working.
ALTER TABLE "user" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "session" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "verification" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stage_definitions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "stage_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "source_aliases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lookup_values" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "exchange_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "import_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "import_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "import_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "import_row_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hr_service_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead_snapshots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lead_stage_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "income_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "income_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "targets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
