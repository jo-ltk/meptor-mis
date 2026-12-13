-- Login rate limiting that works on serverless hosting (counters shared through the database, not instance memory).
CREATE TABLE IF NOT EXISTS "rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rate_limit_key_unique" ON "rate_limit" USING btree ("key");--> statement-breakpoint
ALTER TABLE "rate_limit" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Only the auth role may use it (meptor_app has no policy, so it sees nothing). Roles are optional (PGlite).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN
    DROP POLICY IF EXISTS "rate_limit_auth_all" ON "rate_limit";
    CREATE POLICY "rate_limit_auth_all" ON "rate_limit" FOR ALL TO meptor_auth USING (true) WITH CHECK (true);
  END IF;
END $$;
