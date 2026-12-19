-- =====================================================================================================
-- Meptor MIS - APPLY migrations 0052-0056 in one paste (production catch-up)
-- =====================================================================================================
-- WHY: the deployed code already reads the vacancies/candidate_submissions tables (0052) and calls
-- app_list_organisation_members / app_manage_organisation_member (0053). If production is still
-- behind those migrations, the Vacancies and Team pages fail. This file brings the database up to
-- 0056: vacancies + CV submissions, team member listing/management functions, hot-path indexes
-- (0054), and organisation_settings write policies for owner/admin (0055), plus the runtime grants.
--
-- HOW TO RUN (pick one):
--   1. Supabase dashboard -> SQL Editor -> paste this whole file -> Run. (Runs as "postgres".)
--   2. Or from a trusted shell:  psql "<migration/owner connection string>" -f APPLY-0052-0055.sql
-- Take/confirm a backup first, as with any production migration.
--
-- SAFE TO RE-RUN: every statement is idempotent (IF NOT EXISTS / CREATE OR REPLACE /
-- DROP POLICY IF EXISTS before CREATE POLICY / guarded grants). If some of 0052-0055 are already
-- applied, running this file changes nothing for those parts. It also records the four migrations
-- in drizzle.__drizzle_migrations (exact file hashes), so a later `pnpm db:migrate` will not try
-- to apply them again. Nothing is dropped except same-named RLS policies, which are recreated
-- identically straight away. No business data is read, changed or deleted.
--
-- AFTER RUNNING: the final SELECT must show vacancies/candidate_submissions present, both team
-- functions present, and journal_rows_0052_0056 = 5. Then refresh the Vacancies and Team pages.
-- If a statement errors, nothing is committed (single transaction) - send the error to the admin.
-- =====================================================================================================

BEGIN;

-- -------------------------------------------------------------------------------------
-- Migration 0052: drizzle/0052_recruitment_vacancies_submissions.sql
-- -------------------------------------------------------------------------------------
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

CREATE INDEX IF NOT EXISTS "vacancies_org_status_idx" ON "vacancies" USING btree ("organisation_id", "status");

CREATE INDEX IF NOT EXISTS "vacancies_employer_idx" ON "vacancies" USING btree ("employer_lead_id");

CREATE INDEX IF NOT EXISTS "vacancies_opened_idx" ON "vacancies" USING btree ("opened_date");

ALTER TABLE "vacancies" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vacancies_tenant_isolation" ON "vacancies";
CREATE POLICY "vacancies_tenant_isolation" ON "vacancies"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());

DROP POLICY IF EXISTS "vacancies_select" ON "vacancies";
CREATE POLICY "vacancies_select" ON "vacancies" FOR SELECT USING (public.app_reads_all());

DROP POLICY IF EXISTS "vacancies_insert" ON "vacancies";
CREATE POLICY "vacancies_insert" ON "vacancies" FOR INSERT WITH CHECK (public.app_is_staff());

DROP POLICY IF EXISTS "vacancies_update" ON "vacancies";
CREATE POLICY "vacancies_update" ON "vacancies" FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff());

DROP POLICY IF EXISTS "vacancies_delete" ON "vacancies";
CREATE POLICY "vacancies_delete" ON "vacancies" FOR DELETE USING (public.app_is_staff());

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

CREATE INDEX IF NOT EXISTS "candidate_submissions_candidate_idx" ON "candidate_submissions" USING btree ("candidate_lead_id", "shared_date");

CREATE INDEX IF NOT EXISTS "candidate_submissions_employer_idx" ON "candidate_submissions" USING btree ("employer_lead_id", "shared_date");

CREATE INDEX IF NOT EXISTS "candidate_submissions_vacancy_idx" ON "candidate_submissions" USING btree ("vacancy_id");

CREATE INDEX IF NOT EXISTS "candidate_submissions_org_outcome_idx" ON "candidate_submissions" USING btree ("organisation_id", "outcome");

ALTER TABLE "candidate_submissions" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "candidate_submissions_tenant_isolation" ON "candidate_submissions";
CREATE POLICY "candidate_submissions_tenant_isolation" ON "candidate_submissions"
  AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id())
  WITH CHECK ("organisation_id" = public.app_current_org_id());

