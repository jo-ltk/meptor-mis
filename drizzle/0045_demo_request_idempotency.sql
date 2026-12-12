CREATE TABLE IF NOT EXISTS public.demo_request_submissions (
  idempotency_key uuid PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('delivering', 'delivered')),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE public.demo_request_submissions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    REVOKE ALL ON TABLE public.demo_request_submissions FROM PUBLIC;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.demo_request_submissions TO meptor_app;
    CREATE POLICY demo_request_submissions_app ON public.demo_request_submissions FOR ALL TO meptor_app USING (true) WITH CHECK (true);
  END IF;
END $$;
