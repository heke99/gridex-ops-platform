-- ID-03, ENV-16 (SIM-02): UNB 0007 talar om vilket slags id som står i UNB (T 24.A §4.2.1: ZZ är femsiffrigt Ediel-id, 14 är GLN, ZZZ är EIC).
-- Samma id i UNB och NAD+FR är samma aktör och behöver inget ombud. Fem siffror är alltid ett Ediel-id, ett GLN har tretton.
-- Id av olika slag jämförs aldrig med varandra: en registerpost för ett ombud gäller bara det slags id den är upplagd för.
-- ES-24 (SIM-05): ett tillstånd som ett Z15 redan har avslutat ändras inte av ett nytt Z15. Bara ett Z15C återtar ett avslut.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $m$
DECLARE own regprocedure;body text;grants aclitem[];settings text[];step record;
BEGIN
 FOR step IN SELECT * FROM (VALUES
  ('gridex_received_sources.prodat_sender_transport_v1(text,text,timestamptz)',';own_day date:=',$a$;kind text:=coalesce(nullif(upper(btrim(wire#>>'{sender,1}')),''),'ZZ');own_day date:=$a$),
  ('gridex_received_sources.prodat_sender_transport_v1(text,text,timestamptz)',' IF transport=legal THEN RETURN ''own'';END IF;',$a$ -- ENV-16: samma id är samma aktör, vad fältet än säger. Slaget avgör bara om en registerpost får jämföras.
 IF transport=legal THEN RETURN 'own';END IF;
 IF transport ~ '^[0-9]{5}$' THEN kind:='ZZ';END IF;$a$),
  ('gridex_received_sources.prodat_sender_transport_v1(text,text,timestamptz)',' AND r.interchange_party_id=transport AND',$a$ AND r.interchange_party_id=transport AND (transport ~ '^[0-9]{5}$' OR coalesce(nullif(upper(btrim(r.interchange_id_qualifier)),''),'ZZ')=kind) AND$a$),
  ('gridex_received_sources.apply_permission_group_v1(uuid,uuid,uuid,uuid,jsonb,uuid,jsonb,boolean)','  ELSE
   IF p_validate_only THEN RETURN jsonb_build_object(''qualified'',true);END IF;
   IF mode=''S18'' THEN PERFORM','  ELSE
   -- The latest ending of the same installation is still in force and has passed. A site that only reached its agreed end has no such ending.
   IF EXISTS(SELECT FROM jsonb_array_elements(wire->''objects'')o JOIN public.metering_permission_sites ps ON ps.company_id=m.company_id AND ps.metering_permission_id=p.id AND ps.facility_id=o->>''point''
    JOIN LATERAL(SELECT tr.resulting_state#>>''{metadata,z15,reason}'' AS reason FROM gridex_received_sources.permission_effect_transitions_v1 tr WHERE tr.company_id=m.company_id AND tr.permission_id=p.id AND tr.qualified_expected_message_code=''Z15''
     AND EXISTS(SELECT FROM jsonb_array_elements(tr.resulting_state#>''{metadata,z15,objects}'')x WHERE x->>''point''=o->>''point'') ORDER BY(tr.resulting_state->>''market_state_version'')::bigint DESC LIMIT 1)last ON last.reason<>''Z24''
    WHERE ps.permission_end_at<=now()) THEN RETURN jsonb_build_object(''applied'',false,''reason'',''z15_permission_already_ended'');END IF;
   IF p_validate_only THEN RETURN jsonb_build_object(''qualified'',true);END IF;
   IF mode=''S18'' THEN PERFORM')) AS v(fn,anchor,next) LOOP
  own:=step.fn::regprocedure;body:=pg_get_functiondef(own);
  SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=own;
  IF (length(body)-length(replace(body,step.anchor,'')))/length(step.anchor)<>1 THEN RAISE EXCEPTION 'prodat_sender_kind_anchor:%:%',own,step.anchor;END IF;
  EXECUTE replace(body,step.anchor,step.next);
  IF NOT EXISTS(SELECT FROM pg_proc x WHERE x.oid=own AND x.proacl IS NOT DISTINCT FROM grants AND x.proconfig IS NOT DISTINCT FROM settings AND x.prosecdef) THEN RAISE EXCEPTION 'prodat_sender_kind_rights:%',own;END IF;
 END LOOP;
END $m$;
COMMIT;
