-- Database-verifiable identity for every runtime RLS decision.
-- The application signs a short-lived HS256 JWT using DATABASE_IDENTITY_HMAC_KEY.
-- PostgreSQL independently checks the signature with pgcrypto. The verifier can read
-- the owner-only key table because it is SECURITY DEFINER; meptor_app cannot.

DO $$
BEGIN
  BEGIN
    EXECUTE 'CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public';
  EXCEPTION WHEN feature_not_supported OR undefined_file THEN
    -- PGlite is used only for local UI/build smoke tests and does not ship pgcrypto.
    -- Its database role is a superuser and therefore bypasses RLS. Real PostgreSQL must have pgcrypto.
    IF version() NOT ILIKE '%pglite%' THEN RAISE; END IF;
  END;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.identity_verification_keys (
  key_id text PRIMARY KEY,
  secret bytea NOT NULL CHECK (octet_length(secret) >= 32),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
REVOKE ALL ON TABLE public.identity_verification_keys FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN REVOKE ALL ON TABLE public.identity_verification_keys FROM meptor_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN REVOKE ALL ON TABLE public.identity_verification_keys FROM meptor_auth; END IF;
END $$;
--> statement-breakpoint
-- HMAC-SHA256 (RFC 2104) on PostgreSQL's built-in sha256() (core since PostgreSQL 11). The verifier must not depend on
-- pgcrypto: on Supabase pgcrypto lives in the "extensions" schema, which the migration/owner role cannot use
-- ("permission denied for schema extensions"), so a pgcrypto-based verifier could not be created there.
CREATE OR REPLACE FUNCTION public.app_hmac_sha256(msg bytea, key bytea) RETURNS bytea
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog
AS $fn$
DECLARE k bytea := key; ipad bytea; opad bytea; i int;
BEGIN
  IF octet_length(k) > 64 THEN k := sha256(k); END IF;
  k := k || decode(repeat('00', 64 - octet_length(k)), 'hex');
  ipad := k; opad := k;
  FOR i IN 0..63 LOOP
    ipad := set_byte(ipad, i, get_byte(k, i) # 54); -- 0x36
    opad := set_byte(opad, i, get_byte(k, i) # 92); -- 0x5c
  END LOOP;
  RETURN sha256(opad || sha256(ipad || msg));
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_hmac_sha256(bytea, bytea) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF version() NOT ILIKE '%pglite%' THEN
    EXECUTE $ddl$
      CREATE OR REPLACE FUNCTION public.app_verified_claims() RETURNS jsonb
      LANGUAGE plpgsql STABLE SECURITY DEFINER
      SET search_path = pg_catalog, public
      AS $fn$
      DECLARE token text; parts text[]; header jsonb; claims jsonb; key_bytes bytea; expected bytea; supplied bytea; issued bigint; expires bigint;
      BEGIN
        token := nullif(current_setting('app.identity_token', true), '');
        IF token IS NULL OR length(token) > 8192 THEN RETURN NULL; END IF;
        parts := string_to_array(token, '.');
        IF array_length(parts, 1) <> 3 OR parts[1] = '' OR parts[2] = '' OR parts[3] = '' THEN RETURN NULL; END IF;
        header := convert_from(decode(translate(parts[1], '-_', '+/') || repeat('=', (4 - length(parts[1]) % 4) % 4), 'base64'), 'UTF8')::jsonb;
        IF header->>'alg' <> 'HS256' OR header->>'typ' <> 'JWT' OR coalesce(header->>'kid', '') = '' THEN RETURN NULL; END IF;
        SELECT k.secret INTO key_bytes FROM public.identity_verification_keys k WHERE k.key_id = header->>'kid';
        IF key_bytes IS NULL THEN RETURN NULL; END IF;
        supplied := decode(translate(parts[3], '-_', '+/') || repeat('=', (4 - length(parts[3]) % 4) % 4), 'base64');
        expected := public.app_hmac_sha256(convert_to(parts[1] || '.' || parts[2], 'UTF8'), key_bytes);
        IF supplied <> expected THEN RETURN NULL; END IF;
        claims := convert_from(decode(translate(parts[2], '-_', '+/') || repeat('=', (4 - length(parts[2]) % 4) % 4), 'base64'), 'UTF8')::jsonb;
        IF claims->>'iss' <> 'meptor-mis' OR claims->>'aud' <> 'meptor-mis-db' OR coalesce(claims->>'sub', '') = '' THEN RETURN NULL; END IF;
        IF jsonb_typeof(claims->'iat') <> 'number' OR jsonb_typeof(claims->'exp') <> 'number' THEN RETURN NULL; END IF;
        issued := (claims->>'iat')::bigint; expires := (claims->>'exp')::bigint;
        IF issued > extract(epoch FROM statement_timestamp())::bigint + 30 OR expires <= extract(epoch FROM statement_timestamp())::bigint OR expires <= issued OR expires - issued > 300 THEN RETURN NULL; END IF;
        RETURN claims;
      EXCEPTION WHEN OTHERS THEN RETURN NULL;
      END;
      $fn$
    $ddl$;
  ELSE
    -- Fail closed; PGlite is a superuser-only local smoke-test backend and never security evidence.
    EXECUTE 'CREATE OR REPLACE FUNCTION public.app_verified_claims() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$ SELECT NULL::jsonb $fn$';
  END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_verified_claims() FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN GRANT EXECUTE ON FUNCTION public.app_verified_claims() TO meptor_app; END IF; END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_user_id() RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public
AS $$ SELECT public.app_verified_claims()->>'sub' $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_user_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$ SELECT u.role FROM public."user" u WHERE u.id = public.app_user_id() AND coalesce(u.banned, false) = false $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_is_staff() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_is_admin() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() = 'admin', false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_reads_all() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager','viewer'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_is_employee() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() = 'employee', false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_any_role() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager','employee','viewer'), false) $$;
--> statement-breakpoint
-- Recruitment records have no employee ownership mapping. Employees therefore get no access,
-- regardless of the free-text leads.assigned_to value or import metadata.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['settings','stage_definitions','stage_aliases','lead_sources','source_aliases','lookup_values','exchange_rates',
    'import_mappings','import_batches','import_rows','import_row_issues','leads','hr_service_leads','lead_snapshots','lead_stage_events',
    'income_entries','income_payments','targets'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_runtime_all', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_verified_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_verified_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_verified_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_verified_delete', t);
    IF t = 'settings' THEN
      -- Shared application settings are needed by authenticated BD employees; only Admin can change them.
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (public.app_any_role())', t || '_verified_select', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (public.app_is_admin())', t || '_verified_insert', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (public.app_is_admin()) WITH CHECK (public.app_is_admin())', t || '_verified_update', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (public.app_is_admin())', t || '_verified_delete', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (public.app_reads_all())', t || '_verified_select', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (public.app_is_staff())', t || '_verified_insert', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (public.app_is_staff()) WITH CHECK (public.app_is_staff())', t || '_verified_update', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (public.app_is_staff())', t || '_verified_delete', t);
    END IF;
  END LOOP;
END $$;
