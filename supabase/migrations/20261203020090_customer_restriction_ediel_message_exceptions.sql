-- GDPR art. 18 and mandatory Ediel messages (owner decision 2026-12-03,
-- docs/gdpr/erasure-flow.md). Builds on the outbound hold of 20261203020080.
--
-- 1. The hold stays for personal data covered by a restriction. A mandatory
--    Ediel message goes out ONLY when an art. 18.2 exception is documented for
--    that concrete message (outbox row). An operation-wide exception for
--    'ediel_outbound' no longer releases anything, and new ones are refused.
--    The obligation to send and the GDPR exception are assessed separately.
-- 2. A message of a restricted customer is held when it is enqueued (the
--    020050 insert refusal on ediel_outbox is replaced by a hold, otherwise
--    no message could ever be assessed) or when the send path re-checks it.
--    When it is held (status blocked_tenant_state, blocked_reason
--    customer_processing_restricted) a case is queued at once
--    in customer_restriction_ediel_cases for a handler with
--    customers.restriction.execute. The case shows the last day for the
--    notification (notification_deadline) and its source. The deadline comes
--    from the switch/move request on the message (supplier_switch_requests)
--    and the handbook rule mirrored from lib/ediel/rulebook/deadlinePolicy.ts:
--      Z03L  requested_start_date - 14 calendar days (26A 10.2.1)
--      Z03LK requested_start_date (move-in day)       (26A 10.2.1)
--      Z03C  - 4 days (cancels Z03L) / move-in day (cancels Z03LK)
--      move-out requested_start_date (deadlinePolicy has no move-out lead time)
--    Without such data the deadline is unknown and the case sorts first.
--    A customer's own switch/move request only starts the assessment
--    (assessment_basis 'customer_request'); it never approves it.
-- 3. gridex_approve_ediel_restriction_exception_v1 records the exception per
--    message. Required: message type, recipient (actor Ediel id), applicable
--    market rule, reason, art. 18.2 ground and evidence reference. Message
--    type and recipient must match the held message. Supplier switch and
--    move-in: the request's contract must be switch-ready in
--    customer_contract_lifecycle_readiness_v (the contract gate the switch
--    dispatch uses, lib/customer-operations/switchReadiness.ts). Move-out and
--    every other message: an active outbound ediel_message_semantics row must
--    exist for the message type with supplier as sender and the recipient's
--    actual role as receiver, and the recipient must be exactly one ready
--    actor in actor_readiness_status (the readiness the outbox guard uses).
-- 4. Data minimisation: the message is rendered once and immutable. The
--    exception binds the reviewed payload hash and records which
--    personal-data segments (NAD qualifiers, CTA, COM) the message carries,
--    so exactly what was assessed is sent; a re-rendered message is held
--    again and needs a new assessment.
-- 5. Approval inserts the exception; the 020080 trigger releases the row and
--    the claim path re-checks it immediately before transport (exception
--    active, same message, same payload hash, same recipient, gate still
--    satisfied). Everything is bound to p_company_id and audited with ids and
--    codes only.

-- 1. Per-message exception fields ---------------------------------------------

ALTER TABLE public.customer_processing_restriction_exceptions
  ADD COLUMN ediel_outbox_id uuid,
  ADD COLUMN ediel_message_id uuid,
  ADD COLUMN message_type text,
  ADD COLUMN recipient_actor text,
  ADD COLUMN market_rule text,
  ADD COLUMN exception_reason text,
  ADD COLUMN approved_payload_hash text,
  ADD COLUMN disclosed_segments text[],
  ADD COLUMN process_check text;

