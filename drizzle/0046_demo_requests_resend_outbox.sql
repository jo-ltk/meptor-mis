ALTER TABLE public.demo_request_submissions
  DROP CONSTRAINT IF EXISTS demo_request_submissions_status_check;
--> statement-breakpoint
UPDATE public.demo_request_submissions SET status = 'processing' WHERE status = 'delivering';
--> statement-breakpoint
UPDATE public.demo_request_submissions SET status = 'received' WHERE status = 'delivered';
--> statement-breakpoint
ALTER TABLE public.demo_request_submissions
  ADD CONSTRAINT demo_request_submissions_status_check CHECK (status IN ('processing', 'received'));
--> statement-breakpoint
CREATE TABLE public.demo_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  phone text,
  company text NOT NULL,
  team_size text,
  message text,
  intent text NOT NULL DEFAULT 'demo' CHECK (intent IN ('demo', 'buy')),
  modules jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'qualified', 'rejected')),
  email_delivery_status text NOT NULL DEFAULT 'pending' CHECK (email_delivery_status IN ('pending', 'sending', 'sent', 'failed')),
  idempotency_key uuid NOT NULL UNIQUE,
  email_provider_id text,
  email_last_error text,
  email_attempts integer NOT NULL DEFAULT 0 CHECK (email_attempts >= 0),
  email_last_attempt_at timestamptz,
  email_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX demo_requests_created_at_idx ON public.demo_requests (created_at DESC);
--> statement-breakpoint
CREATE INDEX demo_requests_status_idx ON public.demo_requests (status, created_at DESC);
--> statement-breakpoint
CREATE INDEX demo_requests_email_status_idx ON public.demo_requests (email_delivery_status, created_at DESC);
--> statement-breakpoint
ALTER TABLE public.demo_requests ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON TABLE public.demo_requests FROM PUBLIC;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE public.demo_requests FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE public.demo_requests FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.demo_requests TO meptor_app;
    CREATE POLICY demo_requests_app ON public.demo_requests FOR ALL TO meptor_app USING (true) WITH CHECK (true);
  END IF;
END $$;