DROP POLICY IF EXISTS "candidate_submissions_select" ON "candidate_submissions";
CREATE POLICY "candidate_submissions_select" ON "candidate_submissions" FOR SELECT USING (public.app_reads_all());

DROP POLICY IF EXISTS "candidate_submissions_insert" ON "candidate_submissions";
CREATE POLICY "candidate_submissions_insert" ON "candidate_submissions" FOR INSERT WITH CHECK (public.app_is_staff());

DROP POLICY IF EXISTS "candidate_submissions_update" ON "candidate_submissions";
CREATE POLICY "candidate_submissions_update" ON "candidate_submissions" FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff());

DROP POLICY IF EXISTS "candidate_submissions_delete" ON "candidate_submissions";
CREATE POLICY "candidate_submissions_delete" ON "candidate_submissions" FOR DELETE USING (public.app_is_staff());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vacancies TO meptor_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_submissions TO meptor_app;
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- Migration 0053: drizzle/0053_org_team_members_listing.sql
-- -------------------------------------------------------------------------------------
-- organisation_members intentionally exposes only the caller's own row through RLS.
-- Team administrators use this narrow function to list members of their verified active organisation.
CREATE OR REPLACE FUNCTION public.app_list_organisation_members(
  p_organisation_id uuid,
  p_excluded_email_pattern text
)
RETURNS TABLE (
  member_id uuid,
  user_id text,
  member_name text,
  member_email text,
  member_role text,
  is_banned boolean,
  joined_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id text := NULLIF(public.app_verified_claims()->>'sub', '');
BEGIN
  IF v_actor_id IS NULL OR p_organisation_id IS DISTINCT FROM public.app_current_org_id() THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.organisation_members actor
      JOIN public.organisations org ON org.id = actor.organisation_id AND org.status = 'active'
      JOIN public."user" actor_user ON actor_user.id = actor.user_id AND COALESCE(actor_user.banned, false) = false
     WHERE actor.organisation_id = p_organisation_id
       AND actor.user_id = v_actor_id
       AND actor.role IN ('owner', 'admin')
  ) THEN
    RETURN;
  END IF;

  RETURN QUERY
    SELECT m.id, m.user_id, u.name, u.email, m.role, COALESCE(u.banned, false), m.created_at
      FROM public.organisation_members m
      JOIN public."user" u ON u.id = m.user_id
     WHERE m.organisation_id = p_organisation_id
       AND (p_excluded_email_pattern IS NULL OR u.email NOT LIKE p_excluded_email_pattern)
     ORDER BY u.name;
END;
$$;