-- New 'ediel_outbound' exceptions must name the message and carry every field.
-- NOT VALID: earlier operation-wide rows stay as history but no longer release.
ALTER TABLE public.customer_processing_restriction_exceptions
  ADD CONSTRAINT customer_processing_restriction_exceptions_ediel_message CHECK (
    (operation <> 'ediel_outbound' AND ediel_outbox_id IS NULL AND ediel_message_id IS NULL AND message_type IS NULL
      AND recipient_actor IS NULL AND market_rule IS NULL AND exception_reason IS NULL)
    OR (operation = 'ediel_outbound' AND ediel_outbox_id IS NOT NULL AND ediel_message_id IS NOT NULL
      AND length(message_type) BETWEEN 3 AND 40 AND length(recipient_actor) BETWEEN 1 AND 100
      AND length(market_rule) BETWEEN 3 AND 300 AND length(exception_reason) BETWEEN 10 AND 2000
      AND process_check IN ('contract_verified', 'obligation_verified'))
  ) NOT VALID;
CREATE UNIQUE INDEX customer_processing_restriction_exceptions_ediel_active_uk
  ON public.customer_processing_restriction_exceptions (company_id, restriction_id, ediel_outbox_id)
  WHERE revoked_at IS NULL AND ediel_outbox_id IS NOT NULL;

-- 2. Case queue ---------------------------------------------------------------

CREATE TABLE public.customer_restriction_ediel_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  ediel_outbox_id uuid NOT NULL,
  ediel_message_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'closed')),
  process_kind text NOT NULL CHECK (process_kind IN ('supplier_switch', 'move_in', 'move_out', 'switch_cancellation', 'other')),
  message_type text NOT NULL,
  recipient_actor text,
  switch_request_id uuid,
  notification_deadline date,
  deadline_source text NOT NULL,
  assessment_basis text NOT NULL CHECK (assessment_basis IN ('customer_request', 'mandatory_message_hold')),
  disclosed_segments text[] NOT NULL DEFAULT ARRAY[]::text[],
  queued_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid,
  approved_at timestamptz,
  approved_exception_ids uuid[],
  closed_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customer_restriction_ediel_cases_item_uk UNIQUE (company_id, ediel_outbox_id),
  CONSTRAINT customer_restriction_ediel_cases_customer_fk FOREIGN KEY (customer_id, company_id)
    REFERENCES public.customers (id, company_id),
  CONSTRAINT customer_restriction_ediel_cases_approval CHECK (
    (status = 'approved') = (approved_at IS NOT NULL AND approved_by IS NOT NULL AND approved_exception_ids IS NOT NULL))
);
-- Prioritized work queue: earliest (or unknown) notification deadline first.
CREATE INDEX customer_restriction_ediel_cases_queue_idx
  ON public.customer_restriction_ediel_cases (company_id, notification_deadline NULLS FIRST, queued_at) WHERE status = 'pending';
ALTER TABLE public.customer_restriction_ediel_cases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.customer_restriction_ediel_cases FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.customer_restriction_ediel_cases TO service_role;
COMMENT ON TABLE public.customer_restriction_ediel_cases IS
  'GDPR art. 18: Ediel messages held for a restricted customer awaiting a per-message art. 18.2 assessment (20261203020090).';

-- 3. Facts of one held message ------------------------------------------------

