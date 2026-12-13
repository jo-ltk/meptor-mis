-- Issued invoices may be corrected (invoice number, invoice date, due date, amount) by Admin / MIS Manager, but only
-- while no payment has ever been allocated to them. Once money is applied the invoice is final again and corrections
-- go through payment reversals, as before. Payments and allocations stay append-only.
-- Replaces the lock-only invoice policy from 0007 (WITH CHECK (false)). The runtime role additionally needs
-- UPDATE on the four editable columns: see docs/production/03-grants-after-migration.sql.
-- Uses only core functions (no pgcrypto - see 0013).
CREATE OR REPLACE FUNCTION public.app_invoice_has_allocations(iid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.bd_payment_allocations a WHERE a.invoice_id = iid)
$$;
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_invoices_lock" ON "bd_invoices";
--> statement-breakpoint
-- USING keeps the SELECT ... FOR UPDATE row locks the money code relies on; WITH CHECK allows a real update only for
-- staff and only while the invoice has no allocations.
CREATE POLICY "bd_invoices_lock" ON "bd_invoices" FOR UPDATE USING (app_is_staff())
  WITH CHECK (app_is_staff() AND NOT public.app_invoice_has_allocations(id));
--> statement-breakpoint
-- Defence in depth for the runtime role: identity, ownership and currency never change, and nothing changes once a
-- payment is allocated. The table owner (migrations, maintenance) and superusers are not restricted.
CREATE OR REPLACE FUNCTION public.app_guard_invoice_correction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.company_id, NEW.work_order_id, NEW.currency, NEW.status, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.company_id, OLD.work_order_id, OLD.currency, OLD.status, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'only the invoice number, dates and amount can be corrected' USING ERRCODE = '42501';
  END IF;
  IF NEW IS DISTINCT FROM OLD AND public.app_invoice_has_allocations(OLD.id) THEN
    RAISE EXCEPTION 'an invoice with allocated payments cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "bd_invoices_correction_guard" ON "bd_invoices";
--> statement-breakpoint
CREATE TRIGGER "bd_invoices_correction_guard" BEFORE UPDATE ON "bd_invoices" FOR EACH ROW EXECUTE FUNCTION public.app_guard_invoice_correction();
