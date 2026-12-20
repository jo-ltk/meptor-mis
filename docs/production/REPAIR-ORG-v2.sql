-- Meptor MIS REPAIR v2 (TEST16) — paste in CORRECT Supabase project (ctaz...) SQL Editor.
-- ROOT CAUSE: the full data wipe truncated public.identity_verification_keys, so PostgreSQL
-- cannot verify the app's signed RLS identity tokens. Membership exists (members=1, stages=40)
-- but every RLS read/write is silently denied: "No organisation", members 0, empty stages,
-- permission errors, Organisation page crash. Fix = re-provision the SAME HMAC key the app uses.
--
-- STEP 1 (only you can do this): in Vercel > meptor-mis > Settings > Environment Variables,
-- copy the value of DATABASE_IDENTITY_HMAC_KEY and paste it between the quotes in Step 2 below,
-- replacing PASTE_HEX_KEY_FROM_VERCEL_HERE. If DATABASE_IDENTITY_KEY_ID is set in Vercel, use
-- that value instead of 'v1'. Do NOT send the key in chat/screenshots. Paste it only here.
--
-- STEP 0 diagnostic (read-only): duplicate admin users, sessions, memberships, identity keys.
SELECT u.id AS user_id, u.email, u.role, u.created_at,
       (SELECT count(*) FROM public.session s WHERE s.user_id = u.id) AS sessions,
       (SELECT string_agg(o.slug || ':' || m.role || CASE WHEN m.is_default THEN ':default' ELSE '' END, ', ')
          FROM public.organisation_members m JOIN public.organisations o ON o.id = m.organisation_id
         WHERE m.user_id = u.id) AS memberships
FROM public."user" u WHERE lower(u.email) = 'admin@meptor.com' ORDER BY u.created_at;
SELECT key_id, octet_length(secret) AS key_bytes FROM public.identity_verification_keys;
-- EXPECT before fix: identity keys = 0 rows (wiped). That is the bug.

-- STEP 2 re-provision identity key (replace placeholder first; script refuses placeholder/short key).
DO $$
DECLARE v_hex text := 'PASTE_HEX_KEY_FROM_VERCEL_HERE';
BEGIN
  IF v_hex !~ '^[0-9a-fA-F]{64,}$' OR length(v_hex) % 2 <> 0 THEN
    RAISE EXCEPTION 'Replace PASTE_HEX_KEY_FROM_VERCEL_HERE with DATABASE_IDENTITY_HMAC_KEY hex from Vercel (64+ hex chars)';
  END IF;
  INSERT INTO public.identity_verification_keys (key_id, secret)
  VALUES ('v1', decode(v_hex, 'hex'))
  ON CONFLICT (key_id) DO UPDATE SET secret = EXCLUDED.secret;
END $$;
REVOKE ALL ON TABLE public.identity_verification_keys FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_app') THEN REVOKE ALL ON TABLE public.identity_verification_keys FROM meptor_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_auth') THEN REVOKE ALL ON TABLE public.identity_verification_keys FROM meptor_auth; END IF;
END $$;

-- STEP 3 link EVERY admin@meptor.com user (duplicate accounts included) as owner of slug 'meptor',
-- make it their only default, point their sessions at it. Creates the org only if missing.
DO $$
DECLARE v_org uuid;
BEGIN
  SELECT id INTO v_org FROM public.organisations WHERE slug = 'meptor' ORDER BY created_at LIMIT 1;
  IF v_org IS NULL THEN
    INSERT INTO public.organisations (name, slug, status, plan) VALUES ('Meptor','meptor','active','free')
    RETURNING id INTO v_org;
  END IF;
  UPDATE public.organisations SET status='active', updated_at=now() WHERE id = v_org;
  INSERT INTO public.organisation_members (organisation_id, user_id, role, is_default)
  SELECT v_org, u.id, 'owner', true FROM public."user" u
   WHERE lower(u.email)='admin@meptor.com' AND coalesce(u.banned,false)=false
  ON CONFLICT (organisation_id, user_id) DO UPDATE SET role='owner', is_default=true, updated_at=now();
  UPDATE public.organisation_members m SET is_default=false, updated_at=now()
   WHERE m.organisation_id <> v_org AND m.is_default
     AND m.user_id IN (SELECT id FROM public."user" WHERE lower(email)='admin@meptor.com');
  UPDATE public.session s SET active_organisation_id = v_org, updated_at = now()
   WHERE s.user_id IN (SELECT id FROM public."user" WHERE lower(email)='admin@meptor.com');
  INSERT INTO public.organisation_settings (organisation_id, ai_enabled) VALUES (v_org, true)
  ON CONFLICT (organisation_id) DO UPDATE SET ai_enabled=true, updated_at=now();
END $$;

-- STEP 4 delete duplicate repair org(s) meptor-<random> ONLY if they hold no business data
-- (seed stages/sources/settings/members cascade away). If data exists, it is kept and reported.
DO $$
DECLARE r record; v_data bigint;
BEGIN
  FOR r IN SELECT id, slug FROM public.organisations WHERE slug LIKE 'meptor-%' LOOP
    SELECT (SELECT count(*) FROM public.leads WHERE organisation_id=r.id)
         + (SELECT count(*) FROM public.hr_service_leads WHERE organisation_id=r.id)
         + (SELECT count(*) FROM public.bd_companies WHERE organisation_id=r.id)
         + (SELECT count(*) FROM public.income_entries WHERE organisation_id=r.id)
         + (SELECT count(*) FROM public.vacancies WHERE organisation_id=r.id)
      INTO v_data;
    IF v_data = 0 THEN
      DELETE FROM public.organisations WHERE id = r.id;
      RAISE NOTICE 'Deleted empty duplicate org %', r.slug;
    ELSE
      RAISE NOTICE 'KEPT duplicate org % : % business rows', r.slug, v_data;
    END IF;
  END LOOP;
END $$;

-- STEP 5 verify: expect 1 org (meptor), members>=1, stages 40, sources 6, identity_keys 1.
SELECT o.name, o.slug, o.status, count(m.id) AS members,
  (SELECT count(*) FROM public.stage_definitions s WHERE s.organisation_id=o.id) AS stages,
  (SELECT count(*) FROM public.lead_sources s WHERE s.organisation_id=o.id) AS sources,
  (SELECT count(*) FROM public.identity_verification_keys) AS identity_keys
FROM public.organisations o LEFT JOIN public.organisation_members m ON m.organisation_id=o.id
GROUP BY o.id, o.name, o.slug, o.status;
-- Then: sign out + sign in again in the app. Health should show identity:"ok".
