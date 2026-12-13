-- Privileged onboarding boundaries.
--
-- Two operations legitimately cross the tenant RLS boundary:
--   * creating an organisation has no existing tenant to scope to yet;
--   * accepting an invitation happens before the invitee is a member.
--
-- Both are implemented as SECURITY DEFINER functions owned by the migration role. The application
-- supplies only the verified session user id; the organisation id is never taken from the caller for
-- invitation acceptance, and the invitee email is checked against the invitation inside the function.
-- The runtime role (meptor_app) can execute these functions but cannot read/write the tables directly
-- outside a verified organisation context.

CREATE OR REPLACE FUNCTION public.app_create_organisation(
  p_user_id text,
  p_name text,
  p_slug text
)
RETURNS TABLE(organisation_id uuid, slug text, name text, is_default boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_default boolean;
  v_org public.organisations%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' THEN
    RAISE EXCEPTION 'A verified user is required' USING ERRCODE = '22023';
  END IF;
  IF p_name IS NULL OR length(btrim(p_name)) < 2 OR length(btrim(p_name)) > 100 THEN
    RAISE EXCEPTION 'Organisation name must be between 2 and 100 characters' USING ERRCODE = '22023';
  END IF;
  IF p_slug IS NULL OR length(p_slug) < 2 OR p_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$' THEN
    RAISE EXCEPTION 'Organisation slug must be 2-60 lowercase letters, numbers, or hyphens' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public."user" u
    WHERE u.id = p_user_id AND coalesce(u.banned, false) = false
  ) THEN
    RAISE EXCEPTION 'A verified user is required' USING ERRCODE = '42501';
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.organisation_members om WHERE om.user_id = p_user_id
  ) INTO v_is_default;

  INSERT INTO public.organisations (name, slug, status, plan)
  VALUES (btrim(p_name), p_slug, 'active', 'free')
  RETURNING * INTO v_org;

  INSERT INTO public.organisation_members (organisation_id, user_id, role, is_default)
  VALUES (v_org.id, p_user_id, 'owner', v_is_default);

  INSERT INTO public.organisation_settings (organisation_id)
  VALUES (v_org.id);

  RETURN QUERY SELECT v_org.id, v_org.slug, v_org.name, v_is_default;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_create_organisation(text, text, text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_create_organisation(text, text, text) TO meptor_app;
  END IF;
END $$;
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.app_accept_invitation(
  p_user_id text,
  p_token_hash text
)
RETURNS TABLE(organisation_id uuid, role text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_email text;
  v_invitation public.organisation_invitations%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' OR p_token_hash IS NULL OR btrim(p_token_hash) = '' THEN
    RAISE EXCEPTION 'A verified user and invitation token are required' USING ERRCODE = '22023';
  END IF;

  SELECT u.email INTO v_email
  FROM public."user" u
  WHERE u.id = p_user_id AND coalesce(u.banned, false) = false;

  IF v_email IS NULL THEN
    RAISE EXCEPTION 'A verified user is required' USING ERRCODE = '42501';
  END IF;

  -- Atomic claim: only one concurrent request can flip a pending, unexpired invitation.
  UPDATE public.organisation_invitations i
     SET status = 'accepted', accepted_at = now()
   WHERE i.token_hash = p_token_hash
     AND i.status = 'pending'
     AND i.expires_at > now()
     AND lower(i.email) = lower(v_email)
  RETURNING * INTO v_invitation;

  IF v_invitation.id IS NULL THEN
    RETURN;
  END IF;

  -- The invitee may already be a member of the organisation (e.g. invited to an org they joined earlier).
  IF NOT EXISTS (
    SELECT 1
      FROM public.organisation_members m
     WHERE m.organisation_id = v_invitation.organisation_id
       AND m.user_id = p_user_id
  ) THEN
    INSERT INTO public.organisation_members (organisation_id, user_id, role, is_default)
    VALUES (v_invitation.organisation_id, p_user_id, v_invitation.role, false);
  END IF;

  RETURN QUERY SELECT v_invitation.organisation_id, v_invitation.role;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_accept_invitation(text, text) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_accept_invitation(text, text) TO meptor_app;
  END IF;
END $$;
