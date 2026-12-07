-- A-04 disposable-test DBA setup for Razorpay webhook role.
-- RUN ONLY on the isolated disposable test database meptor_mis_test.
-- Run as a privileged DBA/superuser connection. Do NOT run in production.
-- Do NOT embed passwords or connection strings in this file.



DO $$
DECLARE
  db text := current_database();
  r record;
  bad text := '';
BEGIN
  IF db IS DISTINCT FROM 'meptor_mis_test' THEN
    RAISE EXCEPTION 'REFUSED: this script may run only on disposable database meptor_mis_test (current=%).', db;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_webhook') THEN
    SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication, rolcanlogin
      INTO r
      FROM pg_roles WHERE rolname = 'meptor_webhook';
    IF r.rolsuper THEN bad := bad || ' rolsuper=true;'; END IF;
    IF r.rolbypassrls THEN bad := bad || ' rolbypassrls=true;'; END IF;
    IF r.rolcreatedb THEN bad := bad || ' rolcreatedb=true;'; END IF;
    IF r.rolcreaterole THEN bad := bad || ' rolcreaterole=true;'; END IF;
    IF r.rolreplication THEN bad := bad || ' rolreplication=true;'; END IF;
    IF NOT r.rolcanlogin THEN bad := bad || ' rolcanlogin=false;'; END IF;
    IF bad <> '' THEN
      RAISE EXCEPTION 'REFUSED: existing role meptor_webhook has unexpected attributes:% . Fix manually; this script will not broaden or guess.', bad;
    END IF;
    RAISE NOTICE 'Role meptor_webhook exists with acceptable attributes; applying minimum grants/revokes only.';
  ELSE
    CREATE ROLE meptor_webhook LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
    RAISE NOTICE 'Created role meptor_webhook (no password set). Set password via secure DBA channel after this script.';
  END IF;
END $$;

-- Minimum connection/schema access.
GRANT CONNECT ON DATABASE meptor_mis_test TO meptor_webhook;
GRANT USAGE ON SCHEMA public TO meptor_webhook;

-- No table/sequence access.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM meptor_webhook;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM meptor_webhook;
REVOKE ALL ON SCHEMA public FROM meptor_webhook;
GRANT USAGE ON SCHEMA public TO meptor_webhook;

-- Ensure function privileges are narrow (exact 8 webhook functions from 0028).
REVOKE ALL ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_mark_event(uuid, text, text) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_resolve_subscription(text) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) FROM PUBLIC, meptor_app, meptor_webhook;
REVOKE ALL ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) FROM PUBLIC, meptor_app, meptor_webhook;

GRANT EXECUTE ON FUNCTION public.app_webhook_claim_event(text, text, text, jsonb) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_mark_event(uuid, text, text) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_resolve_subscription(text) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_state(text, text, text, timestamptz, timestamptz, jsonb, timestamptz) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_record_billing_event(text, text, text, uuid, text, jsonb) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_apply_subscription_charged(text, text, integer, text, timestamptz, timestamptz, jsonb) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_apply_payment_captured(text, text, text, integer, text, jsonb) TO meptor_webhook;
GRANT EXECUTE ON FUNCTION public.app_webhook_apply_payment_failed(text, text, text, integer, text, text, jsonb) TO meptor_webhook;

-- Post-check: refuse to leave an unexpectedly privileged role behind.
DO $$
DECLARE
  r record;
  bad text := '';
  priv_count int;
BEGIN
  SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication, rolcanlogin
    INTO r FROM pg_roles WHERE rolname = 'meptor_webhook';
  IF NOT FOUND THEN RAISE EXCEPTION 'REFUSED: meptor_webhook role missing after setup.'; END IF;
  IF r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR NOT r.rolcanlogin THEN
    RAISE EXCEPTION 'REFUSED: meptor_webhook has unexpected attributes after setup.';
  END IF;

  SELECT count(*) INTO priv_count
  FROM information_schema.role_table_grants
  WHERE grantee = 'meptor_webhook' AND table_schema = 'public';
  IF priv_count > 0 THEN
    RAISE EXCEPTION 'REFUSED: meptor_webhook has unexpected table privileges (% rows).', priv_count;
  END IF;

  SELECT count(*) INTO priv_count
  FROM information_schema.role_routine_grants
  WHERE grantee = 'meptor_webhook' AND routine_schema = 'public'
    AND routine_name NOT LIKE 'app_webhook_%';
  IF priv_count > 0 THEN
    RAISE EXCEPTION 'REFUSED: meptor_webhook has unexpected non-webhook routine privileges (% rows).', priv_count;
  END IF;
END $$;

-- Verification output (safe; no secrets).
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication, rolcanlogin
FROM pg_roles WHERE rolname = 'meptor_webhook';

SELECT
    n.nspname,
    p.proname,
    pg_get_function_identity_arguments(p.oid) AS args,

    COALESCE((
        SELECT bool_or(x.privilege_type = 'EXECUTE')
        FROM aclexplode(
            COALESCE(p.proacl, acldefault('f', p.proowner))
        ) AS x
        WHERE x.grantee = 0
    ), false) AS public_exec,

    has_function_privilege(
        'meptor_app', p.oid, 'EXECUTE'
    ) AS app_exec,

    has_function_privilege(
        'meptor_webhook', p.oid, 'EXECUTE'
    ) AS webhook_exec,

    p.prosecdef,
    p.proconfig

FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname LIKE 'app_webhook_%'
ORDER BY p.proname;
