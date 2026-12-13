-- Phase 9.1 remediation.
-- P9-DB-PUBLIC-EXEC: 8 SECURITY DEFINER helper functions were created without REVOKE ... FROM PUBLIC
-- (proacl NULL => EXECUTE TO PUBLIC). Not exploitable (fail-closed signed identity) but violates the
-- "no PUBLIC grants / restricted function execution" invariant. Revoke PUBLIC; grant only intended roles.
-- Re-run tests/pg + security-postgres-check after applying.

REVOKE ALL ON FUNCTION public.app_user_role() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_assigned_company(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_assigned_enquiry(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_assigned_work(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_assigned_invoice(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_assigned_payment(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_assigned_quote(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_invoice_has_allocations(uuid) FROM PUBLIC;
--> statement-breakpoint

-- Ensure the runtime app role keeps EXECUTE (these helpers run inside RLS policies for meptor_app).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_user_role() TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_assigned_company(uuid) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_assigned_enquiry(uuid) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_assigned_work(uuid) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_assigned_invoice(uuid) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_assigned_payment(uuid) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_assigned_quote(uuid) TO meptor_app;
    GRANT EXECUTE ON FUNCTION public.app_invoice_has_allocations(uuid) TO meptor_app;
  END IF;
END $$;
