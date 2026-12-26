-- PROPOSAL, NOT RUN ANYWHERE. Needs the owner's approval, a backup, and a real migration file (it would be 0068).
--
-- Problem: for an employee, PostgreSQL calls app_assigned_quote(id) and its five sisters once per row, and every call checks the signed
-- identity again. Measured on a local copy (9,000 enquiries, 6,000 quotations, 3,000 companies): 0.2 to 0.8 seconds per table, so an
-- employee's business pages take 2 to 4 seconds. Administrators and managers are not affected.
-- Change: read the employee's own ids once per query and compare with that set. Who may see what stays exactly the same.
-- The old functions stay: the INSERT and UPDATE policies use them, for one row at a time.
-- Expected: each of these reads as fast as bd_enquiries, which already works this way (55 ms for the same employee).

BEGIN;

CREATE OR REPLACE FUNCTION public.app_my_companies() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.company_id FROM public.bd_enquiries e WHERE e.assignee_id = (SELECT public.app_user_id())
  UNION SELECT w.company_id FROM public.bd_work_orders w WHERE w.assignee_id = (SELECT public.app_user_id())
$$;
REVOKE ALL ON FUNCTION public.app_my_companies() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_my_companies() TO meptor_app;

CREATE OR REPLACE FUNCTION public.app_my_enquiries() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT e.id FROM public.bd_enquiries e WHERE e.assignee_id = (SELECT public.app_user_id())
$$;
REVOKE ALL ON FUNCTION public.app_my_enquiries() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_my_enquiries() TO meptor_app;

CREATE OR REPLACE FUNCTION public.app_my_quotations() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT q.id FROM public.bd_quotations q JOIN public.bd_enquiries e ON e.id = q.enquiry_id WHERE e.assignee_id = (SELECT public.app_user_id())
$$;
REVOKE ALL ON FUNCTION public.app_my_quotations() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_my_quotations() TO meptor_app;

CREATE OR REPLACE FUNCTION public.app_my_work() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id FROM public.bd_work_orders w WHERE w.assignee_id = (SELECT public.app_user_id())
$$;
REVOKE ALL ON FUNCTION public.app_my_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_my_work() TO meptor_app;

CREATE OR REPLACE FUNCTION public.app_my_invoices() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT i.id FROM public.bd_invoices i JOIN public.bd_work_orders w ON w.id = i.work_order_id WHERE w.assignee_id = (SELECT public.app_user_id())
$$;
REVOKE ALL ON FUNCTION public.app_my_invoices() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_my_invoices() TO meptor_app;

CREATE OR REPLACE FUNCTION public.app_my_payments() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.payment_id FROM public.bd_payment_allocations a JOIN public.bd_invoices i ON i.id = a.invoice_id
  JOIN public.bd_work_orders w ON w.id = i.work_order_id WHERE w.assignee_id = (SELECT public.app_user_id())
$$;
REVOKE ALL ON FUNCTION public.app_my_payments() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_my_payments() TO meptor_app;

ALTER POLICY bd_companies_select ON public.bd_companies USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_companies())));
ALTER POLICY bd_company_history_select ON public.bd_company_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND company_id IN (SELECT public.app_my_companies())));
ALTER POLICY bd_enquiry_history_select ON public.bd_enquiry_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
ALTER POLICY bd_follow_ups_select ON public.bd_follow_ups USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
ALTER POLICY bd_followup_tasks_select ON public.bd_followup_tasks USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND enquiry_id IN (SELECT public.app_my_enquiries())));
ALTER POLICY bd_quotations_select ON public.bd_quotations USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_quotations())));
ALTER POLICY bd_quotation_items_select ON public.bd_quotation_items USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND quotation_id IN (SELECT public.app_my_quotations())));
ALTER POLICY bd_quotation_history_select ON public.bd_quotation_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND quotation_id IN (SELECT public.app_my_quotations())));
ALTER POLICY bd_invoices_select ON public.bd_invoices USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND work_order_id IN (SELECT public.app_my_work())));
ALTER POLICY bd_work_history_select ON public.bd_work_history USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND work_order_id IN (SELECT public.app_my_work())));
ALTER POLICY bd_payment_allocations_select ON public.bd_payment_allocations USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND invoice_id IN (SELECT public.app_my_invoices())));
ALTER POLICY bd_payments_select ON public.bd_payments USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND id IN (SELECT public.app_my_payments())));

COMMIT;

-- Check afterwards, signed in as an employee: the counts on Business Development, Quotations, Invoices and Payments must be the same as
-- before, and tests/pg/*rls* must pass on a test database.
-- To undo: the same ALTER POLICY lines with the old function, for example
--   ALTER POLICY bd_quotations_select ON public.bd_quotations USING ((SELECT public.app_reads_all()) OR ((SELECT public.app_is_employee()) AND public.app_assigned_quote(id)));
