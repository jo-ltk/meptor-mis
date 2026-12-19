-- =====================================================================================================
-- Meptor MIS - APPLY migration 0056 only (BD archive)
-- =====================================================================================================
-- WHY: enables archiving (soft delete) for Business Development records only. This is the ONLY
-- feature that needs 0056: Vacancies (0052) and Team & permissions (0053) work without it, and a
-- pending 0056 must never block them. Apply docs/production/APPLY-0052-0055.sql first if those
-- pages still show setup pending.
--
-- HOW TO RUN (pick one):
--   1. Supabase dashboard -> SQL Editor -> paste this whole file -> Run. (Runs as "postgres".)
--   2. Or from a trusted shell:  psql "<migration/owner connection string>" -f APPLY-0056.sql
-- Take/confirm a backup first, as with any production migration.
--
-- SAFE TO RE-RUN: every statement is idempotent. It also records 0056 in
-- drizzle.__drizzle_migrations (exact file hash), so a later `pnpm db:migrate` will not try to
-- apply it again. No business data is read, changed or deleted.
--
-- AFTER RUNNING: the final SELECT must show all six archived_at columns present, app-role access
-- true, and journal_rows_0056 = 1. Then BD archiving is available to administrators.
-- If a statement errors, nothing is committed (single transaction) - send the error to the admin.
-- =====================================================================================================

BEGIN;

-- -------------------------------------------------------------------------------------
-- Migration 0056: drizzle/0056_bd_archive.sql (BD archive columns + guards + grants)
-- -------------------------------------------------------------------------------------
-- Soft delete (archive) for Business Development records: companies, enquiries, quotations, work orders,
-- invoices and payments. An archived record keeps its row, history and audit trail, but leaves lists,
-- totals, reports and exports (the application filters archived_at IS NULL once this migration is applied;
-- before it, BD queries select explicit column maps that omit these columns, so nothing breaks).
-- Archiving a company cascade-archives its chain in the application. Only a verified Admin may change
-- archive state through the runtime role (guard trigger, mirroring 0014 for leads).
-- Uses only core functions (no pgcrypto - see 0013). Idempotent: safe to re-run.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS archived_at timestamp with time zone', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS archived_by text', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS archive_reason text', t);
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (archived_by) REFERENCES public."user"(id) ON DELETE set null ON UPDATE no action', t, t || '_archived_by_user_id_fk');
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (archive_reason IS NULL OR char_length(archive_reason) <= 500)', t, t || '_archive_reason_len');
    EXCEPTION WHEN duplicate_object THEN NULL; END;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I USING btree (archived_at) WHERE archived_at IS NOT NULL', t || '_archived_idx', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Defence in depth on top of the staff UPDATE policies: through the runtime role only a verified Admin may
-- change archive state, and only in their own name. The table owner (migrations, maintenance) and
-- superusers are not restricted.
CREATE OR REPLACE FUNCTION public.app_guard_bd_archive() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL OR NEW.archive_reason IS NOT NULL THEN
      RAISE EXCEPTION 'new Business Development records cannot be created archived' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.archived_at, NEW.archived_by, NEW.archive_reason) IS DISTINCT FROM (OLD.archived_at, OLD.archived_by, OLD.archive_reason) THEN
    IF NOT public.app_is_admin() THEN
      RAISE EXCEPTION 'only an administrator can archive or restore Business Development records' USING ERRCODE = '42501';
    END IF;
    IF NEW.archived_at IS NOT NULL AND NEW.archived_by IS DISTINCT FROM public.app_user_id() THEN
      RAISE EXCEPTION 'an archive must be attributed to the acting administrator' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_archive_guard', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.app_guard_bd_archive()', t || '_archive_guard', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Payments stay append-only: the only UPDATE ever allowed is the archive trio (admin-guarded above).
