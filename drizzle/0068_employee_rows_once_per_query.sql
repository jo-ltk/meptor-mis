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
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_my_work() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT w.id FROM public.bd_work_orders w WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_my_companies() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT e.company_id FROM public.bd_enquiries e WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND e.assignee_id = (SELECT public.app_user_id())
  UNION SELECT w.company_id FROM public.bd_work_orders w WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_my_quotations() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT q.id FROM public.bd_quotations q JOIN public.bd_enquiries e ON e.id = q.enquiry_id
  WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND e.assignee_id = (SELECT public.app_user_id())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_my_invoices() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT i.id FROM public.bd_invoices i JOIN public.bd_work_orders w ON w.id = i.work_order_id
  WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_my_payments() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public COST 1 ROWS 1 AS $$
  SELECT a.payment_id FROM public.bd_payment_allocations a JOIN public.bd_invoices i ON i.id = a.invoice_id
  JOIN public.bd_work_orders w ON w.id = i.work_order_id WHERE (SELECT public.app_is_employee()) AND (SELECT public.app_current_org_id()) IS NOT NULL
    AND w.assignee_id = (SELECT public.app_user_id())
$$;
--> statement-breakpoint
-- Only the application role may call them. Supabase also gives every new function to its own API roles.
REVOKE ALL ON FUNCTION public.app_my_enquiries(), public.app_my_work(), public.app_my_companies(), public.app_my_quotations(), public.app_my_invoices(), public.app_my_payments() FROM PUBLIC;
--> statement-breakpoint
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
--> statement-breakpoint
ALTER POLICY bd_companies_select ON public.bd_companies
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_companies())));
--> statement-breakpoint
ALTER POLICY bd_company_history_select ON public.bd_company_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND company_id IN (SELECT public.app_my_companies())));
--> statement-breakpoint
ALTER POLICY bd_enquiry_history_select ON public.bd_enquiry_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
--> statement-breakpoint
ALTER POLICY bd_follow_ups_select ON public.bd_follow_ups
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
--> statement-breakpoint
ALTER POLICY bd_followup_tasks_select ON public.bd_followup_tasks
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
--> statement-breakpoint
ALTER POLICY bd_quotations_select ON public.bd_quotations
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
--> statement-breakpoint
ALTER POLICY bd_quotation_items_select ON public.bd_quotation_items
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND quotation_id IN (SELECT public.app_my_quotations())));
--> statement-breakpoint
ALTER POLICY bd_quotation_history_select ON public.bd_quotation_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND quotation_id IN (SELECT public.app_my_quotations())));
--> statement-breakpoint
ALTER POLICY bd_work_history_select ON public.bd_work_history
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND work_order_id IN (SELECT public.app_my_work())));
--> statement-breakpoint
ALTER POLICY bd_invoices_select ON public.bd_invoices
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND work_order_id IN (SELECT public.app_my_work())));
--> statement-breakpoint
ALTER POLICY bd_payment_allocations_select ON public.bd_payment_allocations
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND invoice_id IN (SELECT public.app_my_invoices())));
--> statement-breakpoint
ALTER POLICY bd_payments_select ON public.bd_payments
  USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_payments())));
