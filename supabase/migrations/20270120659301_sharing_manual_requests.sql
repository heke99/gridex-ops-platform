-- r4456 25.21 (D26, D27, D43.1, D43.5, SV.10): underlag för en ny begäran (Z13S) och ett eget avslut (Z18S)
-- av energidelning från den 1 april 2027. Uppgifterna läses ur ärendet, det kopplade uppdraget och de
-- granskade bevisen. Saknas något lämnas vad som saknas, aldrig ett gissat värde. Inget sänds härifrån.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL check_function_bodies = on;

-- Uppdragets aktuella underlag. 'missing' är tom bara när allt är styrkt i dag.
CREATE FUNCTION gridex_ediel_services.sharing_request_source_v1(p_company_id uuid, p_assignment_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_day date := (public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm')::date;
  v_state jsonb;
  v_missing text[];
  a public.ediel_service_assignments%ROWTYPE;
  e public.ediel_service_evidence%ROWTYPE;
  v_activation public.ediel_energy_sharing_s_activations%ROWTYPE;
  v_sender text;
  v_receiver text;
  v_customer jsonb;
  v_count integer;
BEGIN
  v_state := public.gridex_energy_sharing_request_state_v1(p_company_id, p_assignment_id);
  IF v_state IS NULL THEN RETURN jsonb_build_object('status', 'held', 'missing', jsonb_build_array('energy_sharing_link_scope_mismatch')); END IF;
  SELECT coalesce(array_agg(m), '{}') INTO v_missing FROM jsonb_array_elements_text(v_state -> 'missing') m WHERE m <> 'sharing_s19_required';
  IF NOT public.gridex_ediel_smode_effective_v1(v_now) THEN v_missing := array_append(v_missing, 'energy_sharing_before_april'); END IF;

  SELECT * INTO STRICT a FROM public.ediel_service_assignments x WHERE x.company_id = p_company_id AND x.id = p_assignment_id;
  IF a.scope_basis_version IS NULL OR NOT EXISTS (SELECT FROM gridex_service_administration.scope_versions s WHERE s.company_id = a.company_id
       AND s.assignment_id = a.id AND s.scope_basis_version = a.scope_basis_version AND s.scope = gridex_service_administration.scope_v1(a))
     OR public.ediel_service_assignment_assessment_v1(a.company_id, a.id) ->> 'status' IS DISTINCT FROM 'authorized' THEN
    v_missing := array_append(v_missing, 'energy_sharing_assignment_evidence_required');
  END IF;

  SELECT x.* INTO v_activation FROM public.ediel_energy_sharing_s_activations x
   WHERE x.company_id = a.company_id AND x.environment = a.environment AND x.revoked_at IS NULL AND x.edition = 'P27'
     AND x.effective_from <= v_day AND public.gridex_ediel_smode_version_tested_v1(x.tested_association_code, v_now);
  IF NOT FOUND THEN v_missing := array_append(v_missing, 'energy_sharing_activation_required'); END IF;

  -- Avsändaren är bolagets eget Ediel-id, och samma id som bolaget är öppnat med.
  SELECT count(DISTINCT i.identifier_value), min(i.identifier_value) INTO v_count, v_sender FROM public.tenant_actor_identifiers i
   WHERE i.company_id = a.company_id AND i.environment = a.environment AND i.actor_id = a.provider_actor_id AND i.identifier_type = 'EdielId'
     AND i.valid_from <= v_now AND (i.valid_to IS NULL OR i.valid_to > v_now);
  IF v_count <> 1 OR v_sender IS DISTINCT FROM v_activation.dgi_ediel_id THEN v_missing := array_append(v_missing, 'energy_sharing_own_identity_required'); END IF;
  SELECT count(DISTINCT i.identifier_value), min(i.identifier_value) INTO v_count, v_receiver FROM public.platform_actor_identifiers i
   WHERE i.actor_id = a.dso_actor_id AND lower(i.identifier_type) IN ('edielid', 'ediel_id') AND i.is_verified
     AND (i.valid_from IS NULL OR i.valid_from <= v_day) AND (i.valid_to IS NULL OR i.valid_to >= v_day);
  IF v_count <> 1 OR v_receiver = v_sender THEN v_missing := array_append(v_missing, 'energy_sharing_network_identity_required'); END IF;

  -- Avtalets uppgifter till begäran. Två olika svar är inget svar.
  SELECT count(DISTINCT (x.permission_purpose_code, x.permission_reporting_frequency, x.permission_reporting_term_kind, x.permission_customer_classification,
      x.permission_agreement_reference, x.permission_requested_method)) INTO v_count FROM public.ediel_service_evidence x
   WHERE x.company_id = a.company_id AND x.assignment_id = a.id AND x.kind = 'end_user_contract' AND x.status = 'verified'
     AND x.approved_assignment_version = a.scope_basis_version AND x.valid_from <= v_now AND (x.valid_to IS NULL OR x.valid_to > v_now) AND x.approved_at <= v_now;
  SELECT * INTO e FROM public.ediel_service_evidence x
   WHERE x.company_id = a.company_id AND x.assignment_id = a.id AND x.kind = 'end_user_contract' AND x.status = 'verified'
     AND x.approved_assignment_version = a.scope_basis_version AND x.valid_from <= v_now AND (x.valid_to IS NULL OR x.valid_to > v_now) AND x.approved_at <= v_now
   ORDER BY x.id LIMIT 1;
  IF v_count <> 1 OR e.permission_requested_method IS DISTINCT FROM 'Z04' OR nullif(btrim(e.permission_agreement_reference), '') IS NULL
     OR (e.permission_reporting_frequency IN ('D', 'W', 'M', 'Q', 'Y')) IS NOT TRUE
     OR (e.permission_purpose_code IN ('B71', 'B72', 'B73', 'B74', 'B75', 'B76')) IS NOT TRUE
     OR (e.permission_customer_classification IN ('private', 'nonprivate')) IS NOT TRUE
     OR (e.permission_reporting_term_kind = 'bounded' AND a.data_end IS NOT NULL OR e.permission_reporting_term_kind = 'indefinite' AND a.data_end IS NULL) IS NOT TRUE THEN
    v_missing := array_append(v_missing, 'energy_sharing_agreement_terms_required');
  END IF;
  IF a.product_ids IS DISTINCT FROM ARRAY['8716867000030'] THEN v_missing := array_append(v_missing, 'energy_sharing_product_required'); END IF;
  IF date_trunc('minute', a.data_start) IS DISTINCT FROM a.data_start OR date_trunc('minute', a.data_end) IS DISTINCT FROM a.data_end THEN
    v_missing := array_append(v_missing, 'energy_sharing_case_start_mismatch');
  END IF;
  SELECT to_jsonb(c) INTO v_customer FROM public.customers c WHERE c.company_id = a.company_id AND c.id = a.customer_id;
  IF v_customer IS NULL THEN v_missing := array_append(v_missing, 'energy_sharing_link_scope_mismatch'); END IF;
  -- Skyddade kunduppgifter lämnas aldrig ut automatiskt.
  IF EXISTS (SELECT FROM public.customer_protected_identities p WHERE p.company_id = a.company_id AND p.customer_id = a.customer_id AND p.revoked_at IS NULL) THEN
    v_missing := array_append(v_missing, 'energy_sharing_protected_customer');
  END IF;

  RETURN jsonb_build_object('status', CASE WHEN cardinality(v_missing) = 0 THEN 'authorized' ELSE 'held' END, 'missing', to_jsonb(v_missing),
    'caseId', v_state -> 'caseId', 'sendDay', v_state -> 'sendDay', 'networkStart', public.gridex_energy_sharing_network_start_v1(a.company_id, a.id),
    'points', (SELECT to_jsonb(public.gridex_ediel_smode_case_points_v1(a.company_id, (v_state ->> 'caseId')::uuid))),
    'fields', jsonb_strip_nulls(jsonb_build_object('207', v_sender, '208', v_receiver, '217', e.permission_requested_method, '222', e.permission_reporting_frequency,
      '223', 'S19', '261', btrim(e.permission_agreement_reference), '302', to_char(a.data_start AT TIME ZONE INTERVAL '01:00', 'YYYYMMDDHH24MI'),
      '321', to_char(a.data_end AT TIME ZONE INTERVAL '01:00', 'YYYYMMDDHH24MI'), '323', e.permission_purpose_code, '506', a.product_ids[1],
      '513', v_state ->> 'installationDirection')),
    'basis', jsonb_build_object('status', 'authorized', 'companyId', a.company_id, 'assignmentId', a.id, 'assignmentVersion', a.version, 'scopeBasisVersion', a.scope_basis_version,
      'code', 'Z13', 'environment', a.environment, 'providerActorId', a.provider_actor_id, 'dsoActorId', a.dso_actor_id, 'legalSenderId', v_sender, 'legalReceiverId', v_receiver,
      'customerId', a.customer_id, 'customer', v_customer, 'mode', a.mode, 'agreementReference', btrim(e.permission_agreement_reference), 'requestedMethod', e.permission_requested_method,
      'purposeCode', e.permission_purpose_code, 'frequency', e.permission_reporting_frequency, 'terminationReason', NULL, 'evidenceId', e.id, 'evidenceSha256', e.source_sha256,
      'evidenceVersion', e.source_version, 'li', NULL, 'reportingTerm', e.permission_reporting_term_kind, 'customerClassification', e.permission_customer_classification,
      'objects', jsonb_build_array(jsonb_build_object('point', NULL, 'permissionId', NULL, 'product', a.product_ids[1], 'reportStart', a.data_start, 'reportEnd', a.data_end))));
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_request_source_v1(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Underlaget för en sparad begäran. Uppgifterna i den måste fortfarande vara exakt de som är styrkta.
CREATE FUNCTION gridex_ediel_services.sharing_request_current_v1(p_request public.ediel_energy_sharing_s_requests) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_link record;
  v_source jsonb;
  v_held jsonb;
BEGIN
  FOR v_link IN SELECT l.assignment_id FROM public.energy_sharing_service_links l
      JOIN public.ediel_service_assignments a ON a.company_id = l.company_id AND a.id = l.assignment_id
     WHERE l.company_id = p_request.company_id AND l.case_id = p_request.case_id AND a.environment = p_request.environment AND a.customer_id = p_request.customer_id
     ORDER BY l.created_at, l.id LOOP
    v_source := gridex_ediel_services.sharing_request_source_v1(p_request.company_id, v_link.assignment_id);
    CONTINUE WHEN (v_source -> 'fields') || jsonb_build_object('226', p_request.reference) IS DISTINCT FROM p_request.fields;
    IF v_source ->> 'status' = 'authorized' THEN RETURN v_source; END IF;
    v_held := coalesce(v_held, v_source);
  END LOOP;
  RETURN coalesce(v_held, jsonb_build_object('status', 'held', 'missing', jsonb_build_array('energy_sharing_request_changed')));
END;
$$;
REVOKE ALL ON FUNCTION gridex_ediel_services.sharing_request_current_v1(public.ediel_energy_sharing_s_requests) FROM PUBLIC, anon, authenticated, service_role;

-- En person i bolaget gör en ny begäran från ett kopplat uppdrag. En start framåt får sparas och väntar till startdagen.
CREATE FUNCTION public.gridex_energy_sharing_z13s_draft_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_assignment_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_source jsonb;
  v_missing jsonb;
  v_round integer;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF NOT EXISTS (SELECT FROM public.ediel_service_assignments a WHERE a.company_id = p_company_id AND a.id = p_assignment_id AND a.environment = p_environment) THEN
    RAISE EXCEPTION 'energy_sharing_assignment_not_found' USING ERRCODE = 'P0002';
  END IF;
  v_source := gridex_ediel_services.sharing_request_source_v1(p_company_id, p_assignment_id);
  SELECT coalesce(jsonb_agg(m), '[]'::jsonb) INTO v_missing FROM jsonb_array_elements_text(v_source -> 'missing') m WHERE m <> 'energy_sharing_waiting_for_start_day';
  IF v_missing <> '[]'::jsonb THEN RETURN jsonb_build_object('status', 'held', 'missing', v_missing); END IF;
  -- Samma tryck två gånger ger samma ärendereferens. Först när den förra begäran är avgjord blir det en ny.
  SELECT count(*) INTO v_round FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.environment = p_environment
     AND r.case_id = (v_source ->> 'caseId')::uuid AND r.status NOT IN ('held', 'ready');
  RETURN v_source || jsonb_build_object('status', 'authorized', 'missing', '[]'::jsonb, 'reference', 'ZS' || upper(left(encode(sha256(convert_to(
    p_company_id::text || '|' || p_environment || '|' || p_assignment_id::text || '|' || v_round::text, 'UTF8')), 'hex'), 32)));
END;
$$;

-- Underlaget på nytt när en person lämnar begäran till utkorgen.
CREATE FUNCTION public.gridex_energy_sharing_z13s_handoff_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status IN ('sent', 'approved', 'denied') THEN RETURN jsonb_build_object('status', 'existing', 'request', to_jsonb(v_row)); END IF;
  IF v_row.status <> 'ready' THEN RAISE EXCEPTION 'ediel_smode_request_not_ready' USING ERRCODE = '55000'; END IF;
  RETURN gridex_ediel_services.sharing_request_current_v1(v_row) || jsonb_build_object('request', to_jsonb(v_row));
END;
$$;

-- Vid sändning läses underlaget om för just det meddelande som begäran är bunden till.
CREATE FUNCTION public.gridex_energy_sharing_z13s_message_source_v1(p_company_id uuid, p_message_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
BEGIN
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.outbox_message_id = p_message_id;
  IF NOT FOUND OR v_row.status NOT IN ('ready', 'sent') THEN
    RETURN jsonb_build_object('status', 'held', 'missing', jsonb_build_array('energy_sharing_request_changed'));
  END IF;
  RETURN gridex_ediel_services.sharing_request_current_v1(v_row) || jsonb_build_object('request', to_jsonb(v_row));
END;
$$;

-- En person drar tillbaka en begäran som inte har lämnats till utkorgen. En bakåtdaterad start avgörs för sig (Sak.S07).
CREATE FUNCTION public.gridex_energy_sharing_z13s_withdraw_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_request_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_row public.ediel_energy_sharing_s_requests%ROWTYPE;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  IF p_reason IS NULL OR p_reason !~ '^[^[:cntrl:]]{1,200}$' OR p_reason <> btrim(p_reason) THEN RAISE EXCEPTION 'ediel_smode_invalid_command' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_row FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.environment = p_environment AND r.id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_request_not_found' USING ERRCODE = 'P0002'; END IF;
  IF v_row.status = 'withdrawn' THEN RETURN jsonb_build_object('result', 'existing', 'request', to_jsonb(v_row)); END IF;
  IF v_row.outbox_message_id IS NOT NULL OR NOT (v_row.status = 'ready' OR v_row.status = 'held' AND v_row.hold_reason IS DISTINCT FROM 'retroactive_sak_s07') THEN
    RAISE EXCEPTION 'ediel_smode_request_not_withdrawable' USING ERRCODE = '55000';
  END IF;
  UPDATE public.ediel_energy_sharing_s_requests r SET status = 'withdrawn', hold_reason = NULL, hold_until = NULL,
      repeat_decision = 'withdraw', repeat_decision_ref = p_reason, repeat_decided_by = p_actor_user_id, repeat_decided_at = v_now
    WHERE r.company_id = p_company_id AND r.id = v_row.id RETURNING * INTO v_row;
  INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, profile, outcome, reason, actor_user_id, decided_at)
  VALUES (p_company_id, p_environment, v_row.id, 'Z13S', 'recorded', 'repeat_person:withdraw', p_actor_user_id, v_now);
  RETURN jsonb_build_object('result', 'withdraw', 'request', to_jsonb(v_row));
END;
$$;

-- Eget avslut av ett godkänt tillstånd. Orsaken väljs av en person. Dagen är alltid sändningsdagen (NY.43), så ett
-- avslut som blev liggande får en ny dag så länge det inte har lämnats till utkorgen.
CREATE FUNCTION public.gridex_energy_sharing_z18s_draft_v1(p_company_id uuid, p_actor_user_id uuid, p_environment text, p_relation_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamptz := public.gridex_ediel_smode_now_v1();
  v_today text := to_char(public.gridex_ediel_smode_now_v1() AT TIME ZONE 'Europe/Stockholm', 'YYYYMMDD') || '0000';
  v_rel public.ediel_energy_sharing_s_relations%ROWTYPE;
  v_req public.ediel_energy_sharing_s_requests%ROWTYPE;
  v_reason text := p_reason;
  v_reference text;
BEGIN
  PERFORM public.gridex_ediel_smode_require_v1(p_company_id, p_actor_user_id, p_environment);
  SELECT * INTO v_rel FROM public.ediel_energy_sharing_s_relations x WHERE x.company_id = p_company_id AND x.environment = p_environment AND x.id = p_relation_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_smode_relation_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO STRICT v_req FROM public.ediel_energy_sharing_s_requests r WHERE r.company_id = p_company_id AND r.id = v_rel.request_id;
  IF EXISTS (SELECT FROM public.customer_protected_identities p WHERE p.company_id = p_company_id AND p.customer_id = v_req.customer_id AND p.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'energy_sharing_protected_customer' USING ERRCODE = '55000';
  END IF;
  IF v_rel.end_source IS NULL THEN
    IF v_reason IS NULL OR v_reason NOT IN ('B77', 'B78', 'B79', 'B80') THEN RAISE EXCEPTION 'ediel_smode_end_reason_invalid' USING ERRCODE = '22023'; END IF;
    v_reference := 'ZE' || upper(left(encode(sha256(convert_to(p_company_id::text || '|' || p_environment || '|' || v_rel.id::text || '|' || (
      SELECT count(*) FROM public.ediel_energy_sharing_s_events ev WHERE ev.company_id = p_company_id AND ev.relation_id = v_rel.id AND ev.profile = 'Z18S' AND ev.outcome = 'monitoring')::text, 'UTF8')), 'hex'), 32));
  ELSE
    IF v_rel.end_source <> 'Z18S' OR v_reason IS NOT NULL AND v_reason <> v_rel.end_reason THEN RAISE EXCEPTION 'ediel_smode_relation_already_ending' USING ERRCODE = '55000'; END IF;
    v_reason := v_rel.end_reason; v_reference := v_rel.end_reference;
    IF v_rel.end_outbox_message_id IS NULL AND v_rel.end_time < v_today THEN
      UPDATE public.ediel_energy_sharing_s_relations x SET end_time = v_today, end_at = public.gridex_ediel_smode_minute_v1(v_today)
        WHERE x.company_id = p_company_id AND x.id = v_rel.id RETURNING * INTO v_rel;
      INSERT INTO public.ediel_energy_sharing_s_events (company_id, environment, request_id, relation_id, profile, outcome, reason, actor_user_id, decided_at)
      VALUES (p_company_id, p_environment, v_req.id, v_rel.id, 'Z18S', 'recorded', 'end_day_moved_to_send_day', p_actor_user_id, v_now);
    END IF;
  END IF;
  RETURN jsonb_build_object('relation', to_jsonb(v_rel), 'request', to_jsonb(v_req),
    'customer', (SELECT to_jsonb(c) FROM public.customers c WHERE c.company_id = p_company_id AND c.id = v_req.customer_id),
    'fields', jsonb_build_object('207', v_req.principal, '208', v_req.counterpart, '209', v_rel.metering_point_id, '223', 'S19', '226', v_reference,
      '260', v_rel.grid_area, '324', v_reason, '325', v_rel.permission_ref, '327', coalesce(v_rel.end_time, v_today)));
END;
$$;

DO $grants$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gridex_energy_sharing_z13s_draft_v1(uuid,uuid,text,uuid)', 'gridex_energy_sharing_z13s_handoff_v1(uuid,uuid,text,uuid)',
    'gridex_energy_sharing_z13s_message_source_v1(uuid,uuid)', 'gridex_energy_sharing_z13s_withdraw_v1(uuid,uuid,text,uuid,text)',
    'gridex_energy_sharing_z18s_draft_v1(uuid,uuid,text,uuid,text)'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon, authenticated, service_role';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO service_role';
  END LOOP;
END
$grants$;
COMMIT;