CREATE OR REPLACE FUNCTION public.app_guard_payment_archive_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.organisation_id, NEW.company_id, NEW.payment_date, NEW.amount_minor, NEW.currency, NEW.method,
      NEW.reference, NEW.notes, NEW.idempotency_key, NEW.reverses_payment_id, NEW.recorded_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organisation_id, OLD.company_id, OLD.payment_date, OLD.amount_minor, OLD.currency, OLD.method,
      OLD.reference, OLD.notes, OLD.idempotency_key, OLD.reverses_payment_id, OLD.recorded_by, OLD.created_at) THEN
    RAISE EXCEPTION 'payments are append-only; only archiving may change a payment row' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "bd_payments_archive_only_guard" ON "bd_payments";
--> statement-breakpoint
CREATE TRIGGER "bd_payments_archive_only_guard" BEFORE UPDATE ON "bd_payments"
  FOR EACH ROW EXECUTE FUNCTION public.app_guard_payment_archive_only();
--> statement-breakpoint
-- Invoices: identity/ownership/currency/status never change; the four correctable columns change only while
-- no payment is allocated (0015); the archive trio may change either way so a QA chain with payments can be
-- archived (admin-guarded above). Replaces the 0015 guard, which blocked every change once allocated.
CREATE OR REPLACE FUNCTION public.app_guard_invoice_correction() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.organisation_id, NEW.company_id, NEW.work_order_id, NEW.currency, NEW.status, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.organisation_id, OLD.company_id, OLD.work_order_id, OLD.currency, OLD.status, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'only the invoice number, dates, amount and archive state can change' USING ERRCODE = '42501';
  END IF;
  IF (NEW.invoice_number, NEW.invoice_date, NEW.due_date, NEW.amount_minor)
       IS DISTINCT FROM (OLD.invoice_number, OLD.invoice_date, OLD.due_date, OLD.amount_minor)
     AND public.app_invoice_has_allocations(OLD.id) THEN
    RAISE EXCEPTION 'an invoice with allocated payments cannot be corrected' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
-- The lock policies (0007/0015) refused real updates; the guard triggers above now enforce exactly what may
-- change, so staff UPDATE is allowed through RLS (archive changes additionally need Admin, per the guard).
DROP POLICY IF EXISTS "bd_invoices_lock" ON "bd_invoices";
--> statement-breakpoint
CREATE POLICY "bd_invoices_lock" ON "bd_invoices" FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payments_lock" ON "bd_payments";
--> statement-breakpoint
CREATE POLICY "bd_payments_lock" ON "bd_payments" FOR UPDATE USING (app_is_staff()) WITH CHECK (app_is_staff());
--> statement-breakpoint
-- Runtime role needs UPDATE on the archive columns of the two append-only tables (column grants; the rest
-- of bd_invoices/bd_payments stays locked down as in docs/production/03-grants-after-migration.sql).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT UPDATE (archived_at, archived_by, archive_reason) ON public.bd_invoices, public.bd_payments TO meptor_app;
  END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- Record 0056 in the Drizzle journal (hash = sha256 of the migration file, created_at = its
-- journal timestamp) so `pnpm db:migrate` treats it as applied. Skipped if the journal table
-- does not exist; a row already present is left alone.
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT 'ef0cf6cd7fcc9af275d4138e29e6ca3c5be19abf9e06d2bb866b5da70f9e9d34', 1796400000023 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = 'ef0cf6cd7fcc9af275d4138e29e6ca3c5be19abf9e06d2bb866b5da70f9e9d34'); -- 0056
  END IF;
END $$;

COMMIT;

-- Verification (read-only): expect 6 archived_at columns, app-role access true, journal count 1.
SELECT
  (SELECT count(*) FROM pg_class c
     JOIN pg_namespace ns ON ns.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'archived_at' AND NOT a.attisdropped
    WHERE ns.nspname = 'public'
      AND c.relname IN ('bd_companies','bd_enquiries','bd_quotations','bd_work_orders','bd_invoices','bd_payments')
  ) AS bd_archive_columns,
  (EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app')
    AND has_column_privilege('meptor_app', 'public.bd_invoices', 'archived_at', 'UPDATE')
    AND has_column_privilege('meptor_app', 'public.bd_payments', 'archived_at', 'UPDATE')) AS app_can_archive_bd,
  (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE created_at = 1796400000023) AS journal_rows_0056;
