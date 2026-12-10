-- Steg 9, G2-DGI-HOLD (AGT UTILTS UE1/UE2; matris v55 E14). Bara framåt.
--
-- gridex_ediel_services.periodic_reason_projection_v1 höll en mottagen periodisk
-- DGI-E66 internt (utan UTILTS-ERR och APERAK) också när energitjänsteföretaget
-- inte har något uppdrag för anläggningen. Funktionen är kopierad ordagrant ur
-- schemat på main; den enda ändringen är grenen där ingen uppdragsrad
-- kvalificerar transaktionen: ingen uppdragsrad alls för objektet ger
-- ediel_periodic_reason_object_not_assigned (E10), ett uppdrag som inte täcker
-- produkt, period eller giltighet ger ediel_periodic_reason_object_period_not_assigned
-- (E50). Läsaren gridex_read_periodic_dgi_e66_reason_v1 lägger felmeddelandet i
-- holdReason; lib/ediel/utilts/periodicReasonGuide.ts gör en enkeltransaktion till
-- UTILTS-ERR. Saknat avtalsunderlag förblir en lokal hållning. Ingen data ändras.

CREATE OR REPLACE FUNCTION gridex_ediel_services.periodic_reason_projection_v1(c uuid, env text, sourceid uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $_$
DECLARE ctx jsonb;source public.ediel_messages%rowtype;tokens jsonb;own jsonb;proof jsonb;agreement jsonb;a public.ediel_service_assignments%rowtype;
 sender text;receiver text;app text;point text;product text;period text;offset_value text;received text;reason text;own_start int;own_end int;header_end int;idx int:=0;
 v_start timestamptz;v_end timestamptz;dso_ids text[];upstream jsonb;current_upstream jsonb;scopes jsonb;agreements jsonb;result jsonb:='[]';scope jsonb;
BEGIN
 PERFORM gridex_ediel_services.lock_periodic_reason_graph_v1();
 ctx:=gridex_ediel_ack_replay.require_current_source_role_v2(c,env,sourceid);
 SELECT * INTO STRICT source FROM public.ediel_messages WHERE company_id=c AND id=sourceid AND environment=env FOR SHARE;
 tokens:=gridex_utilts_binding.wire_tokens_v1(source.raw_payload);
 IF tokens IS NULL OR ctx->>'family' IS DISTINCT FROM 'UTILTS' OR ctx->>'code' IS DISTINCT FROM 'E66'
 OR source.direction IS DISTINCT FROM 'inbound' OR source.message_standard IS DISTINCT FROM 'edifact' OR source.message_family IS DISTINCT FROM 'UTILTS' OR source.message_code IS DISTINCT FROM 'E66' THEN RAISE EXCEPTION 'ediel_periodic_reason_current_source_required';END IF;
 -- A qualified different receiver role is outside this ESCO contract gate.
 -- Missing/stale role is rejected by the actual current-role owner above.
 IF (ctx->>'actorRole' IN('energy_service_company','esco')) IS NOT TRUE THEN
  RETURN jsonb_build_object('version',1,'companyId',c,'environment',env,'sourceMessageId',sourceid,'sourcePayloadHash',encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex'),'status','not_applicable','expectedReasons','[]'::jsonb,'holdReason',NULL);
 END IF;
 SELECT x#>>'{elements,7,0}' INTO STRICT app FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNB';
 SELECT x#>>'{elements,2,0}' INTO STRICT sender FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='MS';
 SELECT x#>>'{elements,2,0}' INTO STRICT receiver FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='MR';
 IF (app~'^23-DGI-E66-(S|T)$') IS NOT TRUE OR app IS DISTINCT FROM ctx->>'applicationReference' OR app IS DISTINCT FROM source.application_reference
 OR receiver IS DISTINCT FROM ctx->>'legalEdielId' OR sender!~'^[0-9]{5}$' OR receiver!~'^[0-9]{5}$'
 OR (SELECT count(*) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='NAD' AND x#>>'{elements,1,0}'='DGI')<>1 THEN RAISE EXCEPTION 'ediel_periodic_reason_legal_parties_required';END IF;
 SELECT x#>>'{elements,1,1}' INTO STRICT offset_value FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND x#>>'{elements,1,0}'='735' AND x#>>'{elements,1,2}'='406';
 FOR own IN SELECT value FROM jsonb_array_elements(tokens) WITH ORDINALITY x(value,n) WHERE value->>'tag'='IDE' ORDER BY n LOOP
  own_start:=(own->>'index')::int;
  SELECT min((x->>'index')::int) INTO own_end FROM jsonb_array_elements(tokens)x WHERE (x->>'index')::int>own_start AND x->>'tag' IN('IDE','UNT');
  SELECT coalesce(min((x->>'index')::int),own_end) INTO header_end FROM jsonb_array_elements(tokens)x WHERE (x->>'index')::int>own_start AND (x->>'index')::int<own_end AND x->>'tag'='SEQ';
  SELECT x#>>'{elements,3,0}' INTO STRICT product FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='LIN' AND (x->>'index')::int>own_start AND (x->>'index')::int<header_end AND x#>>'{elements,3,3}'='9';
  SELECT x#>>'{elements,1,1}' INTO STRICT period FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='DTM' AND (x->>'index')::int>own_start AND (x->>'index')::int<header_end AND x#>>'{elements,1,0}'='324' AND x#>>'{elements,1,2}'='719';
  SELECT x#>>'{elements,3,0}' INTO STRICT received FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='STS' AND (x->>'index')::int>own_start AND (x->>'index')::int<header_end AND x#>>'{elements,1,0}'='7';
  point:=gridex_utilts_binding.supported_point_v1(tokens,own#>>'{elements,2,0}');
  v_start:=gridex_utilts_binding.esco_local_time_v1(substr(period,1,12),offset_value);v_end:=gridex_utilts_binding.esco_local_time_v1(substr(period,13,12),offset_value);
  IF point IS NULL OR period!~'^[0-9]{24}$' OR v_start IS NULL OR v_end IS NULL OR v_end<=v_start THEN RAISE EXCEPTION 'ediel_periodic_reason_physical_scope_required';END IF;
  -- National communication evidence is separate from positive data approval.
  -- No current grant/Z14 is demanded to qualify this own negative condition.
  -- The real accepted-storage owner still checks its full grant set separately.
  scopes:='[]';agreements:='[]';reason:=NULL;upstream:=NULL;
  FOR a IN SELECT x.* FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.environment=env
   AND x.provider_actor_id::text=ctx->>'legalActorId' AND x.actor_profile_id::text=ctx#>>'{facts,profile,id}'
   AND x.status='active' AND x.valid_from<=now() AND (x.valid_to IS NULL OR now()<x.valid_to)
   AND point=ANY(x.object_ids) AND product=ANY(x.product_ids) AND v_start>=x.data_start AND (x.data_end IS NULL OR v_end<=x.data_end) ORDER BY x.id LOOP
   SELECT array_agg(DISTINCT i.identifier_value ORDER BY i.identifier_value) INTO dso_ids FROM public.platform_actor_identifiers i
    WHERE i.actor_id=a.dso_actor_id AND lower(i.identifier_type) IN('edielid','ediel_id') AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date);
   IF cardinality(dso_ids) IS DISTINCT FROM 1 OR dso_ids[1] IS DISTINCT FROM sender THEN CONTINUE;END IF;
   agreement:=gridex_ediel_services.current_periodic_reason_agreement_v1(a,app,sender,receiver);
   IF agreement IS NULL THEN RAISE EXCEPTION 'ediel_periodic_reason_current_contract_source_fact_required' USING ERRCODE='42501';END IF;
   current_upstream:=jsonb_build_array(a.customer_id,a.dso_actor_id,a.provider_actor_id,a.actor_profile_id);
   IF upstream IS NOT NULL AND upstream IS DISTINCT FROM current_upstream THEN RAISE EXCEPTION 'ediel_periodic_reason_upstream_relation_ambiguous';END IF;
   upstream:=current_upstream;
   IF reason IS NOT NULL AND reason IS DISTINCT FROM agreement#>>'{0,reasonCode}' THEN RAISE EXCEPTION 'ediel_periodic_reason_mission_agreement_conflict';END IF;
   reason:=agreement#>>'{0,reasonCode}';agreements:=agreements||agreement;scopes:=scopes||jsonb_build_array(to_jsonb(a));
  END LOOP;
  IF reason IS NULL THEN
   -- G2-DGI-HOLD: tell an object without any assignment (E10) and an object whose
   -- assignment does not cover the product, period or validity (E50) apart from
   -- a missing agreement fact, which stays a local hold.
   IF NOT EXISTS(SELECT FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.environment=env
    AND x.provider_actor_id::text=ctx->>'legalActorId' AND x.actor_profile_id::text=ctx#>>'{facts,profile,id}' AND point=ANY(x.object_ids)) THEN
    RAISE EXCEPTION 'ediel_periodic_reason_object_not_assigned' USING ERRCODE='42501';
   END IF;
   IF NOT EXISTS(SELECT FROM public.ediel_service_assignments x WHERE x.company_id=c AND x.environment=env
    AND x.provider_actor_id::text=ctx->>'legalActorId' AND x.actor_profile_id::text=ctx#>>'{facts,profile,id}'
    AND x.status='active' AND x.valid_from<=now() AND (x.valid_to IS NULL OR now()<x.valid_to)
    AND point=ANY(x.object_ids) AND product=ANY(x.product_ids) AND v_start>=x.data_start AND (x.data_end IS NULL OR v_end<=x.data_end)) THEN
    RAISE EXCEPTION 'ediel_periodic_reason_object_period_not_assigned' USING ERRCODE='42501';
   END IF;
   RAISE EXCEPTION 'ediel_periodic_reason_current_contract_source_fact_required' USING ERRCODE='42501';
  END IF;
  scope:=jsonb_build_object('applicationReference',app,'senderEdielId',sender,'receiverEdielId',receiver,'transactionId',own#>>'{elements,2,0}','point',point,'product',product,'periodStart',v_start,'periodEnd',v_end,'assignmentScopes',scopes,'agreementReceipts',agreements);
  result:=result||jsonb_build_array(jsonb_build_object('transactionIndex',idx,'transactionId',own#>>'{elements,2,0}','reasonCode',reason,'receivedReasonCode',received,'scopeHash',encode(sha256(convert_to(scope::text,'UTF8')),'hex'),'agreementReviewIds',(SELECT coalesce(jsonb_agg(x->'reviewId'),'[]') FROM jsonb_array_elements(agreements)x)));
  idx:=idx+1;
 END LOOP;
 IF idx=0 OR (SELECT count(DISTINCT x->>'reasonCode') FROM jsonb_array_elements(result)x)<>1 THEN RAISE EXCEPTION 'ediel_periodic_reason_one_message_reason_required';END IF;
 RETURN jsonb_build_object('version',1,'companyId',c,'environment',env,'sourceMessageId',sourceid,'sourcePayloadHash',encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex'),'status','qualified','expectedReasons',result,'holdReason',NULL);
END $_$;

REVOKE ALL ON FUNCTION gridex_ediel_services.periodic_reason_projection_v1(uuid, text, uuid) FROM PUBLIC;
