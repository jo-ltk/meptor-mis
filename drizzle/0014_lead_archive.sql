-- Soft delete (archive) for recruitment records. An archived lead keeps its row, stage history, snapshots and the
-- append-only audit trail, but leaves reports, lists and exports. Restoring clears the three columns.
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "archived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "archived_by" text;
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "archive_reason" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "leads" ADD CONSTRAINT "leads_archived_by_user_id_fk" FOREIGN KEY ("archived_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "leads" ADD CONSTRAINT "leads_archive_reason_len" CHECK ("archive_reason" IS NULL OR char_length("archive_reason") <= 500);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_archived_idx" ON "leads" USING btree ("archived_at") WHERE "archived_at" is not null;
--> statement-breakpoint
-- Defence in depth on top of the staff UPDATE policy from 0013: through the runtime role only a verified Admin may change
-- archive state, and only in their own name. The table owner (migrations, maintenance) and superusers are not restricted.
-- Uses only core functions (no pgcrypto - see 0013).
CREATE OR REPLACE FUNCTION public.app_guard_lead_archive() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.archived_at IS NOT NULL OR NEW.archived_by IS NOT NULL OR NEW.archive_reason IS NOT NULL THEN
      RAISE EXCEPTION 'new recruitment records cannot be created archived' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.archived_at, NEW.archived_by, NEW.archive_reason) IS DISTINCT FROM (OLD.archived_at, OLD.archived_by, OLD.archive_reason) THEN
    IF NOT public.app_is_admin() THEN
      RAISE EXCEPTION 'only an administrator can archive or restore recruitment records' USING ERRCODE = '42501';
    END IF;
    IF NEW.archived_at IS NOT NULL AND NEW.archived_by IS DISTINCT FROM public.app_user_id() THEN
      RAISE EXCEPTION 'an archive must be attributed to the acting administrator' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "leads_archive_guard" ON "leads";
--> statement-breakpoint
CREATE TRIGGER "leads_archive_guard" BEFORE INSERT OR UPDATE ON "leads" FOR EACH ROW EXECUTE FUNCTION public.app_guard_lead_archive();
