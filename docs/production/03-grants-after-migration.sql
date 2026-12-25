-- =====================================================================================================
-- Meptor MIS - PRODUCTION (Supabase): STEP 3 - table grants. Run AFTER `pnpm db:migrate`, and AGAIN after
-- every future migration (new tables need their grants).
--
-- Where: connect as meptor_migrator (see docs/DEPLOYMENT.md, "Connect as the migration role"). Supabase SQL Editor
-- runs as "postgres", so use psql or another SQL client for this file. It is safe to run repeatedly.
-- It is the same rule set the real-PostgreSQL test suite proves (artifacts/release-qa/postgres-test-setup.sql, PART 2).
-- =====================================================================================================

-- Tables created by FUTURE migrations (run by this same role) give the app data access only: no DDL, no TRUNCATE.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO meptor_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO meptor_app;

-- Runtime role: data access on every table; sessions/passwords stay invisible to it because row-level security
-- gives it no policy on user-secrets tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO meptor_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO meptor_app;
-- 0062: of an organisation's own row, the app may change the name only (never its status).
REVOKE UPDATE ON TABLE public.organisations FROM meptor_app;
GRANT UPDATE (name, updated_at) ON TABLE public.organisations TO meptor_app;

-- 0051: Team reads and mutations cross self-only membership RLS only through functions that verify
-- the signed actor, active organisation, administrator role, and membership safety rules.
-- Guarded like the webhook/platform blocks below: this file is also applied to the pre-0051
-- production state (0014) by the upgrade rehearsal suite, where these functions do not exist yet.
DO $$ BEGIN
  GRANT EXECUTE ON FUNCTION public.app_list_organisation_members(uuid, text) TO meptor_app;
  REVOKE ALL ON FUNCTION public.app_list_organisation_members(uuid, text) FROM PUBLIC, meptor_auth;
  GRANT EXECUTE ON FUNCTION public.app_manage_organisation_member(uuid, text, text) TO meptor_app;
  REVOKE ALL ON FUNCTION public.app_manage_organisation_member(uuid, text, text) FROM PUBLIC, meptor_auth;
EXCEPTION WHEN undefined_function THEN NULL; END $$;

-- Business Development history is append-only: the app never deletes, truncates or (mostly) updates these rows.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%' LOOP
    EXECUTE format('REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON %I FROM meptor_app', t);
  END LOOP;
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'bd\_%'
           AND tablename NOT IN ('bd_companies','bd_enquiries','bd_followup_tasks','bd_quotations','bd_work_orders','bd_service_types','bd_lead_sources') LOOP
    EXECUTE format('REVOKE UPDATE ON %I FROM meptor_app', t);
  END LOOP;
END $$;
-- 0057: permanent delete of ARCHIVED BD records (admin-only DELETE policies + archived-only guard trigger
-- in the migration). Re-grant DELETE on exactly the chain tables after the broad bd_* revoke above; RLS
-- still refuses non-admins and the trigger refuses rows that are not archived.
GRANT DELETE ON bd_companies, bd_enquiries, bd_quotations, bd_work_orders, bd_invoices, bd_payments,
  bd_follow_ups, bd_followup_tasks, bd_quotation_items, bd_company_history, bd_enquiry_history,
  bd_quotation_history, bd_work_history, bd_payment_allocations TO meptor_app;
-- Money code locks invoice/payment rows with SELECT ... FOR UPDATE, which needs an UPDATE privilege. Grant it on the
-- single column "id" only (row-level policies make real updates impossible).
GRANT UPDATE (id) ON bd_invoices, bd_payments TO meptor_app;
-- 0015: unpaid invoices can be corrected (number, dates, amount); RLS + the bd_invoices_correction_guard trigger
-- still block every change once a payment is allocated, and every other column.
GRANT UPDATE (invoice_number, invoice_date, due_date, amount_minor) ON bd_invoices TO meptor_app;
-- 0056: archiving (admin-only, guard-trigger enforced) is the one other allowed change on the append-only
-- money tables. Guarded: this file also runs against pre-0056 databases in the upgrade rehearsal.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'bd_invoices' AND column_name = 'archived_at') THEN
    GRANT UPDATE (archived_at, archived_by, archive_reason) ON bd_invoices, bd_payments TO meptor_app;
  END IF;
END $$;

-- Phase 9.1 (P9-DB-001/003): billing_events is append-only + tenant-RLS; re-apply revokes AFTER broad grant.
DO $$ BEGIN
  IF to_regclass('public.billing_events') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.billing_events FROM meptor_app;
    GRANT SELECT, INSERT ON TABLE public.billing_events TO meptor_app;
  END IF;
  IF to_regclass('public.billing_webhook_events') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.billing_webhook_events FROM meptor_app;
    REVOKE ALL ON TABLE public.billing_webhook_events FROM meptor_auth;
    -- meptor_webhook is NOT created while Razorpay is excluded; REVOKE ... FROM a missing role raises 42704 and aborts this file.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
      REVOKE ALL ON TABLE public.billing_webhook_events FROM meptor_webhook;
    END IF;
  END IF;
