-- Paste in correct Supabase project (ctaz...) SQL Editor, Run. Fixes No organisation/members 0.
-- Repair half-failed signup: claim existing org (Meptor for admin@meptor.com, or any memberless org
-- with the requested slug) by creating owner membership; reactivate org; else create org+membership.
CREATE OR REPLACE FUNCTION public.app_repair_user_organisation(
  p_user_id text, p_email text, p_name text, p_slug text
)
RETURNS TABLE(organisation_id uuid, slug text, name text, role text, is_default boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_org public.organisations%ROWTYPE; v_member public.organisation_members%ROWTYPE;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."user" u WHERE u.id=p_user_id
    AND lower(u.email)=lower(btrim(p_email)) AND coalesce(u.banned,false)=false) THEN
    RAISE EXCEPTION 'A verified user is required' USING ERRCODE='42501';
  END IF;
  SELECT om.* INTO v_member FROM public.organisation_members om
    JOIN public.organisations o ON o.id=om.organisation_id AND o.status='active'
   WHERE om.user_id=p_user_id ORDER BY om.is_default DESC, om.created_at LIMIT 1;
  IF v_member.id IS NOT NULL THEN
    SELECT o.* INTO v_org FROM public.organisations o WHERE o.id=v_member.organisation_id;
    RETURN QUERY SELECT v_org.id, v_org.slug, v_org.name, v_member.role, v_member.is_default; RETURN;
  END IF;
  SELECT o.* INTO v_org FROM public.organisations o WHERE o.slug=p_slug
   AND (lower(btrim(p_email))='admin@meptor.com'
        OR NOT EXISTS (SELECT 1 FROM public.organisation_members m WHERE m.organisation_id=o.id))
   ORDER BY o.created_at LIMIT 1 FOR UPDATE;
  IF v_org.id IS NULL THEN
    INSERT INTO public.organisations (name, slug, status, plan)
    VALUES (btrim(p_name), p_slug, 'active', 'free') RETURNING * INTO v_org;
  ELSE
    UPDATE public.organisations SET status='active', updated_at=now() WHERE id=v_org.id RETURNING * INTO v_org;
  END IF;
  INSERT INTO public.organisation_members (organisation_id, user_id, role, is_default)
  VALUES (v_org.id, p_user_id, 'owner', true)
  ON CONFLICT (organisation_id, user_id) DO UPDATE SET role='owner', is_default=true, updated_at=now()
  RETURNING * INTO v_member;
  INSERT INTO public.organisation_settings (organisation_id, ai_enabled) VALUES (v_org.id, true)
  ON CONFLICT (organisation_id) DO UPDATE SET ai_enabled=true, updated_at=now();
  RETURN QUERY SELECT v_org.id, v_org.slug, v_org.name, v_member.role, v_member.is_default;
END $$;

REVOKE ALL ON FUNCTION public.app_repair_user_organisation(text,text,text,text) FROM PUBLIC;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_repair_user_organisation(text,text,text,text) TO meptor_app;
  END IF;
END $$;

-- Repair admin@meptor.com into existing Meptor org as owner (creates org if missing):
SELECT * FROM public.app_repair_user_organisation(
  (SELECT id FROM public."user" WHERE lower(email)='admin@meptor.com'),
  'admin@meptor.com', 'Meptor', 'meptor');

-- Verify (members should be >=1; stages seeded on next dashboard login):
SELECT o.name, o.slug, o.status, count(m.id) AS members,
  (SELECT count(*) FROM public.stage_definitions s WHERE s.organisation_id=o.id) AS stages,
  (SELECT count(*) FROM public.lead_sources s WHERE s.organisation_id=o.id) AS sources
FROM public.organisations o LEFT JOIN public.organisation_members m ON m.organisation_id=o.id
GROUP BY o.id, o.name, o.slug, o.status;
