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

-- R44.5.6 1.14: up to 999 installations in one PRODAT.
-- Reading a file character by character took seconds for a few hundred installations. This reads the common case with
-- whole-string operations. It answers only when the result is certain; NULL sends the file to the unchanged reader, which
-- alone decides what is refused. A test compares both for many files.
CREATE FUNCTION gridex_utilts_binding.wire_tokens_by_split_v1(p_body text, component_sep text, data_sep text, release_char text, terminator text, max_segments integer, max_lines integer)
    RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE marks text:=chr(1)||chr(2)||chr(3)||chr(4);body text:=p_body;released boolean:=strpos(p_body,release_char)>0;segments text[];result jsonb;
BEGIN
 IF body IS NULL OR body<>translate(body,marks,'') THEN RETURN NULL;END IF;
 IF released THEN
  body:=replace(replace(replace(replace(body,release_char||release_char,chr(1)),release_char||component_sep,chr(2)),release_char||data_sep,chr(3)),release_char||terminator,chr(4));
  IF strpos(body,release_char)>0 THEN RETURN NULL;END IF;
 END IF;
 IF right(body,1)<>terminator THEN RETURN NULL;END IF;
 segments:=string_to_array(left(body,-1),terminator);
 IF cardinality(segments) NOT BETWEEN 1 AND max_segments
  OR EXISTS(SELECT FROM unnest(segments)s WHERE s!~'^[A-Z]{3}' OR substr(s,4,1) NOT IN('',data_sep) OR left(s,3)='UNA' OR right(s,1) IN(' ',E'\t'))
  OR (SELECT count(*) FROM unnest(segments)s WHERE left(s,3)='LIN')>max_lines THEN RETURN NULL;END IF;
 SELECT jsonb_agg(jsonb_build_object('index',i-1,'tag',left(s,3),'elements',own.elements) ORDER BY i),bool_or(own.large) INTO result,released
 FROM unnest(segments)WITH ORDINALITY x(s,i) CROSS JOIN LATERAL (
  SELECT jsonb_agg(CASE WHEN e='' THEN '[""]'::jsonb WHEN released AND e<>translate(e,marks,'')
    THEN to_jsonb((SELECT array_agg(replace(replace(replace(replace(c,chr(1),release_char),chr(2),component_sep),chr(3),data_sep),chr(4),terminator) ORDER BY k) FROM unnest(string_to_array(e,component_sep))WITH ORDINALITY y(c,k)))
    ELSE to_jsonb(string_to_array(e,component_sep)) END ORDER BY j) elements,
   count(*)>128 OR bool_or(length(e)>4096 OR length(e)-length(replace(e,component_sep,''))>127) large
  FROM unnest(string_to_array(s,data_sep))WITH ORDINALITY z(e,j)) own;
 RETURN CASE WHEN released THEN NULL ELSE result END;
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.wire_tokens_by_split_v1(text,text,text,text,text,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
SELECT pg_temp.swap_v1('gridex_utilts_binding.wire_tokens_v1(text)'::regprocedure,$old$ chars:=string_to_array(body,NULL);$old$,
 $new$ elements:=gridex_utilts_binding.wire_tokens_by_split_v1(body,component_sep,data_sep,release_char,terminator,100000,4096);
 IF elements IS NOT NULL THEN RETURN elements;END IF;elements:='[]';
 chars:=string_to_array(body,NULL);$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.wire_tokens_bounded_v1(text,integer)'::regprocedure,$old$ chars:=string_to_array(body,NULL);$old$,
 $new$ elements:=gridex_utilts_binding.wire_tokens_by_split_v1(body,component_sep,data_sep,release_char,terminator,65536,p_max_lines);
 IF elements IS NOT NULL THEN RETURN elements;END IF;elements:='[]';
 chars:=string_to_array(body,NULL);$new$);

-- The envelope reader only uses the first segment, the UNB and UNH segments and an unfinished end. The rest is left out before it reads.
CREATE FUNCTION gridex_ediel_technical_ack.envelope_segments_v1(p_body text, release_char text, terminator text) RETURNS text
    LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT CASE WHEN p_body<>translate(p_body,chr(1)||chr(4),'') THEN p_body ELSE (
  SELECT replace(replace(string_agg(s,terminator ORDER BY i),chr(4),release_char||terminator),chr(1),release_char||release_char)
  FROM (SELECT s,i,count(*) OVER() last,min(i) FILTER(WHERE btrim(s,E' \t')<>'') OVER() first
   FROM unnest(string_to_array(replace(replace(p_body,release_char||release_char,chr(1)),release_char||terminator,chr(4)),terminator))WITH ORDINALITY x(s,i))own
  WHERE i=last OR i=first OR left(ltrim(s,E' \t'),3) IN('UNB','UNH')) END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_technical_ack.envelope_segments_v1(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
SELECT pg_temp.swap_v1('gridex_ediel_technical_ack.envelope(text)'::regprocedure,
 $old$body:=replace(replace(body,E'\r\n',''),E'\n','');chars:=$old$,
 $new$body:=gridex_ediel_technical_ack.envelope_segments_v1(replace(replace(body,E'\r\n',''),E'\n',''),release_char,terminator);chars:=$new$);

-- The number of installations follows the message itself: 1 to 999 lines. The size limits follow from that number.
SELECT pg_temp.swap_v1('gridex_prodat_object_batch.source_v1(uuid,uuid,uuid)'::regprocedure,'NOT BETWEEN 2 AND 16','NOT BETWEEN 2 AND 999');
SELECT pg_temp.swap_v1('gridex_prodat_object_batch.completed_v1(uuid,uuid,uuid,uuid,jsonb)'::regprocedure,'NOT BETWEEN 2 AND 16','NOT BETWEEN 2 AND 999');
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,'NOT BETWEEN 1 AND 16','NOT BETWEEN 1 AND 999');
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,'octet_length(p_facts_text)>262144','octet_length(p_facts_text)>8388608');
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,'octet_length(p_ignored_fields_text)>262144','octet_length(p_ignored_fields_text)>8388608');
ALTER TABLE gridex_received_sources.prodat_ignored_field_facets DROP CONSTRAINT prodat_ignored_field_facets_fields_text_check,
 ADD CONSTRAINT prodat_ignored_field_facets_fields_text_check CHECK (octet_length(fields_text)<=8388608);

-- The lines (LIN) are looked up once for the whole message. Before, every field and every installation read the whole file.
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,'line jsonb;digest text;','line jsonb;lines jsonb;digest text;');
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,'jsonb_array_length(fields)>8192','jsonb_array_length(fields)>65536');
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,
 'FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP',
 $new$SELECT jsonb_agg(t ORDER BY (t->>'index')::integer) INTO lines FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN';
  FOR field IN SELECT value FROM jsonb_array_elements(fields) LOOP$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,
 $old$SELECT t INTO line FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND (SELECT count(*) FROM jsonb_array_elements(tokens) prior WHERE prior->>'tag'='LIN' AND (prior->>'index')::integer<(t->>'index')::integer)=(occ->>'lineIndex')::integer;$old$,
 $new$line:=CASE WHEN (occ->>'lineIndex')::integer>=0 THEN lines->(occ->>'lineIndex')::integer END;$new$);
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,'tokens jsonb;lin jsonb;','tokens jsonb;lines jsonb;lin jsonb;');
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,
 $old$ FOR own IN SELECT o FROM jsonb_array_elements(facts->'objects') o LOOP$old$,
 $new$ SELECT coalesce(jsonb_agg(t ORDER BY (t->>'index')::integer),'[]') INTO lines FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN';
 FOR own IN SELECT o FROM jsonb_array_elements(facts->'objects') o LOOP$new$);
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,
 $old$SELECT t INTO lin FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND t#>>'{elements,1,0}'=scope$old$,$new$SELECT t INTO lin FROM jsonb_array_elements(lines) t WHERE t#>>'{elements,1,0}'=scope$new$);

