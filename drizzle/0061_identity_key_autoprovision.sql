-- Auto-repair RLS identity key (TEST16 wipe truncated identity_verification_keys).
-- App calls this only when probe fails; secret comes from server env, never client.
CREATE OR REPLACE FUNCTION public.app_provision_identity_key(p_key_id text, p_secret_hex text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_key_id IS NULL OR btrim(p_key_id)='' OR length(p_key_id)>64 THEN RETURN false; END IF;
  IF p_secret_hex IS NULL OR p_secret_hex !~ '^[a-fA-F0-9]{64,}$' OR length(p_secret_hex)%2<>0 THEN RETURN false; END IF;
  INSERT INTO public.identity_verification_keys (key_id, secret)
  VALUES (btrim(p_key_id), decode(p_secret_hex,'hex'))
  ON CONFLICT (key_id) DO UPDATE SET secret=EXCLUDED.secret;
  RETURN true;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_provision_identity_key(text,text) FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_provision_identity_key(text,text) TO meptor_app;
  END IF;
END $$;
