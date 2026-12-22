-- GDPR art. 18 restriction of processing (docs/gdpr/erasure-flow.md) on the
-- complete schema. Synthetic data only; everything is rolled back. Exercises
-- the real gridex_actor_has_company_permission, the work-queue task with its
-- trigger graph, the queue guards and the lift order (decision, notification, lift).
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  c uuid := gen_random_uuid();
  other_c uuid := gen_random_uuid();
  handler uuid := gen_random_uuid();
  other_handler uuid := gen_random_uuid();
  restricted_customer uuid := gen_random_uuid();
  free_customer uuid := gen_random_uuid();
  permission_id uuid;
  restriction_permission_id uuid;
  erasure_only uuid := gen_random_uuid();
  res jsonb;
  v_restriction uuid;
  v_task uuid;
BEGIN
  SELECT id INTO STRICT permission_id FROM public.permissions WHERE key = 'customers.erasure.execute' AND is_active;
  -- 20261203020060: art. 18 has its own permission; erasure alone does not restrict.
  SELECT id INTO STRICT restriction_permission_id FROM public.permissions WHERE key = 'customers.restriction.execute' AND is_active;
  INSERT INTO public.companies(id, name, status) VALUES (c, 'GDPR18 A', 'active'), (other_c, 'GDPR18 B', 'active');
  INSERT INTO auth.users(id, email, email_confirmed_at)
  VALUES (handler, 'h18@example.test', now()), (other_handler, 'o18@example.test', now()), (erasure_only, 'e18@example.test', now());
  INSERT INTO public.user_profiles(id, user_status) VALUES (handler, 'active'), (other_handler, 'active'), (erasure_only, 'active')
  ON CONFLICT (id) DO UPDATE SET user_status = 'active';
  INSERT INTO public.company_memberships(company_id, user_id, status, is_active)
  VALUES (c, handler, 'active', true), (other_c, other_handler, 'active', true), (c, erasure_only, 'active', true);
  INSERT INTO public.user_permissions(user_id, company_id, permission_id, permission_key, status, is_active, effect)
  VALUES (handler, c, restriction_permission_id, 'customers.restriction.execute', 'active', true, 'allow'),
         (other_handler, other_c, restriction_permission_id, 'customers.restriction.execute', 'active', true, 'allow'),
         (erasure_only, c, permission_id, 'customers.erasure.execute', 'active', true, 'allow');
  INSERT INTO public.customers(id, company_id, customer_number, name, full_name, customer_type, email, status)
  VALUES (restricted_customer, c, 'G18-1', 'Eva Ek', 'Eva Ek', 'private', 'eva@example.test', 'active'),
         (free_customer, c, 'G18-2', 'Bo Berg', 'Bo Berg', 'private', 'bo@example.test', 'active');

  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);

  BEGIN
    PERFORM public.gridex_apply_customer_processing_restriction_v1(c, restricted_customer, other_handler, jsonb_build_object(
      'gridexRole', 'controller', 'requestChannel', 'customer', 'reasonCode', 'accuracy_contested',
      'reason', 'Kunden bestrider uppgifterna.', 'categories', jsonb_build_array('contact_channels'),
      'operations', jsonb_build_array('communications'), 'reassessmentResponsible', other_handler,
      'reassessmentDue', (current_date + 30)::text));
    RAISE EXCEPTION 'restriction applied by another company handler';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM public.gridex_apply_customer_processing_restriction_v1(c, restricted_customer, erasure_only, jsonb_build_object(
      'gridexRole', 'controller', 'requestChannel', 'customer', 'reasonCode', 'accuracy_contested',
      'reason', 'Kunden bestrider uppgifterna.', 'categories', jsonb_build_array('contact_channels'),
      'operations', jsonb_build_array('communications'), 'reassessmentResponsible', handler,
      'reassessmentDue', (current_date + 30)::text));
    RAISE EXCEPTION 'restriction applied with the erasure permission only';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'customer_restriction_permission_required' THEN RAISE; END IF;
  END;

  res := public.gridex_apply_customer_processing_restriction_v1(c, restricted_customer, handler, jsonb_build_object(
    'gridexRole', 'controller', 'requestChannel', 'customer', 'reasonCode', 'accuracy_contested',
    'reason', 'Kunden bestrider uppgifterna.', 'categories', jsonb_build_array('contact_channels', 'identity_master'),
    'operations', jsonb_build_array('communications', 'background_jobs', 'partner_export'),
    'reassessmentResponsible', handler, 'reassessmentDue', (current_date + 30)::text));
  v_restriction := (res ->> 'restrictionId')::uuid;
  v_task := (res ->> 'reassessmentTaskId')::uuid;
  IF NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks WHERE id = v_task AND company_id = c
                   AND customer_id = restricted_customer AND status = 'open' AND assigned_to = handler
                   AND due_at::date = current_date + 30 AND task_type = 'gdpr_restriction_reassessment') THEN
    RAISE EXCEPTION 'reassessment reminder missing';
  END IF;
  IF NOT public.gridex_customer_processing_restricted_v1(c, restricted_customer, 'communications')
     OR public.gridex_customer_processing_restricted_v1(c, free_customer, 'communications')
     OR public.gridex_customer_processing_restricted_v1(other_c, restricted_customer, 'communications')
     OR public.gridex_customer_processing_restricted_v1(c, restricted_customer, 'invoice_export') THEN
    RAISE EXCEPTION 'restriction check wrong';
  END IF;

  BEGIN
    INSERT INTO public.tenant_email_outbox(company_id, customer_id, email_type, to_email, subject, html_body)
    VALUES (c, restricted_customer, 'customer_notice', 'eva@example.test', 'Hej', '<p>Hej</p>');
    RAISE EXCEPTION 'restricted e-mail queued';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'customer_processing_restricted' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO public.partner_exports(company_id, customer_id, target_system, export_kind, adapter_key, payload_version)
    VALUES (c, restricted_customer, 'partner', 'customer_snapshot', 'gridex_billing_partner_v1', 'partner_export_v4c');
    RAISE EXCEPTION 'restricted partner export queued';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'customer_processing_restricted' THEN RAISE; END IF;
  END;

  -- Art. 18.3 order: decision, notification, lift.
  PERFORM public.gridex_decide_customer_restriction_lift_v1(c, v_restriction, handler,
    '{"rationale":"Uppgifterna är kontrollerade och korrekta.","liftGround":"accuracy_verified"}');
  BEGIN
    PERFORM public.gridex_lift_customer_processing_restriction_v1(c, v_restriction, handler);
    RAISE EXCEPTION 'lifted without notification';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  PERFORM public.gridex_record_customer_restriction_lift_notice_v1(c, v_restriction, handler,
    jsonb_build_object('notifiedAt', clock_timestamp(), 'channel', 'letter', 'reference', 'Brev 1'));
  PERFORM public.gridex_lift_customer_processing_restriction_v1(c, v_restriction, handler);
  IF public.gridex_customer_processing_restricted_v1(c, restricted_customer, 'communications')
     OR NOT EXISTS (SELECT 1 FROM public.customer_operation_tasks WHERE id = v_task AND status = 'completed') THEN
    RAISE EXCEPTION 'lift did not take effect';
  END IF;
  IF (SELECT count(*) FROM public.audit_logs WHERE company_id = c AND entity_id = v_restriction::text
        AND action LIKE 'customer_restriction.%') <> 4
     OR EXISTS (SELECT 1 FROM public.audit_logs WHERE company_id = c AND action LIKE 'customer_restriction.%'
                AND metadata::text ~ 'bestrider|eva@example')
     OR NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE company_id = c AND entity_id = v_restriction::text
                    AND action = 'customer_restriction.lifted' AND actor_user_id = handler
                    AND metadata ->> 'lift_ground' = 'accuracy_verified' AND metadata ->> 'legal_basis' = 'GDPR art. 18.1 a') THEN
    RAISE EXCEPTION 'restriction audit trail wrong';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN
  PERFORM 1 FROM public.customer_processing_restrictions;
  RAISE EXCEPTION 'authenticated can read restrictions';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;

ROLLBACK;
