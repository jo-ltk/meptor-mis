-- New role "recruiter": works on candidates, employers, vacancies and their follow-ups; reads no income, targets, imports, HR service
-- leads or Business Development records.
-- Every existing policy stays as it is. The recruiter gets policies of its own on the recruitment tables only; the restrictive
-- tenant-isolation policies still apply on top of them. The functions below are the current ones (0013, 0047, 0048, 0053) with
-- 'recruiter' added to their role lists. Additive.
ALTER TABLE "user" DROP CONSTRAINT IF EXISTS "user_role_check";
--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_role_check" CHECK ("role" IS NULL OR "role" IN ('admin', 'manager', 'employee', 'recruiter', 'viewer')) NOT VALID;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_user_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
  SELECT coalesce(
    (SELECT CASE m.role WHEN 'owner' THEN 'admin' ELSE m.role END
       FROM public.organisation_members m
      WHERE m.user_id = u.id
        AND m.organisation_id = public.app_current_org_id()
        AND m.role IN ('owner','admin','manager','employee','recruiter','viewer')
      LIMIT 1),
    u.role)
  FROM public."user" u
  WHERE u.id = public.app_user_id() AND coalesce(u.banned, false) = false
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_any_role() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager','employee','recruiter','viewer'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_is_recruiter() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() = 'recruiter', false) $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_is_recruiter() FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_is_recruiter() TO meptor_app;
  END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_add_organisation_member(
  p_actor_id text,
  p_organisation_id uuid,
  p_user_id text,
  p_role text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role text;
  v_id uuid;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('owner','admin','manager','employee','recruiter','viewer') THEN
    RAISE EXCEPTION 'Unknown role' USING ERRCODE = '22023';
  END IF;
  SELECT m.role INTO v_actor_role
    FROM public.organisation_members m
    JOIN public."user" u ON u.id = m.user_id AND coalesce(u.banned, false) = false
   WHERE m.organisation_id = p_organisation_id AND m.user_id = p_actor_id;
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner','admin') THEN
    RAISE EXCEPTION 'Only an organisation administrator can add people' USING ERRCODE = '42501';
  END IF;
  IF p_role = 'owner' AND v_actor_role <> 'owner' THEN
    RAISE EXCEPTION 'Only an owner can add an owner' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public."user" u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.organisation_members m WHERE m.organisation_id = p_organisation_id AND m.user_id = p_user_id) THEN
    RAISE EXCEPTION 'This user is already a member of the organisation' USING ERRCODE = '23505';
  END IF;
  INSERT INTO public.organisation_members (organisation_id, user_id, role, is_default)
  VALUES (p_organisation_id, p_user_id, p_role,
          NOT EXISTS (SELECT 1 FROM public.organisation_members x WHERE x.user_id = p_user_id))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
