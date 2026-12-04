-- Migration 0025: SaaS Subscription Billing Tables
-- These tables are for platform-level subscription billing only.
-- They are completely separate from Business Development (bd_invoices, bd_payments)
-- which track invoices Meptor sends to its clients for services rendered.

-- Platform-global subscription plans (Free, Basic, Professional, Enterprise)
CREATE TABLE "subscription_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"interval" text DEFAULT 'monthly' NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"price_minor" bigint NOT NULL,
	"trial_days" integer,
	"features_json" text DEFAULT '{}' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_plans_code_unique" UNIQUE("code")
);
--> statement-breakpoint

-- Organisation's subscription to a plan
CREATE TABLE "organisation_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"status" text DEFAULT 'trialing' NOT NULL,
	"provider_subscription_id" text,
	"trial_ends_at" timestamp with time zone,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"grace_period_ends_at" timestamp with time zone,
	"features_json" text DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Subscription items for multi-component plans
CREATE TABLE "subscription_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subscription_id" uuid NOT NULL,
	"provider_item_id" text,
	"product_code" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"price_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Mapping of organisations to payment provider customer IDs
CREATE TABLE "billing_customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"provider_customer_id" text NOT NULL,
	"provider" text NOT NULL,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- SaaS subscription invoices (separate from BD invoices)
CREATE TABLE "billing_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"provider_invoice_id" text,
	"invoice_number" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"due_date" timestamp with time zone,
	"subtotal_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"currency" text NOT NULL,
	"invoice_url" text,
	"period_start" timestamp with time zone,
	"period_end" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Payments for SaaS subscription invoices
CREATE TABLE "billing_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"provider_payment_id" text NOT NULL,
	"provider" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"payment_method" text,
	"refunded_minor" bigint DEFAULT 0 NOT NULL,
	"failure_reason" text,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_payments_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint

-- Audit trail of billing operations
CREATE TABLE "billing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid,
	"event_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"entity_type" text NOT NULL,
	"details_json" text DEFAULT '{}' NOT NULL,
	"user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Idempotent webhook event processing from payment providers
CREATE TABLE "billing_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload_json" text NOT NULL,
	"status" text DEFAULT 'processed' NOT NULL,
	"error_message" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint

-- Derived entitlements for an organisation
CREATE TABLE "organisation_entitlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"feature" text NOT NULL,
	"limit_value" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"subscription_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Usage records for metered/usage-based billing
CREATE TABLE "usage_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"metric_name" text NOT NULL,
	"quantity" integer NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"provider_usage_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint

-- Foreign keys
ALTER TABLE "organisation_subscriptions" ADD CONSTRAINT "organisation_subscriptions_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organisation_subscriptions" ADD CONSTRAINT "organisation_subscriptions_plan_id_subscription_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."subscription_plans"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "subscription_items" ADD CONSTRAINT "subscription_items_subscription_id_organisation_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."organisation_subscriptions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_customers" ADD CONSTRAINT "billing_customers_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_invoices" ADD CONSTRAINT "billing_invoices_subscription_id_organisation_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."organisation_subscriptions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_payments" ADD CONSTRAINT "billing_payments_invoice_id_billing_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."billing_invoices"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organisation_entitlements" ADD CONSTRAINT "organisation_entitlements_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organisation_entitlements" ADD CONSTRAINT "organisation_entitlements_subscription_id_organisation_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."organisation_subscriptions"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint

