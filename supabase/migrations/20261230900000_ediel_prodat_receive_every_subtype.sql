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

DROP FUNCTION pg_temp.swap_v1(regprocedure,text,text);
COMMIT;
