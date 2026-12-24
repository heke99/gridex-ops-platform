-- Kvittenser sänds oavsett bolagets status (NY.53, NY.58, NY.68)
--
-- CONTRL, APERAK och UTILTS-ERR ska gå ut även när bolaget är pausat, avslutat eller under test.
-- Nya affärer stoppas precis som förut.
--
-- 1. canonical_tenant_operation_decision får operationen ediel.response.send. Den är tillåten för alla
--    kända statusar utom deleted_test_only och kräver varken live, bevis eller påslagen funktion.
-- 2. Undantaget gäller bara ett svar på ett inkommande original i samma bolag. Originalet måste ha den
--    skyddade raden från mottagningen som visar att Ediel-id:t då hörde till bolaget.
-- 3. Kontrollerna när svaret skapas, läses och sänds byter bara villkoret om bolagets status. Kraven på
--    person, medlemskap, behörighet, bolag och miljö är oförändrade.
-- 4. Har bolagets ombudsrelation avslutats går svaret ändå ut från ombudet, om relationen gällde när originalet togs
--    emot och ombudet fortfarande har samma Ediel-id. Affärer kräver som förut en relation som gäller i dag.
-- 5. Svar som redan har stoppats sänds inte i efterhand. De läggs som ärende till en handläggare.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE SCHEMA gridex_ediel_responses;
REVOKE ALL ON SCHEMA gridex_ediel_responses FROM PUBLIC,anon,authenticated,service_role;

