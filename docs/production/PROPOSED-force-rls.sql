-- PROPOSAL, NOT RUN ANYWHERE. Needs the owner's approval, a backup, and real migration files. Do one step at a time.
--
-- What FORCE ROW LEVEL SECURITY does: normally the role that OWNS a table is not held by its policies. FORCE holds the owner too.
-- Who that touches here: only meptor_migrator, the owner of all tables. The app's user (meptor_app) owns nothing, so it is already held.
-- FORCE is a second lock, not a repair.
--
-- Effect on the other roles
--   meptor_auth    : not an owner and has its own policies, so its tables work as before. But sign-in also asks the owner's functions
--                    (app_user_role, app_resolve_user_org, app_is_org_member). With FORCE on "user", "organisations" or
--                    "organisation_members" those functions find 0 rows, and nobody can sign in or open a page.
--   meptor_webhook : has no table access at all and works only through the owner's app_webhook_* functions. They carry no signed identity,
--                    so with FORCE on the billing tables they find 0 rows: a payment would come in and not be recorded.
--   meptor_migrator: a migration that corrects old rows would silently change 0 of them, and pg_dump as this role stops with an error.
--                    Backups then need a role with BYPASSRLS (on the new server: "postgres").

-- STEP 1. The app may no longer replace the identity key. The key is written once by hand, as the owner.
--         Lost: the app cannot repair a wiped key by itself any more (it did once need to, see drizzle/0061).
BEGIN;
REVOKE EXECUTE ON FUNCTION public.app_provision_identity_key(text, text) FROM meptor_app;
COMMIT;

-- STEP 2. FORCE on the 32 tables that no function of the owner reads. Sign-in and payments do not touch them.
--         Before: change the backup to a role with BYPASSRLS. After: run PROOF-tenant-isolation.sql, then sign in, save and import once.
BEGIN;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ad_spend','bd_companies','bd_company_history','bd_enquiry_history','bd_follow_ups','bd_followup_tasks','bd_payments',
    'bd_quotation_history','bd_quotation_items','bd_work_history','billing_customers','candidate_submissions','consultant_budgets','dashboard_preferences',
    'exchange_rates','hr_service_leads','import_batches','import_mappings','import_row_issues','import_rows','income_entries','income_payments',
    'lead_snapshots','lead_stage_events','leads','organisation_entitlements','organisation_integrations','settings','subscription_items','targets',
    'usage_records','vacancies'] LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
COMMIT;
-- Undo: the same list with NO FORCE ROW LEVEL SECURITY.

-- STEP 3. NOT PROPOSED: FORCE on the other tables, above all "user", organisations, organisation_members, bd_enquiries, bd_quotations,
--         bd_work_orders, bd_invoices, bd_payment_allocations and the billing tables. The functions that decide who may see a row read these
--         tables as the owner; with FORCE a policy would ask a function that is held by the same policy.
