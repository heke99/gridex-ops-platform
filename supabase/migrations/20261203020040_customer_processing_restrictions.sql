-- GDPR art. 18: restriction of processing as its own instruction type in the
-- OPS GDPR flow (owner decision 2026-12-02, docs/gdpr/erasure-flow.md).
-- 1. customer_processing_restrictions: which data categories and which
--    processing operations are restricted, the art. 18.1 reason, effective
--    from, the person responsible for re-assessment and the re-assessment date.
--    Data stays stored. Gridex as processor acts on the controller's
--    recorded instruction (instructedAction 'restrict' / 'lift_restriction').
-- 2. A handler with customers.erasure.execute applies a restriction
--    immediately; no four eyes.
-- 3. The re-assessment date creates an open customer_operation_tasks row
--    (task_type gdpr_restriction_reassessment, due_at, assigned_to) in the
--    existing work queue. No external messages.
-- 4. gridex_customer_processing_restricted_v1(company, customer, operation
--    [, categories]) is the enforcement check. An art. 18.2 exception
--    (consent, legal claims, protection of another person's rights, important
--    public interest) documented for one operation lifts the stop for that
--    operation only. Unknown operations fail closed.
-- 5. Lifting requires a documented decision AND a recorded prior
--    notification of the data subject (art. 18.3) before the lift takes
--    effect; the table constraint enforces the order.
-- Every command is SECURITY DEFINER, EXECUTE only for service_role, tenant
-- bound, permission checked and audited (ids, codes and dates; no free text).

-- 1. Vocabulary ---------------------------------------------------------------

CREATE FUNCTION public.gridex_customer_restriction_operations_v1() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['communications', 'customer_export', 'partner_export', 'invoice_export', 'ediel_outbound', 'background_jobs']::text[]
$$;

CREATE FUNCTION public.gridex_customer_restriction_categories_v1() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['identity_master', 'contact_channels', 'portal_access', 'internal_notes', 'support_attachments',
    'supporting_documents', 'projections', 'accounting_records', 'legal_documents', 'market_and_supply',
    'case_history', 'audit_trail']::text[]
$$;

-- 2. Tables -------------------------------------------------------------------

