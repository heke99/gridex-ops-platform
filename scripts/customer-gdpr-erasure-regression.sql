-- GDPR erasure case flow (docs/gdpr/erasure-flow.md) on the complete schema.
-- Synthetic data only; everything is rolled back. Exercises the real
-- gridex_actor_has_company_permission, RLS/grants, the partner/billing/Ediel
-- trigger graph on customers and the reactivation guard.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  c uuid := gen_random_uuid();
  other_c uuid := gen_random_uuid();
  handler uuid := gen_random_uuid();
  other_handler uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  plan_hash text;
  member_without_grant uuid := gen_random_uuid();
  moved_customer uuid := gen_random_uuid();
  old_customer uuid := gen_random_uuid();
  foreign_customer uuid := gen_random_uuid();
  permission_id uuid;
  res jsonb;
  v_case uuid;
  object_ids uuid[];
  n integer;
  last_year timestamptz := make_timestamptz(extract(year from now())::int - 1, 6, 30, 12, 0, 0, 'UTC');
BEGIN
  SELECT id INTO STRICT permission_id FROM public.permissions WHERE key = 'customers.erasure.execute' AND is_active;

  INSERT INTO public.companies(id, name, status) VALUES (c, 'GDPR A', 'active'), (other_c, 'GDPR B', 'active');
  INSERT INTO auth.users(id, email, email_confirmed_at)
  VALUES (handler, 'handler@example.test', now()), (other_handler, 'other@example.test', now()), (reviewer, 'reviewer@example.test', now()),
         (member_without_grant, 'member@example.test', now());
  INSERT INTO public.user_profiles(id, user_status)
  VALUES (handler, 'active'), (other_handler, 'active'), (reviewer, 'active'), (member_without_grant, 'active')
  ON CONFLICT (id) DO UPDATE SET user_status = 'active';
  INSERT INTO public.company_memberships(company_id, user_id, status, is_active)
  VALUES (c, handler, 'active', true), (other_c, other_handler, 'active', true), (c, reviewer, 'active', true),
         (c, member_without_grant, 'active', true);
  INSERT INTO public.user_permissions(user_id, company_id, permission_id, permission_key, status, is_active, effect)
  VALUES (handler, c, permission_id, 'customers.erasure.execute', 'active', true, 'allow'),
         (other_handler, other_c, permission_id, 'customers.erasure.execute', 'active', true, 'allow'),
         (reviewer, c, permission_id, 'customers.erasure.execute', 'active', true, 'allow');

  INSERT INTO public.customers(id, company_id, customer_number, name, full_name, customer_type, personal_number, email, phone,
    billing_street, billing_postal_code, billing_city, status, archived_at, created_at)
  VALUES
    (moved_customer, c, 'GDPR-N1', 'Eva Ek', 'Eva Ek', 'private', '19800101-1234', 'eva@example.test', '0707654321',
     'Vägen 2', '22233', 'Lund', 'moved', last_year, last_year - interval '2 years'),
    (old_customer, c, 'GDPR-N2', 'Olle Ost', 'Olle Ost', 'private', '19500101-1234', 'olle@example.test', null,
     'Gränd 3', '33344', 'Umeå', 'archived', TIMESTAMPTZ '2012-03-01', TIMESTAMPTZ '2010-01-01'),
    (foreign_customer, other_c, 'GDPR-N3', 'Fia Fors', 'Fia Fors', 'private', '19900101-1234', 'fia@example.test', null,
     null, null, null, 'moved', last_year, last_year - interval '2 years');
  INSERT INTO public.customer_contacts(company_id, customer_id, type, name, email)
  VALUES (c, moved_customer, 'primary', 'Eva Ek', 'eva@example.test'), (c, old_customer, 'primary', 'Olle Ost', 'olle@example.test');
  INSERT INTO public.customer_portal_accounts(company_id, customer_id, email, user_email)
  VALUES (c, moved_customer, 'eva@example.test', 'eva@example.test'), (c, old_customer, 'olle@example.test', 'olle@example.test');
  INSERT INTO public.customer_portal_identities(company_id, customer_id, email, status)
  VALUES (c, moved_customer, 'eva@example.test', 'active'), (c, old_customer, 'olle@example.test', 'active');
  INSERT INTO public.customer_documents(company_id, customer_id, document_type, file_path)
  VALUES (c, moved_customer, 'grid_invoice_suggested', 'uploads/' || moved_customer || '/natfaktura.pdf');

  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true); -- older auth.role() variants
  BEGIN
    PERFORM public.gridex_register_customer_erasure_case_v1(c, moved_customer, handler,
      '{"requestChannel":"customer","gridexRole":"controller","receivedAt":"2026-11-30"}');
    RAISE EXCEPTION 'erasure registered by authenticated role';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true); -- older auth.role() variants

  BEGIN
    PERFORM public.gridex_register_customer_erasure_case_v1(c, moved_customer, member_without_grant,
      '{"requestChannel":"customer","gridexRole":"controller","receivedAt":"2026-11-30"}');
    RAISE EXCEPTION 'erasure registered without customers.erasure.execute';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'customer_erasure_permission_required' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.gridex_register_customer_erasure_case_v1(c, moved_customer, other_handler,
      '{"requestChannel":"customer","gridexRole":"controller","receivedAt":"2026-11-30"}');
    RAISE EXCEPTION 'erasure registered by another company handler';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.gridex_register_customer_erasure_case_v1(c, foreign_customer, handler,
      '{"requestChannel":"customer","gridexRole":"controller","receivedAt":"2026-11-30"}');
    RAISE EXCEPTION 'cross-tenant customer registered';
  EXCEPTION WHEN no_data_found THEN NULL; END;

  -- Processor: the controller's instruction decides.
  res := public.gridex_register_customer_erasure_case_v1(c, moved_customer, handler,
    '{"requestChannel":"controller","gridexRole":"processor","receivedAt":"2026-11-30","requestReference":"Elbolag 1"}');
  v_case := (res ->> 'caseId')::uuid;
  IF res #>> '{inventory,blockedReason}' IS NOT NULL
     OR NOT (res -> 'inventory' -> 'erasable') @> '["contact_channels","portal_access","supporting_documents"]'::jsonb
     OR (res -> 'inventory' -> 'erasable') @> '["identity_master"]'::jsonb THEN
    RAISE EXCEPTION 'unexpected inventory %', res -> 'inventory';
  END IF;
  BEGIN
    PERFORM public.gridex_propose_customer_erasure_v1(c, v_case, handler, '{"rationale":"Begäran från elbolaget."}');
    RAISE EXCEPTION 'processor proposed without instruction';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  PERFORM public.gridex_record_customer_erasure_instruction_v1(c, v_case, handler,
    '{"reference":"Elbolag instruktion 1","receivedAt":"2026-12-01","instructedAction":"erase"}');
  -- Four eyes: a single handler cannot decide execution, approve own proposal or let the approver execute.
  BEGIN
    PERFORM public.gridex_decide_customer_erasure_v1(c, v_case, handler, '{"outcome":"execute","rationale":"Enligt elbolagets instruktion."}');
    RAISE EXCEPTION 'single-handler execute decision accepted';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  plan_hash := public.gridex_propose_customer_erasure_v1(c, v_case, handler, '{"rationale":"Enligt elbolagets instruktion."}') ->> 'planHash';
  BEGIN
    PERFORM public.gridex_approve_customer_erasure_v1(c, v_case, handler, jsonb_build_object('planHash', plan_hash, 'rationale', 'Eget förslag godkänt.'));
    RAISE EXCEPTION 'self-approval accepted';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'customer_erasure_self_approval_forbidden' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.gridex_approve_customer_erasure_v1(c, v_case, other_handler, jsonb_build_object('planHash', plan_hash, 'rationale', 'Annat bolags handläggare.'));
    RAISE EXCEPTION 'approval by another company handler accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM public.gridex_approve_customer_erasure_v1(c, v_case, reviewer, jsonb_build_object('planHash', plan_hash, 'rationale', 'Granskat omfattning och bevarande.'));
  BEGIN
    PERFORM public.gridex_execute_customer_erasure_v1(c, v_case, reviewer);
    RAISE EXCEPTION 'approver executed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  res := public.gridex_execute_customer_erasure_v1(c, v_case, handler);
  IF res ->> 'status' <> 'executing' OR jsonb_array_length(res -> 'storageObjects') <> 1 THEN
    RAISE EXCEPTION 'unexpected execution %', res;
  END IF;
  SELECT array_agg((o ->> 'objectId')::uuid) INTO object_ids FROM jsonb_array_elements(res -> 'storageObjects') o;
  IF EXISTS (SELECT 1 FROM public.customers WHERE id = moved_customer AND (email IS NOT NULL OR phone IS NOT NULL))
     OR NOT EXISTS (SELECT 1 FROM public.customers WHERE id = moved_customer AND personal_number = '19800101-1234')
     OR EXISTS (SELECT 1 FROM public.customer_portal_identities WHERE customer_id = moved_customer AND (email IS NOT NULL OR status <> 'disabled'))
     OR EXISTS (SELECT 1 FROM public.customer_documents WHERE customer_id = moved_customer) THEN
    RAISE EXCEPTION 'execution did not follow the plan';
  END IF;

  -- Write paths refuse to bring erased contact data back.
  BEGIN
    UPDATE public.customers SET email = 'eva@example.test' WHERE id = moved_customer;
    RAISE EXCEPTION 'erased e-mail written back';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'customer_erasure_reactivation_blocked' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE public.customer_portal_accounts SET is_active = true WHERE customer_id = moved_customer;
    RAISE EXCEPTION 'erased portal access re-activated';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  res := public.gridex_confirm_customer_erasure_storage_v1(c, handler,
    jsonb_build_array(jsonb_build_object('objectId', object_ids[1], 'outcome', 'removed')));
  IF res -> 'completedCases' <> jsonb_build_array(v_case)
     OR (SELECT status FROM public.customer_erasure_cases WHERE id = v_case) <> 'completed'
     OR EXISTS (SELECT 1 FROM public.customer_erasure_storage_objects WHERE case_id = v_case AND storage_path IS NOT NULL) THEN
    RAISE EXCEPTION 'storage confirmation did not complete the case %', res;
  END IF;

  -- Retention ended: identity is anonymised through gridex_anonymize_customer_v1.
  res := public.gridex_register_customer_erasure_case_v1(c, old_customer, handler,
    '{"requestChannel":"customer","gridexRole":"controller","receivedAt":"2026-11-30"}');
  v_case := (res ->> 'caseId')::uuid;
  plan_hash := public.gridex_propose_customer_erasure_v1(c, v_case, handler, '{"rationale":"Lagringstiden har gått ut."}') ->> 'planHash';
  PERFORM public.gridex_approve_customer_erasure_v1(c, v_case, reviewer, jsonb_build_object('planHash', plan_hash, 'rationale', 'Granskat; lagringstiden har gått ut.'));
  res := public.gridex_execute_customer_erasure_v1(c, v_case, handler);
  IF res ->> 'status' <> 'completed' OR NOT (res -> 'categories') @> '["identity_master"]'::jsonb
     OR NOT EXISTS (SELECT 1 FROM public.customers WHERE id = old_customer AND full_name = 'Anonymiserad kund'
                    AND personal_number IS NULL AND anonymized_by = handler AND metadata = '{}'::jsonb) THEN
    RAISE EXCEPTION 'identity not anonymised %', res;
  END IF;

  -- Restored rows (triggers off, as in pg_restore) are found and re-erased.
  SET LOCAL session_replication_role = replica;
  UPDATE public.customers SET email = 'olle@example.test', personal_number = '19500101-1234' WHERE id = old_customer;
  SET LOCAL session_replication_role = origin;
  res := public.gridex_customer_erasure_reactivation_scan_v1(c, handler);
  IF jsonb_array_length(res) <> 1 OR res -> 0 ->> 'customerId' <> old_customer::text THEN
    RAISE EXCEPTION 'reactivation scan missed the restored customer %', res;
  END IF;
  res := public.gridex_reapply_customer_erasure_v1(c, old_customer, handler);
  IF jsonb_array_length(public.gridex_customer_erasure_reactivation_scan_v1(c, handler)) <> 0
     OR EXISTS (SELECT 1 FROM public.customers WHERE id = old_customer AND (email IS NOT NULL OR personal_number IS NOT NULL)) THEN
    RAISE EXCEPTION 're-apply did not restore the erasure %', res;
  END IF;

  BEGIN
    DELETE FROM public.customer_erasure_ledger WHERE company_id = c;
    RAISE EXCEPTION 'ledger entry deleted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  SELECT count(*) INTO n FROM public.audit_logs WHERE company_id = c AND action LIKE 'customer_erasure.%';
  IF n < 10 THEN RAISE EXCEPTION 'audit trail incomplete: % rows', n; END IF;
  IF EXISTS (SELECT 1 FROM public.audit_logs WHERE company_id = c AND action LIKE 'customer_erasure.%'
             AND metadata::text ~ '(eva|olle)@example|19800101|19500101') THEN
    RAISE EXCEPTION 'audit metadata contains erased values';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customers WHERE id = foreign_customer AND email IS DISTINCT FROM 'fia@example.test') THEN
    RAISE EXCEPTION 'other tenant changed';
  END IF;
END $$;

-- Irreversible anonymisation is not directly callable by the API service role.
DO $$ BEGIN
  IF has_function_privilege('service_role', 'public.gridex_anonymize_customer_v1(uuid,uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role can call gridex_anonymize_customer_v1 directly';
  END IF;
END $$;

-- API roles cannot read or write the new tables directly.
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM 1 FROM public.customer_erasure_ledger;
  RAISE EXCEPTION 'authenticated can read the erasure ledger';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;

ROLLBACK;
