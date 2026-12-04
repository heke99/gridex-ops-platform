-- GDPR art. 18 (owner decision 2026-12-02, docs/gdpr/erasure-flow.md): every
-- restriction command re-checks customers.restriction.execute (from
-- 20261203020060) instead of customers.erasure.execute, through
-- gridex_customer_restriction_assert_actor_v1, and the person responsible for
-- re-assessment must hold it. The audit rows record who applied and who lifted
-- the restriction and on what basis: the art. 18.1 reason code and article on
-- apply, and a documented lift ground (code) on the lift decision. Lifting still
-- requires a documented decision and a recorded prior notification of the data
-- subject (art. 18.3). Codes and ids only; free text stays on the row.


ALTER TABLE public.customer_processing_restrictions
  ADD COLUMN lift_ground text CHECK (lift_ground IS NULL OR lift_ground IN ('accuracy_verified', 'processing_lawful',
    'legal_claims_concluded', 'objection_rejected', 'subject_withdrew_request', 'controller_instruction'));
COMMENT ON COLUMN public.customer_processing_restrictions.lift_ground IS
  'Documented ground for lifting (art. 18.3). Required by gridex_decide_customer_restriction_lift_v1 from 20261203020060.';

CREATE FUNCTION public.gridex_customer_restriction_assert_actor_v1(p_company_id uuid, p_actor_user_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_restriction_service_role_required';
  END IF;
  IF p_company_id IS NULL OR p_actor_user_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  IF public.gridex_actor_has_company_permission(p_actor_user_id, p_company_id, 'customers.restriction.execute') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_restriction_permission_required';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_assert_actor_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Art. 18.1 point for the audit trail.
CREATE FUNCTION public.gridex_customer_restriction_legal_basis_v1(p_reason_code text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p_reason_code
    WHEN 'accuracy_contested' THEN 'GDPR art. 18.1 a'
    WHEN 'unlawful_processing' THEN 'GDPR art. 18.1 b'
    WHEN 'legal_claims_of_subject' THEN 'GDPR art. 18.1 c'
    WHEN 'objection_pending' THEN 'GDPR art. 18.1 d'
  END
$$;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_legal_basis_v1(text) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gridex_customer_restriction_reassessment_v1(p_company_id uuid, p_payload jsonb)
RETURNS TABLE (responsible uuid, due date) LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
BEGIN
  IF coalesce(p_payload ->> 'reassessmentResponsible', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR coalesce(p_payload ->> 'reassessmentDue', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR (p_payload ->> 'reassessmentDue')::date < current_date
     OR (p_payload ->> 'reassessmentDue')::date > current_date + 730 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  responsible := (p_payload ->> 'reassessmentResponsible')::uuid;
  due := (p_payload ->> 'reassessmentDue')::date;
  IF public.gridex_actor_has_company_permission(responsible, p_company_id, 'customers.restriction.execute') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_responsible_invalid';
  END IF;
  RETURN NEXT;
END $$;

CREATE OR REPLACE FUNCTION public.gridex_apply_customer_processing_restriction_v1(
  p_company_id uuid, p_customer_id uuid, p_actor_user_id uuid, p_restriction jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_role text := p_restriction ->> 'gridexRole';
  v_channel text := p_restriction ->> 'requestChannel';
  v_reason_code text := p_restriction ->> 'reasonCode';
  v_reason text := btrim(coalesce(p_restriction ->> 'reason', ''));
  v_categories text[];
  v_operations text[];
  v_effective timestamptz;
  v_responsible uuid;
  v_due date;
  v_instruction jsonb;
  v_customer public.customers%rowtype;
  r public.customer_processing_restrictions%rowtype;
  v_task uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  IF p_customer_id IS NULL OR jsonb_typeof(p_restriction) IS DISTINCT FROM 'object'
     OR v_role IS NULL OR v_role NOT IN ('controller', 'processor')
     OR v_channel IS NULL OR v_channel NOT IN ('customer', 'controller', 'other')
     OR v_reason_code IS NULL OR v_reason_code NOT IN ('accuracy_contested', 'unlawful_processing', 'legal_claims_of_subject', 'objection_pending')
     OR length(v_reason) NOT BETWEEN 10 AND 2000
     OR jsonb_typeof(p_restriction -> 'categories') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_restriction -> 'operations') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  SELECT coalesce(array_agg(DISTINCT value), ARRAY[]::text[]) INTO v_categories FROM jsonb_array_elements_text(p_restriction -> 'categories');
  SELECT coalesce(array_agg(DISTINCT value), ARRAY[]::text[]) INTO v_operations FROM jsonb_array_elements_text(p_restriction -> 'operations');
  -- Keep the vocabulary order for stable display and audit.
  SELECT array_agg(k ORDER BY o) INTO v_categories FROM unnest(public.gridex_customer_restriction_categories_v1()) WITH ORDINALITY x(k, o)
  WHERE k = ANY (v_categories) HAVING count(*) = cardinality(v_categories);
  SELECT array_agg(k ORDER BY o) INTO v_operations FROM unnest(public.gridex_customer_restriction_operations_v1()) WITH ORDINALITY x(k, o)
  WHERE k = ANY (v_operations) HAVING count(*) = cardinality(v_operations);
  IF v_categories IS NULL OR v_operations IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  BEGIN
    v_effective := coalesce(nullif(p_restriction ->> 'effectiveFrom', '')::timestamptz, statement_timestamp());
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END;
  IF v_effective > statement_timestamp() + interval '365 days' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  SELECT x.responsible, x.due INTO v_responsible, v_due FROM public.gridex_customer_restriction_reassessment_v1(p_company_id, p_restriction) x;
  IF v_role = 'processor' THEN
    v_instruction := public.gridex_customer_restriction_instruction_v1(p_restriction -> 'instruction', 'restrict');
  END IF;

  SELECT * INTO v_customer FROM public.customers WHERE id = p_customer_id AND company_id = p_company_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_not_found_for_tenant';
  END IF;

  INSERT INTO public.customer_processing_restrictions (company_id, customer_id, reference, gridex_role, request_channel, instruction,
    reason_code, reason, categories, operations, effective_from, reassessment_responsible, reassessment_due, applied_by)
  VALUES (p_company_id, p_customer_id,
    'GDPR18-' || to_char(current_date, 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    v_role, v_channel, v_instruction, v_reason_code, v_reason, v_categories, v_operations, v_effective, v_responsible, v_due,
    p_actor_user_id)
  RETURNING * INTO r;

  -- Reminder in the existing work queue; no external message.
  INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description,
    assigned_to, due_at, metadata, created_by, updated_by)
  VALUES (p_company_id, p_customer_id, 'gdpr_restriction_reassessment', 'open', 'high',
    'Ompröva begränsning av behandling (GDPR art. 18)',
    'Begränsning ' || r.reference || ' ska omprövas senast ' || to_char(v_due, 'YYYY-MM-DD') || '. Se GDPR i OPS.',
    v_responsible, v_due::timestamptz,
    jsonb_build_object('source', 'gdpr_restriction', 'restrictionId', r.id, 'reference', r.reference),
    p_actor_user_id, p_actor_user_id)
  RETURNING id INTO v_task;
  UPDATE public.customer_processing_restrictions SET reassessment_task_id = v_task WHERE id = r.id;

  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.applied', jsonb_build_object('reference', r.reference, 'customer_id', p_customer_id,
      'categories', to_jsonb(v_categories), 'operations', to_jsonb(v_operations), 'reason_code', v_reason_code,
      'legal_basis', public.gridex_customer_restriction_legal_basis_v1(v_reason_code), 'applied_by', p_actor_user_id,
      'effective_from', v_effective, 'reassessment_responsible', v_responsible, 'reassessment_due', v_due,
      'reassessment_task_id', v_task, 'gridex_role', v_role, 'instruction_reference', v_instruction ->> 'reference'));
  RETURN jsonb_build_object('restrictionId', r.id, 'reference', r.reference, 'status', r.status,
    'effectiveFrom', v_effective, 'reassessmentTaskId', v_task);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_reassess_customer_processing_restriction_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_reassessment jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_responsible uuid;
  v_due date;
  v_task uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_reassessment) IS DISTINCT FROM 'object'
     OR length(btrim(coalesce(p_reassessment ->> 'note', ''))) NOT BETWEEN 5 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  SELECT x.responsible, x.due INTO v_responsible, v_due FROM public.gridex_customer_restriction_reassessment_v1(p_company_id, p_reassessment) x;
  r := public.gridex_customer_restriction_lock_v1(p_company_id, p_restriction_id);
  IF r.status = 'lifted' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_state_invalid', DETAIL = r.status;
  END IF;
  UPDATE public.customer_operation_tasks
  SET assigned_to = v_responsible, due_at = v_due::timestamptz, status = 'open', resolved_at = NULL,
      description = 'Begränsning ' || r.reference || ' ska omprövas senast ' || to_char(v_due, 'YYYY-MM-DD') || '. Se GDPR i OPS.',
      updated_by = p_actor_user_id, updated_at = now()
  WHERE id = r.reassessment_task_id AND company_id = p_company_id
  RETURNING id INTO v_task;
  IF v_task IS NULL THEN
    INSERT INTO public.customer_operation_tasks (company_id, customer_id, task_type, status, priority, title, description,
      assigned_to, due_at, metadata, created_by, updated_by)
    VALUES (p_company_id, r.customer_id, 'gdpr_restriction_reassessment', 'open', 'high',
      'Ompröva begränsning av behandling (GDPR art. 18)',
      'Begränsning ' || r.reference || ' ska omprövas senast ' || to_char(v_due, 'YYYY-MM-DD') || '. Se GDPR i OPS.',
      v_responsible, v_due::timestamptz,
      jsonb_build_object('source', 'gdpr_restriction', 'restrictionId', r.id, 'reference', r.reference),
      p_actor_user_id, p_actor_user_id)
    RETURNING id INTO v_task;
  END IF;
  UPDATE public.customer_processing_restrictions
  SET reassessment_responsible = v_responsible, reassessment_due = v_due, reassessment_task_id = v_task, updated_at = now()
  WHERE id = r.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.reassessed', jsonb_build_object('reference', r.reference, 'previous_due', r.reassessment_due,
      'reassessment_due', v_due, 'previous_responsible', r.reassessment_responsible, 'reassessment_responsible', v_responsible,
      'reassessment_task_id', v_task));
  RETURN jsonb_build_object('restrictionId', r.id, 'reassessmentDue', v_due, 'reassessmentTaskId', v_task);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_record_customer_restriction_exception_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_exception jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_operation text := p_exception ->> 'operation';
  v_ground text := p_exception ->> 'ground';
  v_documentation text := btrim(coalesce(p_exception ->> 'documentation', ''));
  v_evidence text := btrim(coalesce(p_exception ->> 'evidenceReference', ''));
  v_id uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  r := public.gridex_customer_restriction_lock_v1(p_company_id, p_restriction_id);
  IF jsonb_typeof(p_exception) IS DISTINCT FROM 'object' OR v_operation IS NULL OR NOT (v_operation = ANY (r.operations))
     OR v_ground IS NULL OR v_ground NOT IN ('consent', 'legal_claims', 'protection_of_rights', 'important_public_interest')
     OR length(v_documentation) NOT BETWEEN 10 AND 2000 OR length(v_evidence) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_exception_invalid';
  END IF;
  IF r.status = 'lifted' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_state_invalid', DETAIL = r.status;
  END IF;
  INSERT INTO public.customer_processing_restriction_exceptions (company_id, restriction_id, operation, ground, documentation,
    evidence_reference, recorded_by)
  VALUES (p_company_id, r.id, v_operation, v_ground, v_documentation, v_evidence, p_actor_user_id)
  RETURNING id INTO v_id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.exception_recorded', jsonb_build_object('reference', r.reference, 'exception_id', v_id,
      'operation', v_operation, 'ground', v_ground));
  RETURN jsonb_build_object('exceptionId', v_id, 'restrictionId', r.id, 'operation', v_operation, 'ground', v_ground);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_revoke_customer_restriction_exception_v1(
  p_company_id uuid, p_exception_id uuid, p_actor_user_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  e public.customer_processing_restriction_exceptions%rowtype;
  r public.customer_processing_restrictions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  IF length(v_reason) NOT BETWEEN 5 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_exception_invalid';
  END IF;
  SELECT * INTO e FROM public.customer_processing_restriction_exceptions
  WHERE id = p_exception_id AND company_id = p_company_id AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_restriction_exception_not_found';
  END IF;
  r := public.gridex_customer_restriction_lock_v1(p_company_id, e.restriction_id);
  UPDATE public.customer_processing_restriction_exceptions
  SET revoked_at = now(), revoked_by = p_actor_user_id, revoke_reason = v_reason WHERE id = e.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.exception_revoked', jsonb_build_object('reference', r.reference, 'exception_id', e.id,
      'operation', e.operation, 'ground', e.ground));
  RETURN jsonb_build_object('exceptionId', e.id, 'revoked', true);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_decide_customer_restriction_lift_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_decision jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_rationale text := btrim(coalesce(p_decision ->> 'rationale', ''));
  v_ground text := p_decision ->> 'liftGround';
  v_instruction jsonb;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_decision) IS DISTINCT FROM 'object' OR length(v_rationale) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  -- The documented basis for the lift (art. 18.3) is a code; the rationale stays on the row.
  IF v_ground IS NULL OR v_ground NOT IN ('accuracy_verified', 'processing_lawful', 'legal_claims_concluded',
       'objection_rejected', 'subject_withdrew_request', 'controller_instruction') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_lift_ground_invalid';
  END IF;
  r := public.gridex_customer_restriction_lock_v1(p_company_id, p_restriction_id);
  IF r.status <> 'active' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_state_invalid', DETAIL = r.status;
  END IF;
  IF r.gridex_role = 'processor' THEN
    v_instruction := public.gridex_customer_restriction_instruction_v1(p_decision -> 'instruction', 'lift_restriction');
  END IF;
  -- The restriction stays in force until the subject is notified and the lift is recorded.
  UPDATE public.customer_processing_restrictions
  SET status = 'lift_decided', lift_rationale = v_rationale, lift_instruction = v_instruction, lift_decided_at = now(),
      lift_decided_by = p_actor_user_id, lift_ground = v_ground, updated_at = now()
  WHERE id = r.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.lift_decided', jsonb_build_object('reference', r.reference, 'customer_id', r.customer_id,
      'lift_decided_by', p_actor_user_id, 'lift_ground', v_ground, 'reason_code', r.reason_code,
      'instruction_reference', v_instruction ->> 'reference'));
  RETURN jsonb_build_object('restrictionId', r.id, 'status', 'lift_decided', 'liftGround', v_ground);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_record_customer_restriction_lift_notice_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_notice jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_channel text := p_notice ->> 'channel';
  v_reference text := nullif(btrim(coalesce(p_notice ->> 'reference', '')), '');
  v_notified timestamptz;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  BEGIN
    v_notified := (p_notice ->> 'notifiedAt')::timestamptz;
  EXCEPTION WHEN others THEN v_notified := NULL;
  END;
  r := public.gridex_customer_restriction_lock_v1(p_company_id, p_restriction_id);
  IF r.status <> 'lift_decided' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_lift_decision_required', DETAIL = r.status;
  END IF;
  IF jsonb_typeof(p_notice) IS DISTINCT FROM 'object' OR v_notified IS NULL
     OR v_notified > clock_timestamp() OR v_notified < r.lift_decided_at - interval '1 minute'
     OR v_channel IS NULL OR v_channel NOT IN ('letter', 'email', 'portal', 'phone', 'in_person', 'other')
     OR length(coalesce(v_reference, '')) > 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_notification_invalid';
  END IF;
  UPDATE public.customer_processing_restrictions
  SET subject_notified_at = v_notified, subject_notification_channel = v_channel,
      subject_notification_reference = v_reference, notification_recorded_at = now(), notification_recorded_by = p_actor_user_id,
      updated_at = now()
  WHERE id = r.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.subject_notified', jsonb_build_object('reference', r.reference, 'notified_at', v_notified,
      'channel', v_channel));
  RETURN jsonb_build_object('restrictionId', r.id, 'subjectNotifiedAt', v_notified);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_lift_customer_processing_restriction_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r public.customer_processing_restrictions%rowtype;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  r := public.gridex_customer_restriction_lock_v1(p_company_id, p_restriction_id);
  IF r.status = 'active' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_lift_decision_required';
  END IF;
  IF r.status <> 'lift_decided' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_state_invalid', DETAIL = r.status;
  END IF;
  IF r.subject_notified_at IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_restriction_subject_notification_required',
      HINT = 'Art. 18.3: registrera att den registrerade underrättats innan begränsningen hävs.';
  END IF;
  UPDATE public.customer_processing_restrictions
  SET status = 'lifted', lifted_at = greatest(clock_timestamp(), r.subject_notified_at), lifted_by = p_actor_user_id, updated_at = now()
  WHERE id = r.id;
  UPDATE public.customer_operation_tasks
  SET status = 'completed', resolved_at = now(), updated_by = p_actor_user_id, updated_at = now()
  WHERE id = r.reassessment_task_id AND company_id = p_company_id AND status <> 'completed';
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.lifted', jsonb_build_object('reference', r.reference, 'customer_id', r.customer_id,
      'lifted_by', p_actor_user_id, 'lift_decided_by', r.lift_decided_by, 'lift_ground', r.lift_ground,
      'applied_by', r.applied_by, 'reason_code', r.reason_code,
      'legal_basis', public.gridex_customer_restriction_legal_basis_v1(r.reason_code),
      'subject_notified_at', r.subject_notified_at, 'notification_channel', r.subject_notification_channel,
      'instruction_reference', r.lift_instruction ->> 'reference'));
  RETURN jsonb_build_object('restrictionId', r.id, 'status', 'lifted');
END $$;
