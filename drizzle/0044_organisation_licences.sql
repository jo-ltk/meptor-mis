-- One-time-purchase licensing (docs/LICENSING.md). One licence per organisation, with an append-only event history.
-- Writes never go straight to the tables: the runtime role has SELECT only (tenant-scoped). Every change goes through
-- app_licence_write(), which verifies the signed identity in the database (platform administrator, or an owner/administrator of that
-- organisation limited to activation/deactivation) and writes the licence row and its event atomically.
CREATE TABLE IF NOT EXISTS "organisation_licences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "licence_ref" text NOT NULL,
  "token_hash" text,
  "source" text NOT NULL,
  "customer_name" text NOT NULL,
  "edition" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "features" jsonb,
  "max_users" integer,
  "issued_at" timestamp with time zone DEFAULT now() NOT NULL,
  "activated_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "revoked_reason" text,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "organisation_licences_status_chk" CHECK ("status" IN ('pending','active','suspended','expired','revoked','deactivated')),
  CONSTRAINT "organisation_licences_edition_chk" CHECK ("edition" IN ('starter','professional','enterprise')),
  CONSTRAINT "organisation_licences_source_chk" CHECK ("source" IN ('token','platform')),
  CONSTRAINT "organisation_licences_max_users_chk" CHECK ("max_users" IS NULL OR "max_users" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "organisation_licences_org_unique" ON "organisation_licences" ("organisation_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "organisation_licences_ref_unique" ON "organisation_licences" ("licence_ref");
--> statement-breakpoint
-- A signed token can be activated once, anywhere in this database (replay / reuse across organisations is refused).
CREATE UNIQUE INDEX IF NOT EXISTS "organisation_licences_token_hash_unique" ON "organisation_licences" ("token_hash") WHERE "token_hash" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "licence_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "licence_id" uuid NOT NULL REFERENCES "organisation_licences"("id") ON DELETE CASCADE,
  "action" text NOT NULL,
  "from_status" text,
  "to_status" text,
  "actor_user_id" text,
  "actor_kind" text NOT NULL,
  "detail" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "licence_events_licence_idx" ON "licence_events" ("licence_id", "created_at");
--> statement-breakpoint
ALTER TABLE "organisation_licences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "licence_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "organisation_licences_tenant_isolation" ON "organisation_licences" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id()) WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "organisation_licences_member_select" ON "organisation_licences" AS PERMISSIVE FOR SELECT
  USING ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "licence_events_tenant_isolation" ON "licence_events" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = public.app_current_org_id()) WITH CHECK ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE POLICY "licence_events_member_select" ON "licence_events" AS PERMISSIVE FOR SELECT
  USING ("organisation_id" = public.app_current_org_id());
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_licence_write(
  p_organisation_id uuid, p_actor_kind text, p_expected_status text, p_row jsonb, p_event text, p_detail jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_actor text;
  v_cur public.organisation_licences%ROWTYPE;
  v_new public.organisation_licences%ROWTYPE;
BEGIN
  v_actor := public.app_user_id();
  IF v_actor IS NULL OR btrim(v_actor) = '' THEN RAISE EXCEPTION 'A verified identity is required' USING ERRCODE = '42501'; END IF;
  IF p_organisation_id IS NULL THEN RAISE EXCEPTION 'organisation is required' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT 1 FROM public."user" u WHERE u.id = v_actor AND coalesce(u.banned, false)) THEN
    RAISE EXCEPTION 'Identity is not valid' USING ERRCODE = '42501';
  END IF;

  IF p_actor_kind = 'platform' THEN
    PERFORM public.app_platform_admin_assert();
  ELSIF p_actor_kind = 'organisation' THEN
    IF p_event NOT IN ('activated', 'deactivated') THEN RAISE EXCEPTION 'Not permitted for an organisation administrator' USING ERRCODE = '42501'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.organisation_members m JOIN public.organisations o ON o.id = m.organisation_id AND o.status = 'active'
                    WHERE m.user_id = v_actor AND m.organisation_id = p_organisation_id AND m.role IN ('owner', 'admin')) THEN
      RAISE EXCEPTION 'Only an administrator of this organisation can do this' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unknown actor' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_cur FROM public.organisation_licences WHERE organisation_id = p_organisation_id FOR UPDATE;
  IF FOUND AND p_expected_status IS DISTINCT FROM v_cur.status THEN RAISE EXCEPTION 'The licence changed; reload and try again' USING ERRCODE = '40001'; END IF;
  IF NOT FOUND AND p_expected_status IS NOT NULL THEN RAISE EXCEPTION 'The licence changed; reload and try again' USING ERRCODE = '40001'; END IF;

  IF NOT FOUND THEN
    INSERT INTO public.organisation_licences (organisation_id, licence_ref, token_hash, source, customer_name, edition, status, features, max_users, issued_at, activated_at, expires_at, revoked_at, revoked_reason, created_by)
    VALUES (p_organisation_id, p_row->>'licence_ref', p_row->>'token_hash', p_row->>'source', p_row->>'customer_name', p_row->>'edition', p_row->>'status',
            p_row->'features', NULLIF(p_row->>'max_users', '')::int, coalesce((p_row->>'issued_at')::timestamptz, now()), (p_row->>'activated_at')::timestamptz,
            (p_row->>'expires_at')::timestamptz, (p_row->>'revoked_at')::timestamptz, p_row->>'revoked_reason', v_actor)
    RETURNING * INTO v_new;
  ELSE
    UPDATE public.organisation_licences SET
      licence_ref = p_row->>'licence_ref', token_hash = p_row->>'token_hash', source = p_row->>'source', customer_name = p_row->>'customer_name',
      edition = p_row->>'edition', status = p_row->>'status', features = p_row->'features', max_users = NULLIF(p_row->>'max_users', '')::int,
      issued_at = coalesce((p_row->>'issued_at')::timestamptz, issued_at), activated_at = (p_row->>'activated_at')::timestamptz,
      expires_at = (p_row->>'expires_at')::timestamptz, revoked_at = (p_row->>'revoked_at')::timestamptz, revoked_reason = p_row->>'revoked_reason',
      updated_at = now()
    WHERE id = v_cur.id RETURNING * INTO v_new;
  END IF;

  INSERT INTO public.licence_events (organisation_id, licence_id, action, from_status, to_status, actor_user_id, actor_kind, detail)
  VALUES (p_organisation_id, v_new.id, p_event, CASE WHEN v_cur.id IS NULL THEN NULL ELSE v_cur.status END, v_new.status, v_actor, p_actor_kind, p_detail);

  RETURN to_jsonb(v_new);
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_list_licences()
RETURNS SETOF jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  PERFORM public.app_platform_admin_assert();
  RETURN QUERY SELECT to_jsonb(l) - 'token_hash' || jsonb_build_object('organisation_name', o.name, 'organisation_slug', o.slug)
    FROM public.organisation_licences l JOIN public.organisations o ON o.id = l.organisation_id ORDER BY l.created_at DESC;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_licence_write(uuid, text, text, jsonb, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_platform_list_licences() FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_licence_write(uuid, text, text, jsonb, text, jsonb) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_list_licences() TO meptor_app;
  END IF;
END $$;
