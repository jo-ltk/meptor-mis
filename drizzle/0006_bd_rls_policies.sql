-- Business Development database-level authorisation (RLS policies).
-- Identity: the server sets the transaction-local setting app.user_id (set_config(..., true)) from the verified
-- Better Auth session. The ROLE is never taken from the client or from a setting: app_user_role() looks it up in "user".
-- No context / unknown / banned user => app_user_role() is NULL => every policy below evaluates false (default deny).
-- FORCE ROW LEVEL SECURITY is intentionally NOT used: the migration role owns the tables and must bypass RLS (migrations,
-- seeding, SECURITY DEFINER helpers). The runtime role is a non-owner without BYPASSRLS, so RLS always applies to it.
-- A superuser/owner connection (PGlite, local dev) bypasses RLS by design; see artifacts/release-qa/POSTGRES_TEST_SETUP.md.

CREATE OR REPLACE FUNCTION app_user_id() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT nullif(current_setting('app.user_id', true), '') $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_user_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT u.role FROM public."user" u WHERE u.id = public.app_user_id() AND coalesce(u.banned, false) = false $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_is_staff() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_is_admin() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_reads_all() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager','viewer'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_is_employee() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('employee'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_any_role() RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$ SELECT coalesce(public.app_user_role() IN ('admin','manager','employee','viewer'), false) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_assigned_enquiry(eid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT EXISTS (SELECT 1 FROM public.bd_enquiries e WHERE e.id = eid AND e.assignee_id = public.app_user_id()) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_assigned_work(wid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT EXISTS (SELECT 1 FROM public.bd_work_orders w WHERE w.id = wid AND w.assignee_id = public.app_user_id()) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_assigned_company(cid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT EXISTS (SELECT 1 FROM public.bd_enquiries e WHERE e.company_id = cid AND e.assignee_id = public.app_user_id()) OR EXISTS (SELECT 1 FROM public.bd_work_orders w WHERE w.company_id = cid AND w.assignee_id = public.app_user_id()) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_assigned_invoice(iid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT EXISTS (SELECT 1 FROM public.bd_invoices i JOIN public.bd_work_orders w ON w.id = i.work_order_id WHERE i.id = iid AND w.assignee_id = public.app_user_id()) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_assigned_payment(pid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT EXISTS (SELECT 1 FROM public.bd_payment_allocations a JOIN public.bd_invoices i ON i.id = a.invoice_id JOIN public.bd_work_orders w ON w.id = i.work_order_id WHERE a.payment_id = pid AND w.assignee_id = public.app_user_id()) $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_assigned_quote(qid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$ SELECT EXISTS (SELECT 1 FROM public.bd_quotations q JOIN public.bd_enquiries e ON e.id = q.enquiry_id WHERE q.id = qid AND e.assignee_id = public.app_user_id()) $$;
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_companies_select" ON "bd_companies";
--> statement-breakpoint
CREATE POLICY "bd_companies_select" ON "bd_companies" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_company(id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_companies_insert" ON "bd_companies";
--> statement-breakpoint
CREATE POLICY "bd_companies_insert" ON "bd_companies" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_companies_update" ON "bd_companies";
--> statement-breakpoint
CREATE POLICY "bd_companies_update" ON "bd_companies" FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_service_types_select" ON "bd_service_types";
--> statement-breakpoint
CREATE POLICY "bd_service_types_select" ON "bd_service_types" FOR SELECT USING (app_any_role());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_service_types_insert" ON "bd_service_types";
--> statement-breakpoint
CREATE POLICY "bd_service_types_insert" ON "bd_service_types" FOR INSERT WITH CHECK (app_is_admin());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_service_types_update" ON "bd_service_types";
--> statement-breakpoint
CREATE POLICY "bd_service_types_update" ON "bd_service_types" FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_lead_sources_select" ON "bd_lead_sources";
--> statement-breakpoint
CREATE POLICY "bd_lead_sources_select" ON "bd_lead_sources" FOR SELECT USING (app_any_role());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_lead_sources_insert" ON "bd_lead_sources";
--> statement-breakpoint
CREATE POLICY "bd_lead_sources_insert" ON "bd_lead_sources" FOR INSERT WITH CHECK (app_is_admin());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_lead_sources_update" ON "bd_lead_sources";
--> statement-breakpoint
CREATE POLICY "bd_lead_sources_update" ON "bd_lead_sources" FOR UPDATE USING (app_is_admin()) WITH CHECK (app_is_admin());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_enquiries_select" ON "bd_enquiries";
--> statement-breakpoint
CREATE POLICY "bd_enquiries_select" ON "bd_enquiries" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND assignee_id = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_enquiries_insert" ON "bd_enquiries";
--> statement-breakpoint
CREATE POLICY "bd_enquiries_insert" ON "bd_enquiries" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_enquiries_update" ON "bd_enquiries";
--> statement-breakpoint
CREATE POLICY "bd_enquiries_update" ON "bd_enquiries" FOR UPDATE USING (app_is_staff() OR (app_is_employee() AND assignee_id = public.app_user_id())) WITH CHECK (app_is_staff() OR (app_is_employee() AND assignee_id = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_follow_ups_select" ON "bd_follow_ups";
--> statement-breakpoint
CREATE POLICY "bd_follow_ups_select" ON "bd_follow_ups" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_follow_ups_insert" ON "bd_follow_ups";
--> statement-breakpoint
CREATE POLICY "bd_follow_ups_insert" ON "bd_follow_ups" FOR INSERT WITH CHECK (app_is_staff() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id) AND performed_by = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_followup_tasks_select" ON "bd_followup_tasks";
--> statement-breakpoint
CREATE POLICY "bd_followup_tasks_select" ON "bd_followup_tasks" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_followup_tasks_insert" ON "bd_followup_tasks";
--> statement-breakpoint
CREATE POLICY "bd_followup_tasks_insert" ON "bd_followup_tasks" FOR INSERT WITH CHECK (app_is_staff() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id) AND created_by = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_followup_tasks_update" ON "bd_followup_tasks";
--> statement-breakpoint
CREATE POLICY "bd_followup_tasks_update" ON "bd_followup_tasks" FOR UPDATE USING (app_is_staff() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id))) WITH CHECK (app_is_staff() OR (app_is_employee() AND app_assigned_enquiry(enquiry_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotations_select" ON "bd_quotations";
--> statement-breakpoint
CREATE POLICY "bd_quotations_select" ON "bd_quotations" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_quote(id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotations_insert" ON "bd_quotations";
--> statement-breakpoint
CREATE POLICY "bd_quotations_insert" ON "bd_quotations" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotations_update" ON "bd_quotations";
--> statement-breakpoint
CREATE POLICY "bd_quotations_update" ON "bd_quotations" FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotation_history_select" ON "bd_quotation_history";
--> statement-breakpoint
CREATE POLICY "bd_quotation_history_select" ON "bd_quotation_history" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_quote(quotation_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_quotation_history_insert" ON "bd_quotation_history";
--> statement-breakpoint
CREATE POLICY "bd_quotation_history_insert" ON "bd_quotation_history" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_work_orders_select" ON "bd_work_orders";
--> statement-breakpoint
CREATE POLICY "bd_work_orders_select" ON "bd_work_orders" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND assignee_id = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_work_orders_insert" ON "bd_work_orders";
--> statement-breakpoint
CREATE POLICY "bd_work_orders_insert" ON "bd_work_orders" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_work_orders_update" ON "bd_work_orders";
--> statement-breakpoint
CREATE POLICY "bd_work_orders_update" ON "bd_work_orders" FOR UPDATE USING (app_is_staff() OR (app_is_employee() AND assignee_id = public.app_user_id())) WITH CHECK (app_is_staff() OR (app_is_employee() AND assignee_id = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_work_history_select" ON "bd_work_history";
--> statement-breakpoint
CREATE POLICY "bd_work_history_select" ON "bd_work_history" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_work(work_order_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_work_history_insert" ON "bd_work_history";
--> statement-breakpoint
CREATE POLICY "bd_work_history_insert" ON "bd_work_history" FOR INSERT WITH CHECK (app_is_staff() OR (app_is_employee() AND app_assigned_work(work_order_id) AND actor_id = public.app_user_id()));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_invoices_select" ON "bd_invoices";
--> statement-breakpoint
CREATE POLICY "bd_invoices_select" ON "bd_invoices" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_work(work_order_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_invoices_insert" ON "bd_invoices";
--> statement-breakpoint
CREATE POLICY "bd_invoices_insert" ON "bd_invoices" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payments_select" ON "bd_payments";
--> statement-breakpoint
CREATE POLICY "bd_payments_select" ON "bd_payments" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_payment(id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payments_insert" ON "bd_payments";
--> statement-breakpoint
CREATE POLICY "bd_payments_insert" ON "bd_payments" FOR INSERT WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payment_allocations_select" ON "bd_payment_allocations";
--> statement-breakpoint
CREATE POLICY "bd_payment_allocations_select" ON "bd_payment_allocations" FOR SELECT USING (app_reads_all() OR (app_is_employee() AND app_assigned_invoice(invoice_id)));
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payment_allocations_insert" ON "bd_payment_allocations";
--> statement-breakpoint
CREATE POLICY "bd_payment_allocations_insert" ON "bd_payment_allocations" FOR INSERT WITH CHECK (app_is_staff());
