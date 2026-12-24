-- En CONTRL per fil, oavsett vilka meddelanden filen har (NY.54, R5.20, PROV.A14)
--
-- 20270103110000 gav varje felfri fil med bara PRODAT en CONTRL. Det här gäller nu också:
--
-- 1. En fil med UTILTS eller APERAK, och en blandad fil. En CONTRL besvaras aldrig med en CONTRL: en fil med bara CONTRL
--    får som förut inget svar, och finns CONTRL i en blandad fil gäller svaret de andra meddelandena.
-- 2. En fil som hålls, för att den har fel eller innehåller UTILTS, får ändå sitt planerade svar. Innehållet hålls som förut.
-- 3. En fil som kommer igen med samma UNB-referens är en egen mottagning och får sitt eget negativa svar. Den första
--    filens original, svar och delar ändras inte.
--
-- Den tekniska ägaren avgörs som förut av address_owner_v1. Finns ingen eller flera skapas inget original och inget svar.
SET lock_timeout = '5s';
SET statement_timeout = '120s';

-- Byter exakt text i en funktion som redan finns. Stämmer inte antalet träffar avbryts migreringen.
CREATE OR REPLACE FUNCTION pg_temp.replace_in_function(p_function regprocedure, p_from text, p_to text, p_times integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE definition text:=pg_catalog.pg_get_functiondef(p_function);
BEGIN
 IF (length(definition)-length(replace(definition,p_from,'')))/length(p_from)<>p_times THEN
  RAISE EXCEPTION 'file_contrl_unexpected_function:%',p_function;
 END IF;
 EXECUTE replace(definition,p_from,p_to);
END $$;

-- 1. Bara en fil där varje meddelande är en CONTRL saknar svar.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.envelope(text)','unbs integer:=0;','unbs integer:=0;contrls integer:=0;others integer:=0;',1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.envelope(text)',
 $old$IF tokens#>>'{0,elements,2,0}'='CONTRL' THEN RETURN NULL;END IF;$old$,
 $new$IF tokens#>>'{0,elements,2,0}'='CONTRL' THEN contrls:=contrls+1;ELSE others:=others+1;END IF;$new$,1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.envelope(text)','IF u IS NULL OR unbs<>1 OR','IF u IS NULL OR unbs<>1 OR (contrls>0 AND others=0) OR',1);

-- 1. Filens original. Dess familj är det första meddelandet som besvaras. Ett ensamt meddelande prövas som förut.
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
 $old$p.message_family NOT IN('PRODAT','UTILTS')$old$,$new$p.message_family NOT IN('PRODAT','UTILTS','APERAK')$new$,1);
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
 $old$IF messages<1 OR messages>1 AND EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='UNH' AND (x#>>'{elements,2,0}'='PRODAT') IS NOT TRUE) AND NOT EXISTS(SELECT FROM public.ediel_packaging_contrl_releases d
  WHERE d.inbound_email_message_id=m.id AND d.environment=m.environment
   AND d.source_sha256=gridex_unattributed_intake.sha_v1(p.raw_payload)) THEN RETURN false;END IF;$old$,
 $new$IF messages<1 OR messages=1 AND p.message_family NOT IN('PRODAT','UTILTS') THEN RETURN false;END IF;$new$,1);
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
 $old$WHERE x->>'tag'='UNH' ORDER BY ord LIMIT 1;$old$,$new$WHERE x->>'tag'='UNH' AND (messages=1 OR x#>>'{elements,2,0}' IS DISTINCT FROM 'CONTRL') ORDER BY ord LIMIT 1;$new$,1);
-- En APERAK har ingen meddelandekod i BGM.
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.selection_v1(public.inbound_ediel_parse_results)',
 'OR code IS DISTINCT FROM p.message_code',$new$OR (family<>'APERAK' AND code IS DISTINCT FROM p.message_code)$new$,1);

-- Filens original kan ha familjen APERAK. selection_v1 ovan släpper bara fram den för en fil med flera meddelanden.
ALTER TABLE gridex_unattributed_intake.technical_births DROP CONSTRAINT technical_births_message_family_check;
ALTER TABLE gridex_unattributed_intake.technical_births ADD CONSTRAINT technical_births_message_family_check CHECK (message_family IN ('PRODAT','UTILTS','APERAK'));