CREATE TABLE public.customer_processing_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  reference text NOT NULL CHECK (reference ~ '^GDPR18-[0-9]{8}-[0-9A-F]{8}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'lift_decided', 'lifted')),
  gridex_role text NOT NULL CHECK (gridex_role IN ('controller', 'processor')),
  request_channel text NOT NULL CHECK (request_channel IN ('customer', 'controller', 'other')),
  instruction jsonb CHECK (instruction IS NULL OR jsonb_typeof(instruction) = 'object'),
  reason_code text NOT NULL CHECK (reason_code IN ('accuracy_contested', 'unlawful_processing', 'legal_claims_of_subject', 'objection_pending')),
  reason text NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  categories text[] NOT NULL CHECK (cardinality(categories) >= 1
    AND categories <@ ARRAY['identity_master', 'contact_channels', 'portal_access', 'internal_notes', 'support_attachments',
      'supporting_documents', 'projections', 'accounting_records', 'legal_documents', 'market_and_supply',
      'case_history', 'audit_trail']::text[]),
  operations text[] NOT NULL CHECK (cardinality(operations) >= 1
    AND operations <@ ARRAY['communications', 'customer_export', 'partner_export', 'invoice_export', 'ediel_outbound',
      'background_jobs']::text[]),
  effective_from timestamptz NOT NULL,
  reassessment_responsible uuid NOT NULL,
  reassessment_due date NOT NULL,
  reassessment_task_id uuid,
  applied_by uuid NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  lift_rationale text CHECK (lift_rationale IS NULL OR length(lift_rationale) BETWEEN 10 AND 2000),
  lift_instruction jsonb CHECK (lift_instruction IS NULL OR jsonb_typeof(lift_instruction) = 'object'),
  lift_decided_at timestamptz,
  lift_decided_by uuid,
  subject_notified_at timestamptz,
  subject_notification_channel text CHECK (subject_notification_channel IS NULL
    OR subject_notification_channel IN ('letter', 'email', 'portal', 'phone', 'in_person', 'other')),
  subject_notification_reference text CHECK (subject_notification_reference IS NULL
    OR length(subject_notification_reference) BETWEEN 1 AND 200),
  notification_recorded_at timestamptz,
  notification_recorded_by uuid,
  lifted_at timestamptz,
  lifted_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_processing_restrictions_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  CONSTRAINT customer_processing_restrictions_reference_uk UNIQUE (company_id, reference),
  CONSTRAINT customer_processing_restrictions_id_company_uk UNIQUE (id, company_id),
  CONSTRAINT customer_processing_restrictions_processor_instruction CHECK (
    gridex_role = 'controller' OR (instruction IS NOT NULL AND (lift_decided_at IS NULL OR lift_instruction IS NOT NULL))),
  CONSTRAINT customer_processing_restrictions_lift_decision CHECK (
    (lift_decided_at IS NULL) = (lift_decided_by IS NULL) AND (lift_decided_at IS NULL) = (lift_rationale IS NULL)),
  CONSTRAINT customer_processing_restrictions_notification CHECK (
    (subject_notified_at IS NULL) = (subject_notification_channel IS NULL)
    AND (subject_notified_at IS NULL) = (notification_recorded_at IS NULL)
    AND (subject_notified_at IS NULL) = (notification_recorded_by IS NULL)
    AND (subject_notified_at IS NULL OR lift_decided_at IS NOT NULL)),
  -- Art. 18.3: the lift takes effect only after a decision and a prior notification.
  CONSTRAINT customer_processing_restrictions_state CHECK (
    (status = 'active' AND lift_decided_at IS NULL AND lifted_at IS NULL AND lifted_by IS NULL)
    OR (status = 'lift_decided' AND lift_decided_at IS NOT NULL AND lifted_at IS NULL AND lifted_by IS NULL)
    OR (status = 'lifted' AND lift_decided_at IS NOT NULL AND subject_notified_at IS NOT NULL
        AND lifted_at IS NOT NULL AND lifted_by IS NOT NULL AND subject_notified_at <= lifted_at))
);
CREATE INDEX customer_processing_restrictions_in_force_idx
  ON public.customer_processing_restrictions (company_id, customer_id) WHERE status IN ('active', 'lift_decided');
CREATE INDEX customer_processing_restrictions_company_created_idx
  ON public.customer_processing_restrictions (company_id, created_at DESC, id DESC);

COMMENT ON TABLE public.customer_processing_restrictions IS
  'GDPR art. 18 restrictions of processing (docs/gdpr/erasure-flow.md). Written only by the gridex_*_customer_*restriction* commands.';

CREATE TABLE public.customer_processing_restriction_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  restriction_id uuid NOT NULL,
  operation text NOT NULL CHECK (operation IN ('communications', 'customer_export', 'partner_export', 'invoice_export',
    'ediel_outbound', 'background_jobs')),
  ground text NOT NULL CHECK (ground IN ('consent', 'legal_claims', 'protection_of_rights', 'important_public_interest')),
  documentation text NOT NULL CHECK (length(documentation) BETWEEN 10 AND 2000),
  evidence_reference text NOT NULL CHECK (length(evidence_reference) BETWEEN 1 AND 200),
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text CHECK (revoke_reason IS NULL OR length(revoke_reason) BETWEEN 5 AND 500),
  CONSTRAINT customer_processing_restriction_exceptions_restriction_fk FOREIGN KEY (restriction_id, company_id)
    REFERENCES public.customer_processing_restrictions (id, company_id),
  CONSTRAINT customer_processing_restriction_exceptions_revoked CHECK (
    (revoked_at IS NULL) = (revoked_by IS NULL) AND (revoked_at IS NULL) = (revoke_reason IS NULL))
);
CREATE INDEX customer_processing_restriction_exceptions_active_idx
  ON public.customer_processing_restriction_exceptions (company_id, restriction_id, operation) WHERE revoked_at IS NULL;

