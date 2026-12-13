-- A-05: Platform administrator privileged database path.
-- Narrow SECURITY DEFINER functions. DB independently verifies identity via app_user_id()/app_verified_claims().
-- Platform-admin authority requires the verified user to exist in public.platform_admins (managed by DBA/owner only).
-- No function accepts caller-supplied admin boolean/email as authority.

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id text PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

--> statement-breakpoint
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_admin_assert()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text;
  v_banned boolean;
  v_exists boolean;
BEGIN
  v_uid := public.app_user_id();
  IF v_uid IS NULL OR btrim(v_uid) = '' THEN
    RAISE EXCEPTION 'Platform administrator identity is required';
  END IF;
  SELECT u.banned INTO v_banned FROM public."user" u WHERE u.id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform administrator identity is invalid'; END IF;
  IF v_banned IS TRUE THEN RAISE EXCEPTION 'Platform administrator identity is invalid'; END IF;
  SELECT EXISTS(SELECT 1 FROM public.platform_admins pa WHERE pa.user_id = v_uid) INTO v_exists;
  IF NOT v_exists THEN RAISE EXCEPTION 'Platform administrator access is required'; END IF;
  RETURN v_uid;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_list_organisations()
RETURNS TABLE(id uuid, name text, slug text, status text, plan text, member_count integer, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.app_platform_admin_assert();
  RETURN QUERY
  SELECT o.id, o.name, o.slug, o.status, o.plan, count(m.id)::int AS member_count, o.created_at
  FROM public.organisations o
  LEFT JOIN public.organisation_members m ON m.organisation_id = o.id
  GROUP BY o.id
  ORDER BY o.created_at DESC;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_set_organisation_status(p_organisation_id uuid, p_status text)
RETURNS TABLE(id uuid, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin text;
  v_old_status text;
  v_id uuid;
  v_status text;
BEGIN
  v_admin := public.app_platform_admin_assert();
  IF p_organisation_id IS NULL THEN RAISE EXCEPTION 'organisation_id is required'; END IF;
  IF p_status NOT IN ('active', 'suspended') THEN RAISE EXCEPTION 'invalid organisation status'; END IF;
  SELECT o.status INTO v_old_status FROM public.organisations o WHERE o.id = p_organisation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organisation not found.'; END IF;

  UPDATE public.organisations
  SET status = p_status, updated_at = now()
  WHERE public.organisations.id = p_organisation_id
  RETURNING public.organisations.id, public.organisations.status INTO v_id, v_status;

  INSERT INTO public.audit_logs (organisation_id, user_id, action, entity, entity_id, details)
  VALUES (v_id, v_admin, 'platform.organisation_status_changed', 'organisation', v_id::text,
    jsonb_build_object('status', p_status, 'previous_status', v_old_status, 'actor_user_id', v_admin));

  RETURN QUERY SELECT v_id, v_status;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_billing_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.app_platform_admin_assert();
  SELECT jsonb_build_object(
    'total_orgs', (SELECT count(*)::int FROM public.organisations),
    'status_counts', COALESCE((SELECT jsonb_object_agg(status, cnt) FROM (SELECT status, count(*)::int as cnt FROM public.organisation_subscriptions GROUP BY status) s), '{}'::jsonb),
    'paid_active', (SELECT count(*)::int FROM public.organisation_subscriptions os JOIN public.subscription_plans sp ON os.plan_id = sp.id WHERE os.status = 'active' AND sp.code <> 'free'),
    'free_count', (SELECT count(*)::int FROM public.organisation_subscriptions os JOIN public.subscription_plans sp ON os.plan_id = sp.id WHERE sp.code = 'free'),
    'trial_count', (SELECT count(*)::int FROM public.organisation_subscriptions WHERE status = 'trialing'),
    'past_due_count', (SELECT count(*)::int FROM public.organisation_subscriptions WHERE status = 'past_due'),
    'cancelled_count', (SELECT count(*)::int FROM public.organisation_subscriptions WHERE status = 'cancelled'),
    'mrr_paise', COALESCE((SELECT sum(sp.price_minor)::bigint FROM public.organisation_subscriptions os JOIN public.subscription_plans sp ON os.plan_id = sp.id WHERE os.status = 'active' AND sp.interval = 'monthly'), 0),
    'arr_paise_yearly', COALESCE((SELECT sum(sp.price_minor)::bigint FROM public.organisation_subscriptions os JOIN public.subscription_plans sp ON os.plan_id = sp.id WHERE os.status = 'active' AND sp.interval = 'yearly'), 0),
    'recent_payments', COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM (SELECT bp.id, bp.organisation_id, o.name as organisation_name, bp.amount_minor, bp.currency, bp.status, bp.provider, bp.created_at FROM public.billing_payments bp LEFT JOIN public.organisations o ON bp.organisation_id = o.id ORDER BY bp.created_at DESC LIMIT 10) p), '[]'::jsonb),
    'failed_payments', COALESCE((SELECT jsonb_agg(row_to_json(p)) FROM (SELECT bp.id, bp.organisation_id, o.name as organisation_name, bp.amount_minor, bp.currency, bp.failure_reason, bp.created_at FROM public.billing_payments bp LEFT JOIN public.organisations o ON bp.organisation_id = o.id WHERE bp.status = 'failed' ORDER BY bp.created_at DESC LIMIT 10) p), '[]'::jsonb),
    'recent_events', COALESCE((SELECT jsonb_agg(row_to_json(e)) FROM (SELECT be.id, be.event_type, be.entity_type, be.entity_id, be.organisation_id, o.name as organisation_name, be.created_at FROM public.billing_events be LEFT JOIN public.organisations o ON be.organisation_id = o.id ORDER BY be.created_at DESC LIMIT 10) e), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_list_subscriptions(p_status text DEFAULT NULL, p_plan text DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS TABLE(id uuid, organisation_id uuid, organisation_name text, organisation_slug text, plan_code text, plan_name text, status text, provider text, provider_subscription_id text, current_period_start timestamptz, current_period_end timestamptz, cancelled_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.app_platform_admin_assert();
  RETURN QUERY
  SELECT os.id, os.organisation_id, o.name, o.slug, sp.code, sp.name, os.status, os.provider, os.provider_subscription_id, os.current_period_start, os.current_period_end, os.cancelled_at, os.created_at
  FROM public.organisation_subscriptions os
  INNER JOIN public.organisations o ON os.organisation_id = o.id
  INNER JOIN public.subscription_plans sp ON os.plan_id = sp.id
  WHERE (p_status IS NULL OR os.status = p_status)
    AND (p_plan IS NULL OR sp.code = p_plan)
    AND (p_search IS NULL OR o.name ILIKE '%' || p_search || '%' OR o.slug ILIKE '%' || p_search || '%')
  ORDER BY os.created_at DESC;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_list_invoices(p_status text DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS TABLE(id uuid, organisation_id uuid, organisation_name text, subscription_id uuid, plan_name text, plan_code text, provider_invoice_id text, invoice_number text, status text, subtotal_minor integer, tax_minor integer, total_minor integer, currency text, period_start timestamptz, period_end timestamptz, due_date timestamptz, paid_at timestamptz, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.app_platform_admin_assert();
  RETURN QUERY
  SELECT bi.id, bi.organisation_id, o.name, bi.subscription_id, sp.name, sp.code, bi.provider_invoice_id, bi.invoice_number, bi.status, bi.subtotal_minor, bi.tax_minor, bi.total_minor, bi.currency, bi.period_start, bi.period_end, bi.due_date, bi.paid_at, bi.created_at
  FROM public.billing_invoices bi
  INNER JOIN public.organisations o ON bi.organisation_id = o.id
  LEFT JOIN public.organisation_subscriptions os ON bi.subscription_id = os.id
  LEFT JOIN public.subscription_plans sp ON os.plan_id = sp.id
  WHERE (p_status IS NULL OR bi.status = p_status)
    AND (p_search IS NULL OR o.name ILIKE '%' || p_search || '%' OR bi.invoice_number ILIKE '%' || p_search || '%')
  ORDER BY bi.created_at DESC;
END;
$$;

-- Bootstrap: server-side requirePlatformAdmin() is the primary gate; this function records the verified DB-admin identity.
-- It never trusts caller-supplied email/id; it uses signed verified identity and requires user.role='admin' in DB.
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_platform_admin_ensure_self()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid text;
  v_role text;
  v_banned boolean;
BEGIN
  v_uid := public.app_user_id();
  IF v_uid IS NULL OR btrim(v_uid) = '' THEN RAISE EXCEPTION 'Platform administrator identity is required'; END IF;
  SELECT u.role, u.banned INTO v_role, v_banned FROM public."user" u WHERE u.id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Platform administrator identity is invalid'; END IF;
  IF v_banned IS TRUE THEN RAISE EXCEPTION 'Platform administrator identity is invalid'; END IF;
  IF v_role <> 'admin' THEN RAISE EXCEPTION 'Platform administrator access is required'; END IF;
  INSERT INTO public.platform_admins (user_id) VALUES (v_uid) ON CONFLICT (user_id) DO NOTHING;
  RETURN v_uid;
END;
$$;

--> statement-breakpoint
--> statement-breakpoint
DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.app_platform_admin_assert() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_platform_admin_ensure_self() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_platform_list_organisations() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_platform_set_organisation_status(uuid, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_platform_billing_overview() FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_platform_list_subscriptions(text, text, text) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.app_platform_list_invoices(text, text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_app') THEN
    REVOKE ALL ON FUNCTION public.app_platform_admin_assert() FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_admin_assert() TO meptor_app;
    REVOKE ALL ON FUNCTION public.app_platform_admin_ensure_self() FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_admin_ensure_self() TO meptor_app;
    REVOKE ALL ON FUNCTION public.app_platform_list_organisations() FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_list_organisations() TO meptor_app;
    REVOKE ALL ON FUNCTION public.app_platform_set_organisation_status(uuid, text) FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_set_organisation_status(uuid, text) TO meptor_app;
    REVOKE ALL ON FUNCTION public.app_platform_billing_overview() FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_billing_overview() TO meptor_app;
    REVOKE ALL ON FUNCTION public.app_platform_list_subscriptions(text, text, text) FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_list_subscriptions(text, text, text) TO meptor_app;
    REVOKE ALL ON FUNCTION public.app_platform_list_invoices(text, text) FROM meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_platform_list_invoices(text, text) TO meptor_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_auth') THEN
    REVOKE ALL ON FUNCTION public.app_platform_admin_assert() FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_platform_admin_ensure_self() FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_platform_list_organisations() FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_platform_set_organisation_status(uuid, text) FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_platform_billing_overview() FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_platform_list_subscriptions(text, text, text) FROM meptor_auth;
    REVOKE ALL ON FUNCTION public.app_platform_list_invoices(text, text) FROM meptor_auth;
  END IF;
END $$;