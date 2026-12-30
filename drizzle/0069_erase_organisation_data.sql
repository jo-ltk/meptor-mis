-- "Delete all data" (Admin > Settings): empties ONE organisation's records and removes the other staff sign-ins.
-- Records are append-only for the runtime role, so this function (owned by the migration role) is the one door.
-- Kept: the organisation, its settings, lists, stages, licence, billing, and the person who runs it.
-- p_org / p_actor are trusted only from the table owner (migrations, tests); the runtime role gets both from its
-- verified identity and must be an owner or administrator of that organisation. Idempotent: safe to re-run.
CREATE OR REPLACE FUNCTION public.app_erase_organisation_data(p_org uuid, p_actor text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_org uuid := p_org;
  v_actor text := p_actor;
  v_role text;
  v_email text;
  v_files jsonb;
  v_records bigint := 0;
  v_users integer := 0;
  v_count bigint;
  v_left text[] := ARRAY['bd_payment_allocations','bd_payments','bd_invoices','bd_work_history','bd_work_orders',
    'bd_quotation_history','bd_quotation_items','bd_quotations','bd_follow_ups','bd_followup_tasks','bd_enquiry_history',
    'bd_enquiries','bd_company_history','bd_companies','candidate_submissions','vacancies','lead_snapshots',
    'lead_stage_events','income_payments','income_entries','hr_service_leads','leads','import_row_issues','import_rows',
    'import_batches','targets','consultant_budgets','ad_spend','audit_logs'];
  v_blocked text[];
  t text;
  m record;
BEGIN
  IF NOT pg_has_role(session_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = 'public.leads'::regclass), 'MEMBER') THEN
    v_org := public.app_current_org_id();
    v_actor := public.app_verified_claims()->>'sub';
  END IF;
  SELECT om.role, u.email INTO v_role, v_email
    FROM public.organisation_members om JOIN public."user" u ON u.id = om.user_id AND coalesce(u.banned, false) = false
   WHERE om.organisation_id = v_org AND om.user_id = v_actor;
  IF v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'only an owner or administrator can delete all data' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(storage_key), '[]'::jsonb) INTO v_files FROM public.import_batches WHERE organisation_id = v_org;

  -- Children come first in the list; a table still referenced is simply tried again after the others.
  WHILE cardinality(v_left) > 0 LOOP
    v_blocked := '{}';
    FOREACH t IN ARRAY v_left LOOP
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE organisation_id = $1', t) USING v_org;
        GET DIAGNOSTICS v_count = ROW_COUNT;
        IF t <> 'audit_logs' THEN v_records := v_records + v_count; END IF;
      EXCEPTION WHEN foreign_key_violation THEN
        v_blocked := v_blocked || t;
      END;
    END LOOP;
    IF cardinality(v_blocked) = cardinality(v_left) THEN
      RAISE EXCEPTION 'some records could not be deleted: %', array_to_string(v_blocked, ', ');
    END IF;
    v_left := v_blocked;
  END LOOP;

  DELETE FROM public.organisation_invitations WHERE organisation_id = v_org;
  -- Staff: everyone but the person doing this. Only an owner removes an owner.
  FOR m IN SELECT user_id FROM public.organisation_members
            WHERE organisation_id = v_org AND user_id <> v_actor AND (v_role = 'owner' OR role <> 'owner') LOOP
    DELETE FROM public.organisation_members WHERE organisation_id = v_org AND user_id = m.user_id;
    DELETE FROM public.session WHERE user_id = m.user_id;
    v_users := v_users + 1;
    -- The sign-in itself goes too, unless the person also works in another organisation.
    IF NOT EXISTS (SELECT 1 FROM public.organisation_members WHERE user_id = m.user_id) THEN
      DELETE FROM public."user" WHERE id = m.user_id;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (organisation_id, user_id, user_email, action, entity, details)
  VALUES (v_org, v_actor, v_email, 'organisation.erase_data', 'organisation',
    jsonb_build_object('records', v_records, 'users', v_users));
  RETURN jsonb_build_object('records', v_records, 'users', v_users, 'files', v_files);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_erase_organisation_data(uuid, text) FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_app') THEN
    GRANT EXECUTE ON FUNCTION public.app_erase_organisation_data(uuid, text) TO meptor_app;
  END IF;
END $$;
