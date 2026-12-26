-- =====================================================================================================
-- Meptor MIS - APPLY migration 0068 only (an employee's rows are looked up once per query)
-- =====================================================================================================
-- WHY: for an employee every row was checked on its own, so Business Development, Follow-ups and Quotations took 2 to 3 seconds.
-- HOW: take or confirm a backup, then paste this whole file into Supabase > SQL Editor > Run (as "postgres"). Choose a quiet moment:
-- Business Development pages can pause for a few seconds.
-- IF YOU SEE A RED ERROR: nothing was changed. "canceling statement due to lock timeout" means somebody was busy: run it again.
-- SAFE TO RE-RUN. No business data is read, changed or deleted, and every role sees exactly the rows it saw before.
-- It works with the app version before and after this release, and does not need the payments migration (0067).
-- It records 0068 in drizzle.__drizzle_migrations only when 0064 to 0067 are recorded, because that migrator skips every migration older
-- than the newest recorded one. If it is not recorded, the next db:migrate run applies the missing ones and then 0068 again.
-- AFTER RUNNING: the last result must show rules_changed = 12, rules_still_checked_per_row = 0, callable_by_others = 0, wrong_owner = 0.
-- recorded is 1 when 0064 to 0067 are recorded, otherwise 0. Both are fine.
-- TO UNDO: run the lines at the bottom of this file.
-- =====================================================================================================

BEGIN;
-- Changing a rule needs a short exclusive lock on its table: give up rather than queue behind a long query. If it does, run it again.
SET LOCAL lock_timeout = '3s';

-- An employee's own rows are looked up once per query instead of once per row.
--
-- 0064 made the checks without arguments run once per query. The employee rules still asked app_assigned_quote(id) and its sisters about
-- every row, and each call verifies the signed identity token again: with 6,000 quotations one page took 2 to 3 seconds. The rules below
-- read the ids that belong to the employee once and compare each row with that list. The lists use the same joins and the same condition
-- as the one-row checks, so every role sees exactly the rows it saw before.
-- The lists are empty for anybody who is not an employee of the active organisation, also when a function is called directly.
-- COST 1 ROWS 1: with the usual guess of 1,000 rows the planner chose slower plans, even for managers, who never read these lists.
-- The price: a page that opens one record reads the employee's whole lists and takes about 15 to 45 ms longer. Look at this again when
-- there are 50,000 quotations, or when one employee has tens of thousands of enquiries.
-- A list holds for one statement: do not keep a cursor open while app.identity_token changes.
-- The one-row checks stay: the INSERT and UPDATE rules use them, for one row at a time. The organisation rules stay on top of all this.
-- No data is changed, and running this again changes nothing.
CREATE OR REPLACE FUNCTION public.app_my_enquiries() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT e.id FROM public.bd_enquiries e WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND e.assignee_id = (SELECT public.app_user_id())
$$;

CREATE OR REPLACE FUNCTION public.app_my_work() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT w.id FROM public.bd_work_orders w WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;

CREATE OR REPLACE FUNCTION public.app_my_companies() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT e.company_id FROM public.bd_enquiries e WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND e.assignee_id = (SELECT public.app_user_id())
  UNION SELECT w.company_id FROM public.bd_work_orders w WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;

CREATE OR REPLACE FUNCTION public.app_my_quotations() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT q.id FROM public.bd_quotations q JOIN public.bd_enquiries e ON e.id = q.enquiry_id
  WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND e.assignee_id = (SELECT public.app_user_id())
$$;

CREATE OR REPLACE FUNCTION public.app_my_invoices() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT i.id FROM public.bd_invoices i JOIN public.bd_work_orders w ON w.id = i.work_order_id
  WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;

CREATE OR REPLACE FUNCTION public.app_my_payments() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT a.payment_id FROM public.bd_payment_allocations a JOIN public.bd_invoices i ON i.id = a.invoice_id
  JOIN public.bd_work_orders w ON w.id = i.work_order_id WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;

-- Only the application role may call them. Supabase also gives every new function to its own API roles.
REVOKE ALL ON FUNCTION public.app_my_enquiries(), public.app_my_work(), public.app_my_companies(), public.app_my_quotations(), public.app_my_invoices(), public.app_my_payments() FROM PUBLIC;

DO $$
DECLARE
  api_role text;
BEGIN
  FOR api_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.app_my_enquiries(), public.app_my_work(), public.app_my_companies(), public.app_my_quotations(), public.app_my_invoices(), public.app_my_payments() FROM %I', api_role);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_my_enquiries(), public.app_my_work(), public.app_my_companies(), public.app_my_quotations(), public.app_my_invoices(), public.app_my_payments() TO meptor_app;
  END IF;
END $$;

ALTER POLICY bd_companies_select ON public.bd_companies
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_companies())));

