-- Phase 9.1 remediation — app-wide API rate limiting (shared/database-backed; not in-memory for serverless).
CREATE TABLE IF NOT EXISTS public.app_rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.app_rate_limits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    REVOKE ALL ON TABLE public.app_rate_limits FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.app_rate_limits TO meptor_app;
    DROP POLICY IF EXISTS app_rate_limits_app ON public.app_rate_limits;
    CREATE POLICY app_rate_limits_app ON public.app_rate_limits FOR ALL TO meptor_app USING (true) WITH CHECK (true);
  END IF;
END $$;