-- 3. En fil som kom igen. Raden skrivs när filens original föds och ändras aldrig.
CREATE TABLE gridex_unattributed_intake.repeated_files (
 source_message_id uuid PRIMARY KEY,
 inbound_email_message_id uuid NOT NULL UNIQUE,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_unattributed_intake.repeated_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_unattributed_intake.repeated_files FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_unattributed_intake.repeated_files FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_receipt BEFORE UPDATE OR DELETE ON gridex_unattributed_intake.repeated_files FOR EACH ROW EXECUTE FUNCTION gridex_unattributed_intake.immutable_v1();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON gridex_unattributed_intake.repeated_files FOR EACH STATEMENT EXECUTE FUNCTION gridex_unattributed_intake.immutable_v1();
COMMENT ON TABLE gridex_unattributed_intake.repeated_files IS 'Files received with a UNB reference already used by the same sender. Each one has its own negative CONTRL. Contains no message content.';

CREATE FUNCTION gridex_unattributed_intake.is_repeated_v1(p_source uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT EXISTS(SELECT FROM gridex_unattributed_intake.repeated_files WHERE source_message_id=p_source)
$$;
-- Den första mottagningen äger referensen. En upprepning reserverar sin egen nyckel, även när den behandlas först.
CREATE FUNCTION gridex_unattributed_intake.claim_key_v1(p_source uuid, p_key text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT CASE WHEN gridex_unattributed_intake.is_repeated_v1(p_source) THEN gridex_unattributed_intake.sha_v1('repeated:'||p_source::text||':'||p_key) ELSE p_key END
$$;
-- Mejlets sparade plan nekar filen för en återanvänd referens. Mottagningstiderna avgjorde det, inte vem som behandlades först.
-- Ett ensamt meddelande har redan en egen väg för dubbletter.
CREATE FUNCTION gridex_unattributed_intake.repeats_file_v1(p_match_payload jsonb, p_raw_payload text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
 SELECT coalesce(plan->>'status'='planned' AND plan->>'outcome'='negative' AND plan->'rejectingDefectIds' ? 'A-UNB-DUBBLETT'
  AND (SELECT count(*) FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(p_raw_payload))t WHERE t->>'tag'='UNH')>1,false)
 FROM (SELECT p_match_payload#>'{interchangeService,ombudContrl}' plan)x
$$;
REVOKE ALL ON FUNCTION gridex_unattributed_intake.is_repeated_v1(uuid), gridex_unattributed_intake.claim_key_v1(uuid,text),
 gridex_unattributed_intake.repeats_file_v1(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;

SELECT pg_temp.replace_in_function('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)',
 'old_source uuid;source_id uuid;','old_source uuid;source_id uuid;repeated boolean;',1);
SELECT pg_temp.replace_in_function('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)',
 ' IF EXISTS(SELECT FROM public.ediel_messages o CROSS JOIN LATERAL(',
 ' repeated:=gridex_unattributed_intake.repeats_file_v1(m.match_payload,p.raw_payload);
 IF NOT repeated AND EXISTS(SELECT FROM public.ediel_messages o CROSS JOIN LATERAL(',1);
SELECT pg_temp.replace_in_function('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)',
 $old$)x WHERE o.direction='inbound'$old$,$new$)x WHERE o.direction='inbound' AND NOT gridex_unattributed_intake.is_repeated_v1(o.id)$new$,1);
SELECT pg_temp.replace_in_function('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)',
 ' source_id:=gen_random_uuid();',' source_id:=gen_random_uuid();
 IF repeated THEN INSERT INTO gridex_unattributed_intake.repeated_files(source_message_id,inbound_email_message_id) VALUES(source_id,m.id);END IF;',1);
SELECT pg_temp.replace_in_function('public.ediel_admit_unattributed_technical_source_v1(uuid,uuid,uuid,text,text)',
 'gridex_unattributed_intake.physical_key_v1(env),source_id','gridex_unattributed_intake.claim_key_v1(source_id,gridex_unattributed_intake.physical_key_v1(env)),source_id',1);
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.guard_physical_original_v1()',
 'WHERE physical_key=key AND protected_source_id=NEW.id','WHERE physical_key=gridex_unattributed_intake.claim_key_v1(NEW.id,key) AND protected_source_id=NEW.id',1);
SELECT pg_temp.replace_in_function('gridex_unattributed_intake.receipt_v1(uuid,uuid)',
 'claim.physical_key=gridex_unattributed_intake.physical_key_v1(b.physical_envelope)','claim.physical_key=gridex_unattributed_intake.claim_key_v1(b.source_message_id,gridex_unattributed_intake.physical_key_v1(b.physical_envelope))',1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.select_configured_reply_route_v2(uuid,jsonb,text,text,text,integer)',
 'claim.physical_key=gridex_unattributed_intake.physical_key_v1(technical_birth.physical_envelope)','claim.physical_key=gridex_unattributed_intake.claim_key_v1(original.id,gridex_unattributed_intake.physical_key_v1(technical_birth.physical_envelope))',1);
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.require_contrl_v1(public.ediel_messages)',
 $old$ WHERE old.direction='inbound' AND (source.inbound$old$,
 $new$ WHERE old.direction='inbound' AND (old.id=source.id OR NOT gridex_unattributed_intake.is_repeated_v1(source.id) AND NOT gridex_unattributed_intake.is_repeated_v1(old.id)) AND (source.inbound$new$,1);
-- En upprepning är aldrig ett konkurrerande original. Flera mottagningar kan ändå ha svar som ser lika ut. Då gäller det original som svaret sparades mot, aldrig ett val.
SELECT pg_temp.replace_in_function('gridex_ediel_technical_ack.retained_source_v1(public.ediel_messages,boolean)',
 $old$ IF cardinality(ids)>1 THEN RAISE$old$,
 $new$ IF cardinality(ids)>1 AND m.related_message_id=ANY(ids) AND (SELECT count(*) FROM unnest(ids)x WHERE NOT gridex_unattributed_intake.is_repeated_v1(x))<=1 THEN ids:=ARRAY[m.related_message_id];END IF;
 IF cardinality(ids)>1 THEN RAISE$new$,1);

-- 2. En hållen fil får sitt original utan att bli något annat än hållen. Planen, filen och miljön måste vara exakt de sparade.
CREATE FUNCTION public.ediel_admit_held_file_v1(p_inbound_email_message_id uuid, p_expected_plan_sha256 text, p_parse jsonb, p_actor_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE m public.inbound_email_messages%ROWTYPE;p public.inbound_ediel_parse_results%ROWTYPE;plan jsonb;receipt jsonb;born uuid;v_source text:=p_parse->>'raw_payload';
BEGIN
 PERFORM gridex_unattributed_intake.require_service_v1();
 -- Mejlraden serialiserar samtidiga körningar och handläggarens beslut.
 SELECT * INTO m FROM public.inbound_email_messages x WHERE x.id=p_inbound_email_message_id FOR UPDATE;
 plan:=m.match_payload#>'{interchangeService,ombudContrl}';
 IF m.id IS NULL OR p_actor_user_id IS NULL OR m.company_id IS NOT NULL OR m.split_parent_id IS NOT NULL OR m.processing_status IS DISTINCT FROM 'manual_review'
  OR (m.match_status IN ('utilts_packaging_review','interchange_file_rejected')) IS NOT TRUE
  OR plan->>'status' IS DISTINCT FROM 'planned' OR plan->'sent' IS DISTINCT FROM 'false'::jsonb OR plan->>'dispatch' IS DISTINCT FROM 'technical_endpoint_contrl'
  OR plan->>'environment' IS DISTINCT FROM m.environment OR plan->>'mailboxId' IS DISTINCT FROM m.mailbox_id::text
  OR plan->>'rawPayloadSha256' IS DISTINCT FROM p_expected_plan_sha256 OR gridex_unattributed_intake.sha_v1(plan->>'rawPayload') IS DISTINCT FROM p_expected_plan_sha256
  OR plan->>'sourceSha256' IS DISTINCT FROM gridex_unattributed_intake.sha_v1(v_source) THEN
  RAISE EXCEPTION 'packaging_release_plan_changed' USING ERRCODE='55000';END IF;
 SELECT source_message_id INTO born FROM gridex_unattributed_intake.technical_births WHERE inbound_email_message_id=m.id;
 IF born IS NOT NULL THEN receipt:=gridex_unattributed_intake.receipt_v1(born,p_actor_user_id);
 ELSE
  INSERT INTO public.inbound_ediel_parse_results(company_id,inbound_email_message_id,message_family,message_code,interchange_reference,transaction_reference,
    sender_ediel_id,sender_sub_address,receiver_ediel_id,receiver_sub_address,application_reference,parse_status,parsed_payload,validation_report,raw_payload)
   SELECT NULL,m.id,x.message_family,x.message_code,x.interchange_reference,x.transaction_reference,x.sender_ediel_id,x.sender_sub_address,
    x.receiver_ediel_id,x.receiver_sub_address,x.application_reference,'parsed',x.parsed_payload,
    jsonb_build_object('status','held_file_answered','authorizesBusinessEffect',false),x.raw_payload
   FROM jsonb_populate_record(NULL::public.inbound_ediel_parse_results,p_parse)x RETURNING * INTO p;
  receipt:=public.ediel_admit_unattributed_technical_source_v1(m.id,p.id,p_actor_user_id,gridex_unattributed_intake.sha_v1(v_source),m.environment);
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,new_values,metadata)
   VALUES((receipt->>'technicalCompanyId')::uuid,p_actor_user_id,'inbound_email_message',m.id::text,'ediel_held_file_contrl_authorized',
    jsonb_build_object('outcome',plan->>'outcome','planSha256',p_expected_plan_sha256),jsonb_build_object('authorizesBusinessEffect',false));
 END IF;
 RETURN jsonb_build_object('sourceMessageId',receipt->>'sourceMessageId','companyId',receipt->>'technicalCompanyId','outcome',plan->>'outcome');
END $$;
REVOKE ALL ON FUNCTION public.ediel_admit_held_file_v1(uuid,text,jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_admit_held_file_v1(uuid,text,jsonb,uuid) TO service_role;

-- 2. Handläggaren kan köa svaret för varje hållen fil, inte bara för UTILTS.
SELECT pg_temp.replace_in_function('public.gridex_release_held_packaging_contrl_v1(uuid,text,jsonb,text,uuid)',
 $old$m.match_status IS DISTINCT FROM 'utilts_packaging_review'$old$,$new$(m.match_status IN ('utilts_packaging_review','interchange_file_rejected')) IS NOT TRUE$new$,1);
SELECT pg_temp.replace_in_function('public.gridex_read_held_packaging_originals_v1(uuid,integer)',
 $old$FROM public.ediel_packaging_contrl_releases d JOIN public.ediel_messages a ON a.related_message_id = d.source_message_id AND a.company_id = d.company_id
          AND a.direction = 'outbound' AND a.message_family = 'CONTRL' WHERE$old$,
 $new$FROM gridex_unattributed_intake.technical_births d JOIN gridex_ediel_technical_ack.sources owner ON owner.source_message_id = d.source_message_id AND owner.status = 'ready'
          JOIN public.ediel_messages a ON a.related_message_id = d.source_message_id AND a.company_id = owner.company_id
          AND a.direction = 'outbound' AND a.message_family = 'CONTRL' WHERE$new$,1);
SELECT pg_temp.replace_in_function('public.gridex_read_held_packaging_originals_v1(uuid,integer)',
 $old$'id', a.id, 'outboxStatus'$old$,$new$'id', a.id, 'createdAt', a.created_at, 'outboxStatus'$new$,1);
-- En avvisad fil visas i listan bara så länge dess svar saknas i kön. Därefter finns inget mer att besluta om svaret.
SELECT pg_temp.replace_in_function('public.gridex_read_held_packaging_originals_v1(uuid,integer)',
 $old$x.match_status = 'utilts_packaging_review' AND x.processing_status$old$,
 $new$(x.match_status = 'utilts_packaging_review' OR x.match_status = 'interchange_file_rejected' AND (p_inbound_email_message_id IS NOT NULL
          OR x.match_payload #>> '{interchangeService,ombudContrl,status}' = 'planned' AND NOT EXISTS (SELECT FROM gridex_unattributed_intake.technical_births b
           JOIN public.ediel_messages a ON a.related_message_id = b.source_message_id AND a.direction = 'outbound' AND a.message_family = 'CONTRL'
           JOIN public.ediel_outbox o ON o.ediel_message_id = a.id WHERE b.inbound_email_message_id = x.id))) AND x.processing_status$new$,1);
DROP FUNCTION pg_temp.replace_in_function(regprocedure,text,text,integer);

-- Nycklarna är oförändrade. Liggaren läses om efter de bytta funktionerna.
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