CREATE FUNCTION public.gridex_ediel_restriction_case_facts_v1(p_company_id uuid, p_outbox_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  o public.ediel_outbox%rowtype;
  m public.ediel_messages%rowtype;
  sr public.supplier_switch_requests%rowtype;
  v_code text;
  v_subtype text;
  v_kind text;
  v_deadline date;
  v_source text;
  v_segments text[];
BEGIN
  SELECT * INTO o FROM public.ediel_outbox WHERE id = p_outbox_id AND company_id = p_company_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_ediel_case_not_found';
  END IF;
  SELECT * INTO m FROM public.ediel_messages WHERE id = o.ediel_message_id AND company_id = p_company_id;
  IF NOT FOUND OR m.customer_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_ediel_case_not_found';
  END IF;
  IF m.switch_request_id IS NOT NULL THEN
    SELECT * INTO sr FROM public.supplier_switch_requests
    WHERE id = m.switch_request_id AND company_id = p_company_id AND customer_id = m.customer_id;
  END IF;
  v_code := upper(btrim(coalesce(m.message_code, '')));
  v_subtype := upper(nullif(btrim(coalesce(m.message_subtype, CASE WHEN v_code = 'Z03' THEN sr.z03_variant END, '')), ''));
  v_kind := CASE
    WHEN sr.process_type = 'move_out' OR lower(coalesce(m.business_process, '')) LIKE '%move_out%' THEN 'move_out'
    WHEN v_code = 'Z03' AND v_subtype = 'C' THEN 'switch_cancellation'
    WHEN (v_code = 'Z03' AND v_subtype = 'LK') OR sr.process_type = 'move_in' THEN 'move_in'
    WHEN (v_code = 'Z03' AND v_subtype = 'L') OR sr.process_type = 'supplier_switch_existing_site' THEN 'supplier_switch'
    ELSE 'other' END;
  IF sr.requested_start_date IS NOT NULL THEN
    IF v_kind = 'move_out' THEN
      v_deadline := sr.requested_start_date;
      v_source := 'Flyttdag i flyttärendet (supplier_switch_requests.requested_start_date); deadlinePolicy saknar ledtid för flytt';
    ELSIF v_code = 'Z03' AND v_subtype = 'L' THEN
      v_deadline := sr.requested_start_date - 14;
      v_source := 'Elmarknadshandboken 26A 10.2.1: Z03L senast 14 kalenderdagar före leveransstart';
    ELSIF v_code = 'Z03' AND v_subtype = 'LK' THEN
      v_deadline := sr.requested_start_date;
      v_source := 'Elmarknadshandboken 26A 10.2.1: Z03LK senast på inflyttningsdagen';
    ELSIF v_code = 'Z03' AND v_subtype = 'C' AND sr.prodat_variant = 'L' THEN
      v_deadline := sr.requested_start_date - 4;
      v_source := 'Elmarknadshandboken 26A 10.2.1: Z03C (återtag av Z03L) senast fyra dagar före leveransstart';
    ELSIF v_code = 'Z03' AND v_subtype = 'C' AND sr.prodat_variant = 'LK' THEN
      v_deadline := sr.requested_start_date;
      v_source := 'Elmarknadshandboken 26A 10.2.1: Z03C (återtag av Z03LK) senast på inflyttningsdagen';
    END IF;
  END IF;
  IF v_deadline IS NULL THEN
    v_source := 'Okänd: meddelandet saknar bytes- eller flyttdatum. Ärendet prioriteras först.';
  END IF;
  SELECT coalesce(array_agg(DISTINCT x[1] ORDER BY x[1]), ARRAY[]::text[]) INTO v_segments
  FROM regexp_matches(coalesce(m.raw_payload, ''), '(?:^|' || chr(39) || ')\s*(NAD\+[A-Z0-9]{1,3}|CTA|COM)', 'g') AS x;
  RETURN jsonb_build_object(
    'customerId', m.customer_id,
    'messageId', m.id,
    'family', upper(m.message_family),
    'code', v_code,
    'subtype', v_subtype,
    'environment', coalesce(o.environment, m.environment),
    'messageType', upper(m.message_family) || ':' || v_code || coalesce(':' || v_subtype, ''),
    'recipientActor', coalesce(nullif(btrim(o.receiver_ediel_id), ''), nullif(btrim(m.receiver_ediel_id), ''),
      nullif(btrim(m.unb_receiver_id), '')),
    'processKind', v_kind,
    'switchRequestId', sr.id,
    'notificationDeadline', v_deadline,
    'deadlineSource', v_source,
    'assessmentBasis', CASE WHEN sr.id IS NOT NULL OR v_kind = 'move_out' THEN 'customer_request' ELSE 'mandatory_message_hold' END,
    'payloadHash', o.immutable_payload_hash,
    'disclosedSegments', to_jsonb(v_segments));
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_case_facts_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. Market gate: contract (switch/move-in) or obligation (move-out, other) ---

-- NULL when the gate holds, otherwise the refusal code.
CREATE FUNCTION public.gridex_ediel_restriction_process_gate_v1(p_company_id uuid, p_outbox_id uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f jsonb := public.gridex_ediel_restriction_case_facts_v1(p_company_id, p_outbox_id);
  sr public.supplier_switch_requests%rowtype;
  v_contract uuid;
  v_recipient text := f ->> 'recipientActor';
BEGIN
  IF f ->> 'processKind' IN ('supplier_switch', 'move_in') THEN
    SELECT * INTO sr FROM public.supplier_switch_requests
    WHERE id = (f ->> 'switchRequestId')::uuid AND company_id = p_company_id AND customer_id = (f ->> 'customerId')::uuid;
    v_contract := coalesce(sr.customer_contract_id, sr.contract_id);
    IF sr.id IS NULL OR v_contract IS NULL
       OR (sr.customer_contract_id IS NOT NULL AND sr.contract_id IS NOT NULL AND sr.customer_contract_id <> sr.contract_id)
       OR NOT EXISTS (
         SELECT 1 FROM public.customer_contract_lifecycle_readiness_v r
         WHERE r.company_id = p_company_id AND r.customer_id = sr.customer_id AND r.customer_contract_id = v_contract
           AND r.customer_site_id IS NOT DISTINCT FROM coalesce(sr.customer_site_id, sr.site_id)
           AND r.switch_ready IS TRUE) THEN
      RETURN 'restriction_ediel_exception_contract_unverified';
    END IF;
    RETURN NULL;
  END IF;
  IF v_recipient IS NULL
     OR (SELECT count(*) FROM public.actor_readiness_status a WHERE a.ediel_id = v_recipient) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.ediel_message_semantics s
       JOIN public.actor_readiness_status a ON a.ediel_id = v_recipient
       WHERE s.is_active
         AND upper(s.message_family) = f ->> 'family' AND upper(s.message_code) = f ->> 'code'
         AND coalesce(upper(s.subtype), '') = coalesce(f ->> 'subtype', '')
         AND s.direction IN ('outbound', 'both') AND s.environment IN ('both', f ->> 'environment')
         AND lower(s.sender_role) IN ('supplier', 'power_supplier', 'electricity_supplier')
         AND ((lower(s.receiver_role) IN ('grid_owner', 'netowner', 'network_owner') AND a.has_grid_owner_role IS TRUE)
           OR (lower(s.receiver_role) IN ('supplier', 'power_supplier', 'electricity_supplier') AND a.has_supplier_role IS TRUE))
         AND (CASE WHEN f ->> 'family' = 'PRODAT' THEN a.can_use_for_prodat ELSE a.can_use_for_utilts END) IS TRUE) THEN
    RETURN 'restriction_ediel_exception_obligation_not_applicable';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_process_gate_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- True when every in-force restriction covering ediel_outbound has a valid
-- exception for exactly this message, and the market gate still holds.
CREATE FUNCTION public.gridex_ediel_restriction_exception_valid_v1(p_company_id uuid, p_outbox_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f jsonb := public.gridex_ediel_restriction_case_facts_v1(p_company_id, p_outbox_id);
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.customer_processing_restrictions r
    WHERE r.company_id = p_company_id AND r.customer_id = (f ->> 'customerId')::uuid
      AND r.status IN ('active', 'lift_decided') AND r.effective_from <= statement_timestamp()
      AND 'ediel_outbound' = ANY (r.operations)
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_processing_restriction_exceptions e
        WHERE e.company_id = r.company_id AND e.restriction_id = r.id AND e.operation = 'ediel_outbound'
          AND e.revoked_at IS NULL AND e.ediel_outbox_id = p_outbox_id
          AND e.ediel_message_id = (f ->> 'messageId')::uuid
          AND e.approved_payload_hash IS NOT DISTINCT FROM f ->> 'payloadHash'
          AND e.message_type = f ->> 'messageType'
          AND e.recipient_actor IS NOT DISTINCT FROM f ->> 'recipientActor')) THEN
    RETURN false;
  END IF;
  RETURN public.gridex_ediel_restriction_process_gate_v1(p_company_id, p_outbox_id) IS NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_exception_valid_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 5. Enforcement: operation-wide exceptions no longer release Ediel ----------

