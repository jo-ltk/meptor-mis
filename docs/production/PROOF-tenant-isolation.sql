-- PROOF, NOT RUN. Shows that the app's database user cannot get around row-level security, and that a user of
-- organisation A sees 0 rows of organisation B. Everything is inside one transaction that ends with ROLLBACK, so nothing is changed.
--
-- Run it with psql as the server's "postgres" user (it has to become meptor_app and read the identity key; the key is never shown):
--   psql "<owner url>" -v ON_ERROR_STOP=1 -v user_a=<user id> -v org_a=<uuid> -v org_b=<uuid> -f docs/production/PROOF-tenant-isolation.sql
-- user_a must be an administrator of A and must NOT be a member of B. Both organisations must have records.
-- Good result: every line of parts 1 to 3 is as described, and part 4 prints only "PASS".

BEGIN;

-- 1. Expected: false, false, 0, false. Not a superuser, no BYPASSRLS, owns no table (an owner is not held by row-level security), not in the owner's role.
SELECT r.rolsuper, r.rolbypassrls,
       (SELECT count(*) FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = 'meptor_app') AS tables_owned,
       pg_has_role('meptor_app', 'meptor_migrator', 'MEMBER') AS is_owner_member
FROM pg_roles r WHERE r.rolname = 'meptor_app';

-- 2. Expected: only identity_verification_keys (false), billing_webhook_events (false) and subscription_plans (true: the public price list).
SELECT c.relname AS table_without_rls, has_table_privilege('meptor_app', c.oid, 'SELECT') AS app_can_read
FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity ORDER BY 1;

-- 3. Expected: false. TODAY IT IS TRUE: the app may replace the key that proves who is asking, so a person holding the app's database
--    password could act as anybody. PROPOSED-force-rls.sql, step 1, closes this.
SELECT has_function_privilege('meptor_app', 'public.app_provision_identity_key(text,text)', 'EXECUTE') AS app_can_replace_identity_key;

-- 4. The same signed identity the app sends (src/db/rls.ts), made here for user A in organisation A.
SELECT set_config('proof.user_a', :'user_a', true) AS user_a, set_config('proof.org_a', :'org_a', true) AS org_a, set_config('proof.org_b', :'org_b', true) AS org_b;
DO $$
DECLARE k record; now_s bigint := extract(epoch FROM statement_timestamp())::bigint; head text; body text;
BEGIN
  SELECT key_id, secret INTO STRICT k FROM public.identity_verification_keys ORDER BY (key_id = 'v1') DESC, key_id LIMIT 1;
  head := translate(encode(convert_to(json_build_object('alg', 'HS256', 'typ', 'JWT', 'kid', k.key_id)::text, 'UTF8'), 'base64'), E'+/=\n', '-_');
  body := translate(encode(convert_to(json_build_object('org_id', current_setting('proof.org_a'), 'iss', 'meptor-mis', 'aud', 'meptor-mis-db',
    'sub', current_setting('proof.user_a'), 'iat', now_s, 'exp', now_s + 120)::text, 'UTF8'), 'base64'), E'+/=\n', '-_');
  PERFORM set_config('proof.token', head || '.' || body || '.' ||
    translate(encode(public.app_hmac_sha256(convert_to(head || '.' || body, 'UTF8'), k.secret), 'base64'), E'+/=\n', '-_'), true);
END $$;

-- How much B really has, counted as "postgres": without this, "0 rows of B" would prove nothing.
DO $$
DECLARE n bigint;
BEGIN
  SELECT (SELECT count(*) FROM public.leads WHERE organisation_id = current_setting('proof.org_b')::uuid)
       + (SELECT count(*) FROM public.bd_companies WHERE organisation_id = current_setting('proof.org_b')::uuid) INTO n;
  IF n = 0 THEN RAISE EXCEPTION 'Organisation B has no records (or this user is held by row-level security itself): choose another one.'; END IF;
  RAISE NOTICE 'Organisation B has % candidates, employers and companies.', n;
END $$;

SET LOCAL ROLE meptor_app;

DO $$
DECLARE t text; mine bigint; other bigint; total bigint := 0; bad int := 0;
  a uuid := current_setting('proof.org_a')::uuid; b uuid := current_setting('proof.org_b')::uuid;
BEGIN
  -- As user A: some rows of A, never one row of any other organisation.
  PERFORM set_config('app.identity_token', current_setting('proof.token'), true);
  IF public.app_verified_claims() IS NULL THEN RAISE EXCEPTION 'The signed identity was not accepted, so nothing was proved.'; END IF;
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_attribute x ON x.attrelid = c.oid AND x.attname = 'organisation_id' AND NOT x.attisdropped
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND has_table_privilege(c.oid, 'SELECT') ORDER BY 1 LOOP
    EXECUTE format('SELECT count(*) FILTER (WHERE organisation_id = $1), count(*) FILTER (WHERE organisation_id IS DISTINCT FROM $1) FROM public.%I', t)
      INTO mine, other USING a;
    total := total + mine;
    IF other > 0 THEN bad := bad + 1; RAISE WARNING 'FAIL %: % rows of another organisation', t, other; END IF;
  END LOOP;
  IF total = 0 THEN RAISE WARNING 'FAIL user A sees no rows at all, so this proves nothing';
  ELSIF bad = 0 THEN RAISE NOTICE 'PASS user A sees % rows of A and 0 rows of any other organisation', total; END IF;

  -- As user A: changing B's rows changes nothing.
  UPDATE public.leads SET updated_at = updated_at WHERE organisation_id = b;
  GET DIAGNOSTICS other = ROW_COUNT;
  IF other = 0 THEN RAISE NOTICE 'PASS user A cannot change a row of B'; ELSE RAISE WARNING 'FAIL user A changed % rows of B', other; END IF;

  -- Without an identity: nothing at all.
  PERFORM set_config('app.identity_token', '', true);
  SELECT (SELECT count(*) FROM public.leads) + (SELECT count(*) FROM public.bd_companies) + (SELECT count(*) FROM public.income_entries) INTO other;
  IF other = 0 THEN RAISE NOTICE 'PASS without an identity 0 rows'; ELSE RAISE WARNING 'FAIL without an identity % rows', other; END IF;

  -- Asking PostgreSQL to leave row-level security out is refused.
  BEGIN
    PERFORM set_config('row_security', 'off', true);
    PERFORM 1 FROM public.leads LIMIT 1;
    RAISE WARNING 'FAIL row-level security could be switched off';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'PASS row-level security cannot be switched off'; END;
END $$;

ROLLBACK;
