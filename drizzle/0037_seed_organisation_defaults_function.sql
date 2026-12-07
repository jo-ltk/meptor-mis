-- A new organisation needs default stages, sources and lists. The creator is its owner, but the runtime role cannot write
-- configuration tables unless the user's GLOBAL role allows it (RLS), so a globally "viewer" user who creates an organisation
-- could not seed it. This SECURITY DEFINER function does the seeding after checking that the caller owns or administers
-- the organisation, and only fills tables that are still empty for it (admin edits are never overwritten).
CREATE OR REPLACE FUNCTION public.app_seed_organisation_defaults(
  p_user_id text,
  p_organisation_id uuid,
  p_payload jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  st jsonb; a text; sid integer; lt text;
BEGIN
  IF p_user_id IS NULL OR btrim(p_user_id) = '' OR p_organisation_id IS NULL OR p_payload IS NULL THEN
    RAISE EXCEPTION 'A verified user, organisation and defaults are required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organisation_members m
      JOIN public.organisations o ON o.id = m.organisation_id AND o.status = 'active'
     WHERE m.organisation_id = p_organisation_id AND m.user_id = p_user_id AND m.role IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'Only an owner or administrator can load defaults' USING ERRCODE = '42501';
  END IF;

  FOR lt IN SELECT DISTINCT e->>'leadType' FROM jsonb_array_elements(coalesce(p_payload->'stages', '[]'::jsonb)) e LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.stage_definitions d WHERE d.organisation_id = p_organisation_id AND d.lead_type = lt);
    FOR st IN SELECT e FROM jsonb_array_elements(p_payload->'stages') e WHERE e->>'leadType' = lt LOOP
      INSERT INTO public.stage_definitions (organisation_id, lead_type, key, label, rank, category, report_label, date_field, sort_order)
      VALUES (p_organisation_id, lt, st->>'key', st->>'label', nullif(st->>'rank', '')::integer, st->>'category', st->>'reportLabel', st->>'dateField', (st->>'sortOrder')::integer)
      RETURNING id INTO sid;
      FOR a IN SELECT jsonb_array_elements_text(coalesce(st->'aliases', '[]'::jsonb)) LOOP
        INSERT INTO public.stage_aliases (organisation_id, lead_type, alias, stage_id) VALUES (p_organisation_id, lt, a, sid) ON CONFLICT DO NOTHING;
      END LOOP;
    END LOOP;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM public.lead_sources WHERE organisation_id = p_organisation_id) THEN
    FOR st IN SELECT e FROM jsonb_array_elements(coalesce(p_payload->'sources', '[]'::jsonb)) e LOOP
      INSERT INTO public.lead_sources (organisation_id, name, platform, sort_order)
      VALUES (p_organisation_id, st->>'name', st->>'platform', (st->>'sortOrder')::integer) RETURNING id INTO sid;
      FOR a IN SELECT jsonb_array_elements_text(coalesce(st->'aliases', '[]'::jsonb)) LOOP
        INSERT INTO public.source_aliases (organisation_id, alias, source_id) VALUES (p_organisation_id, a, sid) ON CONFLICT DO NOTHING;
      END LOOP;
    END LOOP;
  END IF;

  FOR lt IN SELECT DISTINCT e->>'list' FROM jsonb_array_elements(coalesce(p_payload->'lookups', '[]'::jsonb)) e LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.lookup_values v WHERE v.organisation_id = p_organisation_id AND v.list = lt);
    INSERT INTO public.lookup_values (organisation_id, list, value, sort_order)
    SELECT p_organisation_id, lt, e->>'value', (e->>'sortOrder')::integer FROM jsonb_array_elements(p_payload->'lookups') e WHERE e->>'list' = lt
    ON CONFLICT DO NOTHING;
  END LOOP;

  INSERT INTO public.bd_lead_sources (organisation_id, name, sort_order)
  SELECT p_organisation_id, e->>'name', (e->>'sortOrder')::integer FROM jsonb_array_elements(coalesce(p_payload->'bdSources', '[]'::jsonb)) e
  ON CONFLICT DO NOTHING;
  INSERT INTO public.bd_service_types (organisation_id, name, sort_order)
  SELECT p_organisation_id, e->>'name', (e->>'sortOrder')::integer FROM jsonb_array_elements(coalesce(p_payload->'bdServices', '[]'::jsonb)) e
  ON CONFLICT DO NOTHING;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_seed_organisation_defaults(text, uuid, jsonb) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_seed_organisation_defaults(text, uuid, jsonb) TO meptor_app;
  END IF;
END $$;
