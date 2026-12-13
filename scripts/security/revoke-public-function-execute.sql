-- Phase 9 remediation (finding P9-DB-PUBLIC-EXEC): revoke implicit PUBLIC EXECUTE on SECURITY DEFINER helpers.
-- Safe: these functions are used inside RLS policies; app role retains its explicit grants; fail-closed token checks unchanged.
-- Apply as schema owner on a disposable database first, re-run tests, then apply to production in a reviewed migration.
REVOKE ALL ON FUNCTION public.app_user_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_assigned_company(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_assigned_enquiry(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_assigned_work(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_assigned_invoice(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_assigned_payment(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_assigned_quote(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.app_invoice_has_allocations(uuid) FROM PUBLIC;

-- Ensure the runtime role keeps EXECUTE (these helpers run inside RLS policies for meptor_app):
GRANT EXECUTE ON FUNCTION public.app_user_role() TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_assigned_company(uuid) TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_assigned_enquiry(uuid) TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_assigned_work(uuid) TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_assigned_invoice(uuid) TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_assigned_payment(uuid) TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_assigned_quote(uuid) TO meptor_app;
GRANT EXECUTE ON FUNCTION public.app_invoice_has_allocations(uuid) TO meptor_app;