-- The own application of every installation is compared through a lookup on its whole scope, with the same outcome.
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_application_v1(text,jsonb,jsonb,jsonb)'::regprocedure,$old$seen jsonb:='[]';state text;$old$,$new$seen jsonb:='{}';registers jsonb;negative jsonb;state text;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_application_v1(text,jsonb,jsonb,jsonb)'::regprocedure,
 $old$ FOR object IN SELECT e FROM jsonb_array_elements(facet->'objects')e LOOP$old$,
 $new$ SELECT coalesce(jsonb_object_agg((e-'disposition'-'reasons')::text,e),'{}') INTO registers FROM jsonb_array_elements(facts#>'{registerValidation,objects}')e;
 -- Two installations with the same scope can never be told apart.
 IF (SELECT count(*) FROM jsonb_object_keys(registers))<>jsonb_array_length(facet->'objects') THEN RETURN false;END IF;
 SELECT coalesce(jsonb_object_agg(CASE WHEN e->>'scope'='message' THEN 'message' ELSE coalesce((e->'lineIndex')::text,'') END,true),'{}') INTO negative FROM jsonb_array_elements(coalesce(response->'responses','[]'))e WHERE e->>'ercCode'<>'100';
 FOR object IN SELECT e FROM jsonb_array_elements(facet->'objects')e LOOP$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_application_v1(text,jsonb,jsonb,jsonb)'::regprocedure,$old$seen@>jsonb_build_array(scope) THEN RETURN false;END IF;
  seen:=seen||jsonb_build_array(scope);
  SELECT e INTO reg FROM jsonb_array_elements(facts#>'{registerValidation,objects}')e WHERE e-'disposition'-'reasons'=scope;$old$,$new$seen ? scope::text THEN RETURN false;END IF;
  seen:=jsonb_set(seen,ARRAY[scope::text],'true');
  reg:=registers->(scope::text);$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_application_v1(text,jsonb,jsonb,jsonb)'::regprocedure,$old$EXISTS(SELECT FROM jsonb_array_elements(coalesce(response->'responses','[]'))e WHERE e->>'ercCode'<>'100'
     AND(e->>'scope'='message' OR e->'lineIndex'=object#>'{registers,0,segmentIndex}')) THEN$old$,$new$(negative ? 'message' OR negative ? coalesce((object#>'{registers,0,segmentIndex}')::text,'')) THEN$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_application_v1(text,jsonb,jsonb,jsonb)'::regprocedure,$old$EXISTS(SELECT FROM jsonb_array_elements(facts#>'{registerValidation,objects}')e WHERE NOT seen@>jsonb_build_array(e-'disposition'-'reasons'))$old$,$new$EXISTS(SELECT FROM jsonb_object_keys(registers)own WHERE NOT seen ? own)$new$);

-- One reading of the message serves all its installations. Same text and same checks as before, read once.
SELECT pg_temp.swap_v1('gridex_received_sources.supply_wire_v1(text)'::regprocedure,$old$objects jsonb:='[]';$old$,$new$objects jsonb[]:='{}';$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.supply_wire_v1(text)'::regprocedure,$old$IF obj IS NOT NULL THEN objects:=objects||jsonb_build_array(obj); END IF;$old$,$new$IF obj IS NOT NULL THEN objects:=array_append(objects,obj); END IF;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.supply_wire_v1(text)'::regprocedure,$old$IF obj IS NOT NULL THEN objects:=objects||jsonb_build_array(obj);END IF;$old$,$new$IF obj IS NOT NULL THEN objects:=array_append(objects,obj);END IF;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.supply_wire_v1(text)'::regprocedure,'jsonb_array_length(objects)=0','cardinality(objects)=0');
SELECT pg_temp.swap_v1('gridex_received_sources.supply_wire_v1(text)'::regprocedure,$old$jsonb_build_object('objects',objects)$old$,$new$jsonb_build_object('objects',to_jsonb(objects))$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.normal_switch_wire_v1(text)'::regprocedure,$old$objects jsonb:='[]';seen text[]:=ARRAY[]::text[];key text;$old$,$new$objects jsonb[]:='{}';seen jsonb:='{}';lines jsonb;counts jsonb;key text;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.normal_switch_wire_v1(text)'::regprocedure,$old$ FOR own IN SELECT o FROM jsonb_array_elements(w->'objects') o LOOP
  SELECT t INTO lin FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND t#>>'{elements,1,0}'=own->>'line';$old$,$new$ SELECT jsonb_agg(t) INTO tokens FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN';
 SELECT jsonb_object_agg(line,t) INTO lines FROM (SELECT DISTINCT ON (t#>>'{elements,1,0}') t#>>'{elements,1,0}' line,t FROM jsonb_array_elements(tokens) WITH ORDINALITY v(t,n) WHERE t#>>'{elements,1,0}' IS NOT NULL ORDER BY t#>>'{elements,1,0}',n) x;
 SELECT jsonb_object_agg(identity,n) INTO counts FROM (SELECT jsonb_build_array(t#>>'{elements,3,0}',t#>>'{elements,3,3}')::text identity,count(*) n FROM jsonb_array_elements(tokens) t WHERE t#>>'{elements,3,0}' IS NOT NULL AND t#>>'{elements,3,3}' IS NOT NULL GROUP BY 1) x;
 FOR own IN SELECT o FROM jsonb_array_elements(w->'objects') o LOOP
  lin:=lines->(own->>'line');$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.normal_switch_wire_v1(text)'::regprocedure,$old$IF key=ANY(seen) THEN CONTINUE;END IF;
  seen:=array_append(seen,key);
  objects:=objects||jsonb_build_array(own||jsonb_build_object('identityAgency',lin#>>'{elements,3,3}',
   'registerCount',(SELECT count(*) FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='LIN' AND t#>>'{elements,3,0}'=own->>'point' AND t#>>'{elements,3,3}'=lin#>>'{elements,3,3}')));$old$,$new$IF seen ? key THEN CONTINUE;END IF;
  seen:=seen||jsonb_build_object(key,true);
  objects:=array_append(objects,own||jsonb_build_object('identityAgency',lin#>>'{elements,3,3}','registerCount',coalesce((counts->>key)::integer,0)));$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.normal_switch_wire_v1(text)'::regprocedure,$old$jsonb_build_object('objects',objects)$old$,$new$jsonb_build_object('objects',to_jsonb(objects))$new$);

-- The reader of one installation, given the segments that concern it. Its text is the existing reader's own.
CREATE FUNCTION pg_temp.variant_v1(target regprocedure, swaps text[]) RETURNS void LANGUAGE plpgsql AS $variant$
DECLARE definition text:=pg_get_functiondef(target);i integer;
BEGIN
 FOR i IN 1..array_length(swaps,1) LOOP
  IF length(definition)-length(replace(definition,swaps[i][1],''))<>length(swaps[i][1]) THEN RAISE EXCEPTION 'prodat_receive_original_function_changed:%:%',target,i;END IF;
  definition:=replace(definition,swaps[i][1],swaps[i][2]);
 END LOOP;
 EXECUTE definition;
END $variant$;
SELECT pg_temp.variant_v1('gridex_received_sources.supply_wire_for_scope_v1(text,jsonb)'::regprocedure,ARRAY[
 ['supply_wire_for_scope_v1(raw text, scope jsonb)','supply_wire_from_segments_v1(tokens jsonb, scope jsonb)'],
 ['tokens jsonb:=gridex_received_sources.closure_wire_tokens_v2(raw);t jsonb;','t jsonb;']]);
CREATE FUNCTION gridex_received_sources.supply_wires_for_scopes_v1(raw text, objects jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
-- The own reading of every installation, by the segment index of its first line. The segments are read once.
DECLARE tokens jsonb[];shared jsonb[];lines integer[];next_line jsonb;place jsonb;object jsonb;first_index text;readings jsonb:='{}';own jsonb[];
BEGIN
 SELECT array_agg(t ORDER BY (t->>'index')::integer) INTO tokens FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(raw))t;
 SELECT array_agg(n ORDER BY n) INTO lines FROM unnest(tokens) WITH ORDINALITY v(t,n) WHERE t->>'tag'='LIN';
 IF lines IS NULL THEN RETURN readings;END IF;
 SELECT jsonb_object_agg(tokens[lines[k]]->>'index',jsonb_build_array(lines[k],coalesce(lines[k+1],cardinality(tokens)))) INTO place FROM generate_subscripts(lines,1) k;
 shared:=tokens[1:lines[1]-1]||ARRAY(SELECT t FROM unnest(tokens) WITH ORDINALITY v(t,n) WHERE n>lines[1] AND t->>'tag' IN('UNH','BGM'));
 FOR object IN SELECT o FROM jsonb_array_elements(objects)o LOOP
  first_index:=object#>>'{registers,0,segmentIndex}';
  IF first_index IS NULL OR NOT place ? first_index THEN CONTINUE;END IF;
  own:=shared||tokens[(place->first_index->>0)::integer:(place->first_index->>1)::integer]
   ||ARRAY(SELECT tokens[(place->(r->>'segmentIndex')->>0)::integer] FROM jsonb_array_elements(object->'registers')WITH ORDINALITY v(r,n) WHERE n>1 AND place ? (r->>'segmentIndex'));
  readings:=readings||jsonb_build_object(first_index,gridex_received_sources.supply_wire_from_segments_v1(to_jsonb(own),object));
 END LOOP;
 RETURN readings;
END $$;

-- Each effect reads its own installation. Before, a message with several endings was judged as a whole for each of them.
SELECT pg_temp.swap_v1('gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)'::regprocedure,
 'wire:=gridex_received_sources.normal_switch_wire_v1(m.raw_payload);','wire:=gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,p_scope);');
-- The same effects when the caller already holds the locked message, its admitted decision and the reading.
SELECT pg_temp.variant_v1(('gridex_received_sources.'||kind||'_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)')::regprocedure,ARRAY[
 [kind||'_scope_effect_v1(',kind||'_scope_effect_read_v1('],
 ['p_canonical_id uuid)','p_canonical_id uuid, p_wire jsonb, p_objects integer)'],
 ['IF gridex_received_sources.require_supply_scope_admission_v1(p_company_id,p_source_message_id,p_scope) IS DISTINCT FROM p_canonical_id THEN RAISE EXCEPTION ''supply_scoped_canonical_assessment_changed'';END IF;',''],
 ['IF jsonb_array_length(gridex_received_sources.require_prodat_application_objects_v1(p_company_id,p_source_message_id)->''objects'')>1 THEN','IF p_objects>1 THEN'],
 ['wire:=gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,p_scope);','wire:=p_wire;']])
 FROM unnest(ARRAY['normal_switch','other_supply'])kind;

SELECT pg_temp.variant_v1('gridex_bilateral_prodat.apply_supply_before_h_v1(uuid,uuid,uuid)'::regprocedure,ARRAY[
 ['applied_count integer:=0;','applied_count integer:=0;wires jsonb;points text[];'],
 [' -- Lock the whole discoverable source cohort',' wires:=gridex_received_sources.supply_wires_for_scopes_v1(m.raw_payload,application->''objects'');
 SELECT array_agg(o->>''objectId'') INTO points FROM jsonb_array_elements(application->''objects'')o;
 -- Lock the whole discoverable source cohort'],
 ['EXISTS(SELECT FROM jsonb_array_elements(application->''objects'')o WHERE o->>''objectId''=(SELECT p.ediel_metering_point_id FROM public.metering_points p WHERE p.id=s.metering_point_id AND p.company_id=s.company_id))','(SELECT p.ediel_metering_point_id FROM public.metering_points p WHERE p.id=s.metering_point_id AND p.company_id=s.company_id)=ANY(points)'],
 ['UNION SELECT p.source_message_id FROM public.customer_supply_periods p JOIN public.metering_points mp ON mp.id=p.metering_point_id AND mp.company_id=p.company_id WHERE p.company_id=m.company_id AND EXISTS(SELECT FROM jsonb_array_elements(application->''objects'')o WHERE o->>''objectId''=mp.ediel_metering_point_id)','UNION SELECT p.source_message_id FROM public.customer_supply_periods p JOIN public.metering_points mp ON mp.id=p.metering_point_id AND mp.company_id=p.company_id WHERE p.company_id=m.company_id AND mp.ediel_metering_point_id=ANY(points)'],
 ['UNION SELECT p.source_end_message_id FROM public.customer_supply_periods p JOIN public.metering_points mp ON mp.id=p.metering_point_id AND mp.company_id=p.company_id WHERE p.company_id=m.company_id AND EXISTS(SELECT FROM jsonb_array_elements(application->''objects'')o WHERE o->>''objectId''=mp.ediel_metering_point_id)','UNION SELECT p.source_end_message_id FROM public.customer_supply_periods p JOIN public.metering_points mp ON mp.id=p.metering_point_id AND mp.company_id=p.company_id WHERE p.company_id=m.company_id AND mp.ediel_metering_point_id=ANY(points)'],
 -- The message is locked and its decision was just read as a whole; it is read once more before anything is saved.
 ['IF gridex_received_sources.prodat_application_object_accepted_v1(m.company_id,m.id,canonical,scope) IS NOT TRUE THEN','IF entry->>''applicationDecision'' IS DISTINCT FROM ''accepted'' THEN'],
 ['IF(SELECT count(*) FROM jsonb_array_elements(application->''objects'')o WHERE o->>''objectId''=scope->>''objectId'')<>1 THEN','IF coalesce(cardinality(array_positions(points,scope->>''objectId'')),0)<>1 OR scope->>''objectId'' IS NULL THEN'],
 ['wire:=gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,scope);','wire:=nullif(wires->(scope#>>''{registers,0,segmentIndex}''),''null''::jsonb);'],
 ['gridex_received_sources.normal_switch_scope_effect_v1(m.company_id,m.id,p_actor_user_id,scope,coalesce(source_ids,ARRAY[]::uuid[]),canonical)','gridex_received_sources.normal_switch_scope_effect_read_v1(m.company_id,m.id,p_actor_user_id,scope,coalesce(source_ids,ARRAY[]::uuid[]),canonical,wire,cardinality(points))'],
 ['gridex_received_sources.other_supply_scope_effect_v1(m.company_id,m.id,p_actor_user_id,scope,coalesce(source_ids,ARRAY[]::uuid[]),canonical)','gridex_received_sources.other_supply_scope_effect_read_v1(m.company_id,m.id,p_actor_user_id,scope,coalesce(source_ids,ARRAY[]::uuid[]),canonical,wire,cardinality(points))'],
 [' -- No object was applied: preserve',' IF gridex_received_sources.require_prodat_application_objects_v1(m.company_id,m.id) IS DISTINCT FROM application THEN RAISE EXCEPTION ''supply_scoped_canonical_assessment_changed'';END IF;
 -- No object was applied: preserve']]);
SELECT pg_temp.variant_v1('gridex_received_sources.committed_supply_effects_v1(uuid,uuid,integer[])'::regprocedure,ARRAY[
 ['wire jsonb;effect jsonb;','wire jsonb;effect jsonb;wires jsonb;objects jsonb;parts jsonb;'],
 [' FOR r IN SELECT stored.*',' wires:=gridex_received_sources.supply_wires_for_scopes_v1(m.raw_payload,f.application_facts_text::jsonb->''objects'');
 SELECT jsonb_object_agg((o-''applicationDecision''-''reasonCodes'')::text,o) INTO objects FROM jsonb_array_elements(f.application_facts_text::jsonb->''objects'')o;
 SELECT jsonb_object_agg(part->>''effectReceiptId'',part) INTO parts FROM jsonb_array_elements(p.partition_text::jsonb)part WHERE part->>''effectReceiptId'' IS NOT NULL;
 FOR r IN SELECT stored.*'],
 ['wire:=gridex_received_sources.supply_wire_for_scope_v1(m.raw_payload,r.object_scope);','wire:=wires->(r.object_scope#>>''{registers,0,segmentIndex}'');'],
 ['SELECT o INTO own FROM jsonb_array_elements(f.application_facts_text::jsonb->''objects'')o WHERE o-''applicationDecision''-''reasonCodes''=r.object_scope;','own:=objects->(r.object_scope::text);'],
 ['OR NOT EXISTS(SELECT FROM jsonb_array_elements(p.partition_text::jsonb)part WHERE part->''object''=r.object_scope AND part->>''disposition''=''applied'' AND part->>''effectReceiptId''=r.id::text AND part->>''effectFactsHash''=r.effect_hash)','OR (parts#>ARRAY[r.id::text,''object'']=r.object_scope AND parts#>>ARRAY[r.id::text,''disposition'']=''applied'' AND parts#>>ARRAY[r.id::text,''effectFactsHash'']=r.effect_hash) IS NOT TRUE']]);
REVOKE ALL ON FUNCTION gridex_received_sources.supply_wire_from_segments_v1(jsonb,jsonb),gridex_received_sources.supply_wires_for_scopes_v1(text,jsonb),
 gridex_received_sources.normal_switch_scope_effect_read_v1(uuid,uuid,uuid,jsonb,uuid[],uuid,jsonb,integer),
 gridex_received_sources.other_supply_scope_effect_read_v1(uuid,uuid,uuid,jsonb,uuid[],uuid,jsonb,integer) FROM PUBLIC,anon,authenticated,service_role;
-- The same admission reads the decision once, not twice.
SELECT pg_temp.swap_v1('gridex_received_sources.require_supply_scope_admission_v1(uuid,uuid,jsonb)'::regprocedure,
 'OR gridex_received_sources.prodat_application_object_accepted_v1(c,source_id,a.id,scope) IS NOT TRUE',
 'OR (application->>''headerDecision''=''accepted'' AND EXISTS(SELECT FROM jsonb_array_elements(application->''objects'')e WHERE e->>''applicationDecision''=''accepted'' AND e-''applicationDecision''-''reasonCodes''=scope)) IS NOT TRUE');

-- The receipts for Z04A and Z04D read the original once, not once for each installation.
SELECT pg_temp.swap_v1('public.ediel_record_supply_reception_v1(uuid,uuid,text,text,timestamptz,boolean,boolean)'::regprocedure,$old$    FOR v_scope IN SELECT o - 'applicationDecision' - 'reasonCodes' FROM jsonb_array_elements(v_application -> 'objects') o
      WHERE o ->> 'applicationDecision' = 'accepted' LOOP
      SELECT o.* INTO v_own FROM gridex_received_sources.supply_reception_objects_v1(m.raw_payload) o
        WHERE o.first_line = (v_scope #>> '{registers,0,segmentIndex}')::integer;
      CONTINUE WHEN NOT FOUND;$old$,$new$    FOR v_own IN SELECT o.*, x.v - 'applicationDecision' - 'reasonCodes' AS own_scope FROM jsonb_array_elements(v_application -> 'objects') WITH ORDINALITY x(v, n)
      JOIN gridex_received_sources.supply_reception_objects_v1(m.raw_payload) o ON o.first_line = (x.v #>> '{registers,0,segmentIndex}')::integer
      WHERE x.v ->> 'applicationDecision' = 'accepted' ORDER BY x.n LOOP
      v_scope := v_own.own_scope;$new$);

-- The sizes one PRODAT with 999 installations needs, for the file and for each saved decision about it.
SELECT pg_temp.swap_v1('gridex_ediel_common_header.capture_source()'::regprocedure,$old$octet_length(NEW.raw_payload)>262144$old$,$new$octet_length(NEW.raw_payload)>1048576$new$);
SELECT pg_temp.swap_v1('gridex_ediel_header_negative_birth.classify_utilts_missing_bgm_v1(text)'::regprocedure,$old$octet_length(raw)>262144$old$,$new$octet_length(raw)>1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_z04h_identity_scope_v1(text,jsonb)'::regprocedure,$old$octet_length(raw)>262144$old$,$new$octet_length(raw)>1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.rejected_z04h_raw_segment_v1(text,integer)'::regprocedure,$old$octet_length(raw)>262144 OR wanted NOT BETWEEN 0 AND 4095$old$,$new$octet_length(raw)>1048576 OR wanted NOT BETWEEN 0 AND 65535$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.wire_tokens_bounded_v1(text,integer)'::regprocedure,$old$octet_length(p_raw)>262144$old$,$new$octet_length(p_raw)>1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.wire_tokens_bounded_v1(text,integer)'::regprocedure,$old$segment_count>=4096$old$,$new$segment_count>=65536$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_object_assessment(uuid,text,uuid,text,uuid,text)'::regprocedure,$old$octet_length(p_facts_text)>262144$old$,$new$octet_length(p_facts_text)>8388608$new$);
SELECT pg_temp.swap_v1('gridex_prodat_object_batch.require_wire_projection_v1(text,jsonb,jsonb,text,uuid)'::regprocedure,$old$octet_length(ignored.fields_text)>262144$old$,$new$octet_length(ignored.fields_text)>8388608$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_validation_before_reference_profile_v1(uuid,text,uuid,text,text)'::regprocedure,$old$octet_length(p_facts_text)>65536$old$,$new$octet_length(p_facts_text)>8388608$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_validation_before_reference_profile_v1(uuid,text,uuid,text,text)'::regprocedure,$old$!~ '^[0-9]{1,4}$'$old$,$new$!~ '^[0-9]{1,5}$'$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_validation_before_reference_profile_v1(uuid,text,uuid,text,text)'::regprocedure,$old$(reg->>key)::int>=8192$old$,$new$(reg->>key)::int>=65536$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$octet_length(p_response_facts_text)>524288$old$,$new$octet_length(p_response_facts_text)>8388608$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$octet_length(p_source_function_facts_text)>524288$old$,$new$octet_length(p_source_function_facts_text)>8388608$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$octet_length(p_application_facts_text)>524288$old$,$new$octet_length(p_application_facts_text)>8388608$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.open_object_selection_snapshot(uuid,text,timestamptz)'::regprocedure,$old$max_payload<=262144$old$,$new$max_payload<=1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.selection_body_v2(uuid,text,timestamptz,timestamptz)'::regprocedure,$old$max_payload<=262144$old$,$new$max_payload<=1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.selection_body_v3(uuid,text,timestamptz,timestamptz,text)'::regprocedure,$old$max_payload<=262144$old$,$new$max_payload<=1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.selection_body_v4(uuid,text,timestamptz,timestamptz,text[])'::regprocedure,$old$max_payload<=262144$old$,$new$max_payload<=1048576$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.selection_body_v5(uuid,text,timestamptz,timestamptz,text[])'::regprocedure,$old$max_payload<=262144$old$,$new$max_payload<=1048576$new$);
DO $all$BEGIN EXECUTE replace(pg_get_functiondef('gridex_received_sources.open_snapshot(uuid,text,timestamptz)'::regprocedure),$old$totals.max_bytes<=262144$old$,$new$totals.max_bytes<=1048576$new$);END $all$;
ALTER TABLE gridex_received_sources.validation_assessments DROP CONSTRAINT validation_assessments_facts_text_check,
 ADD CONSTRAINT validation_assessments_facts_text_check CHECK (octet_length(facts_text)<=8388608);
ALTER TABLE gridex_received_sources.object_assessments DROP CONSTRAINT object_assessments_facts_text_check,
 ADD CONSTRAINT object_assessments_facts_text_check CHECK (octet_length(facts_text)<=8388608);
ALTER TABLE gridex_received_sources.prodat_application_facets DROP CONSTRAINT prodat_application_facets_application_facts_text_check,
 ADD CONSTRAINT prodat_application_facets_application_facts_text_check CHECK (octet_length(application_facts_text)<=8388608);
ALTER TABLE gridex_received_sources.prodat_response_facets DROP CONSTRAINT prodat_response_facets_response_facts_text_check,
 ADD CONSTRAINT prodat_response_facets_response_facts_text_check CHECK (octet_length(response_facts_text)<=8388608);
ALTER TABLE gridex_received_sources.prodat_source_function_facets DROP CONSTRAINT prodat_source_function_facets_function_facts_text_check,
 ADD CONSTRAINT prodat_source_function_facets_function_facts_text_check CHECK (octet_length(function_facts_text)<=8388608);

-- Every installation is found through a lookup instead of a new pass over the whole message.
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,$old$occ->>'messageReference' IS DISTINCT FROM a.facts_text::jsonb->>'messageReference'$old$,$new$occ->>'messageReference' IS DISTINCT FROM reference$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v2(uuid,text,uuid,text,text,text)'::regprocedure,'lines jsonb;digest text;','lines jsonb;reference text:=p_facts_text::jsonb->>''messageReference'';digest text;');
DO $all$BEGIN EXECUTE replace(replace(pg_get_functiondef('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure),$old$c.facts_text::jsonb$old$,$new$saved$new$),$old$(SELECT count(*) FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN')=1$old$,$new$jsonb_array_length(lines)=1$new$);END $all$;
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,'facts:=p_facts_text::jsonb;facet:=','facts:=p_facts_text::jsonb;saved:=c.facts_text::jsonb;facet:=');
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,'lines jsonb;lin jsonb;','lines jsonb;numbered jsonb;scopes jsonb;saved jsonb;lin jsonb;');
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,$old$ FOR own IN SELECT o FROM jsonb_array_elements(facts->'objects') o LOOP$old$,
 $new$ SELECT coalesce(jsonb_object_agg(line,t),'{}') INTO numbered FROM (SELECT DISTINCT ON (t#>>'{elements,1,0}') t#>>'{elements,1,0}' line,t FROM jsonb_array_elements(lines) WITH ORDINALITY v(t,n) WHERE t#>>'{elements,1,0}' IS NOT NULL ORDER BY t#>>'{elements,1,0}',n) first_lines;
 SELECT coalesce(jsonb_object_agg(coalesce(o#>>'{registers,0,lineIndex}',''),o),'{}') INTO scopes FROM jsonb_array_elements(facet->'objects') o;
 FOR own IN SELECT o FROM jsonb_array_elements(facts->'objects') o LOOP$new$);
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,$old$SELECT o INTO scope FROM jsonb_array_elements(facet->'objects') o WHERE o->'objectId'=own->'objectId' AND o->'identityAgency'=own->'identityAgency' AND o->'messageReference'=own->'messageReference' AND o#>'{registers,0,lineIndex}'=own->'firstLineIndex';$old$,$new$scope:=scopes->(own->>'firstLineIndex');
  IF (scope->'objectId'=own->'objectId' AND scope->'identityAgency'=own->'identityAgency' AND scope->'messageReference'=own->'messageReference') IS NOT TRUE THEN scope:=NULL;END IF;$new$);
SELECT pg_temp.swap_v1('public.gridex_record_prodat_object_validation_v1(uuid,text,uuid,text,uuid,text)'::regprocedure,$old$SELECT t INTO lin FROM jsonb_array_elements(lines) t WHERE t#>>'{elements,1,0}'=scope#>>'{registers,0,lineNumber}';$old$,$new$lin:=numbered->(scope#>>'{registers,0,lineNumber}');$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$functional_own jsonb;objects jsonb;$old$,$new$functional_own jsonb;registers jsonb;functions jsonb;applications jsonb;plans jsonb;objects jsonb;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$  FOR own IN SELECT e FROM jsonb_array_elements(objects->'objects')e LOOP$old$,$new$  SELECT jsonb_object_agg(coalesce(e#>>'{registers,0,lineIndex}',''),e) INTO registers FROM jsonb_array_elements(facts#>'{registerValidation,objects}')e;
  SELECT jsonb_object_agg((e-'functionalDecision'-'reasonCodes')::text,e) INTO functions FROM jsonb_array_elements(functional->'objects')e;
  SELECT jsonb_object_agg((e-'applicationDecision'-'reasonCodes')::text,e) INTO applications FROM jsonb_array_elements(application->'objects')e;
  SELECT jsonb_object_agg(coalesce(e->>'lineIndex',''),e) INTO plans FROM jsonb_array_elements(response->'objects')e;
  FOR own IN SELECT e FROM jsonb_array_elements(objects->'objects')e LOOP$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$SELECT e INTO reg FROM jsonb_array_elements(facts#>'{registerValidation,objects}')e WHERE e->'objectId'=own->'objectId' AND e->'identityAgency'=own->'identityAgency' AND e->'messageReference'=own->'messageReference' AND e#>'{registers,0,lineIndex}'=own->'firstLineIndex';
   IF reg IS NULL THEN$old$,$new$reg:=registers->(own->>'firstLineIndex');
   IF (reg->'objectId'=own->'objectId' AND reg->'identityAgency'=own->'identityAgency' AND reg->'messageReference'=own->'messageReference') IS NOT TRUE THEN$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$SELECT e INTO functional_own FROM jsonb_array_elements(functional->'objects')e WHERE e-'functionalDecision'-'reasonCodes'=reg-'disposition'-'reasons';$old$,$new$functional_own:=functions->((reg-'disposition'-'reasons')::text);$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$SELECT e INTO app FROM jsonb_array_elements(application->'objects')e WHERE e-'applicationDecision'-'reasonCodes'=reg-'disposition'-'reasons';$old$,$new$app:=applications->((reg-'disposition'-'reasons')::text);$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.append_prodat_validation_v6(uuid,text,uuid,text,text,text,text,text,text,text)'::regprocedure,$old$SELECT e INTO planned FROM jsonb_array_elements(response->'objects')e WHERE e->'lineIndex'=reg#>'{registers,0,segmentIndex}';$old$,$new$planned:=plans->(reg#>>'{registers,0,segmentIndex}');$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$first_end integer;n integer;$old$,$new$first_end integer;n integer;registers jsonb;planned jsonb;answered jsonb;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$ FOR object IN SELECT x FROM jsonb_array_elements(facet->'objects')x LOOP$old$,$new$ SELECT coalesce(jsonb_object_agg(coalesce(x#>>'{registers,0,segmentIndex}',''),x),'{}') INTO registers FROM jsonb_array_elements(facts#>'{registerValidation,objects}')x;
 SELECT coalesce(jsonb_object_agg(coalesce(x->>'lineIndex',''),x),'{}') INTO planned FROM jsonb_array_elements(facet->'objects')x;
 SELECT coalesce(jsonb_object_agg(coalesce(x->>'lineIndex',''),true),'{}') INTO answered FROM jsonb_array_elements(facet->'responses')x WHERE x->>'scope'='object';
 -- A segment stands at its own index, so one is read directly and never searched for.
 IF EXISTS(SELECT FROM jsonb_array_elements(tokens)WITH ORDINALITY v(t,place) WHERE (t->>'index')::integer IS DISTINCT FROM place-1) THEN RETURN false;END IF;
 FOR object IN SELECT x FROM jsonb_array_elements(facet->'objects')x LOOP$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$SELECT t INTO first_line FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN' AND(t->>'index')::integer=idx;$old$,$new$first_line:=CASE WHEN idx>=0 AND tokens->idx->>'tag'='LIN' THEN tokens->idx END;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$SELECT min((t->>'index')::integer) INTO first_end FROM jsonb_array_elements(tokens)t WHERE(t->>'index')::integer>idx AND t->>'tag' IN('NAD','LIN','UNT');
  SELECT count(*),min(t#>>'{elements,1,1}') INTO n,own_li FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='LI' AND(t->>'index')::integer>idx AND(t->>'index')::integer<first_end;$old$,$new$first_end:=idx+1;n:=0;own_li:=NULL;
  WHILE (tokens->first_end->>'tag') NOT IN('NAD','LIN','UNT') LOOP
   IF tokens->first_end->>'tag'='RFF' AND tokens->first_end#>>'{elements,1,0}'='LI' THEN n:=n+1;own_li:=tokens->first_end#>>'{elements,1,1}';END IF;first_end:=first_end+1;
  END LOOP;
  IF tokens->first_end IS NULL THEN n:=0;own_li:=NULL;END IF;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$SELECT x INTO register_object FROM jsonb_array_elements(facts#>'{registerValidation,objects}')x WHERE x#>'{registers,0,segmentIndex}'=object->'lineIndex';$old$,$new$register_object:=registers->(object->>'lineIndex');$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$SELECT t INTO line FROM jsonb_array_elements(tokens)t WHERE t->>'tag'='LIN' AND(t->>'index')::integer=idx;$old$,$new$line:=CASE WHEN idx>=0 AND tokens->idx->>'tag'='LIN' THEN tokens->idx END;$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$SELECT x INTO object FROM jsonb_array_elements(facet->'objects')x WHERE x->'lineIndex'=response->'lineIndex';$old$,$new$object:=planned->(response->>'lineIndex');$new$);
SELECT pg_temp.swap_v1('gridex_received_sources.validate_prodat_responses_v1(text,jsonb,jsonb)'::regprocedure,$old$NOT EXISTS(SELECT FROM jsonb_array_elements(facet->'responses')r WHERE r->>'scope'='object' AND r->'lineIndex'=o->'lineIndex')$old$,$new$NOT answered ? (o->>'lineIndex')$new$);

-- The wire projection collects references and answers in lists. Before, the growing result was copied for each of them.
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$group_key text;$old$,$new$group_key text;refs jsonb[]:='{}';ercs jsonb[]:='{}';groups jsonb[]:='{}';results jsonb[]:='{}';$new$);
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$out:=jsonb_set(out,ARRAY['refs',e#>>'{1,0}'],coalesce(out#>ARRAY['refs',e#>>'{1,0}'],'[]')||jsonb_build_array(e#>>'{1,1}'));$old$,$new$IF e#>>'{1,0}' IS NULL THEN RETURN NULL;END IF;refs:=array_append(refs,jsonb_build_array(e#>>'{1,0}',e#>>'{1,1}'));$new$);
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$out:=jsonb_set(out,ARRAY['ercGroups',group_index::text,group_key],coalesce(out#>ARRAY['ercGroups',group_index::text,group_key],'[]')||jsonb_build_array(e#>>'{1,1}'));$old$,$new$groups[group_index+1]:=jsonb_set(groups[group_index+1],ARRAY[group_key],coalesce(groups[group_index+1]->group_key,'[]')||jsonb_build_array(e#>>'{1,1}'));$new$);
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$out:=jsonb_set(out,'{scopeResults}',coalesce(out->'scopeResults','[]')||jsonb_build_array(jsonb_build_object('qualifier',e#>>'{1,0}','reference',e#>>'{1,1}','outcome',CASE erc WHEN '100' THEN 'positive' ELSE 'negative' END)));$old$,$new$results:=array_append(results,jsonb_build_object('qualifier',e#>>'{1,0}','reference',e#>>'{1,1}','outcome',CASE erc WHEN '100' THEN 'positive' ELSE 'negative' END));$new$);
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$out:=jsonb_set(out,ARRAY['ercGroups',group_index::text,'texts'],coalesce(out#>ARRAY['ercGroups',group_index::text,'texts'],'[]')||jsonb_build_array(e));$old$,$new$groups[group_index+1]:=jsonb_set(groups[group_index+1],'{texts}',coalesce(groups[group_index+1]->'texts','[]')||jsonb_build_array(e));$new$);
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$out:=jsonb_set(out,'{ercGroups}',coalesce(out->'ercGroups','[]')||jsonb_build_array(jsonb_build_object('code',erc,'acw','[]'::jsonb,'dm','[]'::jsonb)));out:=jsonb_set(out,'{erc}',coalesce(out->'erc','[]')||jsonb_build_array(e#>>'{1,0}'));$old$,$new$groups:=array_append(groups,jsonb_build_object('code',erc,'acw','[]'::jsonb,'dm','[]'::jsonb));ercs:=array_append(ercs,coalesce(to_jsonb(e#>>'{1,0}'),'null'::jsonb));$new$);
SELECT pg_temp.swap_v1('gridex_ack_authority.wire_v1(text)'::regprocedure,$old$ END LOOP;
 IF out->>'unhRef'$old$,$new$ END LOOP;
 IF cardinality(refs)>0 THEN out:=jsonb_set(out,'{refs}',(SELECT jsonb_object_agg(k,v) FROM (SELECT r->>0 k,jsonb_agg(r->1 ORDER BY n) v FROM unnest(refs)WITH ORDINALITY u(r,n) GROUP BY r->>0) x));END IF;
 IF cardinality(ercs)>0 THEN out:=out||jsonb_build_object('erc',to_jsonb(ercs),'ercGroups',to_jsonb(groups));END IF;
 IF cardinality(results)>0 THEN out:=out||jsonb_build_object('scopeResults',to_jsonb(results));END IF;
 IF out->>'unhRef'$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)'::regprocedure,$old$erc_index integer:=0;outcome text;$old$,$new$erc_index integer:=0;outcome text;by_li jsonb;by_id jsonb;results jsonb[]:='{}';entry record;$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)'::regprocedure,$old$ SELECT coalesce(jsonb_agg(object),'[]') INTO source_objects FROM (
  SELECT jsonb_build_object('lineIndex',(lin->>'index')::int,'id',lin#>>'{elements,3,0}','li',(SELECT min(r#>>'{elements,1,1}') FROM jsonb_array_elements(original)r WHERE r->>'tag'='RFF' AND r#>>'{elements,1,0}'='LI' AND (r->>'index')::int>(lin->>'index')::int AND (r->>'index')::int<coalesce((SELECT min((n->>'index')::int) FROM jsonb_array_elements(original)n WHERE n->>'tag' IN('LIN','UNT') AND (n->>'index')::int>(lin->>'index')::int),2147483647))) object FROM jsonb_array_elements(original)lin WHERE lin->>'tag'='LIN')objects;
 IF EXISTS(SELECT FROM jsonb_array_elements(original)lin WHERE lin->>'tag'='LIN' AND (SELECT count(*) FROM jsonb_array_elements(original)r WHERE r->>'tag'='RFF' AND r#>>'{elements,1,0}'='LI' AND(r->>'index')::int>(lin->>'index')::int AND(r->>'index')::int<coalesce((SELECT min((n->>'index')::int) FROM jsonb_array_elements(original)n WHERE n->>'tag' IN('LIN','UNT') AND(n->>'index')::int>(lin->>'index')::int),2147483647))>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
$old$,$new$-- One pass each over the original's lines and the answer's own groups.
 SELECT coalesce(jsonb_agg(object ORDER BY part),'[]'),max(refs) INTO source_objects,group_end FROM (
  SELECT part,jsonb_build_object('lineIndex',min(i) FILTER(WHERE tag='LIN'),'id',min(x#>>'{elements,3,0}') FILTER(WHERE tag='LIN'),'li',min(x#>>'{elements,1,1}') FILTER(WHERE tag='RFF' AND x#>>'{elements,1,0}'='LI')) object,
   count(*) FILTER(WHERE tag='RFF' AND x#>>'{elements,1,0}'='LI') refs
  FROM (SELECT x,x->>'tag' tag,(x->>'index')::int i,count(*) FILTER(WHERE x->>'tag' IN('LIN','UNT')) OVER(ORDER BY(x->>'index')::int) part FROM jsonb_array_elements(original)x) numbered
  GROUP BY part HAVING bool_or(tag='LIN'))objects;
 IF group_end>1 THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
 SELECT jsonb_object_agg(k,v) INTO by_li FROM(SELECT x->>'li' k,jsonb_agg(x) v FROM jsonb_array_elements(source_objects)x WHERE x->>'li' IS NOT NULL GROUP BY 1)found;
 SELECT jsonb_object_agg(k,v) INTO by_id FROM(SELECT x->>'id' k,jsonb_agg(x) v FROM jsonb_array_elements(source_objects)x WHERE x->>'id' IS NOT NULL GROUP BY 1)found;
$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)'::regprocedure,$old$ FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::int LOOP
  SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(tokens)x WHERE(x->>'index')::int>(t->>'index')::int AND x->>'tag' IN('ERC','UNT','UNZ');
  IF EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}' IN('LI','Z07') AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end GROUP BY x#>>'{elements,1,0}' HAVING count(*)>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  SELECT min(x#>>'{elements,1,1}') INTO own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT min(x#>>'{elements,1,1}') INTO own_object FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(source_objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END AND(own_object IS NULL OR x->>'id'=own_object);
$old$,$new$ FOR entry IN SELECT (array_agg(x) FILTER(WHERE tag='ERC'))[1] erc,min(x#>>'{elements,1,1}') FILTER(WHERE tag='RFF' AND x#>>'{elements,1,0}'='LI') li,min(x#>>'{elements,1,1}') FILTER(WHERE tag='RFF' AND x#>>'{elements,1,0}'='Z07') object,
   count(*) FILTER(WHERE tag='RFF' AND x#>>'{elements,1,0}'='LI') lis,count(*) FILTER(WHERE tag='RFF' AND x#>>'{elements,1,0}'='Z07') objects
  FROM (SELECT x,x->>'tag' tag,count(*) FILTER(WHERE x->>'tag' IN('ERC','UNT','UNZ')) OVER(ORDER BY(x->>'index')::int) part FROM jsonb_array_elements(tokens)x) numbered
  GROUP BY part HAVING bool_or(tag='ERC') ORDER BY part LOOP
  IF entry.lis>1 OR entry.objects>1 THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  t:=entry.erc;own_li:=entry.li;own_object:=entry.object;
  matches:=CASE WHEN own_li IS NOT NULL THEN by_li->own_li ELSE by_id->own_object END;
  IF own_li IS NOT NULL AND own_object IS NOT NULL THEN SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(matches)x WHERE x->>'id'=own_object;END IF;
$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_outcomes_v1(text,text)'::regprocedure,$old$result:=result||jsonb_build_array(g);
 END LOOP;$old$,$new$results:=array_append(results,g);
 END LOOP;result:=to_jsonb(results);$new$);

-- An answer with hundreds of installations is read group by group (ERC to the next), and an installation is found by its
-- own reference. Before, every group read the whole answer and the whole original.
CREATE FUNCTION gridex_ediel_ack_guide.answer_groups_v1(tokens jsonb) RETURNS SETOF jsonb
    LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE wire jsonb[];ends integer[];k integer;
BEGIN
 SELECT array_agg(t ORDER BY (t->>'index')::integer) INTO wire FROM jsonb_array_elements(tokens)t;
 ends:=ARRAY(SELECT n FROM unnest(wire)WITH ORDINALITY v(t,n) WHERE t->>'tag' IN('ERC','UNT','UNZ') ORDER BY n);
 FOR k IN 1..coalesce(cardinality(ends),0) LOOP
  IF wire[ends[k]]->>'tag'='ERC' THEN RETURN NEXT to_jsonb(wire[ends[k]:coalesce(ends[k+1],cardinality(wire))]);END IF;
 END LOOP;
END $$;
CREATE FUNCTION gridex_ediel_ack_guide.objects_by_v1(objects jsonb, field text) RETURNS jsonb
    LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(jsonb_object_agg(own,found),'{}') FROM(SELECT x->>field own,jsonb_agg(x) found FROM jsonb_array_elements(objects)x WHERE x->>field IS NOT NULL GROUP BY 1)grouped
$$;
REVOKE ALL ON FUNCTION gridex_ediel_ack_guide.answer_groups_v1(jsonb),gridex_ediel_ack_guide.objects_by_v1(jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_outcomes_v2(text,text,jsonb)'::regprocedure,$old$ FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::int LOOP
  SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(tokens)x WHERE(x->>'index')::int>(t->>'index')::int AND x->>'tag' IN('ERC','UNT','UNZ');
  IF EXISTS(SELECT FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}' IN('LI','Z07') AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end GROUP BY x#>>'{elements,1,0}' HAVING count(*)>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  SELECT min(x#>>'{elements,1,1}') INTO own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT min(x#>>'{elements,1,1}') INTO own_object FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(source_objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END AND(own_object IS NULL OR x->>'id'=own_object);
  IF jsonb_array_length(coalesce(matches,'[]'))<>1 THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  -- Outcome is the existing native wire owner's own ERC ordinal projection.
  -- No national error code or field label is selected or inferred here.
  IF a->'erc'->>erc_index IS DISTINCT FROM t#>>'{elements,1,0}' THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  outcome:=CASE WHEN a->'erc'->>erc_index='100' THEN 'positive' ELSE 'negative' END;erc_index:=erc_index+1;
  g:=jsonb_build_object('scope','object','reference',matches#>>'{0,lineIndex}','physicalReference',matches->0,'outcome',outcome);result:=result||jsonb_build_array(g);
 END LOOP;
$old$,$new$ by_li:=gridex_ediel_ack_guide.objects_by_v1(source_objects,'li');by_id:=gridex_ediel_ack_guide.objects_by_v1(source_objects,'id');
 FOR own_group IN SELECT own_rows.v FROM gridex_ediel_ack_guide.answer_groups_v1(tokens)own_rows(v) LOOP
  t:=own_group->0;
  SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(own_group)x WHERE(x->>'index')::int>(t->>'index')::int AND x->>'tag' IN('ERC','UNT','UNZ');
  IF EXISTS(SELECT FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}' IN('LI','Z07') AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end GROUP BY x#>>'{elements,1,0}' HAVING count(*)>1) THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  SELECT min(x#>>'{elements,1,1}') INTO own_li FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT min(x#>>'{elements,1,1}') INTO own_object FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND(x->>'index')::int>(t->>'index')::int AND(x->>'index')::int<group_end;
  SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(coalesce(CASE WHEN own_li IS NOT NULL THEN by_li->own_li ELSE by_id->own_object END,'[]'))x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END AND(own_object IS NULL OR x->>'id'=own_object);
  IF jsonb_array_length(coalesce(matches,'[]'))<>1 THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  -- Outcome is the existing native wire owner's own ERC ordinal projection.
  -- No national error code or field label is selected or inferred here.
  IF a->'erc'->>erc_index IS DISTINCT FROM t#>>'{elements,1,0}' THEN RAISE EXCEPTION 'ediel_prodat_ack_physical_scope_required';END IF;
  outcome:=CASE WHEN a->'erc'->>erc_index='100' THEN 'positive' ELSE 'negative' END;erc_index:=erc_index+1;
  g:=jsonb_build_object('scope','object','reference',matches#>>'{0,lineIndex}','physicalReference',matches->0,'outcome',outcome);result:=result||jsonb_build_array(g);
 END LOOP;
$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_outcomes_v2(text,text,jsonb)'::regprocedure,$old$outcome text;$old$,$new$outcome text;own_group jsonb;by_li jsonb;by_id jsonb;$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_wire_responses_v1(text,jsonb)'::regprocedure,$old$ FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::integer LOOP
  SELECT min((x->>'index')::integer) INTO finish FROM jsonb_array_elements(tokens)x WHERE(x->>'index')::integer>(t->>'index')::integer AND x->>'tag' IN('ERC','UNT','UNZ');
  SELECT x INTO ftx FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND(x->>'index')::integer=(t->>'index')::integer+1;
  IF ftx IS NULL THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;
  SELECT count(*),min(x#>>'{elements,1,1}') INTO n,own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND(x->>'index')::integer>(t->>'index')::integer AND(x->>'index')::integer<finish;
  IF n>1 THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;
  SELECT count(*),min(x#>>'{elements,1,1}') INTO n,own_id FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND(x->>'index')::integer>(t->>'index')::integer AND(x->>'index')::integer<finish;
  IF n>1 THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;object:=NULL;
  IF scope='object' THEN
   SELECT count(*) INTO n FROM jsonb_array_elements(objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_id END AND(own_id IS NULL OR x->>'id'=own_id);
   SELECT x INTO object FROM jsonb_array_elements(objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_id END AND(own_id IS NULL OR x->>'id'=own_id);
   IF n<>1 THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;
  END IF;
  result:=result||jsonb_build_array(jsonb_build_object('scope',scope,'lineIndex',CASE WHEN scope='object' THEN object->'lineIndex' ELSE 'null'::jsonb END,
   'ercCode',t#>>'{elements,1,0}','fieldCode',nullif(ftx#>>'{elements,3,0}',''),'text',ftx#>>'{elements,4,0}','id',own_id,'li',own_li));
 END LOOP;
$old$,$new$ by_li:=gridex_ediel_ack_guide.objects_by_v1(objects,'li');by_id:=gridex_ediel_ack_guide.objects_by_v1(objects,'id');
 FOR own_group IN SELECT own_rows.v FROM gridex_ediel_ack_guide.answer_groups_v1(tokens)own_rows(v) LOOP
  t:=own_group->0;
  SELECT min((x->>'index')::integer) INTO finish FROM jsonb_array_elements(own_group)x WHERE(x->>'index')::integer>(t->>'index')::integer AND x->>'tag' IN('ERC','UNT','UNZ');
  SELECT x INTO ftx FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='FTX' AND(x->>'index')::integer=(t->>'index')::integer+1;
  IF ftx IS NULL THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;
  SELECT count(*),min(x#>>'{elements,1,1}') INTO n,own_li FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND(x->>'index')::integer>(t->>'index')::integer AND(x->>'index')::integer<finish;
  IF n>1 THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;
  SELECT count(*),min(x#>>'{elements,1,1}') INTO n,own_id FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND(x->>'index')::integer>(t->>'index')::integer AND(x->>'index')::integer<finish;
  IF n>1 THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;object:=NULL;
  IF scope='object' THEN
   SELECT count(*) INTO n FROM jsonb_array_elements(coalesce(CASE WHEN own_li IS NOT NULL THEN by_li->own_li ELSE by_id->own_id END,'[]'))x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_id END AND(own_id IS NULL OR x->>'id'=own_id);
   SELECT x INTO object FROM jsonb_array_elements(coalesce(CASE WHEN own_li IS NOT NULL THEN by_li->own_li ELSE by_id->own_id END,'[]'))x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_id END AND(own_id IS NULL OR x->>'id'=own_id);
   IF n<>1 THEN RAISE EXCEPTION 'prodat_response_native_scope_invalid';END IF;
  END IF;
  result:=result||jsonb_build_array(jsonb_build_object('scope',scope,'lineIndex',CASE WHEN scope='object' THEN object->'lineIndex' ELSE 'null'::jsonb END,
   'ercCode',t#>>'{elements,1,0}','fieldCode',nullif(ftx#>>'{elements,3,0}',''),'text',ftx#>>'{elements,4,0}','id',own_id,'li',own_li));
 END LOOP;
$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.prodat_wire_responses_v1(text,jsonb)'::regprocedure,$old$scope text;$old$,$new$scope text;own_group jsonb;by_li jsonb;by_id jsonb;$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)'::regprocedure,$old$ FOR t IN SELECT x FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='ERC' ORDER BY(x->>'index')::int LOOP
  group_start:=(t->>'index')::int;SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(tokens)x WHERE (x->>'index')::int>group_start AND x->>'tag' IN('ERC','UNT','UNZ');
  e:=t->'elements';erc:=e#>>'{1,0}';
  IF NOT cfg->'allowedErc' ? erc OR nullif(e#>>'{1,1}','') IS NOT NULL OR e#>>'{1,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->1,3) THEN RETURN false;END IF;
  IF (is_utilts AND ((a->>'code'='312' AND erc<>'100') OR (a->>'code'='313' AND erc='100'))) OR (NOT is_utilts AND a->>'function'='27' AND erc='100') THEN RETURN false;END IF;
  SELECT count(*) INTO party_count FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;IF party_count<>1 THEN RETURN false;END IF;
  SELECT x->'elements' INTO e FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='FTX' AND (x->>'index')::int=group_start+1;IF e IS NULL OR e#>>'{1,0}' IS DISTINCT FROM cfg->>'textQualifier' OR gridex_ediel_ack_guide.tail_populated_v1(e->2,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->4,1) OR gridex_ediel_ack_guide.tail_populated_v1(e->5,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->6,0) THEN RETURN false;END IF;
  literal:=e#>>'{4,0}';reference:=e#>>'{3,0}';IF nullif(literal,'') IS NULL OR length(literal)>(cfg->>'textMax')::int THEN RETURN false;END IF;
  IF erc='100' THEN IF literal IS DISTINCT FROM common->>'positiveText' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,0) THEN RETURN false;END IF;
  ELSE
   IF nullif(reference,'') IS NULL OR length(reference)>(cfg->>'fieldReferenceMax')::int OR nullif(e#>>'{3,1}','') IS NOT NULL OR e#>>'{3,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,3) THEN RETURN false;END IF;
   IF is_utilts THEN IF (erc='41' AND literal IS DISTINCT FROM cfg->>'missingText') OR (erc='42' AND literal!~(cfg->>'invalidTextPattern')) THEN RETURN false;END IF;
   ELSE
    label:=cfg#>>ARRAY['fieldLabels',reference];
    IF erc IN('41','42') AND label IS NULL THEN RETURN false;END IF;
    IF erc='40' AND (cfg#>>ARRAY['applicationTexts',reference] IS NULL OR literal IS DISTINCT FROM cfg#>>ARRAY['applicationTexts',reference]) THEN RETURN false;END IF;
    IF erc='41' AND literal<>label||(cfg->>'missingSuffix') AND left(literal,length(label||(cfg->>'missingCustomerPrefix')))<>label||(cfg->>'missingCustomerPrefix') THEN RETURN false;END IF;
    IF erc='42' AND (left(literal,length((cfg->>'invalidPrefix')||label||' '))<>(cfg->>'invalidPrefix')||label||' ' OR length(literal)<=length((cfg->>'invalidPrefix')||label||' ')) THEN RETURN false;END IF;
   END IF;
  END IF;
  IF is_utilts THEN
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='DM' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count<>1 OR nullif(reference,'') IS NULL OR length(reference)>(cfg->>'ownDmMax')::int OR reference=ANY(dm) THEN RETURN false;END IF;dm:=array_append(dm,reference);
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='ACW' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(reference,'') IS NULL OR length(reference)>(cfg->>'originalAcwMax')::int)) OR (erc='100' AND ref_count<>1) THEN RETURN false;END IF;
  ELSE
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_li FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (erc='100' AND ref_count<>1) OR (ref_count=1 AND (nullif(own_li,'') IS NULL OR length(own_li)>35)) THEN RETURN false;END IF;
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_object FROM jsonb_array_elements(tokens)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(own_object,'') IS NULL OR length(own_object)>25)) THEN RETURN false;END IF;
   IF NOT (a->>'function'='27' AND own_li IS NULL AND own_object IS NULL) THEN
    SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(source_objects)x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END;
    IF jsonb_array_length(coalesce(matches,'[]'))<>1 OR matches#>>'{0,li}' IS DISTINCT FROM own_li OR (nullif(matches#>>'{0,id}','') IS NOT NULL AND matches#>>'{0,id}' IS DISTINCT FROM own_object AND NOT(erc='100' AND s->>'code'='Z13')) THEN RETURN false;END IF;
    answered:=array_append(answered,coalesce(matches#>>'{0,id}','')||'|'||coalesce(matches#>>'{0,li}',''));
   END IF;
  END IF;
 END LOOP;
$old$,$new$ by_li:=gridex_ediel_ack_guide.objects_by_v1(coalesce(source_objects,'[]'),'li');by_id:=gridex_ediel_ack_guide.objects_by_v1(coalesce(source_objects,'[]'),'id');
 FOR own_group IN SELECT own_rows.v FROM gridex_ediel_ack_guide.answer_groups_v1(tokens)own_rows(v) LOOP
  t:=own_group->0;
  group_start:=(t->>'index')::int;SELECT min((x->>'index')::int) INTO group_end FROM jsonb_array_elements(own_group)x WHERE (x->>'index')::int>group_start AND x->>'tag' IN('ERC','UNT','UNZ');
  e:=t->'elements';erc:=e#>>'{1,0}';
  IF NOT cfg->'allowedErc' ? erc OR nullif(e#>>'{1,1}','') IS NOT NULL OR e#>>'{1,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->1,3) THEN RETURN false;END IF;
  IF (is_utilts AND ((a->>'code'='312' AND erc<>'100') OR (a->>'code'='313' AND erc='100'))) OR (NOT is_utilts AND a->>'function'='27' AND erc='100') THEN RETURN false;END IF;
  SELECT count(*) INTO party_count FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='FTX' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;IF party_count<>1 THEN RETURN false;END IF;
  SELECT x->'elements' INTO e FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='FTX' AND (x->>'index')::int=group_start+1;IF e IS NULL OR e#>>'{1,0}' IS DISTINCT FROM cfg->>'textQualifier' OR gridex_ediel_ack_guide.tail_populated_v1(e->2,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->4,1) OR gridex_ediel_ack_guide.tail_populated_v1(e->5,0) OR gridex_ediel_ack_guide.tail_populated_v1(e->6,0) THEN RETURN false;END IF;
  literal:=e#>>'{4,0}';reference:=e#>>'{3,0}';IF nullif(literal,'') IS NULL OR length(literal)>(cfg->>'textMax')::int THEN RETURN false;END IF;
  IF erc='100' THEN IF literal IS DISTINCT FROM common->>'positiveText' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,0) THEN RETURN false;END IF;
  ELSE
   IF nullif(reference,'') IS NULL OR length(reference)>(cfg->>'fieldReferenceMax')::int OR nullif(e#>>'{3,1}','') IS NOT NULL OR e#>>'{3,2}' IS DISTINCT FROM cfg->>'agency' OR gridex_ediel_ack_guide.tail_populated_v1(e->3,3) THEN RETURN false;END IF;
   IF is_utilts THEN IF (erc='41' AND literal IS DISTINCT FROM cfg->>'missingText') OR (erc='42' AND literal!~(cfg->>'invalidTextPattern')) THEN RETURN false;END IF;
   ELSE
    label:=cfg#>>ARRAY['fieldLabels',reference];
    IF erc IN('41','42') AND label IS NULL THEN RETURN false;END IF;
    IF erc='40' AND (cfg#>>ARRAY['applicationTexts',reference] IS NULL OR literal IS DISTINCT FROM cfg#>>ARRAY['applicationTexts',reference]) THEN RETURN false;END IF;
    IF erc='41' AND literal<>label||(cfg->>'missingSuffix') AND left(literal,length(label||(cfg->>'missingCustomerPrefix')))<>label||(cfg->>'missingCustomerPrefix') THEN RETURN false;END IF;
    IF erc='42' AND (left(literal,length((cfg->>'invalidPrefix')||label||' '))<>(cfg->>'invalidPrefix')||label||' ' OR length(literal)<=length((cfg->>'invalidPrefix')||label||' ')) THEN RETURN false;END IF;
   END IF;
  END IF;
  IF is_utilts THEN
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='DM' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count<>1 OR nullif(reference,'') IS NULL OR length(reference)>(cfg->>'ownDmMax')::int OR reference=ANY(dm) THEN RETURN false;END IF;dm:=array_append(dm,reference);
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,reference FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='ACW' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(reference,'') IS NULL OR length(reference)>(cfg->>'originalAcwMax')::int)) OR (erc='100' AND ref_count<>1) THEN RETURN false;END IF;
  ELSE
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_li FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='LI' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (erc='100' AND ref_count<>1) OR (ref_count=1 AND (nullif(own_li,'') IS NULL OR length(own_li)>35)) THEN RETURN false;END IF;
   SELECT count(*),min(x#>>'{elements,1,1}') INTO ref_count,own_object FROM jsonb_array_elements(own_group)x WHERE x->>'tag'='RFF' AND x#>>'{elements,1,0}'='Z07' AND (x->>'index')::int>group_start AND (x->>'index')::int<group_end;
   IF ref_count>1 OR (ref_count=1 AND (nullif(own_object,'') IS NULL OR length(own_object)>25)) THEN RETURN false;END IF;
   IF NOT (a->>'function'='27' AND own_li IS NULL AND own_object IS NULL) THEN
    SELECT jsonb_agg(x) INTO matches FROM jsonb_array_elements(coalesce(CASE WHEN own_li IS NOT NULL THEN by_li->own_li ELSE by_id->own_object END,'[]'))x WHERE CASE WHEN own_li IS NOT NULL THEN x->>'li'=own_li ELSE x->>'id'=own_object END;
    IF jsonb_array_length(coalesce(matches,'[]'))<>1 OR matches#>>'{0,li}' IS DISTINCT FROM own_li OR (nullif(matches#>>'{0,id}','') IS NOT NULL AND matches#>>'{0,id}' IS DISTINCT FROM own_object AND NOT(erc='100' AND s->>'code'='Z13')) THEN RETURN false;END IF;
    answered:=array_append(answered,coalesce(matches#>>'{0,id}','')||'|'||coalesce(matches#>>'{0,li}',''));
   END IF;
  END IF;
 END LOOP;
$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)'::regprocedure,$old$answered text[]:='{}';$old$,$new$answered text[]:='{}';own_group jsonb;by_li jsonb;by_id jsonb;$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.require_prodat_scope_v1(public.ediel_messages)'::regprocedure,$old$FOR scope IN SELECT x FROM jsonb_array_elements(own_scopes)x LOOP
    IF gridex$old$,$new$FOR scope IN SELECT x FROM jsonb_array_elements(own_scopes)x WHERE gridex_ediel_ack_guide.prodat_scope_overlap_v1(x,prior_scope) LOOP
    IF gridex$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_guide.require_prodat_scope_v1(public.ediel_messages)'::regprocedure,$old$ FOR scope IN SELECT x FROM jsonb_array_elements(own_scopes)x LOOP
  FOR row_scope IN SELECT * FROM gridex_ediel_ack_guide.outbound_prodat_scopes r WHERE r.source_message_id=source.id FOR SHARE LOOP$old$,$new$ PERFORM 1 FROM gridex_ediel_ack_guide.outbound_prodat_scopes r WHERE r.source_message_id=source.id FOR SHARE;
 FOR scope IN SELECT x FROM jsonb_array_elements(own_scopes)x LOOP
  FOR row_scope IN SELECT * FROM gridex_ediel_ack_guide.outbound_prodat_scopes r WHERE r.source_message_id=source.id AND (r.company_id IS DISTINCT FROM m.company_id OR r.environment IS DISTINCT FROM m.environment
   OR r.source_payload_sha256 IS DISTINCT FROM source_hash OR r.scope_kind='message' OR scope->>'scope'='message' OR (r.scope_kind=scope->>'scope' AND r.scope_reference=scope->>'reference')) FOR SHARE LOOP$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(public.ediel_messages)'::regprocedure,$old$scope jsonb;n bigint;BEGIN$old$,$new$scope jsonb;n bigint;source_hash text;ack_hash text;BEGIN$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(public.ediel_messages)'::regprocedure,$old$ FOR scope IN SELECT$old$,$new$ source_hash:=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex');ack_hash:=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex');
 FOR scope IN SELECT$new$);
SELECT pg_temp.swap_v1('gridex_ediel_ack_replay.require_readonly_prodat_ledger_v2(public.ediel_messages)'::regprocedure,$old$r.source_payload_sha256=encode(sha256(convert_to(source.raw_payload,'UTF8')),'hex') AND r.ack_payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')$old$,$new$r.source_payload_sha256=source_hash AND r.ack_payload_sha256=ack_hash$new$);

-- The installations of a message that lack their identity, read once for all of them. The keys are the segment index of
-- each line that passes. The reader of one installation asks the same function, so both always answer alike.
CREATE FUNCTION gridex_received_sources.rejected_identity_scopes_v1(raw text, objects jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE wire jsonb[]; header jsonb; lines integer[]; passed jsonb; wanted jsonb; chosen jsonb:='{}'; object jsonb; own jsonb; lin jsonb; cci jsonb; cav jsonb; refs jsonb;
 message_end integer; next_place integer; parent_index integer; party_index integer; place integer; ordinal integer:=0;
 message_reason text; own_li text; line_refs jsonb:='{}'; code text; seen jsonb:='{}'; own_key text;
BEGIN
 SELECT array_agg(t ORDER BY (t->>'index')::integer) INTO wire FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(raw))t;
 IF wire IS NULL THEN RETURN '{}';END IF;
 SELECT jsonb_object_agg(tag,jsonb_build_object('n',n,'first',first,'t',wire[first])) INTO header FROM(SELECT t->>'tag' tag,count(*) n,min(ord) first FROM unnest(wire)WITH ORDINALITY v(t,ord) WHERE t->>'tag' IN('UNH','BGM','LIN','UNT') GROUP BY 1)x;
 -- An assignment or a reception notice (Z04) names exactly the line it rejects.
 SELECT coalesce(jsonb_object_agg(n.first_line::text,true),'{}') INTO passed FROM gridex_received_sources.supply_reception_objects_v1(raw)n
  JOIN jsonb_array_elements(objects)o ON o#>'{registers,0,segmentIndex}'=to_jsonb(n.first_line)
  WHERE o->>'disposition'='rejected' AND o->'messageIndex'='0'::jsonb AND header#>'{UNH,n}'='1'::jsonb AND header#>>'{UNH,t,elements,1,0}'=o->>'messageReference'
   AND EXISTS(SELECT FROM unnest(wire)t WHERE t->>'tag'='BGM' AND t#>>'{elements,1,0}'='Z04')
   AND wire[n.first_line+1]->>'tag'='LIN' AND coalesce(btrim(wire[n.first_line+1]#>>'{elements,3,0}'),'')=coalesce(o->>'objectId','')
   AND coalesce(btrim(wire[n.first_line+1]#>>'{elements,3,3}'),'')=coalesce(o->>'identityAgency','');
 BEGIN
  SELECT coalesce(jsonb_object_agg(o#>>'{registers,0,segmentIndex}',o),'{}') INTO wanted FROM jsonb_array_elements(objects)o
   WHERE jsonb_typeof(o)='object' AND o->>'disposition'='rejected' AND o->'objectId'='null'::jsonb AND o->'messageIndex'='0'::jsonb
    AND jsonb_typeof(o->'registers')='array' AND jsonb_array_length(o->'registers')=1 AND o#>'{registers,0,registerPosition}'='1'::jsonb
    AND o#>>'{registers,0,segmentIndex}' IS NOT NULL AND o->>'messageReference'=header#>>'{UNH,t,elements,1,0}';
  code:=header#>>'{BGM,t,elements,1,0}';message_end:=(header#>>'{UNT,first}')::integer;
  IF wanted='{}'::jsonb OR (header#>'{UNH,n}'='1'::jsonb AND header#>>'{UNH,t,elements,2,0}'='PRODAT' AND header#>'{BGM,n}'='1'::jsonb AND header#>'{UNT,n}'='1'::jsonb
   AND (header#>>'{UNH,first}')::integer<(header#>>'{BGM,first}')::integer AND (header#>>'{BGM,first}')::integer<(header#>>'{LIN,first}')::integer) IS NOT TRUE
   OR EXISTS(SELECT FROM unnest(wire[1:(header#>>'{LIN,first}')::integer])t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13') THEN RETURN passed;END IF;
  SELECT array_agg(ord ORDER BY ord) INTO lines FROM unnest(wire)WITH ORDINALITY v(t,ord) WHERE t->>'tag' IN('LIN','UNT','UNZ');
  FOR n IN 1..cardinality(lines) LOOP
   place:=lines[n];lin:=wire[place];IF lin->>'tag'<>'LIN' THEN CONTINUE;END IF;
   ordinal:=ordinal+1;next_place:=coalesce(lines[n+1],message_end);
   IF place>=message_end OR jsonb_array_length(lin#>'{elements,1}') IS DISTINCT FROM 1
    OR (lin#>>'{elements,1,0}' ~ '^[0-9]{1,6}$') IS NOT TRUE OR (lin#>>'{elements,1,0}')::integer<>ordinal THEN RETURN passed;END IF;
   own:=to_jsonb(wire[place:next_place-1]);
   SELECT min((t->>'index')::integer) FILTER(WHERE t->>'tag' IN('RFF','NAD')),min((t->>'index')::integer) FILTER(WHERE t->>'tag'='NAD') INTO parent_index,party_index FROM jsonb_array_elements(own)t;
   own_key:=CASE WHEN nullif(lin#>>'{elements,3,0}','') IS NOT NULL THEN jsonb_build_array(lin#>'{elements,3,0}',lin#>'{elements,3,3}')::text END;
   -- A later register of the same installation carries neither its own subtype nor its own reference.
   IF own_key IS NOT NULL AND seen ? own_key THEN
    IF code NOT IN('Z04','Z06','Z10') OR EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13') THEN RETURN passed;END IF;
    CONTINUE;
   END IF;
   IF own_key IS NOT NULL THEN seen:=seen||jsonb_build_object(own_key,true);END IF;
   IF (SELECT count(*) FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13')<>1 THEN RETURN passed;END IF;
   SELECT t INTO cci FROM jsonb_array_elements(own)t WHERE t->>'tag'='CCI' AND t#>>'{elements,2,0}'='Z13';
   SELECT t INTO cav FROM jsonb_array_elements(own)t WHERE t->>'tag'='CAV' AND (t->>'index')::integer=(cci->>'index')::integer+1;
   IF cav IS NULL OR (parent_index IS NOT NULL AND (cci->>'index')::integer>=parent_index)
    OR jsonb_array_length(cci->'elements')<>3 OR jsonb_array_length(cci#>'{elements,2}')<>1
    OR EXISTS(SELECT FROM jsonb_array_elements(cci#>'{elements,1}')v WHERE v#>>'{}'<>'')
    OR jsonb_array_length(cav->'elements')<>2 OR EXISTS(SELECT FROM jsonb_array_elements_text(cav#>'{elements,1}')WITH ORDINALITY v(value,ord) WHERE ord>1 AND value<>'')
    OR EXISTS(SELECT FROM jsonb_array_elements(own)t WHERE t->>'tag'='CAV' AND (t->>'index')::integer=(cav->>'index')::integer+1)
    OR gridex_received_sources.prodat_reason_allowed_v1(code,cav#>>'{elements,1,0}') IS NOT TRUE
    OR EXISTS(SELECT FROM jsonb_array_elements(gridex_received_sources.identity_omission_cases_v1())e
     WHERE e->>'messageCode'=code AND e->>'transactionReason'=cav#>>'{elements,1,0}')
    OR message_reason<>cav#>>'{elements,1,0}' THEN RETURN passed;END IF;
   message_reason:=cav#>>'{elements,1,0}';
   SELECT jsonb_agg(t) INTO refs FROM jsonb_array_elements(own)t WHERE t->>'tag'='RFF' AND t#>>'{elements,1,0}'='LI' AND (party_index IS NULL OR (t->>'index')::integer<party_index);
   own_li:=NULL;
   IF jsonb_array_length(refs)=1 AND jsonb_array_length(refs#>'{0,elements,1}')=2 AND char_length(refs#>>'{0,elements,1,1}') BETWEEN 1 AND 128
    AND refs#>>'{0,elements,1,1}'=btrim(refs#>>'{0,elements,1,1}') AND refs#>>'{0,elements,1,1}' !~ '[[:cntrl:]]' THEN own_li:=refs#>>'{0,elements,1,1}';END IF;
   IF own_li IS NOT NULL THEN line_refs:=line_refs||jsonb_build_object(own_li,coalesce((line_refs->>own_li)::integer,0)+1);END IF;
   object:=wanted->(lin->>'index');
   IF object IS NOT NULL AND own_li IS NOT NULL AND nullif(lin#>>'{elements,3,0}','') IS NULL
    AND to_jsonb(nullif(lin#>>'{elements,3,3}','')) IS NOT DISTINCT FROM nullif(object->'identityAgency','null'::jsonb)
    AND object#>'{registers,0,lineIndex}'=to_jsonb(ordinal-1) AND object#>>'{registers,0,lineNumber}'=lin#>>'{elements,1,0}'
    AND object#>>'{registers,0,registerIndex}' IS NOT DISTINCT FROM nullif(lin#>>'{elements,4,1}','') THEN
    chosen:=chosen||jsonb_build_object(lin->>'index',own_li);
   END IF;
  END LOOP;
  RETURN passed||(SELECT coalesce(jsonb_object_agg(k,true),'{}') FROM jsonb_each_text(chosen)c(k,li) WHERE (line_refs->>li)::integer=1);
 EXCEPTION WHEN OTHERS THEN RETURN passed;
 END;
END $$;
CREATE OR REPLACE FUNCTION gridex_received_sources.rejected_identity_scope_v1(raw text, object_scope jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
 SELECT coalesce(gridex_received_sources.rejected_identity_scopes_v1(raw,jsonb_build_array(object_scope)) ? (object_scope#>>'{registers,0,segmentIndex}'),false)
$$;
SELECT pg_temp.variant_v1('gridex_received_sources.identity_omission_scope_v1(text,jsonb)'::regprocedure,ARRAY[
 ['identity_omission_scope_v1(raw text, object_scope jsonb)','identity_omission_from_segments_v1(tokens jsonb, object_scope jsonb)'],
 ['DECLARE tokens jsonb;lin jsonb;','DECLARE lin jsonb;'],['tokens:=gridex_received_sources.closure_wire_tokens_v2(raw);','']]);
CREATE FUNCTION gridex_received_sources.identity_omission_scopes_v1(raw text, objects jsonb) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
DECLARE wire jsonb[]; shared jsonb[]; ends integer[]; next_place jsonb; object jsonb; place integer; passed jsonb:='{}';
BEGIN
 SELECT array_agg(t ORDER BY (t->>'index')::integer) INTO wire FROM jsonb_array_elements(gridex_received_sources.closure_wire_tokens_v2(raw))t;
 IF wire IS NULL THEN RETURN passed;END IF;
 shared:=ARRAY(SELECT t FROM unnest(wire)t WHERE t->>'tag' IN('UNH','BGM','LIN'));
 ends:=ARRAY(SELECT ord FROM unnest(wire)WITH ORDINALITY v(t,ord) WHERE t->>'tag' IN('LIN','UNT','UNZ') ORDER BY ord);
 SELECT jsonb_object_agg(ends[k]-1,ends[k+1]) INTO next_place FROM generate_subscripts(ends,1)k;
 FOR object IN SELECT o FROM jsonb_array_elements(objects)o LOOP
  IF next_place->>(object#>>'{registers,0,segmentIndex}') IS NULL THEN CONTINUE;END IF;
  place:=(object#>>'{registers,0,segmentIndex}')::integer+1;
  IF gridex_received_sources.identity_omission_from_segments_v1(to_jsonb(shared||ARRAY(SELECT t FROM unnest(wire[place:(next_place->>(place-1)::text)::integer])t WHERE t->>'tag' NOT IN('UNH','BGM','LIN'))),object) THEN
   passed:=passed||jsonb_build_object((place-1)::text,true);END IF;
 END LOOP;
 RETURN passed;
END $$;
REVOKE ALL ON FUNCTION gridex_received_sources.rejected_identity_scopes_v1(text,jsonb),gridex_received_sources.identity_omission_scopes_v1(text,jsonb),
 gridex_received_sources.identity_omission_from_segments_v1(jsonb,jsonb) FROM PUBLIC,anon,authenticated,service_role;
SELECT pg_temp.variant_v1('gridex_received_sources.append_validation_before_reference_profile_v1(uuid,text,uuid,text,text)'::regprocedure,ARRAY[
 ['facet jsonb; obj jsonb;','facet jsonb; unnamed jsonb; omitted jsonb:=''{}''; faulty jsonb:=''{}''; obj jsonb;'],
 ['    FOR obj IN SELECT value FROM jsonb_array_elements(facet->''objects'') LOOP','    SELECT jsonb_agg(value) INTO unnamed FROM jsonb_array_elements(facet->''objects'') WHERE jsonb_typeof(value->''objectId'') IS DISTINCT FROM ''string'' OR coalesce(value->>''identityAgency'','''') NOT IN (''9'',''89'');
    IF unnamed IS NOT NULL THEN omitted:=gridex_received_sources.identity_omission_scopes_v1(src.raw_payload,unnamed);faulty:=gridex_received_sources.rejected_identity_scopes_v1(src.raw_payload,unnamed);END IF;
    FOR obj IN SELECT value FROM jsonb_array_elements(facet->''objects'') LOOP'],
 ['gridex_received_sources.identity_omission_scope_v1(src.raw_payload,obj)','omitted ? coalesce(obj#>>''{registers,0,segmentIndex}'','''')'],
 ['gridex_received_sources.rejected_identity_scope_v1(src.raw_payload,obj) IS TRUE','faulty ? coalesce(obj#>>''{registers,0,segmentIndex}'','''')']]);
DROP FUNCTION pg_temp.variant_v1(regprocedure,text[]);

-- The answer to a large message can itself be larger than before.
SELECT pg_temp.swap_v1('gridex_ediel_transport.mutate_before_service_origin_v1(jsonb)'::regprocedure,'10485760 else 262144 end','10485760 else 1048576 end');

-- A message with hundreds of installations needs more than the ordinary limit of eight seconds. Only these calls get a longer one.
DO $$
DECLARE own regprocedure;
BEGIN
 FOR own IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname IN(
  'gridex_record_prodat_source_validation_v6','ediel_apply_supply_source_v1','ediel_create_outbound_ack_atomic_v1','ediel_create_outbound_ack_scope_atomic_v2',
  'ediel_read_outbound_ack_replay_v1','gridex_read_outbound_acks_for_source_v2','ediel_create_assigned_prodat_header_negative_v1','ediel_record_supply_reception_v1',
  'ediel_read_prodat_structural_final_response_v1','ediel_read_prodat_application_objects_v1') LOOP
  EXECUTE format('ALTER FUNCTION %s SET statement_timeout TO ''120s''',own);
 END LOOP;
END $$;

DROP FUNCTION pg_temp.swap_v1(regprocedure,text,text);
SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
