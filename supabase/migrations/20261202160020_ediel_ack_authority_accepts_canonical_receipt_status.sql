-- EDIEL E21 / native nondeterminism: the canonical inbound updater records a positive CONTRL/APERAK receipt as contrl_status/aperak_status
-- 'accepted', the ACK authority records 'received'. Depending on which writer ran first in an engine run, the authority did not see the
-- other receipt as answered and the original ended 'sent' instead of 'acknowledged'. Both spellings are an answered, positive receipt.
-- Only the two final_ack comparisons change; everything else in the function is byte-identical to 20261123212500.
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
CREATE OR REPLACE FUNCTION gridex_ack_authority.apply_before_committed_replay_v1(p_company_id uuid, p_environment text, p_ack_message_id uuid, p_source_message_id uuid, p_actor_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE ack public.ediel_messages%rowtype;source public.ediel_messages%rowtype;captured gridex_received_sources.sources%rowtype;
 canonical gridex_received_sources.validation_assessments%rowtype;prior gridex_ack_authority.source_correlations%rowtype;
 a jsonb;s jsonb;family text;outcome text;scope text;refs jsonb;results jsonb;result jsonb;expected jsonb;ids uuid[];all_positive boolean;all_answered boolean;whole_negative boolean;source_accepted boolean;
 contrl text;aperak text;utilts_err text;final_ack boolean;failure text;existing_status text;
BEGIN
 IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test','production') OR p_ack_message_id IS NULL
  OR p_source_message_id IS NULL OR p_actor_user_id IS NULL OR p_ack_message_id=p_source_message_id THEN RAISE EXCEPTION 'ack_execution_scope_required' USING ERRCODE='22023'; END IF;
 -- Prevent concurrent insertion/send/seal from changing the global candidate
 -- universe during qualification. This is intentionally conservative; a future
 -- equivalent namespace index may reduce locking without relaxing uniqueness.
 LOCK TABLE public.ediel_messages IN SHARE ROW EXCLUSIVE MODE;
 PERFORM u.id FROM public.user_profiles u WHERE u.id=p_actor_user_id AND u.user_status='active' FOR SHARE;
 IF NOT FOUND OR NOT coalesce(public.gridex_actor_has_company_permission(p_actor_user_id,p_company_id,'communication.write'),false) THEN RAISE EXCEPTION 'ack_execution_actor_unqualified' USING ERRCODE='42501'; END IF;
 PERFORM cm.id FROM public.company_memberships cm WHERE cm.company_id=p_company_id AND cm.user_id=p_actor_user_id
  AND cm.status='active' AND cm.is_active AND cm.accepted_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ack_execution_actor_unqualified' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM public.ediel_messages WHERE id=p_source_message_id AND company_id=p_company_id AND environment=p_environment AND direction='outbound' FOR UPDATE;
 SELECT * INTO ack FROM public.ediel_messages WHERE id=p_ack_message_id AND company_id=p_company_id AND environment=p_environment AND direction='inbound' FOR UPDATE;
 IF ack.id IS NULL OR source.id IS NULL OR source.message_sent_at IS NULL OR source.immutable_rendered_at IS NULL
  OR source.requires_contrl IS NULL OR source.requires_aperak IS NULL OR source.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex') THEN RAISE EXCEPTION 'ack_sealed_sent_original_required' USING ERRCODE='23514'; END IF;
 SELECT * INTO captured FROM gridex_received_sources.sources WHERE source_message_id=ack.id AND company_id=p_company_id AND environment=p_environment FOR SHARE;
 IF captured.source_message_id IS NULL OR captured.raw_payload IS DISTINCT FROM ack.raw_payload OR captured.payload_hash IS DISTINCT FROM ack.immutable_payload_hash
  OR captured.payload_hash IS DISTINCT FROM encode(sha256(convert_to(ack.raw_payload,'UTF8')),'hex') OR captured.received_context IS NULL
  OR captured.source_received_at IS NULL OR source.message_sent_at>captured.source_received_at THEN RAISE EXCEPTION 'ack_authentic_received_source_required' USING ERRCODE='23514'; END IF;
 SELECT * INTO prior FROM gridex_ack_authority.source_correlations WHERE ack_message_id=ack.id;
 SELECT * INTO canonical FROM gridex_received_sources.validation_assessments v WHERE v.source_message_id=ack.id AND v.company_id=p_company_id AND v.environment=p_environment
  AND v.source_payload_hash=captured.payload_hash AND v.facts_text::jsonb->>'syntaxDecision'='accepted'
  AND v.facts_text::jsonb->>'applicationDecision'='accepted' AND v.facts_text::jsonb->>'functionalDecision'='accepted'
  AND ((prior.ack_message_id IS NOT NULL AND v.id=prior.canonical_assessment_id) OR (prior.ack_message_id IS NULL AND NOT EXISTS(SELECT FROM gridex_received_sources.validation_assessments child WHERE child.previous_assessment_id=v.id))) FOR SHARE;
 IF canonical.id IS NULL THEN RAISE EXCEPTION 'ack_current_canonical_acceptance_required' USING ERRCODE='23514'; END IF;
 a:=gridex_ack_authority.wire_v1(ack.raw_payload);s:=gridex_ack_authority.wire_v1(source.raw_payload);
 IF a IS NULL OR s IS NULL OR a->>'environment' IS DISTINCT FROM p_environment OR s->>'environment' IS DISTINCT FROM p_environment
  OR NOT coalesce(gridex_ack_authority.source_match_v1(a,s),false) THEN RAISE EXCEPTION 'ack_physical_original_scope_mismatch' USING ERRCODE='23514'; END IF;
 SELECT array_agg(m.id ORDER BY m.id) INTO ids FROM public.ediel_messages m WHERE m.direction='outbound' AND m.message_sent_at IS NOT NULL AND m.immutable_rendered_at IS NOT NULL
  AND m.message_sent_at <= captured.source_received_at
  AND m.immutable_payload_hash=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex') AND gridex_ack_authority.source_match_v1(a,gridex_ack_authority.wire_v1(m.raw_payload));
 IF cardinality(ids) IS DISTINCT FROM 1 OR ids[1] IS DISTINCT FROM source.id THEN RAISE EXCEPTION 'ack_physical_original_ambiguous' USING ERRCODE='23514'; END IF;
 IF a->>'family'='CONTRL' THEN
  family:='CONTRL';scope:='interchange';refs:=jsonb_build_array(a->>'uciRef');outcome:=CASE a->>'uciAction' WHEN '1' THEN 'positive' WHEN '4' THEN 'negative' END;
 ELSIF a->>'family'='UTILTS' AND a->>'code'='ERR' AND a->'errStatus'='true'::jsonb THEN
  family:='UTILTS_ERR';scope:='transaction';refs:=a#>'{refs,TN}';outcome:='negative';
 ELSIF a->>'family'='APERAK' AND a#>>'{type,2}'='04A' AND a#>>'{type,4}'='E5SE5A' THEN
  family:='APERAK';refs:=coalesce(a#>'{refs,ACW}','[]');scope:=CASE WHEN jsonb_array_length(refs)>0 THEN 'transaction' ELSE 'message' END;
  outcome:=CASE a->>'code' WHEN '312' THEN 'positive' WHEN '313' THEN 'negative' END;
  IF outcome='positive' AND scope<>'transaction' THEN RAISE EXCEPTION 'ack_positive_own_transaction_required'; END IF;
 ELSIF a->>'family'='APERAK' AND a#>>'{type,2}'='96A' AND a#>>'{type,4}'='E2SE6A' THEN
  family:='APERAK';refs:=coalesce(a#>'{refs,LI}','[]');scope:=CASE WHEN a->>'function'='34' THEN 'object' ELSE 'message' END;
  IF a->>'function'='27' AND NOT coalesce(a->'erc','[]') ? '100' THEN outcome:='negative';
  ELSIF a->>'function'='34' AND jsonb_array_length(coalesce(a->'erc','[]'))>0 THEN outcome:=CASE WHEN EXISTS(SELECT FROM jsonb_array_elements_text(a->'erc') x WHERE x<>'100') THEN 'negative' ELSE 'positive' END; END IF;
  IF outcome='negative' AND a->>'function'='34' AND scope<>'object' THEN RAISE EXCEPTION 'ack_processed_negative_scope_unavailable'; END IF;
 ELSE RAISE EXCEPTION 'ack_canonical_family_unavailable'; END IF;
 IF family IS DISTINCT FROM ack.message_family OR outcome IS NULL OR (scope IN ('transaction','object') AND jsonb_array_length(coalesce(refs,'[]'))=0 AND NOT(family='APERAK' AND a#>>'{type,2}'='96A' AND a->>'function'='34')) THEN RAISE EXCEPTION 'ack_canonical_outcome_unavailable'; END IF;
 IF scope='object' THEN
  results:=gridex_ack_authority.prodat_physical_outcomes_v1(ack.raw_payload,source.raw_payload,source.id);
  IF EXISTS(SELECT FROM jsonb_array_elements_text(refs) ref WHERE NOT EXISTS(SELECT FROM jsonb_array_elements(results) x WHERE x->>'reference'=ref)) THEN RAISE EXCEPTION 'ack_object_outcome_scope_unavailable'; END IF;
 ELSE SELECT coalesce(jsonb_agg(jsonb_build_object('reference',ref,'outcome',outcome)),'[]') INTO results
  FROM jsonb_array_elements_text(CASE WHEN scope='message' THEN jsonb_build_array(s->>'document') ELSE refs END) ref; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(results) x JOIN jsonb_array_elements(results) y ON x->>'reference'=y->>'reference' AND x->>'outcome'<>y->>'outcome') THEN RAISE EXCEPTION 'ack_scope_outcome_conflict'; END IF;
 SELECT * INTO prior FROM gridex_ack_authority.source_correlations WHERE ack_message_id=ack.id;
 IF prior.ack_message_id IS NOT NULL THEN
  IF ROW(prior.source_message_id,prior.company_id,prior.environment,prior.ack_payload_hash,prior.source_payload_hash,prior.ack_family,prior.ack_outcome,prior.ack_scope,prior.scope_outcomes)
   IS DISTINCT FROM ROW(source.id,p_company_id,p_environment,captured.payload_hash,source.immutable_payload_hash,family,outcome,scope,results) THEN RAISE EXCEPTION 'ack_immutable_correlation_conflict'; END IF;
 ELSE
  PERFORM gridex_ediel_inbound_context.require_ack_v1(ack,source);
  IF EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes old JOIN jsonb_array_elements(results) x ON
     (old.ack_scope='message' OR scope='message' OR old.source_reference=x->>'reference') AND old.outcome<>x->>'outcome'
     WHERE old.source_message_id=source.id AND old.ack_family=family) THEN RAISE EXCEPTION 'ack_immutable_scope_outcome_conflict'; END IF;
  existing_status:=CASE family WHEN 'CONTRL' THEN source.contrl_status WHEN 'APERAK' THEN source.aperak_status ELSE source.utilts_err_status END;
  IF existing_status IN ('received','failed') AND NOT EXISTS(SELECT FROM gridex_ack_authority.source_correlations old WHERE old.source_message_id=source.id AND old.ack_family=family) THEN RAISE EXCEPTION 'ack_legacy_outcome_requires_original_evidence'; END IF;
  INSERT INTO gridex_ack_authority.source_correlations(ack_message_id,source_message_id,company_id,environment,ack_payload_hash,source_payload_hash,canonical_assessment_id,ack_family,ack_outcome,ack_scope,acknowledged_references,scope_outcomes,actor_user_id)
   VALUES(ack.id,source.id,p_company_id,p_environment,captured.payload_hash,source.immutable_payload_hash,canonical.id,family,outcome,scope,coalesce(refs,'[]'),results,p_actor_user_id);
  FOR result IN SELECT DISTINCT x FROM jsonb_array_elements(results) x LOOP
   INSERT INTO gridex_ack_authority.scope_outcomes(source_message_id,ack_family,ack_scope,source_reference,ack_message_id,outcome)
    VALUES(source.id,family,scope,result->>'reference',ack.id,result->>'outcome') ON CONFLICT DO NOTHING;
   IF NOT EXISTS(SELECT FROM public.ediel_ack_chains c WHERE c.company_id=p_company_id AND c.source_message_id=source.id AND c.ack_family=family AND c.ack_scope=scope AND c.transaction_reference IS NOT DISTINCT FROM CASE WHEN scope IN ('transaction','object') THEN result->>'reference' ELSE NULL END AND c.outcome=result->>'outcome') THEN
    INSERT INTO public.ediel_ack_chains(company_id,source_message_id,ack_message_id,ack_family,ack_scope,transaction_reference,outcome)
     VALUES(p_company_id,source.id,ack.id,family,scope,CASE WHEN scope IN ('transaction','object') THEN result->>'reference' ELSE NULL END,result->>'outcome');
   END IF;
  END LOOP;
 END IF;
 expected:=CASE WHEN s->>'family'='UTILTS' THEN coalesce(s->'ide','[]') ELSE gridex_ack_authority.prodat_expected_physical_scope_keys_v1(source.raw_payload,source.id) END;
 whole_negative:=EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=source.id AND x.ack_family=family AND x.ack_scope IN ('message','interchange') AND x.outcome='negative');
 all_positive:=EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=source.id AND x.ack_family=family AND x.ack_scope IN ('message','interchange') AND x.outcome='positive')
  OR (jsonb_array_length(expected)>0 AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(expected) ref WHERE NOT EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=source.id AND x.ack_family=family AND x.source_reference=ref AND x.outcome='positive')));
 all_answered:=whole_negative OR EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=source.id AND x.ack_family=family AND x.ack_scope IN ('message','interchange'))
  OR (jsonb_array_length(expected)>0 AND NOT EXISTS(SELECT FROM jsonb_array_elements_text(expected) ref WHERE NOT EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=source.id AND x.ack_family=family AND x.source_reference=ref)));
 contrl:=source.contrl_status;aperak:=source.aperak_status;utilts_err:=source.utilts_err_status;
 IF family='CONTRL' THEN contrl:=CASE WHEN whole_negative THEN 'failed' WHEN all_answered THEN 'received' ELSE contrl END;
 ELSIF family='APERAK' THEN aperak:=CASE WHEN whole_negative THEN 'failed' WHEN all_answered THEN 'received' ELSE aperak END;
 ELSE utilts_err:=CASE WHEN whole_negative THEN 'failed' ELSE 'received' END; END IF;
 final_ack:=all_answered AND (NOT source.requires_contrl OR coalesce(contrl IN ('received','accepted','sent','not_required'),false)) AND (NOT source.requires_aperak OR coalesce(aperak IN ('received','accepted','sent','not_required'),false))
  AND coalesce(utilts_err<>'pending',true);
 source_accepted:=final_ack AND (family<>'APERAK' OR all_positive) AND NOT EXISTS(SELECT FROM gridex_ack_authority.scope_outcomes x WHERE x.source_message_id=source.id AND x.outcome='negative');
 failure:=CASE WHEN whole_negative THEN family||' negative whole-source acknowledgement' ELSE source.failure_reason END;
 UPDATE public.ediel_messages SET contrl_status=contrl,aperak_status=aperak,utilts_err_status=utilts_err,
  status=CASE WHEN whole_negative THEN 'failed' WHEN source_accepted THEN 'acknowledged' ELSE status END,
  failure_reason=failure,failed_at=CASE WHEN whole_negative THEN coalesce(failed_at,now()) ELSE failed_at END,
  acknowledged_at=CASE WHEN source_accepted THEN coalesce(acknowledged_at,now()) ELSE acknowledged_at END,
  ack_due_at=CASE WHEN whole_negative OR final_ack THEN NULL ELSE ack_due_at END,updated_by=p_actor_user_id,updated_at=now()
  WHERE id=source.id AND company_id=p_company_id RETURNING * INTO source;
 UPDATE public.ediel_messages SET related_message_id=source.id,updated_by=p_actor_user_id,updated_at=now() WHERE id=ack.id AND company_id=p_company_id;
 RETURN jsonb_build_object('version',1,'sourceMessage',to_jsonb(source),'outcome',outcome,'scope',scope,'scopeOutcomes',results,'finalAckReached',final_ack,'wholeSourceRejected',whole_negative,'sourceAccepted',source_accepted,'failureReason',failure,'idempotent',prior.ack_message_id IS NOT NULL);
END $function$;
