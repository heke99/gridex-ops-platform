-- r4456: NY.54, SC-014. Only inside a disposable test transaction.
-- Seed ready technical receipts and coverage, never submit a message.
SET LOCAL session_replication_role=replica;
INSERT INTO public.companies(id,name,status) VALUES ('21800000-0000-4000-8000-000000000001','Test 21.8','active');
INSERT INTO public.tenant_actor_identifiers(company_id,environment,actor_id,identifier_type,identifier_value,valid_from)
 VALUES ('21800000-0000-4000-8000-000000000001','test','21800000-0000-4000-8000-000000000002','EdielId','91718',now()-interval '1 day');
CREATE FUNCTION pg_temp.fill_contrl(n int,bytes int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 SET LOCAL session_replication_role=replica;
 INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
 SELECT ('21810000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'21800000-0000-4000-8000-000000000001','test','inbound','edifact','PRODAT','Z04','received',
   'UNA:+.? ''UNB+UNOC:3+11111:ZZ+91718:ZZ+261224:1200+R'||lpad(i::text,13,'0')||'++23-DDQ-PRODAT++++1''UNH+1+PRODAT:D:97A:UN''FTX+AAO+++?+'||repeat('X',bytes)||'''UNT+3+1''UNZ+1+R'||lpad(i::text,13,'0')||''''
 FROM generate_series(CASE WHEN n=0 THEN 0 ELSE 1 END,n) i;
 INSERT INTO gridex_ediel_technical_ack.sources(source_message_id,source_company_id,company_id,environment,payload_sha256,observed_at,status,evidence)
 SELECT id,company_id,company_id,environment,encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),now(),'ready',
 jsonb_build_object('originalUNB',gridex_ediel_technical_ack.envelope(split_part(raw_payload,'FTX+',1)),
 'companyId',company_id,'environment',environment,
 'transportActorId','21800000-0000-4000-8000-000000000002','transportEdielId','91718','syntaxDecision','accepted')
 FROM public.ediel_messages WHERE company_id='21800000-0000-4000-8000-000000000001' AND direction='inbound' AND (n=0)=(id='21810000-0000-4000-8000-000000000000');
 INSERT INTO gridex_ediel_technical_ack.replies(source_message_id,company_id,environment,payload_sha256,canonical_assessment_id,evidence)
 SELECT source_message_id,company_id,environment,payload_sha256,gen_random_uuid(),evidence FROM gridex_ediel_technical_ack.sources
 WHERE company_id='21800000-0000-4000-8000-000000000001' AND (n=0)=(source_message_id='21810000-0000-4000-8000-000000000000');
 SET LOCAL session_replication_role=origin;
END $$;
INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
 VALUES ('21800000-0000-4000-8000-000000000003','21800000-0000-4000-8000-000000000001','test','outbound','edifact','CONTRL','CONTRL','queued',
 'UNB+UNOC:3+91718:ZZ+11111:ZZ+261224:1200+ACK++23-DDQ-PRODAT++++1''UNH+A+CONTRL:2:2:UN''UCI+R0000000000000+11111:ZZ+91718:ZZ+1''UNT+3+A''UNZ+1+ACK''');
INSERT INTO gridex_ediel_wire_namespace.coverage(source_message_id,payload_sha256,company_id,environment)
 SELECT id,encode(sha256(convert_to(raw_payload,'UTF8')),'hex'),company_id,environment FROM public.ediel_messages WHERE id='21800000-0000-4000-8000-000000000003';
UPDATE public.ediel_messages SET immutable_rendered_at=now(),immutable_payload_hash=encode(sha256(convert_to(raw_payload,'UTF8')),'hex') WHERE id='21800000-0000-4000-8000-000000000003';
INSERT INTO gridex_ediel_wire_namespace.reservations SELECT environment,k->>'sender',k->>'application',k->>'kind',k->>'value',id,company_id,immutable_payload_hash,now()
FROM public.ediel_messages m CROSS JOIN LATERAL jsonb_array_elements(gridex_ediel_wire_namespace.keys(m.raw_payload)) k WHERE id='21800000-0000-4000-8000-000000000003';
SELECT pg_temp.fill_contrl(0,0);
CREATE FUNCTION pg_temp.measure_contrl() RETURNS text LANGUAGE plpgsql AS $$
DECLARE
 m public.ediel_messages;
 t timestamptz;
 result uuid;
 e jsonb;
 elapsed numeric;
BEGIN
 SELECT * INTO STRICT m FROM public.ediel_messages WHERE id='21800000-0000-4000-8000-000000000003';
 t:=clock_timestamp();
 result:=gridex_ediel_technical_ack.retained_source_v1(m,true);
 elapsed:=round(extract(epoch from clock_timestamp()-t)*1000,3);
 IF result IS DISTINCT FROM '21810000-0000-4000-8000-000000000000'::uuid THEN RAISE EXCEPTION 'wrong source %',result; END IF;

 t:=clock_timestamp();
 e:=gridex_ediel_technical_ack.require_contrl_v1(m);
 IF e#>>'{originalUNB,uciReference}' IS DISTINCT FROM 'R0000000000000' THEN RAISE EXCEPTION 'wrong evidence %',e; END IF;
 RETURN format('retained_source %s ms require_contrl %s ms',elapsed,round(extract(epoch from clock_timestamp()-t)*1000,3));
END $$;

-- An extra original with the same UNB makes the answer ambiguous even
-- without a tenant, or with a different tenant and a non-indexable UNA.
CREATE FUNCTION pg_temp.check_contrl() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 m public.ediel_messages;
 original public.ediel_messages;
 other text;
BEGIN
 SELECT * INTO STRICT m FROM public.ediel_messages WHERE id='21800000-0000-4000-8000-000000000003';
 SELECT * INTO STRICT original FROM public.ediel_messages WHERE id='21810000-0000-4000-8000-000000000000';
 FOREACH other IN ARRAY ARRAY[original.raw_payload,replace(original.raw_payload,'+R0000000000000++','+?R0000000000000++'),
      replace(replace(original.raw_payload,'+','*'),'''','~')] LOOP
  BEGIN
   SET LOCAL session_replication_role=replica;
   INSERT INTO public.ediel_messages(id,company_id,environment,direction,message_standard,message_family,message_code,status,raw_payload)
    VALUES(gen_random_uuid(),CASE WHEN other=original.raw_payload THEN NULL ELSE gen_random_uuid() END,'test','inbound','edifact','PRODAT','Z04','received',other);
   SET LOCAL session_replication_role=origin;
   PERFORM gridex_ediel_technical_ack.require_contrl_v1(m);
   RAISE EXCEPTION 'missed ambiguous original';
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM <> 'ediel_technical_ack_original_ambiguous' THEN RAISE; END IF;
  END;
 END LOOP;
 -- A matching UCI prefix by itself is insufficient in the retained chain.
 SET LOCAL session_replication_role=replica;
 UPDATE public.ediel_messages SET raw_payload=raw_payload||' ' WHERE id=original.id;
 SET LOCAL session_replication_role=origin;
 IF gridex_ediel_technical_ack.retained_source_v1(m,false) IS NOT NULL THEN RAISE EXCEPTION 'accepted altered original'; END IF;
END $$;
