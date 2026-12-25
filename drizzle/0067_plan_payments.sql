-- Paid plans (docs/PAYMENTS.md). One row per payment attempt; one paid row buys one period.
-- The app may open an attempt and stop a renewal. Only app_webhook_plan_payment(), run by the webhook role after the Razorpay signature
-- was checked, can mark an attempt paid and give the workspace its licence.
CREATE TABLE IF NOT EXISTS "plan_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organisation_id" uuid NOT NULL REFERENCES "organisations"("id") ON DELETE CASCADE,
  "plan_code" text NOT NULL,
  "plan_name" text NOT NULL,
  "edition" text NOT NULL,
  "max_users" integer,
  "months" integer NOT NULL,
  "amount_minor" integer NOT NULL,
  "currency" text DEFAULT 'INR' NOT NULL,
  "status" text DEFAULT 'created' NOT NULL,
  "provider_order_id" text,
  "provider_payment_id" text,
  "method" text,
  "failure_reason" text,
  "refunded_minor" integer DEFAULT 0 NOT NULL,
  "period_start" timestamp with time zone,
  "period_end" timestamp with time zone,
  "paid_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "created_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "plan_payments_status_chk" CHECK ("status" IN ('created','replaced','paid','refunded')),
  CONSTRAINT "plan_payments_edition_chk" CHECK ("edition" IN ('starter','professional','enterprise')),
  CONSTRAINT "plan_payments_amount_chk" CHECK ("amount_minor" >= 100 AND "months" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_payments_order_uq" ON "plan_payments" ("provider_order_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "plan_payments_payment_uq" ON "plan_payments" ("provider_payment_id");
--> statement-breakpoint
-- One open attempt per workspace: two clicks or two tabs share one Razorpay order, and an order can be paid only once.
CREATE UNIQUE INDEX IF NOT EXISTS "plan_payments_open_uq" ON "plan_payments" ("organisation_id") WHERE "status" = 'created';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "plan_payments_org_idx" ON "plan_payments" ("organisation_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "plan_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "plan_payments_tenant_isolation" ON "plan_payments" AS RESTRICTIVE FOR ALL
  USING ("organisation_id" = (SELECT public.app_current_org_id())) WITH CHECK ("organisation_id" = (SELECT public.app_current_org_id()));
--> statement-breakpoint
CREATE POLICY "plan_payments_admin_select" ON "plan_payments" FOR SELECT USING ((SELECT public.app_user_role()) = 'admin');
--> statement-breakpoint
CREATE POLICY "plan_payments_admin_insert" ON "plan_payments" FOR INSERT
  WITH CHECK ((SELECT public.app_user_role()) = 'admin' AND "status" = 'created' AND "provider_payment_id" IS NULL AND "paid_at" IS NULL);
--> statement-breakpoint
CREATE POLICY "plan_payments_admin_update" ON "plan_payments" FOR UPDATE USING ((SELECT public.app_user_role()) = 'admin')
  WITH CHECK ((SELECT public.app_user_role()) = 'admin' AND ("status" IN ('created','replaced') OR "provider_payment_id" IS NOT NULL));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_webhook_plan_payment(
  p_event text, p_order_id text, p_receipt text, p_payment_id text, p_amount_minor integer, p_currency text,
  p_refunded_minor integer, p_method text, p_reason text, p_grace_days integer
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pay public.plan_payments%ROWTYPE;
  v_last public.plan_payments%ROWTYPE;
  v_lic public.organisation_licences%ROWTYPE;
  v_name text;
  v_from text;
  v_start timestamptz := now();
  v_end timestamptz;
BEGIN
  SELECT * INTO v_pay FROM public.plan_payments WHERE provider_order_id = p_order_id OR id::text = p_receipt LIMIT 1;
  IF NOT FOUND THEN RETURN 'unknown'; END IF;
  -- Events of one workspace run one after the other.
  SELECT name INTO v_name FROM public.organisations WHERE id = v_pay.organisation_id FOR NO KEY UPDATE;
  SELECT * INTO v_pay FROM public.plan_payments WHERE id = v_pay.id FOR UPDATE;
  SELECT * INTO v_lic FROM public.organisation_licences WHERE organisation_id = v_pay.organisation_id FOR UPDATE;

  IF p_event = 'failed' THEN
    UPDATE public.plan_payments SET failure_reason = left(p_reason, 200) WHERE id = v_pay.id AND status = 'created';
    RETURN 'failed';
  END IF;

  IF p_event = 'refunded' THEN
    IF v_pay.status = 'refunded' OR (v_pay.provider_payment_id IS NOT NULL AND v_pay.provider_payment_id <> p_payment_id) THEN RETURN 'duplicate'; END IF;
    UPDATE public.plan_payments SET refunded_minor = greatest(refunded_minor, p_refunded_minor),
      status = CASE WHEN p_refunded_minor >= amount_minor THEN 'refunded' ELSE status END WHERE id = v_pay.id;
    -- A part refund keeps the plan. A refund that arrives before its payment only blocks that payment.
    IF p_refunded_minor < v_pay.amount_minor OR v_pay.status <> 'paid' THEN RETURN 'refunded'; END IF;
    SELECT * INTO v_last FROM public.plan_payments WHERE organisation_id = v_pay.organisation_id AND status = 'paid' ORDER BY period_end DESC LIMIT 1;
    IF NOT FOUND THEN
      UPDATE public.organisation_licences SET expires_at = now(), updated_at = now() WHERE id = v_lic.id AND licence_ref LIKE 'PLAN-%';
    ELSE
      -- An older payment was refunded: the newer one was stacked on it, so it ends that much earlier.
      IF v_last.period_end > v_pay.period_end THEN
        UPDATE public.plan_payments SET period_end = period_end - make_interval(months => v_pay.months) WHERE id = v_last.id RETURNING * INTO v_last;
      END IF;
      UPDATE public.organisation_licences SET edition = v_last.edition, max_users = v_last.max_users,
        expires_at = v_last.period_end + make_interval(days => p_grace_days), updated_at = now()
      WHERE id = v_lic.id AND licence_ref LIKE 'PLAN-%';
    END IF;
    IF v_lic.licence_ref LIKE 'PLAN-%' THEN
      INSERT INTO public.licence_events (organisation_id, licence_id, action, from_status, to_status, actor_kind, detail)
      VALUES (v_pay.organisation_id, v_lic.id, 'plan_refunded', v_lic.status, v_lic.status, 'payment', jsonb_build_object('payment', v_pay.id));
    END IF;
    RETURN 'refunded';
  END IF;

  IF p_event <> 'paid' THEN RAISE EXCEPTION 'unknown plan event' USING ERRCODE = '22023'; END IF;
  IF v_pay.status NOT IN ('created', 'replaced') THEN RETURN 'duplicate'; END IF;
  IF p_payment_id IS NULL OR p_amount_minor IS DISTINCT FROM v_pay.amount_minor OR p_currency IS DISTINCT FROM v_pay.currency THEN
    RAISE EXCEPTION 'plan payment does not match its order' USING ERRCODE = '22023';
  END IF;

  -- Paying during the trial keeps the trial days that are left.
  IF v_lic.licence_ref LIKE 'DEMO-%' AND v_lic.status = 'active' AND v_lic.expires_at > now() THEN v_start := v_lic.expires_at; END IF;
  v_end := v_start + make_interval(months => v_pay.months);
  SELECT * INTO v_last FROM public.plan_payments
    WHERE organisation_id = v_pay.organisation_id AND status = 'paid' AND period_end > now() ORDER BY period_end DESC LIMIT 1;
  IF FOUND THEN
    IF v_last.plan_code = v_pay.plan_code AND v_last.amount_minor = v_pay.amount_minor THEN
      v_start := v_last.period_end;
      v_end := v_start + make_interval(months => v_pay.months);
    ELSE
      -- Changing plan: the unused time is worth its old price per month, turned into time at the new price per month.
      v_end := v_end + (v_last.period_end - now())
        * ((v_last.amount_minor::float8 / v_last.months) / (v_pay.amount_minor::float8 / v_pay.months));
    END IF;
  END IF;

  UPDATE public.plan_payments SET status = 'paid', provider_order_id = p_order_id, provider_payment_id = p_payment_id, method = p_method,
    failure_reason = NULL, period_start = v_start, period_end = v_end, paid_at = now() WHERE id = v_pay.id;

  v_from := v_lic.status;
  -- A workspace Meptor suspended or revoked stays so: the time is added, but paying does not undo that decision.
  INSERT INTO public.organisation_licences AS l (organisation_id, licence_ref, source, customer_name, edition, status, max_users, activated_at, expires_at, created_by)
  VALUES (v_pay.organisation_id, 'PLAN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)), 'platform', v_name, v_pay.edition, 'active',
          v_pay.max_users, now(), v_end + make_interval(days => p_grace_days), v_pay.created_by)
  ON CONFLICT (organisation_id) DO UPDATE SET
    licence_ref = CASE WHEN l.licence_ref LIKE 'PLAN-%' THEN l.licence_ref ELSE excluded.licence_ref END,
    token_hash = NULL, source = excluded.source, customer_name = excluded.customer_name, edition = excluded.edition, features = NULL,
    max_users = excluded.max_users, expires_at = excluded.expires_at, activated_at = coalesce(l.activated_at, now()), updated_at = now(),
    status = CASE WHEN l.status IN ('suspended', 'revoked') THEN l.status ELSE 'active' END
  RETURNING * INTO v_lic;

  INSERT INTO public.licence_events (organisation_id, licence_id, action, from_status, to_status, actor_user_id, actor_kind, detail)
  VALUES (v_pay.organisation_id, v_lic.id, 'plan_paid', v_from, v_lic.status, v_pay.created_by, 'payment',
          jsonb_build_object('payment', v_pay.id, 'plan', v_pay.plan_code, 'until', v_end));
  RETURN 'paid';
END;
$$;
--> statement-breakpoint
-- A webhook whose server stopped half way stayed 'processing' and every retry was skipped as a duplicate. After two minutes a retry may now
-- take it over (the work itself can safely run twice).
CREATE OR REPLACE FUNCTION public.app_webhook_claim_event(p_provider text, p_provider_event_id text, p_event_type text, p_payload_json jsonb)
RETURNS TABLE(id uuid, claim text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_status text;
  v_received timestamptz;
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

  SELECT e.id, e.status, e.received_at INTO v_id, v_status, v_received
  FROM public.billing_webhook_events e
  WHERE e.provider = p_provider AND e.provider_event_id = p_provider_event_id
  FOR UPDATE;
  IF v_id IS NULL OR v_status = 'processed' OR (v_status = 'processing' AND v_received > now() - interval '2 minutes') THEN
    RETURN QUERY SELECT v_id, 'duplicate'::text;
    RETURN;
  END IF;

  UPDATE public.billing_webhook_events SET status = 'processing', error_message = NULL, received_at = now()
  WHERE public.billing_webhook_events.id = v_id;
  RETURN QUERY SELECT v_id, 'retry'::text;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_webhook_plan_payment(text, text, text, text, integer, text, integer, text, text, integer) FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    REVOKE ALL ON FUNCTION public.app_webhook_plan_payment(text, text, text, text, integer, text, integer, text, text, integer) FROM meptor_app;
    REVOKE ALL ON TABLE public.plan_payments FROM meptor_app;
    GRANT SELECT, INSERT, UPDATE (status, provider_order_id, cancelled_at) ON TABLE public.plan_payments TO meptor_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
    GRANT EXECUTE ON FUNCTION public.app_webhook_plan_payment(text, text, text, text, integer, text, integer, text, text, integer) TO meptor_webhook;
  END IF;
END $$;