ALTER TABLE public.customer_processing_restrictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_processing_restriction_exceptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_processing_restrictions, public.customer_processing_restriction_exceptions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_processing_restrictions, public.customer_processing_restriction_exceptions TO service_role;

-- 3. Enforcement check --------------------------------------------------------

CREATE FUNCTION public.gridex_customer_processing_restricted_v1(
  p_company_id uuid, p_customer_id uuid, p_operation text, p_categories text[] DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_operation IS NULL OR NOT (p_operation = ANY (public.gridex_customer_restriction_operations_v1())) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_processing_operation_unknown';
  END IF;
  IF p_company_id IS NULL OR p_customer_id IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.customer_processing_restrictions r
    WHERE r.company_id = p_company_id AND r.customer_id = p_customer_id
      AND r.status IN ('active', 'lift_decided') AND r.effective_from <= statement_timestamp()
      AND p_operation = ANY (r.operations)
      AND (p_categories IS NULL OR r.categories && p_categories)
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_processing_restriction_exceptions e
        WHERE e.company_id = r.company_id AND e.restriction_id = r.id AND e.operation = p_operation AND e.revoked_at IS NULL));
END $$;

CREATE FUNCTION public.gridex_customers_processing_restricted_v1(
  p_company_id uuid, p_customer_ids uuid[], p_operation text
) RETURNS uuid[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_result uuid[];
BEGIN
  IF p_operation IS NULL OR NOT (p_operation = ANY (public.gridex_customer_restriction_operations_v1())) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_processing_operation_unknown';
  END IF;
  IF cardinality(p_customer_ids) > 10000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_processing_batch_too_large';
  END IF;
  SELECT coalesce(array_agg(DISTINCT c.id ORDER BY c.id), ARRAY[]::uuid[]) INTO v_result
  FROM unnest(coalesce(p_customer_ids, ARRAY[]::uuid[])) c(id)
  WHERE public.gridex_customer_processing_restricted_v1(p_company_id, c.id, p_operation);
  RETURN v_result;
END $$;

-- For triggers and SQL commands: refuses the operation inside a restriction.
CREATE FUNCTION public.gridex_assert_customer_processing_allowed_v1(p_company_id uuid, p_customer_id uuid, p_operation text)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF public.gridex_customer_processing_restricted_v1(p_company_id, p_customer_id, p_operation) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'customer_processing_restricted', DETAIL = p_operation,
      HINT = 'Kunden har en begränsning av behandling (GDPR art. 18) för behandlingen. Se GDPR i OPS.';
  END IF;
END $$;

-- 4. Commands -----------------------------------------------------------------

CREATE FUNCTION public.gridex_customer_restriction_lock_v1(p_company_id uuid, p_restriction_id uuid)
RETURNS public.customer_processing_restrictions LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE r public.customer_processing_restrictions%rowtype;
BEGIN
  IF p_restriction_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
  END IF;
  SELECT * INTO r FROM public.customer_processing_restrictions WHERE id = p_restriction_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'customer_restriction_not_found';
  END IF;
  RETURN r;
END $$;

-- Validated controller instruction for Gridex as processor.
CREATE FUNCTION public.gridex_customer_restriction_instruction_v1(p_instruction jsonb, p_expected text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE v_reference text := nullif(btrim(coalesce(p_instruction ->> 'reference', '')), '');
BEGIN
  IF p_instruction IS NULL OR jsonb_typeof(p_instruction) = 'null' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_controller_instruction_required';
  END IF;
  IF jsonb_typeof(p_instruction) <> 'object' OR v_reference IS NULL OR length(v_reference) > 120
     OR coalesce(p_instruction ->> 'receivedAt', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR (p_instruction ->> 'receivedAt')::date > current_date THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_erasure_instruction_invalid';
  END IF;
  IF p_instruction ->> 'instructedAction' IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'customer_erasure_decision_conflicts_with_instruction';
  END IF;
  RETURN jsonb_build_object('reference', v_reference, 'receivedAt', (p_instruction ->> 'receivedAt')::date,
    'instructedAction', p_expected);
END $$;

CREATE FUNCTION public.gridex_customer_restriction_reassessment_v1(p_company_id uuid, p_payload jsonb)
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
  IF public.gridex_actor_has_company_permission(responsible, p_company_id, 'customers.erasure.execute') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_responsible_invalid';
  END IF;
  RETURN NEXT;
END $$;

CREATE FUNCTION public.gridex_apply_customer_processing_restriction_v1(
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
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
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
      'effective_from', v_effective, 'reassessment_responsible', v_responsible, 'reassessment_due', v_due,
      'reassessment_task_id', v_task, 'gridex_role', v_role, 'instruction_reference', v_instruction ->> 'reference'));
  RETURN jsonb_build_object('restrictionId', r.id, 'reference', r.reference, 'status', r.status,
    'effectiveFrom', v_effective, 'reassessmentTaskId', v_task);
END $$;

CREATE FUNCTION public.gridex_reassess_customer_processing_restriction_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_reassessment jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_responsible uuid;
  v_due date;
  v_task uuid;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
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

CREATE FUNCTION public.gridex_record_customer_restriction_exception_v1(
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
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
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

CREATE FUNCTION public.gridex_revoke_customer_restriction_exception_v1(
  p_company_id uuid, p_exception_id uuid, p_actor_user_id uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  e public.customer_processing_restriction_exceptions%rowtype;
  r public.customer_processing_restrictions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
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

CREATE FUNCTION public.gridex_decide_customer_restriction_lift_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_decision jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_rationale text := btrim(coalesce(p_decision ->> 'rationale', ''));
  v_instruction jsonb;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
  IF jsonb_typeof(p_decision) IS DISTINCT FROM 'object' OR length(v_rationale) NOT BETWEEN 10 AND 2000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_invalid';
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
      lift_decided_by = p_actor_user_id, updated_at = now()
  WHERE id = r.id;
  PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
    'customer_restriction.lift_decided', jsonb_build_object('reference', r.reference,
      'instruction_reference', v_instruction ->> 'reference'));
  RETURN jsonb_build_object('restrictionId', r.id, 'status', 'lift_decided');
END $$;

CREATE FUNCTION public.gridex_record_customer_restriction_lift_notice_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid, p_notice jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r public.customer_processing_restrictions%rowtype;
  v_channel text := p_notice ->> 'channel';
  v_reference text := nullif(btrim(coalesce(p_notice ->> 'reference', '')), '');
  v_notified timestamptz;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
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

CREATE FUNCTION public.gridex_lift_customer_processing_restriction_v1(
  p_company_id uuid, p_restriction_id uuid, p_actor_user_id uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE r public.customer_processing_restrictions%rowtype;
BEGIN
  PERFORM public.gridex_customer_erasure_assert_actor_v1(p_company_id, p_actor_user_id);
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
      'subject_notified_at', r.subject_notified_at, 'lift_decided_by', r.lift_decided_by));
  RETURN jsonb_build_object('restrictionId', r.id, 'status', 'lifted');
END $$;

-- 5. Grants -------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.gridex_customer_restriction_operations_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_categories_v1() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_lock_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_instruction_v1(jsonb, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_restriction_reassessment_v1(uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.gridex_customer_processing_restricted_v1(uuid, uuid, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_customers_processing_restricted_v1(uuid, uuid[], text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_assert_customer_processing_allowed_v1(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_apply_customer_processing_restriction_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_reassess_customer_processing_restriction_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_record_customer_restriction_exception_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_revoke_customer_restriction_exception_v1(uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_decide_customer_restriction_lift_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_record_customer_restriction_lift_notice_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gridex_lift_customer_processing_restriction_v1(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_customer_restriction_operations_v1() TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_restriction_categories_v1() TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customer_processing_restricted_v1(uuid, uuid, text, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_customers_processing_restricted_v1(uuid, uuid[], text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_assert_customer_processing_allowed_v1(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_apply_customer_processing_restriction_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_reassess_customer_processing_restriction_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_restriction_exception_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_revoke_customer_restriction_exception_v1(uuid, uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_decide_customer_restriction_lift_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_restriction_lift_notice_v1(uuid, uuid, uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_lift_customer_processing_restriction_v1(uuid, uuid, uuid) TO service_role;