CREATE OR REPLACE FUNCTION public.gridex_customer_processing_restricted_v1(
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
      -- Ediel exceptions apply per message only (gridex_ediel_restriction_exception_valid_v1).
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_processing_restriction_exceptions e
        WHERE e.company_id = r.company_id AND e.restriction_id = r.id AND e.operation = p_operation AND e.revoked_at IS NULL
          AND p_operation <> 'ediel_outbound' AND e.ediel_outbox_id IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.gridex_outbound_item_processing_restricted_v1(p_company_id uuid, p_channel text, p_item_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE t record;
BEGIN
  t := public.gridex_outbound_item_restriction_target_v1(p_company_id, p_channel, p_item_id);
  IF NOT public.gridex_customer_processing_restricted_v1(p_company_id, t.customer_id, t.operation) THEN
    RETURN false;
  END IF;
  IF p_channel = 'ediel_outbox' THEN
    RETURN NOT public.gridex_ediel_restriction_exception_valid_v1(p_company_id, p_item_id);
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_outbound_item_processing_restricted_v1(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_outbound_item_processing_restricted_v1(uuid, text, uuid) TO service_role;

-- The general command refuses Ediel: that exception is per message.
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
  IF v_operation = 'ediel_outbound' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'customer_restriction_ediel_exception_per_message';
  END IF;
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
REVOKE ALL ON FUNCTION public.gridex_record_customer_restriction_exception_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_customer_restriction_exception_v1(uuid, uuid, uuid, jsonb) TO service_role;

-- 6. Hold at enqueue and queue the case ---------------------------------------

-- The 020050 insert guard refused the outbox row of a restricted customer, so
-- a mandatory message could never reach a per-message assessment. The row is
-- now stored held (not sent) and its case is queued; nothing is transmitted.
DROP TRIGGER zzz_gdpr_processing_restriction_guard ON public.ediel_outbox;

CREATE FUNCTION public.gridex_ediel_restriction_hold_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_customer uuid;
BEGIN
  IF NEW.company_id IS NULL OR NEW.status IN ('sent', 'superseded', 'failed', 'blocked_tenant_state') THEN RETURN NEW; END IF;
  SELECT m.customer_id INTO v_customer FROM public.ediel_messages m
  WHERE m.id = NEW.ediel_message_id AND m.company_id = NEW.company_id;
  IF v_customer IS NOT NULL AND public.gridex_customer_processing_restricted_v1(NEW.company_id, v_customer, 'ediel_outbound') THEN
    NEW.status := 'blocked_tenant_state';
    NEW.blocked_reason := 'customer_processing_restricted';
    NEW.blocked_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_hold_tg_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_gdpr_ediel_restriction_hold BEFORE INSERT ON public.ediel_outbox
  FOR EACH ROW EXECUTE FUNCTION public.gridex_ediel_restriction_hold_tg_v1();

CREATE FUNCTION public.gridex_ediel_restriction_case_tg_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  f jsonb;
  v_case uuid;
  v_was_held boolean := false;
BEGIN
  IF NEW.company_id IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' THEN
    v_was_held := OLD.status = 'blocked_tenant_state' AND OLD.blocked_reason IS NOT DISTINCT FROM 'customer_processing_restricted';
  END IF;
  IF NEW.status = 'blocked_tenant_state' AND NEW.blocked_reason = 'customer_processing_restricted' AND NOT v_was_held THEN
    f := public.gridex_ediel_restriction_case_facts_v1(NEW.company_id, NEW.id);
    INSERT INTO public.customer_restriction_ediel_cases AS c (company_id, customer_id, ediel_outbox_id, ediel_message_id,
      process_kind, message_type, recipient_actor, switch_request_id, notification_deadline, deadline_source,
      assessment_basis, disclosed_segments)
    VALUES (NEW.company_id, (f ->> 'customerId')::uuid, NEW.id, (f ->> 'messageId')::uuid, f ->> 'processKind',
      f ->> 'messageType', f ->> 'recipientActor', (f ->> 'switchRequestId')::uuid, (f ->> 'notificationDeadline')::date,
      f ->> 'deadlineSource', f ->> 'assessmentBasis',
      ARRAY(SELECT jsonb_array_elements_text(f -> 'disclosedSegments')))
    ON CONFLICT (company_id, ediel_outbox_id) DO UPDATE SET
      status = 'pending', customer_id = EXCLUDED.customer_id, ediel_message_id = EXCLUDED.ediel_message_id,
      process_kind = EXCLUDED.process_kind, message_type = EXCLUDED.message_type, recipient_actor = EXCLUDED.recipient_actor,
      switch_request_id = EXCLUDED.switch_request_id, notification_deadline = EXCLUDED.notification_deadline,
      deadline_source = EXCLUDED.deadline_source, assessment_basis = EXCLUDED.assessment_basis,
      disclosed_segments = EXCLUDED.disclosed_segments, queued_at = now(), approved_by = NULL, approved_at = NULL,
      approved_exception_ids = NULL, closed_at = NULL, updated_at = now()
    RETURNING c.id INTO v_case;
    INSERT INTO public.audit_logs (actor_user_id, actor_type, system_actor, company_id, entity_type, entity_id, action, metadata)
    VALUES (NULL, 'system', 'gridex_gdpr_restriction_guard', NEW.company_id, 'customer_restriction_ediel_case', v_case::text,
      'ediel_outbound.restriction_case_queued', jsonb_build_object('ediel_outbox_id', NEW.id, 'customer_id', f ->> 'customerId',
        'message_type', f ->> 'messageType', 'notification_deadline', f ->> 'notificationDeadline'));
  ELSIF v_was_held AND NEW.status IS DISTINCT FROM 'blocked_tenant_state' THEN
    -- Released without an exception (restriction lifted or no longer covering Ediel).
    UPDATE public.customer_restriction_ediel_cases SET status = 'closed', closed_at = now(), updated_at = now()
    WHERE company_id = NEW.company_id AND ediel_outbox_id = NEW.id AND status = 'pending';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_restriction_case_tg_v1() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER zzz_gdpr_ediel_restriction_case AFTER INSERT OR UPDATE OF status, blocked_reason ON public.ediel_outbox
  FOR EACH ROW EXECUTE FUNCTION public.gridex_ediel_restriction_case_tg_v1();

-- 7. Approval -----------------------------------------------------------------

CREATE FUNCTION public.gridex_approve_ediel_restriction_exception_v1(
  p_company_id uuid, p_case_id uuid, p_actor_user_id uuid, p_exception jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c public.customer_restriction_ediel_cases%rowtype;
  o public.ediel_outbox%rowtype;
  f jsonb;
  r record;
  v_gate text;
  v_ground text := p_exception ->> 'ground';
  v_type text := upper(btrim(coalesce(p_exception ->> 'messageType', '')));
  v_recipient text := btrim(coalesce(p_exception ->> 'recipientActor', ''));
  v_rule text := btrim(coalesce(p_exception ->> 'marketRule', ''));
  v_reason text := btrim(coalesce(p_exception ->> 'reason', ''));
  v_evidence text := btrim(coalesce(p_exception ->> 'evidenceReference', ''));
  v_ids uuid[] := ARRAY[]::uuid[];
  v_id uuid;
BEGIN
  PERFORM public.gridex_customer_restriction_assert_actor_v1(p_company_id, p_actor_user_id);
  SELECT * INTO c FROM public.customer_restriction_ediel_cases WHERE id = p_case_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'restriction_ediel_case_not_found';
  END IF;
  IF c.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_case_state_invalid', DETAIL = c.status;
  END IF;
  IF jsonb_typeof(p_exception) IS DISTINCT FROM 'object'
     OR v_ground IS NULL OR v_ground NOT IN ('consent', 'legal_claims', 'protection_of_rights', 'important_public_interest')
     OR length(v_type) NOT BETWEEN 3 AND 40 OR length(v_recipient) NOT BETWEEN 1 AND 100
     OR length(v_rule) NOT BETWEEN 3 AND 300 OR length(v_reason) NOT BETWEEN 10 AND 2000
     OR length(v_evidence) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_ediel_exception_fields_required';
  END IF;
  SELECT * INTO o FROM public.ediel_outbox WHERE id = c.ediel_outbox_id AND company_id = p_company_id FOR UPDATE;
  IF NOT FOUND OR o.status IS DISTINCT FROM 'blocked_tenant_state' OR o.blocked_reason IS DISTINCT FROM 'customer_processing_restricted' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_case_item_not_held';
  END IF;
  f := public.gridex_ediel_restriction_case_facts_v1(p_company_id, o.id);
  IF v_type <> f ->> 'messageType' OR v_recipient IS DISTINCT FROM f ->> 'recipientActor'
     OR (f ->> 'messageId')::uuid <> c.ediel_message_id THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'restriction_ediel_exception_message_mismatch';
  END IF;
  v_gate := public.gridex_ediel_restriction_process_gate_v1(p_company_id, o.id);
  IF v_gate IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = v_gate;
  END IF;
  -- Approve first: the release below closes only pending cases.
  UPDATE public.customer_restriction_ediel_cases SET status = 'approved', approved_by = p_actor_user_id, approved_at = now(),
    approved_exception_ids = ARRAY[]::uuid[], updated_at = now()
  WHERE id = c.id;
  FOR r IN
    SELECT id, reference FROM public.customer_processing_restrictions
    WHERE company_id = p_company_id AND customer_id = c.customer_id AND status IN ('active', 'lift_decided')
      AND effective_from <= statement_timestamp() AND 'ediel_outbound' = ANY (operations)
    ORDER BY id FOR UPDATE
  LOOP
    -- An earlier assessment of this row (re-held at send) is superseded.
    UPDATE public.customer_processing_restriction_exceptions
    SET revoked_at = now(), revoked_by = p_actor_user_id, revoke_reason = 'Ersatt av ny prövning av meddelandet'
    WHERE company_id = p_company_id AND restriction_id = r.id AND ediel_outbox_id = o.id AND revoked_at IS NULL;
    INSERT INTO public.customer_processing_restriction_exceptions (company_id, restriction_id, operation, ground, documentation,
      evidence_reference, recorded_by, ediel_outbox_id, ediel_message_id, message_type, recipient_actor, market_rule,
      exception_reason, approved_payload_hash, disclosed_segments, process_check)
    VALUES (p_company_id, r.id, 'ediel_outbound', v_ground, v_reason, v_evidence, p_actor_user_id, o.id, (f ->> 'messageId')::uuid,
      f ->> 'messageType', f ->> 'recipientActor', v_rule, v_reason, f ->> 'payloadHash',
      ARRAY(SELECT jsonb_array_elements_text(f -> 'disclosedSegments')),
      CASE WHEN f ->> 'processKind' IN ('supplier_switch', 'move_in') THEN 'contract_verified' ELSE 'obligation_verified' END)
    RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
    PERFORM public.gridex_customer_erasure_audit_v1(p_company_id, p_actor_user_id, 'customer_processing_restriction', r.id,
      'customer_restriction.ediel_exception_approved', jsonb_build_object('reference', r.reference, 'exception_id', v_id,
        'case_id', c.id, 'ediel_outbox_id', o.id, 'message_type', f ->> 'messageType', 'ground', v_ground,
        'process_kind', f ->> 'processKind'));
  END LOOP;
  IF cardinality(v_ids) = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'restriction_ediel_case_not_restricted';
  END IF;
  UPDATE public.customer_restriction_ediel_cases SET approved_exception_ids = v_ids, updated_at = now() WHERE id = c.id;
  RETURN jsonb_build_object('caseId', c.id, 'exceptionIds', to_jsonb(v_ids),
    'released', (SELECT status = 'queued' FROM public.ediel_outbox WHERE id = o.id AND company_id = p_company_id));
END $$;
REVOKE ALL ON FUNCTION public.gridex_approve_ediel_restriction_exception_v1(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_approve_ediel_restriction_exception_v1(uuid, uuid, uuid, jsonb) TO service_role;
