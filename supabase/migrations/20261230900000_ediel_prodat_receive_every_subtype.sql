-- R44.5.6 1.13 and 1.14: every received PRODAT is stored and answered per installation.
-- GR.15 and the profile rows for fields 209 and 258: a missing installation is rejected on its own line in every
-- code that requires it, and a register index (C829) that is not used never stops the message.
BEGIN;

-- Changes one named place in an existing function. An unknown predecessor stops the migration.
CREATE FUNCTION pg_temp.swap_v1(target regprocedure, old_text text, new_text text) RETURNS void LANGUAGE plpgsql AS $swap$
DECLARE definition text:=pg_get_functiondef(target);
BEGIN
 IF length(definition)-length(replace(definition,old_text,''))<>length(old_text) THEN
  RAISE EXCEPTION 'prodat_receive_original_function_changed:%',target;
 END IF;
 EXECUTE replace(definition,old_text,new_text);
END $swap$;

-- Field 223: the subtypes each received code may carry. Same values as the rule registry; a test compares them.
CREATE FUNCTION gridex_received_sources.prodat_reason_allowed_v1(p_code text, p_reason text) RETURNS boolean
    LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce('{"Z02":["Z22","Z23"],"Z04":["Z22","Z23","Z24","Z25","Z26","Z70"],"Z05":["Z22","Z23","Z24","Z25"],
  "Z06":["E34","E32","E64"],"Z10":["E58"],"Z14":["Z96","S17","S18"],"Z15":["Z24","S17","S18"]}'::jsonb->p_code ? p_reason,false)
