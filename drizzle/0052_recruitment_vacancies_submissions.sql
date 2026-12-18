-- Employer vacancies and per-employer CV sharing / interview tracking.
-- A vacancy is one requirement of an employer lead (title, positions, location, open/closed,
-- requirement details, dates). A candidate submission is one CV shared with one employer,
-- optionally for a specific vacancy, with its own interview stage and outcome
-- (pending / shortlisted / rejected / selected / joined / withdrawn) -- the history a lead's
-- single stage cannot hold. Additive only: no backfill; the employer lead's job_role and
-- positions_required summary fields stay exactly as they are.
-- Read: admin, manager, viewer (app_reads_all, the reports:view roles).
-- Write: admin and manager (app_is_staff, the imports:manage roles). Tenant isolation as on every other table.
CREATE TABLE IF NOT EXISTS "vacancies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "employer_lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "positions" integer DEFAULT 1 NOT NULL,
  "location" text,
  "status" text DEFAULT 'open' NOT NULL,
  "requirements" text,
  "opened_date" date NOT NULL,
  "closed_date" date,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "updated_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vacancies_status_chk" CHECK ("status" IN ('open', 'closed')),
  CONSTRAINT "vacancies_positions_chk" CHECK ("positions" >= 1 AND "positions" <= 10000),
  CONSTRAINT "vacancies_dates_chk" CHECK ("closed_date" IS NULL OR "closed_date" >= "opened_date"),
  CONSTRAINT "vacancies_title_len" CHECK (char_length("title") BETWEEN 1 AND 180),
  CONSTRAINT "vacancies_text_len" CHECK (char_length(coalesce("location", '')) <= 180 AND char_length(coalesce("requirements", '')) <= 4000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_org_status_idx" ON "vacancies" USING btree ("organisation_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_employer_idx" ON "vacancies" USING btree ("employer_lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vacancies_opened_idx" ON "vacancies" USING btree ("opened_date");
--> statement-breakpoint
ALTER TABLE "vacancies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "vacancies_tenant_isolation" ON "vacancies"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "vacancies_select" ON "vacancies" FOR SELECT USING (public.app_reads_all());
--> statement-breakpoint
CREATE POLICY "vacancies_insert" ON "vacancies" FOR INSERT WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "vacancies_update" ON "vacancies" FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "vacancies_delete" ON "vacancies" FOR DELETE USING (public.app_is_staff());
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "candidate_submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "candidate_lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "employer_lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "vacancy_id" uuid REFERENCES "vacancies"("id") ON DELETE SET NULL,
  "shared_date" date NOT NULL,
  "interview_stage" text DEFAULT 'cv_shared' NOT NULL,
  "interview_date" date,
  "outcome" text DEFAULT 'pending' NOT NULL,
  "notes" text,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "updated_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "candidate_submissions_stage_chk" CHECK ("interview_stage" IN ('cv_shared', 'screening', 'interview_scheduled', 'interviewed', 'final_round')),
  CONSTRAINT "candidate_submissions_outcome_chk" CHECK ("outcome" IN ('pending', 'shortlisted', 'rejected', 'selected', 'joined', 'withdrawn')),
  CONSTRAINT "candidate_submissions_distinct_leads_chk" CHECK ("candidate_lead_id" <> "employer_lead_id"),
  CONSTRAINT "candidate_submissions_dates_chk" CHECK ("interview_date" IS NULL OR "interview_date" >= "shared_date"),
  CONSTRAINT "candidate_submissions_notes_len" CHECK (char_length(coalesce("notes", '')) <= 2000)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidate_submissions_candidate_idx" ON "candidate_submissions" USING btree ("candidate_lead_id", "shared_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidate_submissions_employer_idx" ON "candidate_submissions" USING btree ("employer_lead_id", "shared_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidate_submissions_vacancy_idx" ON "candidate_submissions" USING btree ("vacancy_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "candidate_submissions_org_outcome_idx" ON "candidate_submissions" USING btree ("organisation_id", "outcome");
--> statement-breakpoint
ALTER TABLE "candidate_submissions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "candidate_submissions_tenant_isolation" ON "candidate_submissions"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "candidate_submissions_select" ON "candidate_submissions" FOR SELECT USING (public.app_reads_all());
--> statement-breakpoint
CREATE POLICY "candidate_submissions_insert" ON "candidate_submissions" FOR INSERT WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "candidate_submissions_update" ON "candidate_submissions" FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff());
--> statement-breakpoint
CREATE POLICY "candidate_submissions_delete" ON "candidate_submissions" FOR DELETE USING (public.app_is_staff());
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vacancies TO meptor_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_submissions TO meptor_app;
  END IF;
END $$;
