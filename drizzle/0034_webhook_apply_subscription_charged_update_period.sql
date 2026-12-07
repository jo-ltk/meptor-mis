-- Phase 9.3 (P9.9): on subscription.charged, update organisation_subscriptions.current_period_* (not just invoice).
-- Recreate app_webhook_apply_subscription_charged preserving existing behaviour + proacl (REVOKE/GRANT re-applied); add period update.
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

  -- P9.9: keep subscription period aligned with provider on charged event (only forward when provider supplies values)
  UPDATE public.organisation_subscriptions
  SET current_period_start = COALESCE(p_period_start, current_period_start),
      current_period_end   = COALESCE(p_period_end, current_period_end),
      updated_at = now()
  WHERE id = v_sub.id;

  IF v_invoice_id IS NOT NULL THEN
    INSERT INTO public.billing_events (event_type, entity_type, entity_id, organisation_id, details_json)
    VALUES ('subscription.charged', 'subscription', v_sub.id::text, v_sub.organisation_id, (p_details_json || jsonb_build_object('invoiceId', v_invoice_id::text))::text);
  END IF;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) FROM meptor_app;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
    GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) TO meptor_webhook;
  END IF;
END $$;