END $$;



-- 0067: the app opens a plan payment and may stop its renewal; it can never write the amount, the payment id or the period.
DO $$ BEGIN
  IF to_regclass('public.plan_payments') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.plan_payments FROM meptor_app;
    GRANT SELECT, INSERT, UPDATE (status, provider_order_id, cancelled_at) ON TABLE public.plan_payments TO meptor_app;
  END IF;
END $$;

-- The verified-identity key is never readable by runtime/auth roles, even after this broad grant pass.
REVOKE ALL ON TABLE identity_verification_keys FROM PUBLIC, meptor_app, meptor_auth;

-- Auth role: Better Auth tables only (+ the login rate-limit counters).
-- "two_factor" (0011) must be listed here: its migration only grants when meptor_auth already
-- exists, so a database migrated before the role was created would otherwise leave MFA setup
-- failing with a permission error that looks like a wrong password.
GRANT SELECT, INSERT, UPDATE, DELETE ON "user", "session", "account", "verification", "rate_limit", "two_factor" TO meptor_auth;
DROP POLICY IF EXISTS "two_factor_auth_all" ON "two_factor";
CREATE POLICY "two_factor_auth_all" ON "two_factor" FOR ALL TO meptor_auth USING (true) WITH CHECK (true);

-- Webhook role (0028): dedicated Razorpay webhook execution role. No table access, no BYPASSRLS.
-- The role itself is created once by the DBA (see docs/production/04-webhook-and-platform-admin-roles.md).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
    GRANT USAGE ON SCHEMA public TO meptor_webhook;
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM meptor_webhook;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM meptor_webhook;
    BEGIN
      GRANT EXECUTE ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_mark_event(uuid, text, text) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_resolve_subscription(text) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) TO meptor_webhook;
      GRANT EXECUTE ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) TO meptor_webhook;
    EXCEPTION WHEN undefined_function THEN NULL;
    END;
  END IF;
END $$;
DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_mark_event(uuid, text, text) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_resolve_subscription(text) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) FROM PUBLIC, meptor_app;
  REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) FROM PUBLIC, meptor_app;
EXCEPTION WHEN undefined_function THEN NULL; END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION public.app_webhook_plan_payment(text, text, text, text, integer, text, integer, text, text, integer) FROM PUBLIC, meptor_app;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
    GRANT EXECUTE ON FUNCTION public.app_webhook_plan_payment(text, text, text, text, integer, text, integer, text, text, integer) TO meptor_webhook;
  END IF;
EXCEPTION WHEN undefined_function THEN NULL; END $$;

-- Platform-admin (0029): narrow SECURITY DEFINER functions; DB verifies signed identity + platform_admins membership.
-- platform_admins is owner-managed; meptor_app has no table access. No BYPASSRLS.
DO $$ BEGIN
  REVOKE ALL ON TABLE public.platform_admins FROM PUBLIC, meptor_app, meptor_auth;
  GRANT EXECUTE ON FUNCTION public.app_platform_admin_assert() TO meptor_app;
  GRANT EXECUTE ON FUNCTION public.app_platform_admin_ensure_self() TO meptor_app;
  GRANT EXECUTE ON FUNCTION public.app_platform_list_organisations() TO meptor_app;
  GRANT EXECUTE ON FUNCTION public.app_platform_set_organisation_status(uuid, text) TO meptor_app;
  GRANT EXECUTE ON FUNCTION public.app_platform_billing_overview() TO meptor_app;
  GRANT EXECUTE ON FUNCTION public.app_platform_list_subscriptions(text, text, text) TO meptor_app;
  GRANT EXECUTE ON FUNCTION public.app_platform_list_invoices(text, text) TO meptor_app;
  REVOKE ALL ON FUNCTION public.app_platform_admin_assert() FROM PUBLIC, meptor_auth;
  REVOKE ALL ON FUNCTION public.app_platform_admin_ensure_self() FROM PUBLIC, meptor_auth;
  REVOKE ALL ON FUNCTION public.app_platform_list_organisations() FROM PUBLIC, meptor_auth;
  REVOKE ALL ON FUNCTION public.app_platform_set_organisation_status(uuid, text) FROM PUBLIC, meptor_auth;
  REVOKE ALL ON FUNCTION public.app_platform_billing_overview() FROM PUBLIC, meptor_auth;
  REVOKE ALL ON FUNCTION public.app_platform_list_subscriptions(text, text, text) FROM PUBLIC, meptor_auth;
  REVOKE ALL ON FUNCTION public.app_platform_list_invoices(text, text) FROM PUBLIC, meptor_auth;
EXCEPTION WHEN undefined_function OR undefined_table THEN NULL; END $$;

-- Defence in depth: Supabase's own Data API roles must never reach these tables (the app does not use the Data API).
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;