REVOKE ALL ON FUNCTION public.app_list_organisation_members(uuid, text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_list_organisation_members(uuid, text) TO meptor_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.app_manage_organisation_member(
  p_member_id uuid,
  p_action text,
  p_new_role text DEFAULT NULL
)
RETURNS TABLE (
  ok boolean,
  status_code integer,
  error text,
  member_id uuid,
  user_id text,
  member_role text,
  previous_role text,
  was_active boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor_id text := NULLIF(public.app_verified_claims()->>'sub', '');
  v_organisation_id uuid;
  v_actor_role text;
  v_user_id text;
  v_role text;
  v_banned boolean;
  v_owner_count integer;
  v_privileged_count integer;
  v_active_privileged_count integer;
  v_organisation_count integer;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('change_role', 'remove', 'deactivate', 'activate') THEN
    RETURN QUERY SELECT false, 400, 'Invalid team member operation.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;
  IF (p_action = 'change_role' AND (p_new_role IS NULL OR p_new_role NOT IN ('owner', 'admin', 'manager', 'employee', 'viewer')))
     OR (p_action <> 'change_role' AND p_new_role IS NOT NULL) THEN
    RETURN QUERY SELECT false, 400, 'Invalid organisation role.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;

  v_organisation_id := public.app_current_org_id();
  IF v_actor_id IS NULL OR v_organisation_id IS NULL THEN
    RETURN QUERY SELECT false, 403, 'An active organisation administrator is required.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;

  PERFORM o.id
    FROM public.organisations o
   WHERE o.id = v_organisation_id AND o.status = 'active'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 403, 'An active organisation administrator is required.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;

  SELECT m.role INTO v_actor_role
    FROM public.organisation_members m
    JOIN public."user" u ON u.id = m.user_id AND COALESCE(u.banned, false) = false
   WHERE m.organisation_id = v_organisation_id
     AND m.user_id = v_actor_id;
  IF NOT FOUND OR v_actor_role NOT IN ('owner', 'admin') THEN
    RETURN QUERY SELECT false, 403, 'An active organisation administrator is required.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;

  SELECT m.user_id, m.role, COALESCE(u.banned, false)
    INTO v_user_id, v_role, v_banned
    FROM public.organisation_members m
    JOIN public."user" u ON u.id = m.user_id
   WHERE m.id = p_member_id
     AND m.organisation_id = v_organisation_id
   FOR UPDATE OF m;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 400, 'Member not found.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;

  SELECT count(*) FILTER (WHERE m.role = 'owner')::integer,
         count(*) FILTER (WHERE m.role IN ('owner', 'admin'))::integer,
         count(*) FILTER (WHERE m.role IN ('owner', 'admin') AND COALESCE(u.banned, false) = false)::integer
    INTO v_owner_count, v_privileged_count, v_active_privileged_count
    FROM public.organisation_members m
    JOIN public."user" u ON u.id = m.user_id
   WHERE m.organisation_id = v_organisation_id;

  IF p_action = 'change_role' THEN
    IF v_actor_id = v_user_id THEN
      RETURN QUERY SELECT false, 403, 'You cannot change your own role. Ask another administrator.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_actor_role = 'admin' AND p_new_role = 'owner' THEN
      RETURN QUERY SELECT false, 403, 'You cannot assign a role higher than your own.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role = 'owner' AND v_actor_role <> 'owner' THEN
      RETURN QUERY SELECT false, 403, 'Only an organisation owner can modify another owner.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role = p_new_role THEN
      RETURN QUERY SELECT false, 400, 'This member already has that role.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role = 'owner' AND v_owner_count <= 1 THEN
      RETURN QUERY SELECT false, 400, 'Cannot demote the last organisation owner.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role IN ('owner', 'admin') AND p_new_role NOT IN ('owner', 'admin') AND v_privileged_count <= 1 THEN
      RETURN QUERY SELECT false, 400, 'Cannot remove the last administrator.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    END IF;

    UPDATE public.organisation_members
       SET role = p_new_role, updated_at = now()
     WHERE id = p_member_id AND organisation_id = v_organisation_id;
    RETURN QUERY SELECT true, 200, NULL::text, p_member_id, v_user_id, p_new_role, v_role, NOT v_banned;
    RETURN;
  END IF;

  IF p_action = 'remove' THEN
    IF v_actor_id = v_user_id THEN
      RETURN QUERY SELECT false, 403, 'You cannot remove yourself. Ask another administrator.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role = 'owner' AND v_actor_role <> 'owner' THEN
      RETURN QUERY SELECT false, 403, 'Only an organisation owner can remove another owner.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role = 'owner' AND v_owner_count <= 1 THEN
      RETURN QUERY SELECT false, 400, 'Cannot remove the last organisation owner.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role IN ('owner', 'admin') AND v_privileged_count <= 1 THEN
      RETURN QUERY SELECT false, 400, 'Cannot remove the last administrator.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    END IF;

    DELETE FROM public.organisation_members
     WHERE id = p_member_id AND organisation_id = v_organisation_id;
    RETURN QUERY SELECT true, 200, NULL::text, p_member_id, v_user_id, v_role, NULL::text, NOT v_banned;
    RETURN;
  END IF;

  IF p_action = 'deactivate' THEN
    IF v_actor_id = v_user_id THEN
      RETURN QUERY SELECT false, 403, 'You cannot deactivate your own account.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role = 'owner' AND v_actor_role <> 'owner' THEN
      RETURN QUERY SELECT false, 403, 'Only an organisation owner can deactivate another owner.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    END IF;

    SELECT count(*)::integer INTO v_organisation_count
      FROM public.organisation_members m
      JOIN public.organisations o ON o.id = m.organisation_id AND o.status = 'active'
     WHERE m.user_id = v_user_id;
    IF v_organisation_count > 1 THEN
      RETURN QUERY SELECT false, 409, 'This person also belongs to another organisation, so their sign-in cannot be switched off here. Remove them from this organisation instead.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    ELSIF v_role IN ('owner', 'admin') AND NOT v_banned AND v_active_privileged_count <= 1 THEN
      RETURN QUERY SELECT false, 400, 'At least one active administrator is required.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
      RETURN;
    END IF;
  ELSIF p_action = 'activate' AND v_role = 'owner' AND v_actor_role <> 'owner' THEN
    RETURN QUERY SELECT false, 403, 'Only an organisation owner can reactivate another owner.'::text, NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::boolean;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, 200, NULL::text, p_member_id, v_user_id, v_role, NULL::text, NOT v_banned;
END;
$$;

REVOKE ALL ON FUNCTION public.app_manage_organisation_member(uuid, text, text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_manage_organisation_member(uuid, text, text) TO meptor_app;
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- Migration 0054: drizzle/0054_hot_path_indexes.sql
-- -------------------------------------------------------------------------------------
-- Performance: composite indexes for the hottest staff list queries.
-- Candidate/employer/enquiry lists always filter organisation (RLS) + lead_type and sort/filter by enquiry_date;
-- duplicate checks search phone within the organisation. Additive and idempotent.
CREATE INDEX IF NOT EXISTS "leads_org_type_enquiry_idx" ON "leads" USING btree ("organisation_id", "lead_type", "enquiry_date");
CREATE INDEX IF NOT EXISTS "leads_org_phone_idx" ON "leads" USING btree ("organisation_id", "phone") WHERE "phone" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "leads_org_email_idx" ON "leads" USING btree ("organisation_id", "email") WHERE "email" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "leads_org_type_phone_digits_idx" ON "leads" USING btree ("organisation_id", "lead_type", (right(regexp_replace("phone", '[^0-9]', '', 'g'), 10))) WHERE "phone" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "leads_org_type_email_lower_idx" ON "leads" USING btree ("organisation_id", "lead_type", (lower(trim("email")))) WHERE "email" IS NOT NULL;

-- -------------------------------------------------------------------------------------
-- Migration 0055: drizzle/0055_organisation_settings_write_rls.sql
-- -------------------------------------------------------------------------------------
-- Let an organisation owner/admin actually save organisation_settings (including the AI
-- assistant switch, ai_enabled) through the runtime role.
--
-- Migration 0020 enabled RLS on organisation_settings with only a member SELECT policy, and
-- the table was created after 0008's runtime-role policies, so meptor_app had no INSERT or
-- UPDATE path at all: PATCH /api/organisations/current silently changed zero rows. The app
-- already requires org:settings:manage (owner/admin) before writing; these policies mirror
-- that at the database layer — same organisation as the verified context, and app_is_admin()
-- follows the role in the active organisation (owner counts as admin, migration 0047).
-- No DELETE policy: settings rows are never deleted by the app.
DROP POLICY IF EXISTS "organisation_settings_admin_insert" ON "organisation_settings";
CREATE POLICY "organisation_settings_admin_insert" ON "organisation_settings"
  AS PERMISSIVE FOR INSERT
  WITH CHECK ("organisation_id" = public.app_current_org_id() AND public.app_is_admin());

DROP POLICY IF EXISTS "organisation_settings_admin_update" ON "organisation_settings";
CREATE POLICY "organisation_settings_admin_update" ON "organisation_settings"
  AS PERMISSIVE FOR UPDATE
  USING ("organisation_id" = public.app_current_org_id() AND public.app_is_admin())
  WITH CHECK ("organisation_id" = public.app_current_org_id() AND public.app_is_admin());

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE public.organisation_settings TO meptor_app;
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- Runtime grants for the new objects (same rules as docs/production/03-grants-after-migration.sql,
-- narrowed to 0052-0055). Guarded so the file also runs where a role does not exist.
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vacancies TO meptor_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_submissions TO meptor_app;
    GRANT SELECT, INSERT, UPDATE ON TABLE public.organisation_settings TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_list_organisation_members(uuid, text) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_manage_organisation_member(uuid, text, text) TO meptor_app;
  END IF;
  REVOKE ALL ON FUNCTION public.app_list_organisation_members(uuid, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_manage_organisation_member(uuid, text, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN
    REVOKE ALL ON FUNCTION public.app_list_organisation_members(uuid, text) FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_manage_organisation_member(uuid, text, text) FROM meptor_auth;
  END IF;
  -- Supabase Data API roles must never reach these tables (the app does not use the Data API).
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.vacancies, public.candidate_submissions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.vacancies, public.candidate_submissions FROM authenticated;
  END IF;
END $$;


-- -------------------------------------------------------------------------------------
-- Migration 0056: drizzle/0056_bd_archive.sql (BD archive columns + guards + grants)
-- -------------------------------------------------------------------------------------
-- Soft delete (archive) for Business Development records: companies, enquiries, quotations, work orders,
-- invoices and payments. An archived record keeps its row, history and audit trail, but leaves lists,
-- totals, reports and exports (the application filters archived_at IS NULL once this migration is applied;
-- before it, BD queries select explicit column maps that omit these columns, so nothing breaks).
-- Archiving a company cascade-archives its chain in the application. Only a verified Admin may change
-- archive state through the runtime role (guard trigger, mirroring 0014 for leads).
-- Uses only core functions (no pgcrypto - see 0013). Idempotent: safe to re-run.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS archived_at timestamp with time zone', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS archived_by text', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS archive_reason text', t);
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (archived_by) REFERENCES public."user"(id) ON DELETE set null ON UPDATE no action', t, t || '_archived_by_user_id_fk');
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (archive_reason IS NULL OR char_length(archive_reason) <= 500)', t, t || '_archive_reason_len');
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I USING btree (archived_at) WHERE archived_at IS NOT NULL', t || '_archived_idx', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Defence in depth on top of the staff UPDATE policies: through the runtime role only a verified Admin may
-- change archive state, and only in their own name. The table owner (migrations, maintenance) and
-- superusers are not restricted.
CREATE OR REPLACE FUNCTION public.app_guard_bd_archive() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL OR NEW.archive_reason IS NOT NULL THEN
      RAISE EXCEPTION 'new Business Development records cannot be created archived' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.archived_at, NEW.archived_by, NEW.archive_reason) IS DISTINCT FROM (OLD.archived_at, OLD.archived_by, OLD.archive_reason) THEN
    IF NOT public.app_is_admin() THEN
      RAISE EXCEPTION 'only an administrator can archive or restore Business Development records' USING ERRCODE = '42501';
    END IF;
    IF NEW.archived_at IS NOT NULL AND NEW.archived_by IS DISTINCT FROM public.app_user_id() THEN
      RAISE EXCEPTION 'an archive must be attributed to the acting administrator' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_archive_guard', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.app_guard_bd_archive()', t || '_archive_guard', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Payments stay append-only: the only UPDATE ever allowed is the archive trio (admin-guarded above).
CREATE OR REPLACE FUNCTION public.app_guard_payment_archive_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.organisation_id, NEW.company_id, NEW.payment_date, NEW.amount_minor, NEW.currency, NEW.method,
      NEW.reference, NEW.notes, NEW.idempotency_key, NEW.reverses_payment_id, NEW.recorded_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organisation_id, OLD.company_id, OLD.payment_date, OLD.amount_minor, OLD.currency, OLD.method,
      OLD.reference, OLD.notes, OLD.idempotency_key, OLD.reverses_payment_id, OLD.recorded_by, OLD.created_at) THEN
    RAISE EXCEPTION 'payments are append-only; only archiving may change a payment row' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "bd_payments_archive_only_guard" ON "bd_payments";
--> statement-breakpoint
CREATE TRIGGER "bd_payments_archive_only_guard" BEFORE UPDATE ON "bd_payments"
  FOR EACH ROW EXECUTE FUNCTION public.app_guard_payment_archive_only();
--> statement-breakpoint
-- Invoices: identity/ownership/currency/status never change; the four correctable columns change only while
-- no payment is allocated (0015); the archive trio may change either way so a QA chain with payments can be
-- archived (admin-guarded above). Replaces the 0015 guard, which blocked every change once allocated.
CREATE OR REPLACE FUNCTION public.app_guard_invoice_correction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.organisation_id, NEW.company_id, NEW.work_order_id, NEW.currency, NEW.status, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.organisation_id, OLD.company_id, OLD.work_order_id, OLD.currency, OLD.status, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'only the invoice number, dates, amount and archive state can change' USING ERRCODE = '42501';
  END IF;
  IF (NEW.invoice_number, NEW.invoice_date, NEW.due_date, NEW.amount_minor)
       IS DISTINCT FROM (OLD.invoice_number, OLD.invoice_date, OLD.due_date, OLD.amount_minor)
     AND public.app_invoice_has_allocations(OLD.id) THEN
    RAISE EXCEPTION 'an invoice with allocated payments cannot be corrected' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The lock policies (0007/0015) refused real updates; the guard triggers above now enforce exactly what may
-- change, so staff UPDATE is allowed through RLS (archive changes additionally need Admin, per the guard).
DROP POLICY IF EXISTS "bd_invoices_lock" ON "bd_invoices";
--> statement-breakpoint
CREATE POLICY "bd_invoices_lock" ON "bd_invoices" FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payments_lock" ON "bd_payments";
--> statement-breakpoint
CREATE POLICY "bd_payments_lock" ON "bd_payments" FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
--> statement-breakpoint
-- Runtime role needs UPDATE on the archive columns of the two append-only tables (column grants; the rest
-- of bd_invoices/bd_payments stays locked down as in docs/production/03-grants-after-migration.sql).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT UPDATE (archived_at, archived_by, archive_reason) ON public.bd_invoices, public.bd_payments TO meptor_app;
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- Record 0052-0056 in the Drizzle journal (hash = sha256 of each migration file, created_at =
-- its journal timestamp) so `pnpm db:migrate` treats them as applied. Skipped if the journal
-- table does not exist; rows already present are left alone.
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT 'f37b31f67859bcaa4dd304765f4422e0d5b3b18b2cc80bcc66bcfb0e267d3566', 1796400000019 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = 'f37b31f67859bcaa4dd304765f4422e0d5b3b18b2cc80bcc66bcfb0e267d3566'); -- 0052
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT 'c40f4eee8132fa53856a14dc5bd24195b7c44ecf7077fda5819a96d166300b11', 1796400000020 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = 'c40f4eee8132fa53856a14dc5bd24195b7c44ecf7077fda5819a96d166300b11'); -- 0053
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT 'a3fdc4569882900c7f255f0de6eedadf19ecc116484dec499b13c650d57392f1', 1796400000021 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = 'a3fdc4569882900c7f255f0de6eedadf19ecc116484dec499b13c650d57392f1'); -- 0054
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT '995f09981ab134218d9d8403f972adb9ad712404e1632b4af8e5e086f1bcca68', 1796400000022 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = '995f09981ab134218d9d8403f972adb9ad712404e1632b4af8e5e086f1bcca68'); -- 0055
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT 'ef0cf6cd7fcc9af275d4138e29e6ca3c5be19abf9e06d2bb866b5da70f9e9d34', 1796400000023 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = 'ef0cf6cd7fcc9af275d4138e29e6ca3c5be19abf9e06d2bb866b5da70f9e9d34'); -- 0056
  END IF;
END $$;

COMMIT;

-- Verification (read-only): expect both tables + both functions present, journal count 5.
SELECT
  to_regclass('public.vacancies') IS NOT NULL AS vacancies_table,
  to_regclass('public.candidate_submissions') IS NOT NULL AS candidate_submissions_table,
  to_regprocedure('public.app_list_organisation_members(uuid, text)') IS NOT NULL AS list_members_function,
  to_regprocedure('public.app_manage_organisation_member(uuid, text, text)') IS NOT NULL AS manage_member_function,
  (SELECT count(*) FROM drizzle.__drizzle_migrations
    WHERE created_at IN (1796400000019, 1796400000020, 1796400000021, 1796400000022, 1796400000023)) AS journal_rows_0052_0056;