-- Byter exakt text i en funktion som redan finns. Stämmer inte antalet träffar avbryts migreringen.
CREATE FUNCTION pg_temp.replace_in_function(p_function regprocedure, p_from text, p_to text, p_times integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_catalog.pg_get_functiondef(p_function);
BEGIN
 IF (length(definition)-length(replace(definition,p_from,'')))/length(p_from)<>p_times THEN
  RAISE EXCEPTION 'response_status_exemption_unexpected_function:%',p_function;
 END IF;
 EXECUTE replace(definition,p_from,p_to);
END $$;

-- 1. Operationen
SELECT pg_temp.replace_in_function('public.canonical_tenant_operation_decision(uuid,text)','  if not v_base_allowed then',$new$  -- NY.53, NY.58, NY.68: ett föreskrivet svar stoppas inte av bolagets status. Okänd status ger nej.
  if p_operation = 'ediel.response.send' then
    v_base_allowed := coalesce(v_company.status in (
      'onboarding','active','paused','suspended','archived','pending_deletion','closed'
    ), false);
  end if;

  if not v_base_allowed then$new$,1);

-- 2. Undantaget
-- Får bolaget svara på det här originalet? Utan original är svaret alltid nej.
CREATE FUNCTION gridex_ediel_responses.company_may_respond_v1(p_company_id uuid, p_original_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT p_company_id IS NOT NULL AND p_original_id IS NOT NULL
  AND EXISTS(SELECT FROM public.canonical_tenant_operation_decision(p_company_id,'ediel.response.send') d WHERE d.allowed)
  AND EXISTS(SELECT FROM public.ediel_messages m JOIN gridex_ediel_technical_ack.sources s ON s.source_message_id=m.id
   WHERE m.id=p_original_id AND m.direction='inbound' AND m.message_standard='edifact' AND (m.company_id=p_company_id OR m.company_id IS NULL)
    AND s.company_id=p_company_id AND s.environment=m.environment AND s.status='ready'
    AND s.payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex'))
$$;

-- Vilket original svarar det sparade meddelandet på? NULL när det inte är ett äkta svar.
-- Både den sparade typen och filen måste vara ett svar, och filen måste peka på originalet.
-- Utkorgens egna fält läses inte: de avgör aldrig vad ett meddelande är.
CREATE FUNCTION gridex_ediel_responses.response_original_v1(p_company_id uuid, p_environment text, p_message_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE m public.ediel_messages%rowtype; original public.ediel_messages%rowtype; family text; wire jsonb; original_envelope jsonb;
BEGIN
 SELECT * INTO m FROM public.ediel_messages x WHERE x.id=p_message_id AND x.company_id=p_company_id AND x.environment=p_environment
  AND x.direction='outbound' AND x.message_standard='edifact';
 IF NOT FOUND THEN RETURN NULL; END IF;
 family:=CASE WHEN m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') THEN m.message_family
  WHEN m.message_family='UTILTS' AND upper(btrim(m.message_code))='ERR' THEN 'UTILTS_ERR' END;
 IF family IS NULL THEN RETURN NULL; END IF;
 -- CONTRL: den skyddade kedjan jämför filen med originalet.
 IF family='CONTRL' THEN RETURN gridex_ediel_technical_ack.retained_source_v1(m,false); END IF;
 wire:=gridex_ack_authority.wire_v1(m.raw_payload);
 IF wire IS NULL OR (CASE family WHEN 'APERAK' THEN wire->>'family'='APERAK' ELSE wire->>'family'='UTILTS' AND wire->>'code'='ERR' END) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO original FROM public.ediel_messages x WHERE x.id=m.related_message_id AND x.company_id=p_company_id AND x.environment=p_environment AND x.direction='inbound';
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF gridex_ediel_header_negative_birth.source_matches_v1(wire,gridex_ack_authority.wire_v1(original.raw_payload),original) IS TRUE THEN RETURN original.id; END IF;
 -- Ett original med fel i huvudet kan inte jämföras fält för fält. Då har svaret ett eget skyddat underlag,
 -- som sändningen prövar i ett senare steg. Här räcker det att parterna är desamma i omvänd ordning.
 IF family='APERAK' AND m.execution_context_snapshot ? 'prodatCommonHeaderNegativeWitnessId' THEN
  original_envelope:=gridex_ediel_technical_ack.envelope(original.raw_payload);
  IF wire->'sender'=original_envelope->'receiver' AND wire->'receiver'=original_envelope->'sender' AND wire->>'environment'=original_envelope->>'environment' THEN RETURN original.id; END IF;
 END IF;
 RETURN NULL;
-- Ett svar som passar flera original är inte entydigt. Det får inget undantag.
EXCEPTION WHEN raise_exception THEN RETURN NULL;
END $$;

-- Får det sparade meddelandet lämna bolaget? Affärer följer den vanliga prövningen. Bara ett äkta svar får undantaget.
CREATE FUNCTION gridex_ediel_responses.message_send_open_v1(p_company_id uuid, p_environment text, p_message_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.canonical_tenant_operation_decision(p_company_id,CASE p_environment WHEN 'production' THEN 'ediel.production.send' ELSE 'ediel.test.process' END) d WHERE d.allowed) THEN RETURN true; END IF;
 RETURN gridex_ediel_responses.company_may_respond_v1(p_company_id,gridex_ediel_responses.response_original_v1(p_company_id,p_environment,p_message_id));
END $$;

-- 3. Personkontrollerna. Varje ny funktion är den gamla med originalet som sista argument.
-- De gamla namnen finns kvar och kräver fortfarande ett aktivt bolag.
CREATE FUNCTION gridex_ediel_technical_ack.require_response_actor_v1(c uuid, env text, actor uuid, phase text, original_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 PERFORM id FROM public.user_profiles WHERE id=actor FOR SHARE;
 PERFORM user_id FROM public.company_memberships WHERE company_id=c AND user_id=actor FOR SHARE;
 IF c IS NULL OR actor IS NULL OR env IS NULL OR phase IS NULL OR phase NOT IN('prepare','read','send')
  OR NOT(EXISTS(SELECT FROM public.companies WHERE id=c AND status='active' AND is_active) OR gridex_ediel_responses.company_may_respond_v1(c,original_id))
  OR NOT EXISTS(SELECT FROM public.user_profiles WHERE id=actor AND user_status='active')
  OR NOT EXISTS(SELECT FROM public.company_memberships WHERE company_id=c AND user_id=actor AND status='active' AND is_active AND accepted_at IS NOT NULL)
  OR (CASE phase
   WHEN 'prepare' THEN public.gridex_actor_has_company_permission(actor,c,'communication.write') IS TRUE
    OR env='test' AND public.gridex_actor_has_company_permission(actor,c,'ediel_testing.write') IS TRUE
   WHEN 'read' THEN public.gridex_actor_has_company_permission(actor,c,'communication.read') IS TRUE
   WHEN 'send' THEN public.gridex_actor_has_company_permission(actor,c,'communication.send') IS TRUE
    OR public.gridex_actor_has_company_permission(actor,c,'ediel.send') IS TRUE
   ELSE false END) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_technical_ack_current_actor_required' USING ERRCODE='42501';END IF;
END$$;
CREATE OR REPLACE FUNCTION gridex_ediel_technical_ack.require_actor_v1(c uuid, env text, actor uuid, phase text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 PERFORM gridex_ediel_technical_ack.require_response_actor_v1(c,env,actor,phase,NULL);
END$$;

CREATE FUNCTION gridex_ediel_ack_replay.require_response_service_actor_v1(c uuid, actor uuid, original_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 IF c IS NULL OR actor IS NULL OR NOT(EXISTS(SELECT FROM public.companies co WHERE co.id=c AND co.status='active') OR gridex_ediel_responses.company_may_respond_v1(c,original_id))
 OR NOT EXISTS(SELECT FROM public.user_profiles u WHERE u.id=actor AND u.user_status='active')
 OR NOT EXISTS(SELECT FROM public.company_memberships m WHERE m.company_id=c AND m.user_id=actor AND m.status='active' AND m.is_active AND m.accepted_at IS NOT NULL)
 OR public.gridex_actor_has_company_permission(actor,c,'communication.write') IS NOT TRUE THEN RAISE EXCEPTION 'ediel_ack_service_actor_not_authorized' USING ERRCODE='42501';END IF;
END $$;
CREATE OR REPLACE FUNCTION gridex_ediel_ack_replay.require_current_service_actor_v1(c uuid, actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 PERFORM gridex_ediel_ack_replay.require_response_service_actor_v1(c,actor,NULL);
END$$;

CREATE FUNCTION gridex_ediel_duplicate_responses.require_response_actor_v1(c uuid, actor uuid, phase text, original_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 IF c IS NULL OR actor IS NULL OR NOT(EXISTS(SELECT FROM public.companies WHERE id=c AND status='active' AND is_active) OR gridex_ediel_responses.company_may_respond_v1(c,original_id))
  OR NOT EXISTS(SELECT FROM public.user_profiles WHERE id=actor AND user_status='active') OR NOT EXISTS(SELECT FROM public.company_memberships WHERE company_id=c AND user_id=actor AND status='active' AND is_active AND accepted_at IS NOT NULL)
  OR (phase IN('prepare','send')) IS NOT TRUE
  OR (CASE phase WHEN 'prepare' THEN public.gridex_actor_has_company_permission(actor,c,'communication.write') IS TRUE
      WHEN 'send' THEN public.gridex_actor_has_company_permission(actor,c,'communication.send') IS TRUE OR public.gridex_actor_has_company_permission(actor,c,'ediel.send') IS TRUE END) IS NOT TRUE
  THEN RAISE EXCEPTION 'ediel_duplicate_current_actor_required' USING ERRCODE='42501';END IF;
END$$;
CREATE OR REPLACE FUNCTION gridex_ediel_duplicate_responses.require_actor_v1(c uuid, actor uuid, phase text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 PERFORM gridex_ediel_duplicate_responses.require_response_actor_v1(c,actor,phase,NULL);
END$$;

CREATE FUNCTION gridex_ediel_duplicate_responses.require_response_read_actor_v1(c uuid, actor uuid, phase text, original_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 IF phase NOT IN('prepare','read','send') OR phase IS NULL OR c IS NULL OR actor IS NULL
  OR NOT(EXISTS(SELECT FROM public.companies WHERE id=c AND status='active' AND is_active) OR gridex_ediel_responses.company_may_respond_v1(c,original_id))
  OR NOT EXISTS(SELECT FROM public.user_profiles WHERE id=actor AND user_status='active')
  OR NOT EXISTS(SELECT FROM public.company_memberships WHERE company_id=c AND user_id=actor AND status='active' AND is_active AND accepted_at IS NOT NULL)
  OR (CASE phase WHEN 'prepare' THEN public.gridex_actor_has_company_permission(actor,c,'communication.write') IS TRUE
 WHEN 'read' THEN public.gridex_actor_has_company_permission(actor,c,'communication.read') IS TRUE
 WHEN 'send' THEN public.gridex_actor_has_company_permission(actor,c,'communication.send') IS TRUE OR public.gridex_actor_has_company_permission(actor,c,'ediel.send') IS TRUE ELSE false END) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_business_ack_current_actor_required' USING ERRCODE='42501';END IF;
END$$;
-- Används även för ärenden om affärssvar och för kontrollerad sändning. De följer bolagets status som förut.
CREATE OR REPLACE FUNCTION gridex_ediel_duplicate_responses.require_business_read_actor_v1(c uuid, actor uuid, phase text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 PERFORM gridex_ediel_duplicate_responses.require_response_read_actor_v1(c,actor,phase,NULL);
END$$;

-- UTILTS: resultatet per transaktion sparas innan UTILTS-ERR, APERAK och CONTRL skapas.
CREATE FUNCTION gridex_utilts_binding.require_response_execution_actor_v1(p_company_id uuid, p_actor_user_id uuid, p_original_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 IF p_company_id IS NULL OR p_actor_user_id IS NULL
  OR NOT EXISTS(SELECT FROM auth.users u WHERE u.id=p_actor_user_id AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until<=clock_timestamp()))
  OR NOT(EXISTS(SELECT FROM public.companies c WHERE c.id=p_company_id AND coalesce(c.is_active,true)
    AND coalesce(c.status,'active') NOT IN('archived','suspended','pending_deletion','deleted'))
   OR gridex_ediel_responses.company_may_respond_v1(p_company_id,p_original_id))
  OR NOT EXISTS(SELECT FROM public.user_profiles u WHERE u.id=p_actor_user_id AND u.user_status='active')
  OR NOT EXISTS(SELECT FROM public.company_memberships m WHERE m.company_id=p_company_id AND m.user_id=p_actor_user_id
    AND m.status='active' AND m.is_active AND m.accepted_at IS NOT NULL)
  OR gridex_bilateral_customer_sources.classified_scoped_permission_wallclock_v1(p_company_id,p_actor_user_id,'metering.write') IS NOT TRUE THEN
  RAISE EXCEPTION 'utilts_execution_actor_forbidden' USING ERRCODE='42501';END IF;
END$$;
-- Fakturaunderlag och nya begäranden av mätvärden kräver fortfarande ett aktivt bolag.
CREATE OR REPLACE FUNCTION gridex_utilts_binding.require_execution_actor_v1(p_company_id uuid, p_actor_user_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$BEGIN
 PERFORM gridex_utilts_binding.require_response_execution_actor_v1(p_company_id,p_actor_user_id,NULL);
END$$;
-- Kön för mottagna E66 arbetar per bolag och brevlåda. Undantaget kräver en mottagen E66 med skyddad rad i samma brevlåda.
CREATE FUNCTION gridex_ediel_responses.received_e66_v1(p_company_id uuid, p_environment text, p_mailbox_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT w.source_id FROM gridex_e66_intake.work w WHERE w.company_id=p_company_id AND w.environment=p_environment AND w.mailbox_id=p_mailbox_id
  AND gridex_ediel_responses.company_may_respond_v1(p_company_id,w.source_id) LIMIT 1
$$;

-- Skapa och läsa svaret
SELECT pg_temp.replace_in_function(f::regprocedure,'require_execution_actor_v1(p_company_id,p_actor_user_id)','require_response_execution_actor_v1(p_company_id,p_actor_user_id,p_source_message_id)',n)
 FROM (VALUES('public.gridex_persist_utilts_consumption_v1(uuid,text,uuid,text,text,jsonb,uuid)',1),('gridex_e66_intake.persist_owned_utilts_v1(uuid,text,uuid,text,text,jsonb,uuid)',2)) x(f,n);
SELECT pg_temp.replace_in_function('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])','require_execution_actor_v1(p_company_id,p_actor_id)','require_response_execution_actor_v1(p_company_id,p_actor_id,p_source_message_id)',2);
SELECT pg_temp.replace_in_function('gridex_e66_intake.require_dispatch_scope(uuid,text,uuid,uuid)','require_execution_actor_v1(c,a)',$new$require_response_execution_actor_v1(c,a,
  CASE WHEN EXISTS(SELECT FROM public.companies WHERE id=c AND status='active' AND is_active) THEN NULL ELSE gridex_ediel_responses.received_e66_v1(c,e,b) END)$new$,1);
SELECT pg_temp.replace_in_function('public.ediel_read_technical_source_endpoint_v2(uuid,uuid,text)',$old$require_actor_v1((e->>'companyId')::uuid,e->>'environment',p_actor_user_id,p_phase)$old$,$new$require_response_actor_v1((e->>'companyId')::uuid,e->>'environment',p_actor_user_id,p_phase,p_source_message_id)$new$,1);
SELECT pg_temp.replace_in_function('public.ediel_record_technical_syntax_facet_v2(uuid,uuid,text,text,uuid,text)','require_actor_v1(p_company_id,env,p_actor_user_id,p_phase)','require_response_actor_v1(p_company_id,env,p_actor_user_id,p_phase,p_source_message_id)',2);
SELECT pg_temp.replace_in_function('public.ediel_capture_technical_syntax_ack_basis_v2(uuid,uuid,uuid,text)','require_actor_v1(p_company_id,env,p_actor_user_id,p_phase)','require_response_actor_v1(p_company_id,env,p_actor_user_id,p_phase,p_message_id)',2);
SELECT pg_temp.replace_in_function('public.ediel_require_technical_syntax_ack_basis_v2(uuid,uuid,uuid,text)','require_actor_v1(p_company_id,env,p_actor_user_id,p_phase)','require_response_actor_v1(p_company_id,env,p_actor_user_id,p_phase,p_message_id)',2);
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.receipt_v1(uuid,uuid)',$old$require_actor_v1(endpoint.company_id,b.environment,actor,'prepare')$old$,$new$require_response_actor_v1(endpoint.company_id,b.environment,actor,'prepare',source_id)$new$,1);
SELECT pg_temp.replace_in_function(f::regprocedure,$old$NOT EXISTS(SELECT FROM public.companies co WHERE co.id=c AND co.status='active')$old$,$new$NOT(EXISTS(SELECT FROM public.companies co WHERE co.id=c AND co.status='active') OR gridex_ediel_responses.company_may_respond_v1(c,source_id))$new$,1)
 FROM unnest(ARRAY['gridex_ediel_ack_replay.read_exact_v2(uuid,text,uuid,uuid,text,uuid)','gridex_ediel_duplicate_responses.read_business_original_v1(uuid,text,uuid,uuid,text,uuid,text)']) f;
SELECT pg_temp.replace_in_function('gridex_ediel_duplicate_responses.read_business_original_v1(uuid,text,uuid,uuid,text,uuid,text)','require_business_read_actor_v1(c,actor,phase)','require_response_read_actor_v1(c,actor,phase,source_id)',4);
-- Originalet slås bara upp när bolaget inte är aktivt.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.read_persisted_contrl_v2(uuid,text,uuid,uuid,text)','require_business_read_actor_v1(c,actor,phase)',$new$require_response_read_actor_v1(c,actor,phase,
  CASE WHEN EXISTS(SELECT FROM public.companies WHERE id=c AND status='active' AND is_active) THEN NULL ELSE gridex_ediel_responses.response_original_v1(c,env,ack_id) END)$new$,2);
SELECT pg_temp.replace_in_function('gridex_ediel_duplicate_responses.source_for_execution_v1(uuid,uuid,uuid,uuid,text)','require_actor_v1(c,actor,phase)','require_response_actor_v1(c,actor,phase,source_id)',2);
SELECT pg_temp.replace_in_function('public.ediel_list_business_acks_for_source_v1(uuid,uuid,uuid,text,text)',$old$require_actor_v1(p_company_id,p_actor_user_id,'prepare')$old$,$new$require_response_actor_v1(p_company_id,p_actor_user_id,'prepare',p_source_message_id)$new$,1);
SELECT pg_temp.replace_in_function('public.ediel_read_business_ack_status_v1(uuid,uuid,uuid,text,text)',$old$NOT EXISTS(SELECT FROM public.companies WHERE id=company AND is_active AND status='active')$old$,$new$NOT(EXISTS(SELECT FROM public.companies WHERE id=company AND is_active AND status='active') OR gridex_ediel_responses.company_may_respond_v1(company,source.id))$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_ack_replay.capture_positive_service_scope_v1(uuid,text,uuid,text,uuid)','require_current_service_actor_v1(c,actor)','require_response_service_actor_v1(c,actor,sourceid)',1);
SELECT pg_temp.replace_in_function('gridex_ediel_ack_replay.require_positive_service_scope_v1(uuid,text,uuid,text)','require_current_service_actor_v1(c,existing.actor_user_id)','require_response_service_actor_v1(c,existing.actor_user_id,sourceid)',1);

-- Sända svaret, och återta en avbruten sändning. Prövas för varje meddelande, inte för hela bolaget.
SELECT pg_temp.replace_in_function('gridex_ediel_transport.mutate_before_service_origin_v1(jsonb)',$old$not exists(select 1 from public.canonical_tenant_operation_decision(c,case when env='production' then 'ediel.production.send' else 'ediel.test.process' end) d where d.allowed)$old$,$new$not gridex_ediel_responses.message_send_open_v1(c,env,mid)$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_outbox_batches.eligible_prepared_v1(uuid,text,uuid,uuid)',$old$EXISTS(SELECT FROM public.canonical_tenant_operation_decision(c,
       CASE WHEN e='test' THEN 'ediel.test.process' ELSE 'ediel.production.send' END) ts WHERE ts.allowed)$old$,$new$gridex_ediel_responses.message_send_open_v1(c,e,q.ediel_message_id)$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_outbox_batches.recover_unstarted_v1(uuid)',$old$ IS NOT TRUE
    OR NOT EXISTS(SELECT FROM public.canonical_tenant_operation_decision(batch.company_id,
      CASE batch.environment WHEN 'test' THEN 'ediel.test.process' ELSE 'ediel.production.send' END) d WHERE d.allowed) THEN$old$,$new$ IS NOT TRUE THEN$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_outbox_batches.recover_unstarted_v1(uuid)',$old$      AND o.blocked_reason IS NULL AND o.sent_at IS NULL
      AND (o.status='sending' AND o.last_error IS NULL AND o.locked_at=a.started_at$old$,$new$      AND gridex_ediel_responses.message_send_open_v1(o.company_id,o.environment,o.ediel_message_id)
      AND o.blocked_reason IS NULL AND o.sent_at IS NULL
      AND (o.status='sending' AND o.last_error IS NULL AND o.locked_at=a.started_at$new$,1);

-- 4. Ombudsrelationen när originalet togs emot
-- Mottagningens skyddade rad bär relationen som den såg ut då. Den raden kan inte ändras. Underlaget hämtas alltid av
-- databasens egna funktioner, aldrig av den som anropar.
CREATE FUNCTION gridex_ediel_responses.agent_at_receipt_v1(p_evidence jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(p_evidence->>'transportEdielId'<>'' AND EXISTS(
  SELECT FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_evidence#>'{endpointFacts,transportRelations}')='array' THEN p_evidence#>'{endpointFacts,transportRelations}'
    ELSE jsonb_build_array(p_evidence#>'{facts,transportRelation}') END) r
   WHERE r->>'relation_type'='ediel_transport_agent' AND r->'is_enabled'='true'::jsonb AND r->>'company_id'=p_evidence->>'companyId' AND r->>'environment'=p_evidence->>'environment'
    AND r->>'counterparty_actor_id'=p_evidence->>'transportActorId' AND (r->>'valid_from')::timestamptz<=(p_evidence->>'observedAt')::timestamptz
    AND (r->>'valid_to' IS NULL OR (r->>'valid_to')::timestamptz>(p_evidence->>'observedAt')::timestamptz))
  AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id::text=p_evidence->>'transportActorId' AND i.identifier_type='EdielId' AND i.identifier_value=p_evidence->>'transportEdielId'
   AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date)),false)
$$;
-- Adressen gäller när den är bolagets i dag, eller när den var det genom ombudet vid mottagningen.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.require_current_endpoint_v1(jsonb)',$old$ IF cardinality(companies) IS DISTINCT FROM 1 OR$old$,$new$ -- NY.53, NY.58: relationen har avslutats, men originalet togs emot medan den gällde.
 IF (companies IS NULL OR NOT c=ANY(companies)) AND gridex_ediel_responses.agent_at_receipt_v1(evidence) THEN RETURN;END IF;
 IF cardinality(companies) IS DISTINCT FROM 1 OR$new$,1);
-- Kontrollen av avsändaren omedelbart före sändningen. Undantaget kräver att filen svarar på ett eget mottaget original.
SELECT pg_temp.replace_in_function('gridex_ediel_readiness.require_own_sender_v1(public.ediel_messages)',$old$ IF wire_sender=ANY(legal) THEN RETURN; END IF;
$old$,$new$ IF wire_sender=ANY(legal) THEN RETURN; END IF;
 IF EXISTS(SELECT FROM (SELECT gridex_ediel_responses.response_original_v1(m.company_id,m.environment,m.id) AS id OFFSET 0) o JOIN gridex_ediel_technical_ack.sources s ON s.source_message_id=o.id
   WHERE s.evidence->>'transportEdielId'=wire_sender AND gridex_ediel_responses.company_may_respond_v1(m.company_id,s.source_message_id) AND gridex_ediel_responses.agent_at_receipt_v1(s.evidence)) THEN RETURN; END IF;
$new$,1);
-- Prövningen låser originalet, och det får en funktion som är märkt STABLE inte göra.
ALTER FUNCTION gridex_ediel_readiness.require_own_sender_v1(public.ediel_messages) VOLATILE;

-- Bara databasens egna funktioner frågar. Den tekniska personkontrollen anropas av servern, som den gamla.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA gridex_ediel_responses FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.require_response_actor_v1(uuid,text,uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION gridex_ediel_technical_ack.require_response_actor_v1(uuid,text,uuid,text,uuid) TO service_role;
REVOKE ALL ON FUNCTION gridex_ediel_ack_replay.require_response_service_actor_v1(uuid,uuid,uuid),
 gridex_utilts_binding.require_response_execution_actor_v1(uuid,uuid,uuid),
 gridex_ediel_duplicate_responses.require_response_actor_v1(uuid,uuid,text,uuid),
 gridex_ediel_duplicate_responses.require_response_read_actor_v1(uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 5. Svar som redan har stoppats. Fristen har gått ut, så en handläggare avgör. Inget sänds av sig självt.
INSERT INTO public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,description,status,payload)
SELECT DISTINCT ON (m.id) m.company_id,m.id,'response_stopped_by_company_status','Kvittens stoppades av bolagets status',
 'Svaret till motparten sändes inte. Bolaget var inte aktivt eller inte igång i produktion. Fristen är 30 minuter. Avgör om svaret ska sändas nu.','open',
 jsonb_build_object('outboxId',o.id,'messageFamily',m.message_family,'originalMessageId',m.related_message_id,'environment',m.environment,'blockedReason',o.blocked_reason,'blockedAt',o.blocked_at)
FROM public.ediel_outbox o JOIN public.ediel_messages m ON m.id=o.ediel_message_id AND m.company_id=o.company_id
JOIN public.companies c ON c.id=m.company_id AND c.status<>'deleted_test_only'
WHERE o.status='blocked_tenant_state' AND o.sent_at IS NULL AND m.message_sent_at IS NULL AND o.blocked_reason IS DISTINCT FROM 'customer_processing_restricted'
 AND m.direction='outbound' AND (m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR m.message_family='UTILTS' AND upper(btrim(m.message_code))='ERR')
ORDER BY m.id,o.blocked_at DESC NULLS LAST
ON CONFLICT (ediel_message_id,issue_type) DO NOTHING;
