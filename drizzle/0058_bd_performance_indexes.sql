-- BD performance indexes (companies / enquiries / quotations / weekly report / notification feed).
--
-- APPLY NOTE: run through the normal migration path (pnpm db:migrate / the production migration
-- step) AFTER 0056 (and 0057). Every statement is idempotent (IF NOT EXISTS / guarded DO block), so re-running
-- is a no-op. CREATE INDEX here takes a brief write lock per table inside the migration transaction;
-- BD tables are staff-sized, but if any has grown large, pre-create that index first with
-- CREATE INDEX CONCURRENTLY outside a transaction (same name) and this migration will skip it.
-- The pg_trgm section is best-effort: where the extension is unavailable (e.g. PGlite in tests) it
-- is skipped and the ILIKE searches simply keep their current plans; nothing else depends on it.
--
-- List pages filter organisation (RLS) + status/assignee and sort by date: composite indexes let the
-- planner satisfy filter + keyset order from one index instead of scanning the org slice.
CREATE INDEX IF NOT EXISTS "bd_enquiries_org_status_date_idx" ON "bd_enquiries" USING btree ("organisation_id", "status", "enquiry_date" DESC, "id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_enquiries_org_assignee_date_idx" ON "bd_enquiries" USING btree ("organisation_id", "assignee_id", "enquiry_date" DESC, "id" DESC) WHERE "assignee_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_enquiries_company_date_idx" ON "bd_enquiries" USING btree ("company_id", "enquiry_date" DESC, "id" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_quotations_org_status_date_idx" ON "bd_quotations" USING btree ("organisation_id", "status", "quote_date" DESC, "id" DESC);--> statement-breakpoint
-- Follow-up attempt numbering / no-response count per enquiry; weekly history event windows.
CREATE INDEX IF NOT EXISTS "bd_follow_ups_enquiry_attempt_idx" ON "bd_follow_ups" USING btree ("enquiry_id", "attempt_number");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_quotation_history_status_changed_idx" ON "bd_quotation_history" USING btree ("to_status", "changed_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_work_history_status_changed_idx" ON "bd_work_history" USING btree ("to_status", "changed_at");--> statement-breakpoint
-- Company duplicate checks match on lower(name), lower(email) and the normalised phone expression
-- exactly as written in companies.ts/shared.ts (phoneMatch); expression indexes make them lookups
-- instead of a regexp over every company row on each create/update.
CREATE INDEX IF NOT EXISTS "bd_companies_org_lower_name_idx" ON "bd_companies" USING btree ("organisation_id", (lower("name")));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_companies_org_lower_email_idx" ON "bd_companies" USING btree ("organisation_id", (lower(coalesce("email", ''))));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_companies_org_phone_norm_idx" ON "bd_companies" USING btree ("organisation_id", (regexp_replace(lower(coalesce("phone", '')), '[\s()-]+', '', 'g')));--> statement-breakpoint
-- Notification feed: overdue invoices by due date, recent payments by creation time, per organisation.
CREATE INDEX IF NOT EXISTS "bd_invoices_org_due_idx" ON "bd_invoices" USING btree ("organisation_id", "due_date") WHERE "due_date" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bd_payments_org_created_idx" ON "bd_payments" USING btree ("organisation_id", "created_at" DESC);--> statement-breakpoint
-- Trigram indexes for the %search% ILIKE filters on the companies/enquiries lists (a leading
-- wildcard cannot use a btree). Guarded: skipped where pg_trgm cannot be installed.
DO $$
DECLARE
  ext_schema text;
  idx record;
BEGIN
  SELECT n.nspname INTO ext_schema
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm';
  IF ext_schema IS NULL THEN
    BEGIN
      CREATE EXTENSION pg_trgm;
      SELECT n.nspname INTO ext_schema
      FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
      WHERE e.extname = 'pg_trgm';
    EXCEPTION WHEN OTHERS THEN
      ext_schema := NULL;
    END;
  END IF;
  IF ext_schema IS NULL THEN
    RAISE NOTICE 'pg_trgm unavailable: skipping BD trigram search indexes';
    RETURN;
  END IF;
  FOR idx IN
    SELECT * FROM (VALUES
      ('bd_companies_name_trgm_idx', 'bd_companies', 'name'),
      ('bd_companies_contact_trgm_idx', 'bd_companies', 'contact'),
      ('bd_enquiries_description_trgm_idx', 'bd_enquiries', 'description'),
      ('bd_enquiries_contact_trgm_idx', 'bd_enquiries', 'contact')
    ) AS v(index_name, table_name, column_name)
  LOOP
    BEGIN
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON public.%I USING gin (%I %I.gin_trgm_ops)',
        idx.index_name, idx.table_name, idx.column_name, ext_schema
      );
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'skipping trigram index %: %', idx.index_name, SQLERRM;
    END;
  END LOOP;
END $$;