--> statement-breakpoint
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
  IF (p_action = 'change_role' AND (p_new_role IS NULL OR p_new_role NOT IN ('owner', 'admin', 'manager', 'employee', 'recruiter', 'viewer')))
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
--> statement-breakpoint
DROP POLICY IF EXISTS "stage_definitions_recruiter_select" ON "stage_definitions";
--> statement-breakpoint
CREATE POLICY "stage_definitions_recruiter_select" ON "stage_definitions" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "stage_aliases_recruiter_select" ON "stage_aliases";
--> statement-breakpoint
CREATE POLICY "stage_aliases_recruiter_select" ON "stage_aliases" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "lead_sources_recruiter_select" ON "lead_sources";
--> statement-breakpoint
CREATE POLICY "lead_sources_recruiter_select" ON "lead_sources" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "source_aliases_recruiter_select" ON "source_aliases";
--> statement-breakpoint
CREATE POLICY "source_aliases_recruiter_select" ON "source_aliases" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "lookup_values_recruiter_select" ON "lookup_values";
--> statement-breakpoint
CREATE POLICY "lookup_values_recruiter_select" ON "lookup_values" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "leads_recruiter_select" ON "leads";
--> statement-breakpoint
CREATE POLICY "leads_recruiter_select" ON "leads" FOR SELECT USING ((SELECT public.app_is_recruiter()) AND "lead_type" IN ('candidate', 'employer'));
--> statement-breakpoint
DROP POLICY IF EXISTS "leads_recruiter_insert" ON "leads";
--> statement-breakpoint
CREATE POLICY "leads_recruiter_insert" ON "leads" FOR INSERT WITH CHECK ((SELECT public.app_is_recruiter()) AND "lead_type" IN ('candidate', 'employer'));
--> statement-breakpoint
DROP POLICY IF EXISTS "leads_recruiter_update" ON "leads";
--> statement-breakpoint
CREATE POLICY "leads_recruiter_update" ON "leads" FOR UPDATE USING ((SELECT public.app_is_recruiter()) AND "lead_type" IN ('candidate', 'employer')) WITH CHECK ((SELECT public.app_is_recruiter()) AND "lead_type" IN ('candidate', 'employer'));
--> statement-breakpoint
DROP POLICY IF EXISTS "lead_snapshots_recruiter_select" ON "lead_snapshots";
--> statement-breakpoint
CREATE POLICY "lead_snapshots_recruiter_select" ON "lead_snapshots" FOR SELECT USING ((SELECT public.app_is_recruiter()) AND "stage_id" IN (SELECT d."id" FROM public."stage_definitions" d WHERE d."lead_type" IN ('candidate', 'employer')));
--> statement-breakpoint
DROP POLICY IF EXISTS "lead_stage_events_recruiter_select" ON "lead_stage_events";
--> statement-breakpoint
CREATE POLICY "lead_stage_events_recruiter_select" ON "lead_stage_events" FOR SELECT USING ((SELECT public.app_is_recruiter()) AND "stage_id" IN (SELECT d."id" FROM public."stage_definitions" d WHERE d."lead_type" IN ('candidate', 'employer')));
--> statement-breakpoint
DROP POLICY IF EXISTS "lead_stage_events_recruiter_insert" ON "lead_stage_events";
--> statement-breakpoint
CREATE POLICY "lead_stage_events_recruiter_insert" ON "lead_stage_events" FOR INSERT WITH CHECK ((SELECT public.app_is_recruiter()) AND "stage_id" IN (SELECT d."id" FROM public."stage_definitions" d WHERE d."lead_type" IN ('candidate', 'employer')));
--> statement-breakpoint
DROP POLICY IF EXISTS "lead_stage_events_recruiter_delete" ON "lead_stage_events";
--> statement-breakpoint
CREATE POLICY "lead_stage_events_recruiter_delete" ON "lead_stage_events" FOR DELETE USING ((SELECT public.app_is_recruiter()) AND "stage_id" IN (SELECT d."id" FROM public."stage_definitions" d WHERE d."lead_type" IN ('candidate', 'employer')));
--> statement-breakpoint
DROP POLICY IF EXISTS "vacancies_recruiter_select" ON "vacancies";
--> statement-breakpoint
CREATE POLICY "vacancies_recruiter_select" ON "vacancies" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "vacancies_recruiter_insert" ON "vacancies";
--> statement-breakpoint
CREATE POLICY "vacancies_recruiter_insert" ON "vacancies" FOR INSERT WITH CHECK ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "vacancies_recruiter_update" ON "vacancies";
--> statement-breakpoint
CREATE POLICY "vacancies_recruiter_update" ON "vacancies" FOR UPDATE USING ((SELECT public.app_is_recruiter())) WITH CHECK ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "candidate_submissions_recruiter_select" ON "candidate_submissions";
--> statement-breakpoint
CREATE POLICY "candidate_submissions_recruiter_select" ON "candidate_submissions" FOR SELECT USING ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "candidate_submissions_recruiter_insert" ON "candidate_submissions";
--> statement-breakpoint
CREATE POLICY "candidate_submissions_recruiter_insert" ON "candidate_submissions" FOR INSERT WITH CHECK ((SELECT public.app_is_recruiter()));
--> statement-breakpoint
DROP POLICY IF EXISTS "candidate_submissions_recruiter_update" ON "candidate_submissions";
--> statement-breakpoint
CREATE POLICY "candidate_submissions_recruiter_update" ON "candidate_submissions" FOR UPDATE USING ((SELECT public.app_is_recruiter())) WITH CHECK ((SELECT public.app_is_recruiter()));
