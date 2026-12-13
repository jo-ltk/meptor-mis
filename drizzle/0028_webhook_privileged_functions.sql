-- A-04: Razorpay webhook privileged database path.
-- Narrowly scoped SECURITY DEFINER functions for the dedicated meptor_webhook role.
-- The application verifies the Razorpay HMAC signature against the raw body BEFORE calling these functions.
-- No function accepts an arbitrary organisation_id as tenant authority; organisation is resolved from
-- trusted internal subscription/payment references (provider_subscription_id) already stored in the DB.

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_claim_event(
  p_provider text,
  p_provider_event_id text,
  p_event_type text,
  p_payload_json jsonb
)
RETURNS TABLE(id uuid, claim text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_status text;
BEGIN
  IF p_provider IS NULL OR btrim(p_provider) = '' THEN RAISE EXCEPTION 'provider is required'; END IF;
  IF p_provider_event_id IS NULL OR btrim(p_provider_event_id) = '' THEN RAISE EXCEPTION 'provider_event_id is required'; END IF;
  IF p_event_type IS NULL OR btrim(p_event_type) = '' THEN RAISE EXCEPTION 'event_type is required'; END IF;

  INSERT INTO public.billing_webhook_events (provider, provider_event_id, event_type, payload_json, status, received_at)
  VALUES (p_provider, p_provider_event_id, p_event_type, p_payload_json::text, 'processing', now())
  ON CONFLICT (provider, provider_event_id) DO NOTHING
  RETURNING public.billing_webhook_events.id INTO v_id;

  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, 'new'::text;
    RETURN;
  END IF;

  SELECT e.id, e.status INTO v_id, v_status
  FROM public.billing_webhook_events e
  WHERE e.provider = p_provider AND e.provider_event_id = p_provider_event_id
  FOR UPDATE;

  IF v_id IS NULL THEN
    RETURN QUERY SELECT NULL::uuid, 'duplicate'::text;
    RETURN;
  END IF;

  IF v_status IN ('processed', 'processing') THEN
    RETURN QUERY SELECT v_id, 'duplicate'::text;
    RETURN;
  END IF;

  UPDATE public.billing_webhook_events
  SET status = 'processing', error_message = NULL
  WHERE public.billing_webhook_events.id = v_id;
  RETURN QUERY SELECT v_id, 'retry'::text;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_mark_event(p_id uuid, p_status text, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_id IS NULL THEN RAISE EXCEPTION 'event id is required'; END IF;
  IF p_status NOT IN ('processed', 'failed') THEN RAISE EXCEPTION 'invalid event status'; END IF;
  UPDATE public.billing_webhook_events
  SET status = p_status,
      processed_at = CASE WHEN p_status = 'processed' THEN now() ELSE processed_at END,
      error_message = p_error
  WHERE id = p_id;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_resolve_subscription(p_provider_subscription_id text)
RETURNS TABLE(
  id uuid,
  organisation_id uuid,
  status text,
  provider_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.id, s.organisation_id, s.status, s.provider_subscription_id, s.current_period_start, s.current_period_end
  FROM public.organisation_subscriptions s
  WHERE s.provider_subscription_id = p_provider_subscription_id
  LIMIT 1;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_apply_subscription_state(
  p_provider_subscription_id text,
  p_target_status text,
  p_event_type text,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_details_json jsonb,
  p_cancelled_at timestamptz DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub record;
BEGIN
  IF p_provider_subscription_id IS NULL OR btrim(p_provider_subscription_id) = '' THEN
    RAISE EXCEPTION 'provider subscription reference is required';
  END IF;
  IF p_target_status NOT IN ('trialing','active','past_due','suspended','cancelled','expired') THEN
    RAISE EXCEPTION 'invalid target status';
  END IF;
  -- Resolve organisation from the trusted internal subscription reference; never trust caller org id.
  SELECT s.id, s.organisation_id INTO v_sub
  FROM public.organisation_subscriptions s
  WHERE s.provider_subscription_id = p_provider_subscription_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'subscription reference not found'; END IF;

  UPDATE public.organisation_subscriptions
  SET status = p_target_status,
      current_period_start = COALESCE(p_period_start, current_period_start),
      current_period_end = COALESCE(p_period_end, current_period_end),
      cancelled_at = COALESCE(p_cancelled_at, cancelled_at),
      updated_at = now()
  WHERE id = v_sub.id;

  INSERT INTO public.billing_events (event_type, entity_type, entity_id, organisation_id, details_json)
  VALUES (p_event_type, 'subscription', v_sub.id::text, v_sub.organisation_id, COALESCE(p_details_json, '{}'::jsonb)::text);
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_record_billing_event(
  p_event_type text,
  p_entity_type text,
  p_entity_id text,
  p_subscription_id uuid,
  p_provider_subscription_id text,
  p_details_json jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org uuid;
BEGIN
  SELECT s.organisation_id INTO v_org
  FROM public.organisation_subscriptions s
  WHERE s.id = p_subscription_id AND s.provider_subscription_id = p_provider_subscription_id;
  IF v_org IS NULL THEN RAISE EXCEPTION 'subscription reference mismatch'; END IF;
  INSERT INTO public.billing_events (event_type, entity_type, entity_id, organisation_id, details_json)
  VALUES (p_event_type, p_entity_type, p_entity_id, v_org, p_details_json::text);
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_apply_subscription_charged(
  p_provider_subscription_id text,
  p_provider_invoice_id text,
  p_amount_minor integer,
  p_currency text,
  p_period_start timestamptz,
  p_period_end timestamptz,
  p_details_json jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub record;
  v_invoice_id uuid;
BEGIN
  IF p_amount_minor IS NULL OR p_amount_minor < 0 THEN RAISE EXCEPTION 'invalid payment amount'; END IF;
  SELECT s.id, s.organisation_id, s.status, s.current_period_start, s.current_period_end
  INTO v_sub
  FROM public.organisation_subscriptions s
  WHERE s.provider_subscription_id = p_provider_subscription_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF v_sub.status IN ('cancelled','expired') THEN RETURN; END IF;

  INSERT INTO public.billing_invoices (
    organisation_id, subscription_id, provider_invoice_id, invoice_number, status,
    subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date
  ) VALUES (
    v_sub.organisation_id, v_sub.id, p_provider_invoice_id,
    'INV-' || floor(extract(epoch from clock_timestamp())*1000)::text || '-' || substr(md5(random()::text),1,4),
    'open', p_amount_minor, 0, p_amount_minor, COALESCE(NULLIF(p_currency,''),'INR'),
    COALESCE(p_period_start, v_sub.current_period_start, now()),
    COALESCE(p_period_end, v_sub.current_period_end, now()),
    COALESCE(p_period_end, v_sub.current_period_end, now())
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_invoice_id;

  IF v_invoice_id IS NOT NULL THEN
    INSERT INTO public.billing_events (event_type, entity_type, entity_id, organisation_id, details_json)
    VALUES ('subscription.charged', 'subscription', v_sub.id::text, v_sub.organisation_id, (p_details_json || jsonb_build_object('invoiceId', v_invoice_id::text))::text);
  END IF;
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_apply_payment_captured(
  p_provider_subscription_id text,
  p_provider_payment_id text,
  p_provider_invoice_id text,
  p_amount_minor integer,
  p_currency text,
  p_details_json jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub record;
  v_existing_payment uuid;
  v_invoice record;
  v_invoice_id uuid;
BEGIN
  IF p_provider_payment_id IS NULL OR btrim(p_provider_payment_id) = '' THEN RAISE EXCEPTION 'payment id is required'; END IF;
  IF p_amount_minor IS NULL OR p_amount_minor <= 0 THEN RAISE EXCEPTION 'Invalid captured payment amount: %', p_amount_minor; END IF;
  IF p_currency IS NULL OR length(p_currency) <> 3 THEN RAISE EXCEPTION 'Invalid captured payment currency: %', p_currency; END IF;

  SELECT s.id, s.organisation_id, s.status, s.current_period_start, s.current_period_end
  INTO v_sub
  FROM public.organisation_subscriptions s
  WHERE s.provider_subscription_id = p_provider_subscription_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT p.id INTO v_existing_payment
  FROM public.billing_payments p
  WHERE p.provider = 'razorpay' AND p.provider_payment_id = p_provider_payment_id
  LIMIT 1;
  IF v_existing_payment IS NOT NULL THEN RETURN; END IF;

  IF p_provider_invoice_id IS NOT NULL AND btrim(p_provider_invoice_id) <> '' THEN
    SELECT i.id, i.organisation_id, i.currency, i.total_minor, i.status
    INTO v_invoice
    FROM public.billing_invoices i
    WHERE i.provider_invoice_id = p_provider_invoice_id
    FOR UPDATE;
    IF FOUND THEN
      IF v_invoice.organisation_id <> v_sub.organisation_id THEN
        RAISE EXCEPTION 'invoice/subscription organisation mismatch';
      END IF;
      IF v_invoice.currency <> upper(p_currency) THEN
        RAISE EXCEPTION 'Currency mismatch: invoice % vs payment %', v_invoice.currency, upper(p_currency);
      END IF;
      IF v_invoice.total_minor <> p_amount_minor THEN
        RAISE EXCEPTION 'Amount mismatch: invoice % vs payment %', v_invoice.total_minor, p_amount_minor;
      END IF;
      v_invoice_id := v_invoice.id;
      UPDATE public.billing_invoices SET status = 'paid', updated_at = now() WHERE id = v_invoice_id;
    ELSE
      INSERT INTO public.billing_invoices (
        organisation_id, subscription_id, provider_invoice_id, invoice_number, status,
        subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date
      ) VALUES (
        v_sub.organisation_id, v_sub.id, p_provider_invoice_id,
        'INV-' || floor(extract(epoch from clock_timestamp())*1000)::text || '-' || substr(md5(random()::text),1,4),
        'paid', p_amount_minor, 0, p_amount_minor, upper(p_currency),
        COALESCE(v_sub.current_period_start, now()), COALESCE(v_sub.current_period_end, now()), COALESCE(v_sub.current_period_end, now())
      ) RETURNING id INTO v_invoice_id;
    END IF;
  ELSE
    INSERT INTO public.billing_invoices (
      organisation_id, subscription_id, invoice_number, status,
      subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date
    ) VALUES (
      v_sub.organisation_id, v_sub.id,
      'INV-' || floor(extract(epoch from clock_timestamp())*1000)::text || '-' || substr(md5(random()::text),1,4),
      'paid', p_amount_minor, 0, p_amount_minor, upper(p_currency),
      COALESCE(v_sub.current_period_start, now()), COALESCE(v_sub.current_period_end, now()), COALESCE(v_sub.current_period_end, now())
    ) RETURNING id INTO v_invoice_id;
  END IF;

  INSERT INTO public.billing_payments (
    organisation_id, invoice_id, provider, provider_payment_id, idempotency_key, amount_minor, currency, status
  ) VALUES (
    v_sub.organisation_id, v_invoice_id, 'razorpay', p_provider_payment_id, 'razorpay:' || p_provider_payment_id,
    p_amount_minor, upper(p_currency), 'succeeded'
  ) ON CONFLICT (provider, provider_payment_id) DO NOTHING;

  INSERT INTO public.billing_events (event_type, entity_type, entity_id, organisation_id, details_json)
  VALUES ('payment.captured', 'payment', p_provider_payment_id, v_sub.organisation_id, (p_details_json || jsonb_build_object('invoiceId', v_invoice_id::text))::text);
END;
$$;

--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_apply_payment_failed(
  p_provider_subscription_id text,
  p_provider_payment_id text,
  p_provider_invoice_id text,
  p_amount_minor integer,
  p_currency text,
  p_failure_reason text,
  p_details_json jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub record;
  v_existing_payment record;
  v_invoice record;
  v_invoice_id uuid;
BEGIN
  IF p_provider_payment_id IS NULL OR btrim(p_provider_payment_id) = '' THEN RAISE EXCEPTION 'payment id is required'; END IF;
  SELECT s.id, s.organisation_id, s.status, s.current_period_start, s.current_period_end
  INTO v_sub
  FROM public.organisation_subscriptions s
  WHERE s.provider_subscription_id = p_provider_subscription_id
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT p.id, p.status INTO v_existing_payment
  FROM public.billing_payments p
  WHERE p.provider = 'razorpay' AND p.provider_payment_id = p_provider_payment_id
  LIMIT 1;
  IF FOUND THEN
    -- Never overwrite a succeeded payment with a failed one.
    RETURN;
  END IF;

  IF p_provider_invoice_id IS NOT NULL AND btrim(p_provider_invoice_id) <> '' THEN
    SELECT i.id, i.organisation_id, i.status INTO v_invoice
    FROM public.billing_invoices i
    WHERE i.provider_invoice_id = p_provider_invoice_id
    FOR UPDATE;
    IF FOUND THEN
      IF v_invoice.organisation_id <> v_sub.organisation_id THEN
        RAISE EXCEPTION 'invoice/subscription organisation mismatch';
      END IF;
      v_invoice_id := v_invoice.id;
      -- Never mark an already-paid invoice as open/failed.
    ELSE
      INSERT INTO public.billing_invoices (
        organisation_id, subscription_id, provider_invoice_id, invoice_number, status,
        subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date
      ) VALUES (
        v_sub.organisation_id, v_sub.id, p_provider_invoice_id,
        'INV-' || floor(extract(epoch from clock_timestamp())*1000)::text || '-' || substr(md5(random()::text),1,4),
        'open', GREATEST(COALESCE(p_amount_minor,0),0), 0, GREATEST(COALESCE(p_amount_minor,0),0), upper(COALESCE(NULLIF(p_currency,''),'INR')),
        COALESCE(v_sub.current_period_start, now()), COALESCE(v_sub.current_period_end, now()), COALESCE(v_sub.current_period_end, now())
      ) RETURNING id INTO v_invoice_id;
    END IF;
  ELSE
    INSERT INTO public.billing_invoices (
      organisation_id, subscription_id, invoice_number, status,
      subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date
    ) VALUES (
      v_sub.organisation_id, v_sub.id,
      'INV-' || floor(extract(epoch from clock_timestamp())*1000)::text || '-' || substr(md5(random()::text),1,4),
      'open', GREATEST(COALESCE(p_amount_minor,0),0), 0, GREATEST(COALESCE(p_amount_minor,0),0), upper(COALESCE(NULLIF(p_currency,''),'INR')),
      COALESCE(v_sub.current_period_start, now()), COALESCE(v_sub.current_period_end, now()), COALESCE(v_sub.current_period_end, now())
    ) RETURNING id INTO v_invoice_id;
  END IF;

  IF v_invoice_id IS NOT NULL THEN
    INSERT INTO public.billing_payments (
      organisation_id, invoice_id, provider, provider_payment_id, idempotency_key, amount_minor, currency, status, failure_reason
    ) VALUES (
      v_sub.organisation_id, v_invoice_id, 'razorpay', p_provider_payment_id, 'razorpay:' || p_provider_payment_id,
      GREATEST(COALESCE(p_amount_minor,0),0), upper(COALESCE(NULLIF(p_currency,''),'INR')), 'failed', p_failure_reason
    ) ON CONFLICT (provider, provider_payment_id) DO NOTHING;
  END IF;

  INSERT INTO public.billing_events (event_type, entity_type, entity_id, organisation_id, details_json)
  VALUES ('payment.failed', 'payment', p_provider_payment_id, v_sub.organisation_id, (p_details_json || jsonb_build_object('invoiceId', v_invoice_id::text))::text);
END;
$$;

-- Lock down: only the dedicated webhook role may execute these privileged functions.
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_mark_event(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_resolve_subscription(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) FROM PUBLIC;

--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
    GRANT EXECUTE ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_mark_event(uuid, text, text) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_resolve_subscription(text) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) TO meptor_webhook;
    GRANT EXECUTE ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) TO meptor_webhook;
  END IF;
END $$;

-- meptor_app must NOT execute webhook privileged functions.
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_mark_event(uuid, text, text) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_resolve_subscription(text) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) FROM meptor_app;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) FROM meptor_app;



