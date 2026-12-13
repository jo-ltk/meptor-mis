-- Runtime-role policies for legacy tables that had RLS enabled (0001) but no policy, which denied every non-owner role.
-- audit_logs: append-only. Any signed-in active user may INSERT an entry attributed to THEMSELVES; only admins may read it;
-- no UPDATE/DELETE policy exists, so history cannot be altered or removed by the app role.
DROP POLICY IF EXISTS "audit_logs_insert" ON "audit_logs";
--> statement-breakpoint
CREATE POLICY "audit_logs_insert" ON "audit_logs" FOR INSERT WITH CHECK (app_any_role() AND user_id = app_user_id());
--> statement-breakpoint
DROP POLICY IF EXISTS "audit_logs_select" ON "audit_logs";
--> statement-breakpoint
CREATE POLICY "audit_logs_select" ON "audit_logs" FOR SELECT USING (app_is_admin());
--> statement-breakpoint
-- "user" also had RLS enabled with no policy, so the runtime role could not even look up an assignee. Signed-in, active
-- users may READ the directory (names/roles are shown in assignment lists). No INSERT/UPDATE/DELETE policy: the runtime
-- role cannot create, edit, promote or remove accounts through this path.
DROP POLICY IF EXISTS "user_directory_select" ON "user";
--> statement-breakpoint
CREATE POLICY "user_directory_select" ON "user" FOR SELECT USING (app_any_role());
--> statement-breakpoint
-- Invoices and payments are append-only, but the money code serialises concurrent writers with SELECT ... FOR UPDATE, which
-- PostgreSQL authorises through UPDATE rights. These LOCK-ONLY policies let staff take the row lock while WITH CHECK (false)
-- makes any real UPDATE fail, so the rows still can never be changed. (The role also gets only UPDATE(id); see setup SQL.)
DROP POLICY IF EXISTS "bd_invoices_lock" ON "bd_invoices";
--> statement-breakpoint
CREATE POLICY "bd_invoices_lock" ON "bd_invoices" FOR UPDATE USING (app_is_staff()) WITH CHECK (false);
--> statement-breakpoint
DROP POLICY IF EXISTS "bd_payments_lock" ON "bd_payments";
--> statement-breakpoint
CREATE POLICY "bd_payments_lock" ON "bd_payments" FOR UPDATE USING (app_is_staff()) WITH CHECK (false);