$$;
REVOKE ALL ON FUNCTION gridex_received_sources.prodat_reason_allowed_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Z14N without installation: an unused C829 is ignored.
SELECT pg_temp.swap_v1('gridex_received_sources.identity_omission_scope_v1(text,jsonb)'::regprocedure,
 $old$OR object_scope#>'{registers,0,registerIndex}' IS DISTINCT FROM 'null'::jsonb OR object_scope$old$,$new$OR object_scope$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.identity_omission_scope_v1(text,jsonb)'::regprocedure,
 $old$IF lin IS NULL OR jsonb_array_length(lin->'elements')>4 OR$old$,
 $new$IF lin IS NULL OR object_scope#>>'{registers,0,registerIndex}' IS DISTINCT FROM nullif(lin#>>'{elements,4,1}','') OR$new$);

-- A missing required installation, in every received code.
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$  OR object_scope#>'{registers,0,registerIndex}' IS DISTINCT FROM 'null'::jsonb
$old$,'');
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$ line_refs text[]:=ARRAY[]::text[]; selected boolean:=false;$old$,
 $new$ line_refs text[]:=ARRAY[]::text[]; selected boolean:=false; code text; seen jsonb:='{}'; own_key text;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$  OR (SELECT t#>>'{elements,1,0}' FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM') IS DISTINCT FROM 'Z05'
  OR (SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')
   <>(SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN')
$old$,
 $new$  OR EXISTS(SELECT FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13'
   AND (t->>'index')::integer<(SELECT min((x->>'index')::integer) FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='LIN'))
$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$ SELECT (t->>'index')::integer INTO message_end$old$,
 $new$ SELECT t#>>'{elements,1,0}' INTO code FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='BGM';
 SELECT (t->>'index')::integer INTO message_end$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$  IF (lin->>'index')::integer>=message_end OR jsonb_array_length(lin->'elements')>4
   OR jsonb_array_length$old$,
 $new$  IF (lin->>'index')::integer>=message_end
   OR jsonb_array_length$new$);
-- A later register of the same installation carries neither its own subtype nor its own reference.
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$  IF (SELECT count(*) FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')<>1 THEN$old$,
 $new$  own_key:=CASE WHEN nullif(lin#>>'{elements,3,0}','') IS NOT NULL THEN jsonb_build_array(lin#>'{elements,3,0}',lin#>'{elements,3,3}')::text END;
  IF own_key IS NOT NULL AND seen ? own_key THEN
   IF code NOT IN('Z04','Z06','Z10') OR EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13') THEN RETURN false; END IF;
   CONTINUE;
  END IF;
  IF own_key IS NOT NULL THEN seen:=seen||jsonb_build_object(own_key,true); END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')<>1 THEN$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$OR jsonb_array_length(cav->'elements')<>2 OR jsonb_array_length(cav#>'{elements,1}')<>1
$old$,
 $new$OR jsonb_array_length(cav->'elements')<>2
   OR EXISTS(SELECT FROM jsonb_array_elements_text(cav#>'{elements,1}')WITH ORDINALITY v(value,ord) WHERE ord>1 AND value<>'')
$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$OR coalesce(cav#>>'{elements,1,0}','') NOT IN('Z25','Z22') THEN$old$,
 $new$OR NOT gridex_received_sources.prodat_reason_allowed_v1(code,cav#>>'{elements,1,0}')
   OR EXISTS(SELECT FROM jsonb_array_elements(gridex_received_sources.identity_omission_cases_v1())e
    WHERE e->>'messageCode'=code AND e->>'transactionReason'=cav#>>'{elements,1,0}') THEN$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_identity_scope_v1(text,jsonb)'::regprocedure,
 $old$    OR object_scope#>>'{registers,0,lineNumber}' IS DISTINCT FROM lin#>>'{elements,1,0}'
$old$,
 $new$    OR object_scope#>>'{registers,0,lineNumber}' IS DISTINCT FROM lin#>>'{elements,1,0}'
    OR object_scope#>>'{registers,0,registerIndex}' IS DISTINCT FROM nullif(lin#>>'{elements,4,1}','')
$new$);

-- An empty installation in the wire is the same as an absent one in the evidence.
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,
 $old$((lin#>>'{elements,3,0}' IS DISTINCT FROM own->>'objectId' OR lin#>>'{elements,3,3}' IS DISTINCT FROM own->>'identityAgency')$old$,
 $new$((nullif(lin#>>'{elements,3,0}','') IS DISTINCT FROM own->>'objectId' OR nullif(lin#>>'{elements,3,3}','') IS DISTINCT FROM own->>'identityAgency')$new$);

-- Field 223: a message whose installations lack a subtype, carry an unknown one or differ from each other has no rule
-- profile. It is stored through the protected negative birth: each faulty installation is rejected on its own line,
-- and what the rules leave open is held for a person. Nothing here gives a business effect.
-- NULL: the subtypes are in order, or this is not one readable PRODAT with a code we receive.
CREATE FUNCTION gridex_ediel_header_negative_birth.classify_subtypes_v1(raw text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE t jsonb:=gridex_utilts_binding.wire_tokens_v1(raw);u jsonb:=gridex_ediel_technical_ack.envelope(raw);h jsonb;b jsonb;trailer jsonb;interchange_end jsonb;
 token jsonb;code text;hold text;own jsonb;seen jsonb:='{}';references_seen jsonb:='{}';owner_key text;lines integer:=0;later boolean:=false;
 selectors integer:=0;pending boolean:=false;after_cav boolean:=false;value text;reference_count integer:=0;reference text;parent boolean:=false;party boolean:=false;
 valid_reasons text[]:=ARRAY[]::text[];faulty jsonb[]:=ARRAY[]::jsonb[];valid_objects jsonb[]:=ARRAY[]::jsonb[];several boolean:=false;
BEGIN
 IF t IS NULL OR u IS NULL OR EXISTS(SELECT FROM unnest(ARRAY['UNB','UNH','BGM','UNT','UNZ'])tag WHERE(SELECT count(*) FROM jsonb_array_elements(t)x WHERE x->>'tag'=tag)<>1) THEN RETURN NULL;END IF;
 SELECT x INTO h FROM jsonb_array_elements(t)x WHERE x->>'tag'='UNH';SELECT x INTO b FROM jsonb_array_elements(t)x WHERE x->>'tag'='BGM';
 SELECT x INTO trailer FROM jsonb_array_elements(t)x WHERE x->>'tag'='UNT';SELECT x INTO interchange_end FROM jsonb_array_elements(t)x WHERE x->>'tag'='UNZ';code:=b#>>'{elements,1,0}';
 IF h#>'{elements,2,0}' IS DISTINCT FROM '"PRODAT"'::jsonb OR NOT EXISTS(SELECT FROM gridex_ediel_readiness.source_editions e CROSS JOIN LATERAL jsonb_array_elements(e.catalog)x
  WHERE x->>'family'='PRODAT' AND x->>'direction'='inbound' AND x->>'code'=code AND gridex_received_sources.prodat_reason_allowed_v1(code,x->>'transactionReasonCode')) THEN RETURN NULL;END IF;
 IF (h->>'index')::int<>1 OR (trailer->>'index')::int<>jsonb_array_length(t)-2 OR (interchange_end->>'index')::int<>jsonb_array_length(t)-1
  OR trailer#>'{elements,1}' IS DISTINCT FROM jsonb_build_array(((trailer->>'index')::int-(h->>'index')::int+1)::text) OR trailer#>'{elements,2}' IS DISTINCT FROM h#>'{elements,1}'
  OR interchange_end#>'{elements,1}' IS DISTINCT FROM '["1"]'::jsonb OR interchange_end#>>'{elements,2,0}' IS DISTINCT FROM u->>'interchangeReference'
  OR nullif(h#>>'{elements,1,0}','') IS NULL OR length(h#>>'{elements,1,0}')>14 OR nullif(b#>>'{elements,2,0}','') IS NULL OR length(b#>>'{elements,2,0}')>35
  OR b#>>'{elements,3,0}' IS DISTINCT FROM '9' OR b#>>'{elements,4,0}' IS DISTINCT FROM 'AB' THEN hold:='message_header';END IF;
 IF NOT EXISTS(SELECT FROM gridex_ediel_readiness.source_editions e CROSS JOIN LATERAL jsonb_array_elements(e.catalog)x
  WHERE x->>'family'='PRODAT' AND x->>'direction'='inbound' AND x->>'code'=code AND x->'applicationReferences' ? coalesce(u->>'applicationReference','')) THEN hold:=coalesce(hold,'application_reference');END IF;

 FOR token IN SELECT x FROM jsonb_array_elements(t)x WHERE (x->>'index')::int>(b->>'index')::int ORDER BY (x->>'index')::int LOOP
  -- A second value in the same characteristic is a second subtype.
  IF after_cav AND token->>'tag'='CAV' THEN selectors:=selectors+1;ELSE after_cav:=false;END IF;
  IF pending THEN
   pending:=false;value:='';
   IF token->>'tag'='CAV' THEN
    value:=coalesce(token#>>'{elements,1,0}','');after_cav:=true;
    IF btrim(value)<>'' AND (value<>btrim(value) OR jsonb_array_length(token->'elements')<>2 OR EXISTS(SELECT FROM jsonb_array_elements_text(token#>'{elements,1}')WITH ORDINALITY v(part,ord) WHERE ord>1 AND part<>'')) THEN hold:=coalesce(hold,'subtype_form');END IF;
   END IF;
  END IF;
  -- The next installation, or the end of the message, closes the one before it.
  IF token->>'tag' IN('LIN','UNT') AND own IS NOT NULL AND NOT later THEN
   IF reference_count>1 THEN hold:=coalesce(hold,'several_references');END IF;
   IF selectors>1 THEN several:=true;hold:=coalesce(hold,'several_subtypes_on_one_installation');END IF;
   IF reference_count=1 AND references_seen ? reference THEN hold:=coalesce(hold,'repeated_reference');END IF;
   IF reference_count=1 THEN references_seen:=references_seen||jsonb_build_object(reference,true);END IF;
   own:=own||jsonb_build_object('lineItemReference',CASE WHEN reference_count=1 THEN reference END);
   IF selectors>0 AND gridex_received_sources.prodat_reason_allowed_v1(code,value) THEN valid_reasons:=valid_reasons||value;valid_objects:=valid_objects||own;
   ELSE
    IF coalesce(own->>'objectId','')!~'^[0-9]{18}$' OR coalesce(own->>'identityAgency','') NOT IN('9','89') OR reference_count<>1 OR btrim(reference)='' OR length(reference)>35 THEN hold:=coalesce(hold,'installation_or_reference');END IF;
    faulty:=faulty||jsonb_build_object('occurrence',own,'fault',CASE WHEN selectors=0 OR btrim(value)='' THEN 'missing' ELSE 'invalid' END,'value',value);
   END IF;
   own:=NULL;
  END IF;
  CASE token->>'tag'
  WHEN 'LIN' THEN
   lines:=lines+1;selectors:=0;value:='';reference_count:=0;reference:=NULL;parent:=false;party:=false;
   IF token#>'{elements,1}' IS DISTINCT FROM jsonb_build_array(lines::text) OR coalesce(token#>'{elements,2}','[]') NOT IN('[]'::jsonb,'[""]'::jsonb) THEN hold:=coalesce(hold,'line_number');END IF;
   owner_key:=CASE WHEN nullif(token#>>'{elements,3,0}','') IS NOT NULL THEN jsonb_build_array(token#>'{elements,3,0}',token#>'{elements,3,3}')::text END;
   later:=owner_key IS NOT NULL AND seen ? owner_key;
   IF later AND code NOT IN('Z04','Z06','Z10') THEN hold:=coalesce(hold,'repeated_installation');END IF;
   IF NOT later THEN
    IF owner_key IS NOT NULL THEN seen:=seen||jsonb_build_object(owner_key,true);END IF;
    own:=jsonb_build_object('scope','object','messageReference',h#>>'{elements,1,0}','lineIndex',lines-1,'lineNumber',token#>>'{elements,1,0}','registerPosition',1,
     'firstLineIndex',(token->>'index')::int,'objectId',nullif(token#>>'{elements,3,0}',''),'identityAgency',nullif(token#>>'{elements,3,3}',''));
   END IF;
  WHEN 'CCI' THEN
   IF upper(btrim(token#>>'{elements,2,0}'))='Z13' THEN
    IF token#>'{elements,2}'<>'["Z13"]'::jsonb OR jsonb_array_length(token->'elements')<>3 OR token#>>'{elements,1,0}'<>'' THEN hold:=coalesce(hold,'subtype_form');END IF;
    IF lines=0 OR later OR parent THEN hold:=coalesce(hold,'subtype_position');END IF;
    selectors:=selectors+1;pending:=true;
   END IF;
  WHEN 'RFF' THEN
   parent:=true;
   IF token#>>'{elements,1,0}'='LI' AND NOT later THEN
    IF party THEN hold:=coalesce(hold,'reference_position');END IF;reference_count:=reference_count+1;reference:=coalesce(token#>>'{elements,1,1}','');
   END IF;
  WHEN 'NAD' THEN parent:=true;party:=true;
  ELSE NULL;
  END CASE;
 END LOOP;
 IF lines=0 THEN RETURN NULL;END IF;
 IF cardinality(faulty)=0 AND NOT several AND (SELECT count(DISTINCT r)<=1 FROM unnest(valid_reasons)r) THEN RETURN NULL;END IF;
 IF cardinality(faulty)=0 THEN hold:=coalesce(hold,'different_subtypes');END IF;
 RETURN jsonb_build_object('fieldCode','223','physicalCode',code,'parsedCode',code,'originalUNB',u,'messageReference',h#>>'{elements,1,0}','negativeScope','object','associationAssignedCode',h#>>'{elements,2,4}',
  'ownOccurrence',CASE WHEN hold IS NULL THEN faulty[1]->'occurrence' END,'faultyObjects',to_jsonb(faulty),'validObjects',to_jsonb(valid_objects),'heldReason',hold);
END $$;

-- The evidence of a subtype birth. The words and codes come from the frozen original guide in the evidence: the code for
-- a missing field is the one it already states, and the code for a wrong value is the next one in its list.
CREATE FUNCTION gridex_ediel_header_negative_birth.subtype_evidence_v1(e jsonb, classification jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
DECLARE guide jsonb:=e#>'{familyEdition,sourceProjection,catalog,ackConstraints}';codes jsonb:=guide->'allowedErc';missing_code text:=e#>>'{negativeField,ercCode}';invalid_code text;label text:=guide#>>'{fieldLabels,223}';objects jsonb;
BEGIN
 IF classification->'faultyObjects' IS NULL THEN RETURN '{}';END IF;
 IF classification->>'associationAssignedCode' IS DISTINCT FROM e#>>'{guide,associationAssignedCode}' THEN RAISE EXCEPTION 'assigned_prodat_negative_original_guide_required';END IF;
 IF classification->>'heldReason' IS NOT NULL THEN
  RETURN jsonb_build_object('negativeField',jsonb_build_object('fieldCode','223'),'ownOccurrence',NULL,'heldReason',classification->'heldReason','openObjects',classification->'validObjects');
 END IF;
 SELECT c INTO invalid_code FROM jsonb_array_elements_text(codes)WITH ORDINALITY x(c,i) WHERE i=1+(SELECT j FROM jsonb_array_elements_text(codes)WITH ORDINALITY y(d,j) WHERE d=missing_code);
 IF invalid_code IS NULL OR label IS NULL THEN RAISE EXCEPTION 'assigned_prodat_negative_original_guide_required';END IF;
 SELECT jsonb_agg(jsonb_build_object('fieldCode','223','ercCode',CASE o->>'fault' WHEN 'missing' THEN missing_code ELSE invalid_code END,
  'text',CASE o->>'fault' WHEN 'missing' THEN label||(guide->>'missingSuffix') ELSE rtrim(left((guide->>'invalidPrefix')||label||' '||(o->>'value'),(guide->>'textMax')::int)) END,
  'ownOccurrence',o->'occurrence') ORDER BY i) INTO objects FROM jsonb_array_elements(classification->'faultyObjects')WITH ORDINALITY x(o,i);
 RETURN jsonb_build_object('negativeField',(objects->0)-'ownOccurrence','negativeObjects',objects,'openObjects',classification->'validObjects');
END $$;

-- Several rejected installations in one APERAK: each has its own error group, in the order of the original. Returns the
-- message with the first group only, so that the existing check of the header and of one group still applies to it.
CREATE FUNCTION gridex_ediel_header_negative_birth.first_subtype_group_v1(t jsonb, objects jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE token jsonb;groups integer:=0;step integer:=0;own jsonb;kept jsonb;last_error integer;
BEGIN
 IF jsonb_array_length(objects)<1 OR (SELECT count(*) FROM jsonb_array_elements(t)x WHERE x->>'tag'='ERC')<>jsonb_array_length(objects) THEN RAISE EXCEPTION 'assigned_prodat_negative_223_own_object_required';END IF;
 FOR token IN SELECT x FROM jsonb_array_elements(t)x ORDER BY(x->>'index')::int LOOP
  IF token->>'tag'='ERC' THEN
   IF groups>0 AND step<>4 THEN RAISE EXCEPTION 'assigned_prodat_negative_223_own_object_required';END IF;
   own:=objects->groups;groups:=groups+1;step:=1;
   IF token#>'{elements,1}' IS DISTINCT FROM jsonb_build_array(own->>'ercCode','','260') THEN RAISE EXCEPTION 'assigned_prodat_negative_223_own_object_required';END IF;
  ELSIF groups>0 AND token->>'tag' NOT IN('UNT','UNZ') THEN
   step:=step+1;
   IF step=2 AND token->>'tag'='FTX' AND token#>'{elements,1}'='["AAO"]'::jsonb AND token#>'{elements,3}'=jsonb_build_array(own->>'fieldCode','','260') AND token#>'{elements,4}'=jsonb_build_array(own->>'text') THEN NULL;
   ELSIF step IN(3,4) AND token->>'tag'='RFF' AND token#>'{elements,1}' IN(jsonb_build_array('LI',own#>>'{ownOccurrence,lineItemReference}'),jsonb_build_array('Z07',own#>>'{ownOccurrence,objectId}')) THEN NULL;
   ELSE RAISE EXCEPTION 'assigned_prodat_negative_223_own_object_required';END IF;
  ELSIF token->>'tag'='UNT' AND step<>4 THEN RAISE EXCEPTION 'assigned_prodat_negative_223_own_object_required';END IF;
 END LOOP;
 -- Each group has both references: together they are as many as the installations, of each kind.
 IF EXISTS(SELECT FROM unnest(ARRAY['LI','Z07'])q WHERE(SELECT count(DISTINCT x#>>'{elements,1,1}') FROM jsonb_array_elements(t)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'=q)<>jsonb_array_length(objects)) THEN RAISE EXCEPTION 'assigned_prodat_negative_223_own_object_required';END IF;
 SELECT (x->>'index')::int INTO last_error FROM jsonb_array_elements(t)x WHERE x->>'tag'='ERC' ORDER BY 1 OFFSET 1 LIMIT 1;
 SELECT jsonb_agg(x ORDER BY(x->>'index')::int) INTO kept FROM jsonb_array_elements(t)x WHERE last_error IS NULL OR(x->>'index')::int<last_error OR x->>'tag' IN('UNT','UNZ');
 RETURN kept;
END $$;

-- What the system cannot answer goes to a person at once, with the time the answer is due. One task per message.
CREATE FUNCTION gridex_ediel_header_negative_birth.subtype_task_v1(m public.ediel_messages, e jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE due timestamptz;held boolean:=e ? 'heldReason';ids text;
BEGIN
 IF NOT held AND jsonb_array_length(coalesce(e->'openObjects','[]'))=0 THEN RETURN;END IF;
 -- A notice of assigned supply or reception gets its own task from the supply reception.
 IF held AND EXISTS(SELECT FROM gridex_received_sources.supply_reception_objects_v1(m.raw_payload)) THEN RETURN;END IF;
 IF gridex_ediel_rules.param('ACK-FRIST-30MIN','enhet',m.message_received_at)#>>'{}' IS DISTINCT FROM 'minuter' THEN RAISE EXCEPTION 'assigned_prodat_subtype_answer_time_unit';END IF;
 due:=m.message_received_at+make_interval(mins=>(gridex_ediel_rules.param('ACK-FRIST-30MIN','langd',m.message_received_at)#>>'{}')::int);
 SELECT string_agg(coalesce(o->>'objectId','rad '||(o->>'lineNumber')),', ' ORDER BY i) INTO ids FROM jsonb_array_elements(e->'openObjects')WITH ORDINALITY x(o,i) WHERE i<=20;
 INSERT INTO public.customer_operation_tasks(company_id,task_type,status,priority,title,description,due_at,metadata)
 VALUES(m.company_id,'ediel_subtype_review','open',CASE WHEN m.environment='production' THEN 'critical' ELSE 'high' END,
  CASE WHEN held THEN 'Avgör ett meddelande med oklara undertyper' ELSE 'Hantera rätta anläggningar i ett delvis avvisat meddelande' END||CASE WHEN m.environment='test' THEN ' (test)' ELSE '' END,
  'PRODAT '||m.message_code||' med referens '||coalesce(m.external_reference,'okänd')||'. '||CASE WHEN held THEN CASE e->>'heldReason' WHEN 'different_subtypes' THEN 'Anläggningarna har olika undertyper. ' ELSE 'Undertypen (fält 223) kan inte avgöras säkert. ' END
   ||'Systemet har sparat meddelandet men svarar inte och ändrar inget hos någon kund. Avgör svaret på meddelandet.'
   ELSE 'Anläggningar utan giltig undertyp avvisas automatiskt. De andra är inte behandlade och inget är ändrat hos någon kund: '||coalesce(ids,'')||CASE WHEN jsonb_array_length(e->'openObjects')>20 THEN ' med flera' ELSE '' END||'.' END
   ||' Svar ska vara sänt senast '||to_char(due AT TIME ZONE 'Europe/Stockholm','YYYY-MM-DD HH24:MI')||' svensk tid.',
  due,jsonb_build_object('createdBy','ediel_subtype_review','edielMessageId',m.id,'heldReason',e->'heldReason','openInstallations',jsonb_array_length(coalesce(e->'openObjects','[]'))));
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_header_negative_birth.classify_subtypes_v1(text),gridex_ediel_header_negative_birth.subtype_evidence_v1(jsonb,jsonb),gridex_ediel_header_negative_birth.first_subtype_group_v1(jsonb,jsonb),
 gridex_ediel_header_negative_birth.subtype_task_v1(public.ediel_messages,jsonb) FROM PUBLIC,anon,authenticated,service_role;

SELECT pg_temp.swap_v1('gridex_ediel_header_negative_birth.create_v1(uuid,text,uuid,uuid,uuid,text,text)'::regprocedure,
 $old$classification:=gridex_ediel_header_negative_birth.classify_v1(expected_raw);$old$,
 $new$classification:=coalesce(gridex_ediel_header_negative_birth.classify_v1(expected_raw),gridex_ediel_header_negative_birth.classify_subtypes_v1(expected_raw));$new$);
SELECT pg_temp.swap_v1('gridex_ediel_header_negative_birth.create_v1(uuid,text,uuid,uuid,uuid,text,text)'::regprocedure,
 $old$  e:=e||jsonb_build_object('sourceMessageId',m.id,$old$,
 $new$  e:=e||gridex_ediel_header_negative_birth.subtype_evidence_v1(e,classification);
  e:=e||jsonb_build_object('sourceMessageId',m.id,$new$);
SELECT pg_temp.swap_v1('gridex_ediel_header_negative_birth.create_v1(uuid,text,uuid,uuid,uuid,text,text)'::regprocedure,
 $old$SET status='consumed' WHERE source_message_id=m.id RETURNING * INTO r;$old$,
 $new$SET status='consumed' WHERE source_message_id=m.id RETURNING * INTO r;
  PERFORM gridex_ediel_header_negative_birth.subtype_task_v1(m,e);$new$);
SELECT pg_temp.swap_v1('gridex_ediel_common_header.capture_source()'::regprocedure,
 $old$r.observed_at,'ready',NULL,r.evidence$old$,
 $new$r.observed_at,CASE WHEN r.evidence ? 'heldReason' THEN 'held' ELSE 'ready' END,r.evidence->>'heldReason',r.evidence$new$);
SELECT pg_temp.swap_v1('gridex_ediel_header_negative_birth.assert_ack_v1(public.ediel_messages,jsonb)'::regprocedure,
 $old$BEGIN
 SELECT * INTO source$old$,
 $new$BEGIN
 IF e ? 'heldReason' OR field IS NULL THEN RAISE EXCEPTION 'assigned_prodat_negative_ack_scope_required';END IF;
 IF e ? 'negativeObjects' THEN t:=gridex_ediel_header_negative_birth.first_subtype_group_v1(t,e->'negativeObjects');END IF;
 SELECT * INTO source$new$);

-- A task without a customer is true only when it carries the message it concerns. Built on the present condition.
DO $check$
DECLARE v_existing text;
BEGIN
 SELECT pg_get_expr(c.conbin,c.conrelid) INTO STRICT v_existing FROM pg_constraint c
  WHERE c.conrelid='public.customer_operation_tasks'::regclass AND c.conname='customer_operation_tasks_customer_id_state_check';
 EXECUTE format($sql$ALTER TABLE public.customer_operation_tasks DROP CONSTRAINT customer_operation_tasks_customer_id_state_check,
  ADD CONSTRAINT customer_operation_tasks_customer_id_state_check CHECK (%s
  OR (company_id IS NOT NULL AND task_type='ediel_subtype_review' AND (metadata->>'createdBy') IS NOT DISTINCT FROM 'ediel_subtype_review' AND (metadata->>'edielMessageId') IS NOT NULL)) NOT VALID$sql$,v_existing);
 ALTER TABLE public.customer_operation_tasks VALIDATE CONSTRAINT customer_operation_tasks_customer_id_state_check;
END $check$;

DROP FUNCTION pg_temp.swap_v1(regprocedure,text,text);
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
