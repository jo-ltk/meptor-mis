-- Permanent delete of ARCHIVED Business Development records (admin only, from the Archived tab).
-- Until now bd_* tables had no DELETE policy and the runtime role had DELETE revoked (append-only), so a
-- QA/test chain could be archived but never removed. This migration opens exactly one door:
--   * DELETE policies on the six archived tables plus their history/item/follow-up/allocation children,
--     usable only by a verified Admin (app_is_admin(), 0013). The restrictive tenant-isolation policies
--     (0020) still apply on top, so an admin can only delete their own organisation's rows.
--   * A guard trigger on the six main tables: through the runtime role a row may be deleted only while it
--     is archived (archived_at set) and only by an admin — an active record can never be deleted directly,
--     whatever the application does. The table owner (migrations, maintenance) is not restricted.
--   * DELETE grants for meptor_app on those tables when the role exists (docs/production/03 re-grants the
--     same set after its broad bd_* revoke).
-- The application additionally refuses when any descendant is still active, asks for confirmation, and
-- writes an audit snapshot before the rows go. Idempotent: safe to re-run.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments',
    'bd_follow_ups','bd_followup_tasks','bd_quotation_items','bd_company_history','bd_enquiry_history',
    'bd_quotation_history','bd_work_history','bd_payment_allocations'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_archived_delete', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (public.app_is_admin())', t || '_archived_delete', t);
  END LOOP;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_guard_bd_archived_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN OLD;
  END IF;
  IF NOT public.app_is_admin() THEN
    RAISE EXCEPTION 'only an administrator can permanently delete Business Development records' USING ERRCODE = '42501';
  END IF;
  IF OLD.archived_at IS NULL THEN
    RAISE EXCEPTION 'only archived Business Development records can be permanently deleted' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_archived_delete_guard', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.app_guard_bd_archived_delete()', t || '_archived_delete_guard', t);
  END LOOP;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT DELETE ON public.bd_companies, public.bd_enquiries, public.bd_quotations, public.bd_work_orders,
      public.bd_invoices, public.bd_payments, public.bd_follow_ups, public.bd_followup_tasks,
      public.bd_quotation_items, public.bd_company_history, public.bd_enquiry_history,
      public.bd_quotation_history, public.bd_work_history, public.bd_payment_allocations TO meptor_app;
  END IF;
END $$;
