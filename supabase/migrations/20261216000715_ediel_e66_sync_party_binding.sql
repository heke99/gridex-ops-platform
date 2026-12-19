-- T 24.A rev 7 §§4.2.1, 5.2.4 and U 25.A-5 F207/F208/F311/F509.
-- Guard the existing request writer, including its partial and retry paths.
-- This does not grant metering, billing, transmission or market authority.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE FUNCTION gridex_utilts_binding.e66_reply_reference_v1(raw text, env text, proof jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $reply$
DECLARE
  tokens jsonb := gridex_utilts_binding.wire_tokens_v1(raw);
  wire jsonb := gridex_ack_authority.wire_v1(raw);
  first_ide integer;
  bgm integer;
  parties jsonb;
  refs text[];
BEGIN
  IF wire->>'code' IS DISTINCT FROM 'E66' OR wire->>'family' IS DISTINCT FROM 'UTILTS'
    OR wire->>'environment' IS DISTINCT FROM env
    OR tokens#>>'{0,tag}' IS DISTINCT FROM 'UNB' OR tokens#>>'{1,tag}' IS DISTINCT FROM 'UNH'
    OR tokens#>>'{-2,tag}' IS DISTINCT FROM 'UNT' OR tokens#>>'{-1,tag}' IS DISTINCT FROM 'UNZ'
    OR jsonb_array_length(tokens#>'{0,elements}')>12
    OR coalesce(tokens#>'{0,elements,11}','[""]'::jsonb) IS DISTINCT FROM
       (CASE env WHEN 'test' THEN '["1"]'::jsonb WHEN 'production' THEN '[""]'::jsonb END)
    OR tokens#>'{0,elements,7}' IS DISTINCT FROM jsonb_build_array(proof->>'applicationReference')
  THEN RETURN NULL; END IF;
  SELECT min((t->>'index')::integer) FILTER (WHERE t->>'tag'='IDE'),
         min((t->>'index')::integer) FILTER (WHERE t->>'tag'='BGM'),
         jsonb_agg(t->'elements' ORDER BY (t->>'index')::integer) FILTER (WHERE t->>'tag'='NAD')
    INTO first_ide,bgm,parties FROM jsonb_array_elements(tokens) t;
  IF first_ide IS NULL OR bgm IS NULL OR bgm<2 OR bgm>=first_ide
    OR parties IS DISTINCT FROM jsonb_build_array(
       jsonb_build_array(ARRAY['NAD'],ARRAY['MS'],ARRAY[proof->>'legalReceiver','SVK','260']),
       jsonb_build_array(ARRAY['NAD'],ARRAY['MR'],ARRAY[proof->>'legalSender','SVK','260']),
       jsonb_build_array(ARRAY['NAD'],ARRAY[proof->>'role']))
    OR EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='NAD'
      AND (t->>'index')::integer NOT BETWEEN bgm+1 AND first_ide-1)
  THEN RETURN NULL; END IF;
  -- Like the original matcher, only consider header references, never
  -- transaction references or transport addresses as legal identities.
  SELECT array_agg(DISTINCT t#>>'{elements,1,1}') INTO refs
    FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='RFF'
      AND t#>>'{elements,1,0}'='ACW' AND (t->>'index')::integer BETWEEN bgm+1 AND first_ide-1;
  IF cardinality(refs) IS DISTINCT FROM 1 OR coalesce(length(btrim(refs[1])),0)=0 OR length(refs[1])>70
  THEN RETURN NULL; END IF;
  RETURN refs[1];
END
$reply$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e66_reply_reference_v1(text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_utilts_binding.e66_sync_sources_match_v1(
  q public.grid_owner_data_requests,env text,actor uuid,source_id uuid,outbound_id uuid,value_ids uuid[])
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $sources$
DECLARE
  proof jsonb;
  original public.ediel_messages%ROWTYPE;
  reply public.ediel_messages%ROWTYPE;
  context jsonb;
  ref text;
  sent_refs text[];
  source_seen boolean := false;
  transactions jsonb;
BEGIN
  proof:=public.gridex_read_sent_e73_period_v1(q.company_id,q.id,env,actor)->'replyBinding';
  IF proof IS NULL OR proof->>'role' IS NULL OR proof->>'role' NOT IN ('DDQ','DGI') THEN RETURN false; END IF;
  SELECT * INTO original FROM public.ediel_messages m
    WHERE (m.id,m.company_id,m.environment,m.grid_owner_data_request_id)
      =((proof->>'sourceId')::uuid,q.company_id,env,q.id) FOR SHARE NOWAIT;
  IF NOT FOUND OR original.immutable_payload_hash IS DISTINCT FROM proof->>'sourceHash'
     OR (outbound_id IS NOT NULL AND original.outbound_request_id IS DISTINCT FROM outbound_id)
  THEN RETURN false; END IF;

  -- All contributing replies must reference this exact locked original.
  -- Indexed request fields only suggest possible candidates.
  SELECT array_agg(CASE WHEN t->>'tag' IN ('BGM','IDE') THEN t#>>'{elements,2,0}'
                        ELSE t#>>'{elements,1,1}' END)
    INTO sent_refs FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(original.raw_payload)) t
    WHERE t->>'tag' IN ('BGM','IDE') OR (t->>'tag'='RFF' AND t#>>'{elements,1,0}'='TN');

  -- A receipt may reference an earlier primary value. Do not lose that
  -- primary when filtering contributors by tenant, environment or request.
  IF EXISTS (
    SELECT FROM public.metering_values v
    WHERE v.company_id=q.company_id AND v.id=ANY(value_ids) AND (
      v.customer_id IS DISTINCT FROM q.customer_id OR NOT EXISTS (
        SELECT FROM public.ediel_messages m
        WHERE (m.company_id,m.environment,m.grid_owner_data_request_id,m.id)=
          (q.company_id,env,q.id,v.source_ediel_message_id)
          AND m.direction='inbound' AND m.message_standard='edifact'
          AND m.message_family='UTILTS' AND m.message_code='E66'
      )
    )
  ) THEN RETURN false; END IF;

  -- Include the submitted envelope, earlier envelopes supplying chronology
  -- and primary plus retained sources supplying protected coverage. Never
  -- infer sources from the capped list returned to the user.
  FOR reply IN
    WITH request_values AS MATERIALIZED (
      SELECT v.id,v.source_ediel_message_id,v.is_current FROM public.metering_values v
        WHERE (v.company_id,v.source_request_id,v.metering_point_id)=(q.company_id,q.id,q.metering_point_id)
          AND v.customer_id IS NOT DISTINCT FROM q.customer_id
    ), contributors AS (
      SELECT source_id AS id
      UNION SELECT v.source_ediel_message_id FROM request_values v WHERE v.is_current
      UNION SELECT l.source_ediel_message_id FROM request_values v
        JOIN public.metering_value_sources l ON (l.company_id,l.metering_value_id)=(q.company_id,v.id)
        WHERE l.source_type='ediel_utilts'
    )
    SELECT s.* FROM public.ediel_messages s JOIN contributors c ON c.id=s.id
     WHERE (s.company_id,s.environment,s.grid_owner_data_request_id)=(q.company_id,env,q.id)
       AND s.direction='inbound' AND s.message_standard='edifact' AND s.message_family='UTILTS' AND s.message_code='E66'
     ORDER BY s.id FOR UPDATE OF s NOWAIT
  LOOP
    IF reply.id=source_id THEN source_seen:=true; END IF;
    IF reply.customer_id IS DISTINCT FROM q.customer_id OR reply.site_id IS DISTINCT FROM q.site_id
      OR reply.metering_point_id IS DISTINCT FROM q.metering_point_id
      OR reply.application_reference IS DISTINCT FROM proof->>'applicationReference'
      OR reply.raw_payload IS NULL OR reply.immutable_payload_hash IS DISTINCT FROM
        encode(sha256(convert_to(reply.raw_payload,'UTF8')),'hex')
    THEN RETURN false; END IF;
    ref:=gridex_utilts_binding.e66_reply_reference_v1(reply.raw_payload,env,proof);
    IF (ref=ANY(sent_refs)) IS NOT TRUE OR public.gridex_match_e66_to_sent_e73_reference_v1(q.company_id,env,actor,ref)
      IS DISTINCT FROM ARRAY[q.id] THEN RETURN false; END IF;

    BEGIN
      context:=gridex_ediel_ack_replay.require_current_source_role_v2(q.company_id,env,reply.id);
    EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
      IF SQLERRM NOT IN ('ediel_ack_current_captured_role_unavailable','ediel_technical_endpoint_unqualified',
        'ediel_inbound_legal_context_required','ediel_historical_identity_basis_unavailable') THEN RAISE; END IF;
      RETURN false;
    END;
    IF context->>'transportEdielId' IS DISTINCT FROM
        (gridex_utilts_binding.wire_tokens_v1(reply.raw_payload)#>>'{0,elements,3,0}')
      OR context->>'legalEdielId' IS DISTINCT FROM proof->>'legalSender'
      OR context->>'applicationReference' IS DISTINCT FROM proof->>'applicationReference'
      OR NOT coalesce(CASE proof->>'role'
        WHEN 'DDQ' THEN context->>'actorRole' IN ('electricity_supplier','supplier')
        WHEN 'DGI' THEN context->>'actorRole' IN ('energy_service_company','esco')
      END,false)
    THEN RETURN false; END IF;
    IF proof->>'role'='DGI' THEN
      -- Reuse the same own-IDE authorization, current agreement, grant and
      -- periodic-reason checks as storage. Never consume a caller projection.
      BEGIN
        SELECT jsonb_agg(jsonb_build_object(
            'transactionId',a.source_transaction_id,'disposition',a.disposition,
            'responseType',a.planned_response_type,'issueCodes',a.issue_codes,
            'seriesKind',h.series_kind,'externalMeteringPointId',h.external_metering_point_id,
            'productId',h.product_id,'periodStart',h.period_start,'periodEnd',h.period_end,
            'consumptionContract',gridex_utilts_binding.stored_contract_v1(
              q.company_id,reply.id,a.source_transaction_id)) ORDER BY a.source_transaction_id)
        INTO transactions
        FROM public.ediel_ack_transaction_results a
        LEFT JOIN public.meter_reading_series h ON (h.company_id,h.id,h.source_ediel_message_id)=
          (q.company_id,a.persisted_series_id,reply.id)
        WHERE (a.company_id,a.environment,a.source_message_id)=(q.company_id,env,reply.id)
          AND a.disposition='accepted' AND a.persistence_status='persisted';
        IF transactions IS NULL THEN RETURN false; END IF;
        PERFORM gridex_utilts_binding.require_current_esco_storage_v1(q.company_id,env,reply.id,transactions);
      EXCEPTION WHEN insufficient_privilege THEN
        RETURN false;
      END;
    END IF;
  END LOOP;
  RETURN source_seen AND gridex_utilts_binding.e73_request_candidate_ids_v1(q.company_id,q.id,env)
    IS NOT DISTINCT FROM ARRAY[original.id];
END
$sources$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e66_sync_sources_match_v1(public.grid_owner_data_requests,text,uuid,uuid,uuid,uuid[])
 FROM PUBLIC,anon,authenticated,service_role;

-- Preserve ownership, grants, the storage graph lock order, historical
-- exclusions and all receipt checks. Reject an unknown predecessor.
DO $install$
DECLARE
  matcher regprocedure := 'public.gridex_match_e66_to_sent_e73_reference_v1(uuid,text,uuid,text)'::regprocedure;
  writer regprocedure := 'public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)'::regprocedure;
  retry regprocedure := 'gridex_e66_request_retry.attempt(gridex_e66_request_retry.commands,boolean)'::regprocedure;
  anchor text := $old$  PERFORM set_config('lock_timeout',previous_lock_timeout,true);$old$;
  on_error text := $old$      IF SQLERRM NOT IN ('e66_current_request_underlay_scope_invalid','e66_current_request_receipt_set_changed') THEN RAISE; END IF;$old$;
  body text;
BEGIN
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=writer)
      IS DISTINCT FROM '365fa374371147929338c69797ffc702592455c539c796003a12ae5f7c82a020'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=retry)
      IS DISTINCT FROM 'e35040a719c71cd1fb04c88e1340f1528daeed6d83bffefee480d23f288661fd'
    OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=matcher)
      IS DISTINCT FROM '37d9e12e5b058726fd0be26fb67e5a125818ec2b5db90bed615918334309434d'
  THEN RAISE EXCEPTION 'e66_sync_binding_predecessor_changed' USING ERRCODE='55000'; END IF;
  body:=pg_get_functiondef(writer);
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'e66_sync_binding_anchor'; END IF;
  EXECUTE replace(body,anchor,$new$  IF gridex_utilts_binding.e66_sync_sources_match_v1(
      owner_request,source.environment,p_actor_id,source.id,outbound.id,p_meter_value_ids) IS NOT TRUE THEN
    RAISE EXCEPTION 'e66_current_request_reply_binding_invalid' USING ERRCODE='23514';
  END IF;
$new$||anchor);

  -- At the three-row cap the matcher has not inspected the wire. All
  -- callers require cardinality one. Preserve multiplicity here even when
  -- every hint belongs to one request, so saturation cannot mean success.
  body:=pg_get_functiondef(matcher);
  anchor:='array_agg(DISTINCT request_id) FROM hints';
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'e66_matcher_binding_anchor'; END IF;
  EXECUTE replace(body,anchor,'array_agg(request_id) FROM hints');

  -- A resumed command can outlive its original reply. Keep the existing
  -- terminal hold path and do not enqueue a successful handoff for it.
  body:=pg_get_functiondef(retry);
  IF cardinality(string_to_array(body,on_error))<>2 THEN RAISE EXCEPTION 'e66_retry_binding_anchor'; END IF;
  body:=replace(body,on_error,$new$      IF SQLERRM NOT IN ('e66_current_request_underlay_scope_invalid','e66_current_request_receipt_set_changed',
        'e66_current_request_reply_binding_invalid') THEN RAISE; END IF;$new$);
  anchor:=$old$        ELSE 'receipt_set_changed' END);$old$;
  IF cardinality(string_to_array(body,anchor))<>2 THEN RAISE EXCEPTION 'e66_retry_reason_anchor'; END IF;
  EXECUTE replace(body,anchor,$new$        WHEN 'e66_current_request_reply_binding_invalid' THEN 'reply_binding_invalid'
$new$||anchor);
END
$install$;
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
