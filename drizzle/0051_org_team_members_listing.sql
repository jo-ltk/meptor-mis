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
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_list_organisation_members(uuid, text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_list_organisation_members(uuid, text) TO meptor_app;
  END IF;
END $$;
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_manage_organisation_member(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_manage_organisation_member(uuid, text, text) TO meptor_app;
  END IF;
END $$;
