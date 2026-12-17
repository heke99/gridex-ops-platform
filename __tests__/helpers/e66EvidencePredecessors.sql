-- Synthetic PGlite tests only. Verbatim pre-migration definitions from
-- supabase/schema.sql at 6fdd1e5fb884ff9cc24d84323288892b3e90d481.
-- Pin the inputs whose function hashes our migrations verify.
CREATE FUNCTION public.gridex_match_e66_to_sent_e73_reference_v1(p_company_id uuid, p_environment text, p_actor_user_id uuid, p_reference text) RETURNS uuid[]
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE candidates uuid[];
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role'
    OR public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'metering.write') IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'e66_e73_reference_forbidden' USING ERRCODE='42501'; END IF;
  IF (p_environment IN ('test','production')) IS NOT TRUE OR nullif(btrim(p_reference),'') IS NULL OR length(p_reference)>70
  THEN RAISE EXCEPTION 'e66_e73_reference_invalid_scope' USING ERRCODE='22023'; END IF;

  WITH hints AS MATERIALIZED (
    SELECT request.id AS request_id,m.id AS source_id,m.raw_payload
    FROM public.grid_owner_data_requests request
    JOIN public.ediel_messages m ON (m.company_id,m.grid_owner_data_request_id,m.metering_point_id)
      =(request.company_id,request.id,request.metering_point_id)
    LEFT JOIN public.outbound_requests o ON (o.company_id,o.id,o.source_id)=(m.company_id,m.outbound_request_id,request.id)
      AND o.source_type='grid_owner_data_request'
    WHERE request.company_id=p_company_id AND m.environment=p_environment
      AND request.request_scope IN ('meter_values','billing_underlay')
      AND m.direction='outbound' AND m.message_standard='edifact' AND m.message_family='UTILTS' AND m.message_code='E73'
      AND m.status IN ('sent','acknowledged') AND m.message_sent_at IS NOT NULL
      AND p_reference IN (request.external_reference,m.external_reference,m.transaction_reference,o.external_reference)
    LIMIT 3
  )
  SELECT CASE WHEN (SELECT count(*) FROM hints)=3 THEN
    (SELECT array_agg(DISTINCT request_id) FROM hints)
    ELSE coalesce(array_agg(DISTINCT candidate.request_id),'{}'::uuid[]) END INTO candidates
  FROM hints candidate
  WHERE candidate.source_id=ANY(gridex_utilts_binding.e73_request_candidate_ids_v1(p_company_id,candidate.request_id,p_environment))
    AND EXISTS(
      SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(candidate.raw_payload)) t
      WHERE (t->>'tag' IN ('BGM','IDE') AND t#>>'{elements,2,0}'=p_reference)
        OR (t->>'tag'='RFF' AND t#>>'{elements,1,0}'='TN' AND t#>>'{elements,1,1}'=p_reference)
    );
  RETURN candidates;
END
$$;
CREATE FUNCTION public.gridex_sync_current_e66_request_v1(p_company_id uuid, p_request_id uuid, p_actor_id uuid, p_source_message_id uuid, p_meter_value_ids uuid[], p_response_patch jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  source public.ediel_messages%ROWTYPE;
  owner_request public.grid_owner_data_requests%ROWTYPE;
  outbound public.outbound_requests%ROWTYPE;
  billing_id uuid;
  outbound_context jsonb := jsonb_build_object('outboundRequestId',NULL);
  presented uuid;
  bound_rows integer;
  current_rows integer;
  qualified_current_rows integer;
  history jsonb;
  sent_range tstzrange;
  covered tstzmultirange;
  remaining tstzmultirange;
  protected_coverage jsonb;
  complete boolean := false;
  partner_first timestamptz;
  partner_latest timestamptz;
  latest_source uuid;
  previous_lock_timeout text;
  next_request_status text;
  request_received_at timestamptz;
  next_partner_response_at timestamptz;
  latest_response jsonb;
  request_reference text;
BEGIN
  IF current_setting('role', true) IS DISTINCT FROM 'service_role' OR p_company_id IS NULL OR p_request_id IS NULL
    OR p_actor_id IS NULL OR p_source_message_id IS NULL THEN
    RAISE EXCEPTION 'e66_current_request_service_scope_required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_response_patch) IS DISTINCT FROM 'object'
    OR p_response_patch->>'edielMessageId' IS DISTINCT FROM p_source_message_id::text
    OR NOT coalesce(cardinality(p_meter_value_ids) > 0, false)
    OR EXISTS (SELECT FROM unnest(p_meter_value_ids) AS input(id) WHERE id IS NULL)
    OR cardinality(p_meter_value_ids) <> (SELECT count(DISTINCT id) FROM unnest(p_meter_value_ids) AS input(id)) THEN
    RAISE EXCEPTION 'e66_current_request_input_invalid' USING ERRCODE = '22023';
  END IF;
  presented := (p_response_patch->>'ingestedMeterValueId')::uuid;
  IF NOT coalesce(presented = ANY(p_meter_value_ids), false)
    OR jsonb_typeof(p_response_patch->'ingestedMeterValueIds') IS DISTINCT FROM 'array'
    OR p_response_patch->'ingestedMeterValueIds' IS DISTINCT FROM to_jsonb(p_meter_value_ids) THEN
    RAISE EXCEPTION 'e66_current_request_observation_payload_mismatch' USING ERRCODE = '22023';
  END IF;

  -- The original writer takes the storage graph before source and attribution.
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  SELECT * INTO source FROM public.ediel_messages e
  WHERE e.company_id = p_company_id AND e.id = p_source_message_id
    AND e.direction = 'inbound' AND e.message_family = 'UTILTS' AND e.message_code = 'E66'
    AND e.grid_owner_data_request_id = p_request_id
  FOR SHARE NOWAIT;
  IF NOT FOUND OR public.gridex_actor_has_company_permission(p_actor_id,p_company_id,'communication.send') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'e66_current_request_bound_actor_required' USING ERRCODE = '42501';
  END IF;
  PERFORM gridex_utilts_binding.require_execution_actor_v1(p_company_id,p_actor_id);
  IF gridex_e66_intake.request_upgrade_state_v1(p_source_message_id) NOT IN ('outside','matched_basis','unmatched')
  THEN RAISE EXCEPTION 'e66_existing_work_held_for_qualified_reply' USING ERRCODE='55000'; END IF;
  -- Keep the ordinary outbound-before-request order when both exist.
  SELECT * INTO outbound FROM public.outbound_requests o
  WHERE o.company_id = p_company_id AND o.source_type = 'grid_owner_data_request'
    AND o.source_id = p_request_id AND o.request_type IN ('meter_values','billing_underlay')
    AND o.customer_id = source.customer_id AND o.site_id IS NOT DISTINCT FROM source.site_id
    AND o.metering_point_id IS NOT DISTINCT FROM source.metering_point_id
    AND o.status IN ('queued','prepared','sent','acknowledged')
    AND (o.payload->>'environment' = source.environment
      OR (o.payload->>'environment' IS NULL AND o.id = source.outbound_request_id))
  ORDER BY (o.id = source.outbound_request_id) DESC NULLS LAST,
    (o.request_type = 'meter_values') DESC, o.created_at DESC, o.id DESC
  LIMIT 1 FOR UPDATE NOWAIT;
  SELECT * INTO owner_request FROM public.grid_owner_data_requests r
  WHERE r.id = p_request_id AND r.company_id = p_company_id
    AND r.customer_id = source.customer_id
    AND r.site_id IS NOT DISTINCT FROM source.site_id
    AND r.metering_point_id IS NOT DISTINCT FROM source.metering_point_id
  FOR UPDATE NOWAIT;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'e66_current_request_source_ownership_required' USING ERRCODE = '42501';
  END IF;
  IF owner_request.status = 'cancelled' THEN RETURN jsonb_build_object('status','cancelled'); END IF;

  PERFORM m.id FROM public.metering_values m
    WHERE m.company_id = p_company_id AND m.id = ANY(p_meter_value_ids)
    ORDER BY m.id FOR SHARE NOWAIT;

  PERFORM n.id FROM public.normalized_metering_values n
    JOIN gridex_utilts_binding.metering_application_receipts r ON r.normalized_id = n.id
    WHERE n.company_id = p_company_id AND r.company_id = n.company_id
      AND r.source_message_id = source.id AND r.value_id = ANY(p_meter_value_ids)
    ORDER BY n.id FOR SHARE OF n NOWAIT;

  SELECT count(DISTINCT m.id) FILTER (WHERE m.id = ANY(p_meter_value_ids)),
    count(DISTINCT m.id) FILTER (WHERE m.id = ANY(p_meter_value_ids)
      AND m.is_current AND m.revision_status = 'current'
      AND n.revision_status = 'current' AND h.is_current),
    count(DISTINCT m.id) FILTER (WHERE m.is_current AND m.revision_status = 'current'
      AND n.revision_status = 'current' AND h.is_current)
  INTO bound_rows,current_rows,qualified_current_rows
  FROM public.metering_values m
  JOIN gridex_utilts_binding.metering_application_receipts r ON r.value_id = m.id
   AND r.company_id = m.company_id AND r.source_message_id = source.id AND r.environment = source.environment
  JOIN public.metering_value_sources x ON x.id = r.source_link_id AND x.company_id = r.company_id
   AND x.metering_value_id = m.id AND x.source_ediel_message_id = source.id
   AND x.normalized_metering_value_id = r.normalized_id AND x.source_transaction_reference = r.transaction_id
  JOIN public.normalized_metering_values n ON n.company_id = m.company_id AND n.id = r.normalized_id
   AND n.source_metering_value_id = m.id
  JOIN public.ediel_ack_transaction_results a ON a.company_id = m.company_id
   AND a.source_message_id = source.id AND a.source_transaction_id = r.transaction_id AND a.environment = source.environment
  JOIN public.meter_reading_series h ON h.id = a.persisted_series_id AND h.company_id = m.company_id
  JOIN gridex_utilts_binding.contracts c ON c.series_id = h.id AND c.company_id = m.company_id
    AND c.source_message_id = source.id AND c.transaction_id = r.transaction_id AND c.environment = source.environment
    AND decode(c.contract_hash,'hex') = r.contract_hash
  WHERE m.company_id = p_company_id
    AND m.source_request_id = p_request_id AND m.metering_point_id = owner_request.metering_point_id
    AND a.disposition = 'accepted' AND a.persistence_status = 'persisted';
  IF bound_rows <> cardinality(p_meter_value_ids) THEN
    RAISE EXCEPTION 'e66_current_request_exact_receipt_required' USING ERRCODE = '23514';
  END IF;
  IF current_rows <> bound_rows THEN RETURN jsonb_build_object('status','replaced'); END IF;
  IF qualified_current_rows <> current_rows THEN
    RAISE EXCEPTION 'e66_current_request_receipt_set_changed' USING ERRCODE = '23514';
  END IF;

  -- Under the storage-graph lock, the persisted canonical contract is the
  -- producer's expected ordinal set; application receipts are its completion.
  IF EXISTS (
    SELECT
    FROM public.ediel_ack_transaction_results a
    JOIN public.meter_reading_series h ON h.id=a.persisted_series_id AND h.company_id=a.company_id
      AND h.source_ediel_message_id=source.id AND h.is_current
    JOIN gridex_utilts_binding.contracts c ON c.series_id=h.id AND c.company_id=a.company_id
      AND c.environment=a.environment AND c.source_message_id=a.source_message_id
      AND c.transaction_id=a.source_transaction_id
    CROSS JOIN LATERAL jsonb_array_elements(c.contract->'observations') WITH ORDINALITY AS expected(obs,slot)
    WHERE a.company_id=p_company_id AND a.source_message_id=source.id AND a.environment=source.environment
      AND a.disposition='accepted' AND a.persistence_status='persisted'
      AND a.planned_response_type='positive_aperak'
      AND (a.final_response_type IS NULL OR a.final_response_type='positive_aperak')
      AND c.contract#>>'{metering,capability}'='write'
      AND c.contract#>>'{metering,sourceRequestId}'=p_request_id::text
      AND c.contract#>>'{metering,customerId}'=owner_request.customer_id::text
      AND (c.contract#>>'{metering,siteId}') IS NOT DISTINCT FROM owner_request.site_id::text
      AND c.contract#>>'{metering,meteringPointId}'=owner_request.metering_point_id::text
      AND NOT EXISTS (
        SELECT FROM gridex_utilts_binding.metering_application_receipts r
        WHERE r.company_id=c.company_id AND r.environment=c.environment AND r.source_message_id=c.source_message_id
          AND r.transaction_id=c.transaction_id AND r.observation_ordinal=expected.slot-1
          AND r.contract_hash=decode(c.contract_hash,'hex') AND r.value_id=ANY(p_meter_value_ids)
      )
  ) THEN
    RAISE EXCEPTION 'e66_current_request_complete_receipt_set_required' USING ERRCODE = '23514';
  END IF;

  billing_id := (p_response_patch->>'billingUnderlayId')::uuid;
  IF billing_id IS NOT NULL THEN
    PERFORM 1 FROM public.billing_underlays b
    WHERE b.id = billing_id AND b.company_id = p_company_id AND b.source_request_id = p_request_id
      AND b.customer_id = owner_request.customer_id AND b.metering_point_id = owner_request.metering_point_id
      AND b.source_system = 'ediel_utilts' AND b.payload->>'edielMessageId' = source.id::text
    FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'e66_current_request_underlay_scope_invalid' USING ERRCODE = '23514'; END IF;
  END IF;

  PERFORM gridex_utilts_binding.require_execution_actor_v1(p_company_id,p_actor_id);
  IF public.gridex_actor_has_company_permission(p_actor_id,p_company_id,'communication.send') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'e66_current_request_bound_actor_required' USING ERRCODE = '42501';
  END IF;
  previous_lock_timeout := current_setting('lock_timeout');
  PERFORM set_config('lock_timeout','250ms',true);
  BEGIN
    history := public.gridex_read_e66_request_response_history_v1(p_company_id,p_request_id,source.environment,500);
  EXCEPTION WHEN SQLSTATE '54000' THEN
    IF SQLERRM IS DISTINCT FROM 'e66_request_history_capacity' THEN RAISE; END IF;
    -- The response-list cap must not prevent complete metering coverage.
    sent_range := gridex_utilts_binding.e73_sent_request_range_v1(p_company_id,p_request_id,source.environment);
    IF sent_range IS NOT NULL THEN
      covered := gridex_utilts_binding.e66_protected_request_coverage_v1(
        p_company_id,p_request_id,source.environment,sent_range);
      remaining := tstzmultirange(sent_range)-covered;
      protected_coverage := jsonb_build_object(
        'requestedFrom',lower(sent_range),'requestedUntil',upper(sent_range),
        'coveredSeconds',(SELECT coalesce(sum(extract(epoch FROM upper(period)-lower(period))),0) FROM unnest(covered) period),
        'remainingSeconds',(SELECT coalesce(sum(extract(epoch FROM upper(period)-lower(period))),0) FROM unnest(remaining) period),
        'remainingGapCount',(SELECT count(*) FROM unnest(remaining))
      );
    END IF;
  END;
  PERFORM set_config('lock_timeout',previous_lock_timeout,true);
  IF jsonb_typeof(history->'coverage')='object' THEN
    protected_coverage := history->'coverage';
  END IF;
  complete := coalesce((protected_coverage->>'remainingSeconds')::numeric=0,false);
  partner_first := (history->>'firstObservedAt')::timestamptz;
  partner_latest := (history->>'latestObservedAt')::timestamptz;
  IF history IS NULL THEN
    partner_first := (owner_request.response_payload->>'firstVerifiedResponseAt')::timestamptz;
    partner_latest := (owner_request.response_payload->>'lastVerifiedResponseAt')::timestamptz;
  ELSE
    SELECT (reply.value->>'sourceMessageId')::uuid INTO latest_source
    FROM jsonb_array_elements(history->'responses') AS reply(value)
    WHERE reply.value->>'observedAt' IS NOT NULL AND reply.value->>'historicalOnly' IS DISTINCT FROM 'true'
    ORDER BY (reply.value->>'observedAt')::timestamptz DESC, reply.value->>'sourceMessageId' DESC
    LIMIT 1;
  END IF;
  request_reference := coalesce(owner_request.external_reference,outbound.external_reference);

  IF outbound.id IS NOT NULL THEN
    IF outbound.status <> 'acknowledged' THEN
      UPDATE public.outbound_requests SET
        status = 'acknowledged', failure_reason = NULL,
        response_payload = coalesce(outbound.response_payload,'{}'::jsonb) || jsonb_build_object(
          'edielMessageId',source.id,'acknowledgedVia','inbound_utilts',
          'normalizedMeteringPayload',p_response_patch->'normalizedMeteringPayload'),
        acknowledged_at = coalesce(outbound.acknowledged_at,partner_first), updated_by = p_actor_id
      WHERE id = outbound.id RETURNING * INTO outbound;
      INSERT INTO public.outbound_dispatch_events
        (company_id,outbound_request_id,event_type,event_status,message,payload,created_by)
      VALUES (p_company_id,outbound.id,'acknowledged','acknowledged','Outbound request uppdaterad till acknowledged.',
        jsonb_build_object('externalReference',outbound.external_reference),p_actor_id);
    END IF;
    outbound_context := jsonb_build_object(
      'outboundRequestId',outbound.id,'outboundStatus',outbound.status,'outboundChannelType',outbound.channel_type,
      'communicationRouteId',outbound.communication_route_id,'acknowledgedVia','inbound_utilts','failureReason',NULL);
  END IF;

  latest_response := coalesce(owner_request.response_payload,'{}'::jsonb);
  -- Processing order must not replace the chronologically newer source.
  IF latest_source = source.id OR NOT latest_response ? 'edielMessageId' THEN
    latest_response := latest_response || p_response_patch;
  END IF;
  next_request_status := CASE WHEN complete THEN 'received' ELSE owner_request.status END;
  request_received_at := CASE WHEN complete THEN coalesce(partner_first,owner_request.received_at)
                              ELSE owner_request.received_at END;
  next_partner_response_at := coalesce(partner_latest,owner_request.last_partner_response_at);
  latest_response := latest_response || outbound_context || jsonb_build_object(
    'externalReference',request_reference,'firstVerifiedResponseAt',partner_first,'lastVerifiedResponseAt',partner_latest,
    'verifiedCoverage',protected_coverage,'e66CoverageState',
      CASE WHEN complete THEN 'complete' WHEN protected_coverage IS NULL THEN 'unverified' ELSE 'partial' END);
  IF complete AND owner_request.status IS DISTINCT FROM 'received' THEN
    latest_response := latest_response || jsonb_build_object('completedBySourceId',source.id);
  END IF;
  IF owner_request.status IS DISTINCT FROM next_request_status
    OR owner_request.response_payload IS DISTINCT FROM latest_response
    OR owner_request.external_reference IS DISTINCT FROM request_reference
    OR owner_request.received_at IS DISTINCT FROM request_received_at
    OR owner_request.last_partner_response_at IS DISTINCT FROM next_partner_response_at THEN
    UPDATE public.grid_owner_data_requests SET
      status = next_request_status, external_reference = request_reference,
      response_payload = latest_response, received_at = request_received_at,
      last_partner_response_at = next_partner_response_at,
      failure_reason = CASE WHEN complete THEN NULL ELSE owner_request.failure_reason END,
      updated_by = p_actor_id
    WHERE id = owner_request.id AND company_id = owner_request.company_id;
  END IF;
  RETURN jsonb_build_object('status',CASE WHEN complete THEN 'received' ELSE 'partial' END,
    'outboundRequestId',outbound.id,'e66SourceScopeVersion',1);
END
$$;
CREATE FUNCTION gridex_e66_request_retry.attempt(cmd gridex_e66_request_retry.commands, resumed boolean) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE result jsonb; body jsonb; scope_held boolean := false;
BEGIN
  -- Match the direct writer's storage-graph-before-source order. Lock both
  -- inputs before recomputing the body; do not wait behind a writer that
  -- already owns either row. Keep these row locks until CAS commit.
  BEGIN
    PERFORM gridex_utilts_binding.lock_storage_graph_v1();
    PERFORM s.id FROM public.ediel_messages s
      WHERE s.id=cmd.source_id AND s.company_id=cmd.company_id AND s.environment=cmd.environment
      FOR SHARE NOWAIT;
    PERFORM p.id
      FROM gridex_ediel_inbound_receptions.receptions r
      JOIN public.inbound_ediel_parse_results p ON p.id=r.parse_result_id
      WHERE r.id=cmd.reception_id AND r.company_id=cmd.company_id AND r.source_message_id=cmd.source_id
      FOR SHARE OF p NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    UPDATE gridex_e66_request_retry.commands
    SET attempts=attempts+1,last_attempt_at=clock_timestamp()
    WHERE source_id=cmd.source_id;
    RETURN jsonb_build_object('status','deferred','sourceId',cmd.source_id);
  END;

  SELECT cmd.response_patch || jsonb_build_object('parsedPayload',s.parsed_payload) INTO body
  FROM public.ediel_messages s WHERE s.id = cmd.source_id AND s.company_id = cmd.company_id;
  IF cmd.reception_id IS DISTINCT FROM gridex_e66_request_retry.bound_reception(
    cmd.company_id,cmd.environment,cmd.mailbox_id,cmd.source_id,cmd.request_id
  ) OR cmd.response_digest IS DISTINCT FROM sha256(convert_to(body::text,'UTF8')) THEN
    IF NOT resumed THEN
      RAISE EXCEPTION 'e66_request_retry_reception_required' USING ERRCODE = '23514';
    END IF;
    result := jsonb_build_object('status','held','reason','reception_changed');
  ELSE
    BEGIN
      result := public.gridex_sync_current_e66_request_v1(
        cmd.company_id,cmd.request_id,cmd.actor_id,cmd.source_id,cmd.meter_ids,body
      );
    EXCEPTION WHEN lock_not_available THEN
      UPDATE gridex_e66_request_retry.commands
      SET attempts = attempts + 1, last_attempt_at = clock_timestamp()
      WHERE source_id = cmd.source_id;
      RETURN jsonb_build_object('status','deferred','sourceId',cmd.source_id);
    WHEN check_violation THEN
      -- A deferred command can outlive the bound underlay's retained scope.
      -- Retain the small disposition, rather than starving later due work.
      IF NOT resumed THEN RAISE; END IF;
      IF SQLERRM IN ('e66_current_request_exact_receipt_required','e66_current_request_complete_receipt_set_required') THEN
        UPDATE gridex_e66_request_retry.commands
        SET attempts=attempts+1,last_attempt_at=clock_timestamp()
        WHERE source_id=cmd.source_id;
        RETURN jsonb_build_object('status','deferred','sourceId',cmd.source_id);
      END IF;
      IF SQLERRM NOT IN ('e66_current_request_underlay_scope_invalid','e66_current_request_receipt_set_changed') THEN RAISE; END IF;
      scope_held := true;
      result := jsonb_build_object('status','held','reason',CASE SQLERRM
        WHEN 'e66_current_request_underlay_scope_invalid' THEN 'underlay_scope_changed'
        ELSE 'receipt_set_changed' END);
    END;
    IF NOT scope_held AND (result->>'status' IN ('received','partial','replaced','cancelled')) IS NOT TRUE THEN
      RAISE EXCEPTION 'e66_request_retry_unknown_outcome';
    END IF;
  END IF;

  UPDATE gridex_e66_request_retry.commands
  SET outcome = result, response_patch = NULL, attempts = attempts + 1,
      last_attempt_at = clock_timestamp()
  WHERE source_id = cmd.source_id;
  IF resumed AND result->>'status' IN ('received','partial') THEN
    INSERT INTO gridex_e66_request_retry.terminal_handoffs(source_id) VALUES(cmd.source_id);
  END IF;
  RETURN result || jsonb_build_object('sourceId',cmd.source_id);
END;
$$;
CREATE FUNCTION gridex_e66_intake.read_mixed_e73_evidence_v1(p_company uuid, p_environment text, p_source uuid, p_actor uuid, p_transaction text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $$
DECLARE
  source_payload text;
  source_sender text;
  source_receiver text;
  child_contract jsonb;
  child_effects jsonb;
  reference text;
  candidates uuid[];
  sent_sources uuid[];
  child_contract_hash text;
  contract_digest bytea;
  request public.grid_owner_data_requests;
  sent_range tstzrange;
  overlap tstzmultirange;
  validated_effects jsonb;
  inbound_hash text;
  inbound_assessment uuid;
  qualification_hash text;
  outbound public.ediel_messages;
  outbound_owner jsonb;
  outbound_acceptance jsonb;
  transaction_index integer;
BEGIN
  WITH child AS (
    SELECT assessment_id, actor_id, command_hash FROM gridex_e66_intake.mixed_qualification_receipts
    WHERE source_id=p_source AND actor_id=p_actor
  )
  SELECT m.raw_payload,m.sender_ediel_id,m.receiver_ediel_id,c.contract,n.ordered_effects,c.contract_hash,
         w.payload_sha256,child.assessment_id,child.command_hash,t.transaction_index
    INTO source_payload,source_sender,source_receiver,child_contract,child_effects,child_contract_hash,
         inbound_hash,inbound_assessment,qualification_hash,transaction_index
  FROM gridex_e66_intake.work w
  JOIN child ON true
  JOIN gridex_e66_intake.mixed_accepted_transactions t ON t.source_id=w.source_id
  JOIN gridex_e66_metering_stage.mixed_normalization_receipts n
    ON (n.source_id,n.transaction_id,n.contract_hash,n.actor_id)
      =(t.source_id,t.transaction_id,t.contract_hash,child.actor_id)
  JOIN gridex_utilts_binding.contracts c
    ON (c.source_message_id,c.company_id,c.environment,c.transaction_id,c.series_id,c.contract_hash)
      =(t.source_id,w.company_id,w.environment,t.transaction_id,t.series_id,t.contract_hash)
  JOIN public.ediel_messages m ON (m.id,m.company_id,m.environment)=(w.source_id,w.company_id,w.environment)
  JOIN gridex_utilts_binding.receipts b
    ON (b.source_message_id,b.company_id,b.environment,b.raw_hash)
      =(w.source_id,w.company_id,w.environment,w.payload_sha256)
    AND b.message_code='E66' AND b.membership->>t.transaction_index=t.transaction_id
  JOIN public.ediel_ack_transaction_results a
    ON (a.source_message_id,a.company_id,a.environment,a.source_transaction_id,a.persisted_series_id)
      =(w.source_id,w.company_id,w.environment,t.transaction_id,t.series_id)
    AND a.disposition='accepted' AND a.persistence_status='persisted'
    AND a.planned_response_type='positive_aperak'
    AND (a.final_response_type IS NULL OR a.final_response_type='positive_aperak')
  JOIN public.meter_reading_series series
    ON (series.company_id,series.id,series.source_ediel_message_id)
      =(w.company_id,t.series_id,w.source_id) AND series.is_current
  WHERE (w.source_id,w.company_id,w.environment,t.transaction_id)=(p_source,p_company,p_environment,p_transaction)
    AND w.phase='mixed_qualified' AND m.grid_owner_data_request_id IS NULL
    AND w.payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
    AND c.contract_hash=encode(sha256(convert_to(c.contract::text,'UTF8')),'hex')
    AND c.contract#>>'{metering,sourceRequestId}' IS NULL
    AND NOT EXISTS (SELECT FROM gridex_received_sources.validation_assessments a
                    WHERE a.previous_assessment_id=child.assessment_id)
  FOR SHARE OF m;
  IF NOT FOUND THEN RETURN NULL; END IF;

  WITH segments AS MATERIALIZED (
    SELECT segment,ordinal FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(source_payload))
      WITH ORDINALITY AS wire(segment,ordinal)
  )
  SELECT min(segment#>>'{elements,1,1}') INTO reference
  FROM segments WHERE segment->>'tag'='RFF' AND segment#>>'{elements,1,0}'='ACW'
    AND ordinal<(SELECT min(ordinal) FROM segments WHERE segment->>'tag'='IDE')
  HAVING count(*)=1 AND EXISTS (
    SELECT FROM segments h WHERE h.segment->>'tag'='UNB'
      AND (h.segment#>>'{elements,2,0}',h.segment#>>'{elements,3,0}')=(source_sender,source_receiver)
  );
  IF nullif(reference,'') IS NULL THEN RETURN NULL; END IF;

  candidates:=public.gridex_match_e66_to_sent_e73_reference_v1(p_company,p_environment,p_actor,reference);
  IF cardinality(candidates) IS DISTINCT FROM 1 THEN RETURN NULL; END IF;
  sent_sources:=gridex_utilts_binding.e73_request_candidate_ids_v1(p_company,candidates[1],p_environment);
  sent_range:=gridex_utilts_binding.e73_sent_request_range_v1(p_company,candidates[1],p_environment);
  IF sent_range IS NULL OR cardinality(sent_sources) IS DISTINCT FROM 1
    OR sent_sources IS DISTINCT FROM gridex_utilts_binding.e73_request_candidate_ids_v1(p_company,candidates[1],p_environment)
    OR candidates IS DISTINCT FROM public.gridex_match_e66_to_sent_e73_reference_v1(
      p_company,p_environment,p_actor,reference)
  THEN RETURN NULL; END IF;
  SELECT q.* INTO request FROM public.grid_owner_data_requests q
  WHERE (q.company_id,q.id)=(p_company,candidates[1]) AND q.status IN ('sent','received')
    AND q.metering_point_id::text=child_contract#>>'{metering,meteringPointId}'
    AND q.customer_id::text IS NOT DISTINCT FROM child_contract#>>'{metering,customerId}'
    AND q.site_id::text IS NOT DISTINCT FROM child_contract#>>'{metering,siteId}'
    AND q.grid_owner_id::text=child_contract#>>'{metering,gridOwnerId}'
  FOR SHARE OF q;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT m.* INTO outbound FROM public.ediel_messages m WHERE m.id=sent_sources[1]
    AND (m.sender_ediel_id,m.receiver_ediel_id)=(source_receiver,source_sender);
  IF NOT FOUND THEN RETURN NULL; END IF;
  outbound_owner:=gridex_ediel_outbound_owner.require_v1(p_company,outbound.id);
  outbound_acceptance:=gridex_ediel_transport.accepted_source_basis_v1(outbound);
  IF outbound_owner IS NULL OR outbound_acceptance IS NULL THEN RETURN NULL; END IF;

  IF child_contract->>'transactionId' IS DISTINCT FROM p_transaction
    OR child_contract->>'environment' IS DISTINCT FROM p_environment THEN RETURN NULL; END IF;
  contract_digest:=decode(child_contract_hash,'hex');

  WITH effects AS MATERIALIZED (
    SELECT e || jsonb_build_object('meteringHash',encode(r.value_hash,'hex'),
      'normalizedHash',encode(r.normalized_hash,'hex'),'sourceLinkId',r.source_link_id,
      'normalizedOriginSourceId',nv.source_message_id,'linkedSourceId',l.source_ediel_message_id) AS effect,
      tstzrange(v.period_start,v.period_end,'[)') AS period
  FROM jsonb_array_elements(child_effects) WITH ORDINALITY AS sealed(e, ordinality)
  JOIN gridex_utilts_binding.metering_application_receipts r
    ON (r.source_message_id,r.company_id,r.environment,r.transaction_id,r.observation_ordinal,r.value_id::text,r.normalized_id::text)
      =(p_source,p_company,p_environment,p_transaction,(e->>'ordinal')::integer,e->>'meteringId',e->>'normalizedId')
  JOIN public.metering_values v ON (v.company_id,v.id)=(r.company_id,r.value_id)
  JOIN public.metering_value_sources l
    ON (l.company_id,l.id,l.source_ediel_message_id,l.source_transaction_reference,l.metering_value_id,l.normalized_metering_value_id)
      =(r.company_id,r.source_link_id,p_source,p_transaction,r.value_id,r.normalized_id)
    AND l.source_type='ediel_utilts'
  JOIN public.normalized_metering_values nv
    ON (nv.company_id,nv.id,nv.source_metering_value_id)=(r.company_id,r.normalized_id,r.value_id)
  WHERE ordinality=(e->>'ordinal')::integer+1
    AND gridex_e66_intake.current_mixed_e73_application_v1(
      p_company,p_environment,p_source,p_transaction,r.observation_ordinal,r.value_id,contract_digest,
      child_contract->'observations'->r.observation_ordinal->>'sourceLineReference'
    )=r.normalized_id
    AND v.source_request_id IS NULL AND v.metering_point_id=request.metering_point_id
    AND v.customer_id IS NOT DISTINCT FROM request.customer_id
    AND v.source_system='ediel_utilts' AND v.reading_type='consumption' AND v.direction='consumption'
    AND isfinite(v.period_start) AND isfinite(v.period_end) AND v.period_start<v.period_end
  ORDER BY (e->>'ordinal')::integer
  FOR SHARE OF v, nv, l, r
  )
  SELECT range_agg(sent_range * period),jsonb_agg(effect ORDER BY (effect->>'ordinal')::integer)
    INTO overlap,validated_effects FROM effects
  HAVING count(*)=jsonb_array_length(child_effects);
  IF overlap IS NULL OR isempty(overlap) THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('status','correlated_unattributed','transactionId',p_transaction,
    'requestId',request.id,'requestScope',request.request_scope,'requestedFrom',lower(sent_range),'requestedUntil',upper(sent_range),
    'observedOverlap',overlap,'transactionIndex',transaction_index,
    'assessmentId',inbound_assessment,'sourceHash',inbound_hash,'qualificationHash',qualification_hash,
    'contractHash',child_contract_hash,'reference',reference,'sentSourceId',outbound.id,
    'sentHash',outbound.immutable_payload_hash,'sentRulePackId',outbound_owner->>'rulePackId',
    'sentMessageProfileId',outbound_owner->>'messageProfileId','sentGuideVersion',outbound_owner->>'version',
    'sentRuleSourceHash',outbound_owner->>'sourceHash','sentAttemptId',outbound_acceptance->>'attemptId',
    'sentAttemptLane',outbound_acceptance->>'lane','childEffects',validated_effects);
END
$$;
