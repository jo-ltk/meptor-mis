-- Runtime-role access for the pre-Business-Development tables, which had RLS enabled (0001) but no policy.
-- Roles are optional so PGlite / other deployments without them still migrate cleanly.
--  * meptor_auth  : Better Auth only (AUTH_DATABASE_URL). Full access to user/session/account/verification, nothing else.
--  * meptor_app   : general runtime role. Legacy business tables are explicit allow-all for this role: these modules are
--                   authorised in the application layer (as before RLS was enabled), not per-row in the database. It gets
--                   NO policy on session/account/verification, so a leaked runtime credential cannot read sessions or password hashes.
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN
    FOREACH t IN ARRAY ARRAY['user','session','account','verification'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_auth_all', t);
      EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO meptor_auth USING (true) WITH CHECK (true)', t || '_auth_all', t);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    FOREACH t IN ARRAY ARRAY['settings','stage_definitions','stage_aliases','lead_sources','source_aliases','lookup_values','exchange_rates',
      'import_mappings','import_batches','import_rows','import_row_issues','leads','hr_service_leads','lead_snapshots','lead_stage_events',
      'income_entries','income_payments','targets'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_runtime_all', t);
      EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO meptor_app USING (true) WITH CHECK (true)', t || '_runtime_all', t);
    END LOOP;
  END IF;
END $$;