ALTER POLICY bd_company_history_select ON public.bd_company_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND company_id IN (SELECT public.app_my_companies())));

ALTER POLICY bd_enquiry_history_select ON public.bd_enquiry_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));

ALTER POLICY bd_follow_ups_select ON public.bd_follow_ups
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));

ALTER POLICY bd_followup_tasks_select ON public.bd_followup_tasks
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));

ALTER POLICY bd_quotations_select ON public.bd_quotations
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));

ALTER POLICY bd_quotation_items_select ON public.bd_quotation_items
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND quotation_id IN (SELECT public.app_my_quotations())));

ALTER POLICY bd_quotation_history_select ON public.bd_quotation_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND quotation_id IN (SELECT public.app_my_quotations())));

ALTER POLICY bd_work_history_select ON public.bd_work_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND work_order_id IN (SELECT public.app_my_work())));

ALTER POLICY bd_invoices_select ON public.bd_invoices
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND work_order_id IN (SELECT public.app_my_work())));

ALTER POLICY bd_payment_allocations_select ON public.bd_payment_allocations
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND invoice_id IN (SELECT public.app_my_invoices())));

ALTER POLICY bd_payments_select ON public.bd_payments
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_payments())));

-- The functions must belong to the owner of the tables, not to "postgres": otherwise the next db:migrate may not replace them and stops.
DO $$
DECLARE
  table_owner name := (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'bd_companies');
  f regprocedure;
BEGIN
  FOR f IN SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname ~ '^app_my_' AND pg_get_userbyid(proowner) <> table_owner LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, table_owner);
  END LOOP;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE EXCEPTION 'Nothing was changed. First run:  GRANT % TO %;  and then this file again.', table_owner, current_user;
END $$;

DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT '6326c08fbfba8668a0ce1843a01e3b48ceb933fde59b7b409c706eb58b091457', 1798000000008
    WHERE (SELECT count(DISTINCT created_at) FROM drizzle.__drizzle_migrations WHERE created_at BETWEEN 1798000000004 AND 1798000000007) = 4
      AND NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at = 1798000000008);
  END IF;
END $$;

COMMIT;

SELECT
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND cmd = 'SELECT' AND qual ~ 'app_my_[a-z]+\(\)') AS rules_changed,
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND cmd = 'SELECT' AND qual ~ 'app_assigned_[a-z]+\(') AS rules_still_checked_per_row,
  (SELECT count(*) FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^app_my_' AND a.grantee <> p.proowner
       AND a.grantee <> coalesce((SELECT oid FROM pg_roles WHERE rolname = 'meptor_app'), 0)) AS callable_by_others,
  (SELECT count(*) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^app_my_'
     AND p.proowner <> (SELECT relowner FROM pg_class WHERE oid = 'public.bd_companies'::regclass)) AS wrong_owner,
  (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE created_at = 1798000000008) AS recorded;

-- ================================================= TO UNDO =================================================
-- Puts the old one-row checks back. Copy the lines from BEGIN; to COMMIT; without the "-- " in front of them, and run them. If it stops with
-- "lock timeout", nothing was changed: run it again. The six new functions may stay: nothing else uses them.
-- The next db:migrate applies 0068 again; tell the developer first if it must stay off.
-- BEGIN;
-- SET LOCAL lock_timeout = '3s';
-- ALTER POLICY bd_companies_select ON public.bd_companies USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_company(id)));
-- ALTER POLICY bd_company_history_select ON public.bd_company_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_company(company_id)));
-- ALTER POLICY bd_enquiry_history_select ON public.bd_enquiry_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_enquiry(enquiry_id)));
-- ALTER POLICY bd_follow_ups_select ON public.bd_follow_ups USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_enquiry(enquiry_id)));
-- ALTER POLICY bd_followup_tasks_select ON public.bd_followup_tasks USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_enquiry(enquiry_id)));
-- ALTER POLICY bd_quotations_select ON public.bd_quotations USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_quote(id)));
-- ALTER POLICY bd_quotation_items_select ON public.bd_quotation_items USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_quote(quotation_id)));
-- ALTER POLICY bd_quotation_history_select ON public.bd_quotation_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_quote(quotation_id)));
-- ALTER POLICY bd_work_history_select ON public.bd_work_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_work(work_order_id)));
-- ALTER POLICY bd_invoices_select ON public.bd_invoices USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_work(work_order_id)));
-- ALTER POLICY bd_payment_allocations_select ON public.bd_payment_allocations USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_invoice(invoice_id)));
-- ALTER POLICY bd_payments_select ON public.bd_payments USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_payment(id)));
-- DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798000000008;
-- COMMIT;
