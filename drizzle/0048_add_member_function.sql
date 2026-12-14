-- "Add user" and the setup "Add your team" step create the sign-in AND the membership in one step (no invitation to accept).
-- organisation_members has no insert policy for the runtime role, so this SECURITY DEFINER function does the insert after
-- checking the caller itself: the actor must be an owner or administrator of that organisation; only an owner may add an owner.
-- Additive. Reversible by dropping the function.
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
  IF p_role IS NULL OR p_role NOT IN ('owner','admin','manager','employee','viewer') THEN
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
REVOKE ALL ON FUNCTION public.app_add_organisation_member(text, uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_add_organisation_member(text, uuid, text, text) TO meptor_app;
  END IF;
END $$;