-- Indexes
CREATE UNIQUE INDEX "subscription_plans_code_version_uq" ON "subscription_plans" USING btree ("code","version");
--> statement-breakpoint
CREATE INDEX "subscription_plans_status_idx" ON "subscription_plans" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "org_subscriptions_org_active_uq" ON "organisation_subscriptions" USING btree ("organisation_id") WHERE "status" = 'active';
--> statement-breakpoint
CREATE INDEX "org_subscriptions_org_idx" ON "organisation_subscriptions" USING btree ("organisation_id");
--> statement-breakpoint
CREATE INDEX "org_subscriptions_status_idx" ON "organisation_subscriptions" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "org_subscriptions_provider_idx" ON "organisation_subscriptions" USING btree ("provider_subscription_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_items_provider_uq" ON "subscription_items" USING btree ("provider_item_id") WHERE "provider_item_id" is not null;
--> statement-breakpoint
CREATE INDEX "subscription_items_subscription_idx" ON "subscription_items" USING btree ("subscription_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_customers_org_provider_uq" ON "billing_customers" USING btree ("organisation_id","provider");
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_customers_provider_customer_uq" ON "billing_customers" USING btree ("provider","provider_customer_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_provider_uq" ON "billing_invoices" USING btree ("provider_invoice_id") WHERE "provider_invoice_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_number_uq" ON "billing_invoices" USING btree ("invoice_number");
--> statement-breakpoint
CREATE INDEX "billing_invoices_org_idx" ON "billing_invoices" USING btree ("organisation_id");
--> statement-breakpoint
CREATE INDEX "billing_invoices_subscription_idx" ON "billing_invoices" USING btree ("subscription_id");
--> statement-breakpoint
CREATE INDEX "billing_invoices_status_idx" ON "billing_invoices" USING btree ("status");
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_payments_provider_uq" ON "billing_payments" USING btree ("provider","provider_payment_id");
--> statement-breakpoint
CREATE INDEX "billing_payments_org_idx" ON "billing_payments" USING btree ("organisation_id");
--> statement-breakpoint
CREATE INDEX "billing_payments_invoice_idx" ON "billing_payments" USING btree ("invoice_id");
--> statement-breakpoint
CREATE INDEX "billing_payments_status_idx" ON "billing_payments" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "billing_events_org_idx" ON "billing_events" USING btree ("organisation_id");
--> statement-breakpoint
CREATE INDEX "billing_events_entity_idx" ON "billing_events" USING btree ("entity_type","entity_id");
--> statement-breakpoint
CREATE INDEX "billing_events_type_idx" ON "billing_events" USING btree ("event_type");
--> statement-breakpoint
CREATE INDEX "billing_events_created_idx" ON "billing_events" USING btree ("created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_webhook_provider_event_uq" ON "billing_webhook_events" USING btree ("provider","provider_event_id");
--> statement-breakpoint
CREATE INDEX "billing_webhook_status_idx" ON "billing_webhook_events" USING btree ("status");
--> statement-breakpoint
CREATE INDEX "billing_webhook_received_idx" ON "billing_webhook_events" USING btree ("received_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "org_entitlements_org_feature_uq" ON "organisation_entitlements" USING btree ("organisation_id","feature");
--> statement-breakpoint
CREATE INDEX "org_entitlements_org_idx" ON "organisation_entitlements" USING btree ("organisation_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "usage_records_org_metric_period_uq" ON "usage_records" USING btree ("organisation_id","metric_name","period_start","period_end");
--> statement-breakpoint
CREATE INDEX "usage_records_org_idx" ON "usage_records" USING btree ("organisation_id");
--> statement-breakpoint
CREATE INDEX "usage_records_period_idx" ON "usage_records" USING btree ("period_start","period_end");
--> statement-breakpoint

-- RLS Policies for tenant-owned billing tables
-- Platform admins access these tables via separate migration/owner connection (bypassing RLS)
-- or through application-level permission checks (isPlatformAdmin in src/lib/platform-admin.ts)
-- Organisations can only read/write their own data via app_current_org_id()

ALTER TABLE "organisation_subscriptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "subscription_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_customers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_invoices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "organisation_entitlements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "usage_records" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    CREATE ROLE meptor_app NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
-- Organisation-scoped policies (tenant isolation via app_current_org_id)
CREATE POLICY "organisation_subscriptions_tenant_isolation" ON "organisation_subscriptions"
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
--> statement-breakpoint

CREATE POLICY "subscription_items_tenant_isolation" ON "subscription_items"
  FOR ALL TO meptor_app
  USING (
    EXISTS (
      SELECT 1 FROM organisation_subscriptions os
      WHERE os.id = subscription_items.subscription_id
        AND os.organisation_id = public.app_current_org_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM organisation_subscriptions os
      WHERE os.id = subscription_items.subscription_id
        AND os.organisation_id = public.app_current_org_id()
    )
  );
--> statement-breakpoint

CREATE POLICY "billing_customers_tenant_isolation" ON "billing_customers"
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
--> statement-breakpoint

CREATE POLICY "billing_invoices_tenant_isolation" ON "billing_invoices"
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
--> statement-breakpoint

CREATE POLICY "billing_payments_tenant_isolation" ON "billing_payments"
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
--> statement-breakpoint

CREATE POLICY "organisation_entitlements_tenant_isolation" ON "organisation_entitlements"
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
--> statement-breakpoint

CREATE POLICY "usage_records_tenant_isolation" ON "usage_records"
  FOR ALL TO meptor_app
  USING (organisation_id = public.app_current_org_id())
  WITH CHECK (organisation_id = public.app_current_org_id());
--> statement-breakpoint

-- subscription_plans is platform-global (no RLS, managed by platform admins only)
-- billing_events is platform-global audit log (no RLS, managed by platform admins only)
-- billing_webhook_events is platform-global (no RLS, managed by payment processing only)
