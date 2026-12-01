-- EDIEL-HEADER-LENGTH-PRECEDENCE: `->` and `||` share precedence and are
-- left-associative, so `u->2||u->3` parsed as `((u->2)||u)->3` and the
-- 35-character bound on UNB sender/receiver components checked the wrong
-- element. Replace only that expression; owner, ACL, volatility, config and
-- signature are pinned before and after.
SET lock_timeout = '5s';
SET statement_timeout = '30s';
CREATE TEMP TABLE gridex_envelope_fix_before AS
 SELECT proowner, proacl, provolatile, prosecdef, proconfig, prorettype, proargtypes
 FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_ediel_technical_ack.envelope(text)');
DO $gridex_envelope_fix$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_ediel_technical_ack.envelope(text)'))
  IS DISTINCT FROM '5e5b376dd5afaa06e3fc7f16207b14c8' THEN
  RAISE EXCEPTION 'ediel_technical_envelope_framer_predecessor_changed';
 END IF;
END
$gridex_envelope_fix$;

CREATE OR REPLACE FUNCTION gridex_ediel_technical_ack.envelope(p_raw text) RETURNS jsonb
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE advice text:='';body text;body_bytes bytea;character_bytes integer;sep text:='+';release_char text:='?';terminator text:='''';chars text[];ch text;released boolean:=false;segment_start integer:=1;position integer:=0;segment_raw text;tokens jsonb;u jsonb;unbs integer:=0;header text;ref text;indicator text;
BEGIN
 IF p_raw IS NULL OR octet_length(p_raw)>8388608 THEN RETURN NULL;END IF;
 body:=p_raw;
 IF upper(left(body,3))='UNA' THEN
  IF left(body,3)<>'UNA' OR length(body)<9 THEN RETURN NULL;END IF;
  advice:=left(body,9);sep:=substr(body,5,1);release_char:=substr(body,7,1);terminator:=substr(body,9,1);body:=substr(body,10);
 END IF;
 -- Framing only. Each complete segment is decoded by the existing one-owner
 -- v2 lexer; incomplete/error-bearing body data is never a parsed business AST.
 body:=replace(replace(body,E'\r\n',''),E'\n','');chars:=string_to_array(body,NULL);body_bytes:=convert_to(body,'UTF8');
 FOREACH ch IN ARRAY chars LOOP
  character_bytes:=octet_length(convert_to(ch,'UTF8'));position:=position+character_bytes;
  IF released THEN released:=false;CONTINUE;END IF;
  IF ch=release_char THEN released:=true;CONTINUE;END IF;
  IF ch<>terminator THEN CONTINUE;END IF;
  segment_raw:=convert_from(substr(body_bytes,segment_start,position-segment_start+1-character_bytes),'UTF8');segment_start:=position+1;
  IF nullif(btrim(segment_raw,E' \t'),'') IS NULL THEN CONTINUE;END IF;
  IF u IS NULL AND left(ltrim(segment_raw,E' \t'),4) IS DISTINCT FROM 'UNB'||sep THEN RETURN NULL;END IF;
  IF left(ltrim(segment_raw,E' \t'),4)='UNB'||sep THEN
   unbs:=unbs+1;IF unbs<>1 THEN RETURN NULL;END IF;
   header:=advice||segment_raw||terminator;tokens:=gridex_utilts_binding.wire_tokens_v1(header);
   IF tokens IS NULL OR jsonb_array_length(tokens)<>1 OR tokens#>>'{0,tag}'<>'UNB'
    OR EXISTS(SELECT FROM unnest(string_to_array(header,NULL))c WHERE ascii(c)>255 OR ascii(c)<32) THEN RETURN NULL;END IF;
   u:=tokens#>'{0,elements}';
  ELSIF left(ltrim(segment_raw,E' \t'),4)='UNH'||sep THEN
   tokens:=gridex_utilts_binding.wire_tokens_v1(advice||segment_raw||terminator);
   IF tokens#>>'{0,elements,2,0}'='CONTRL' THEN RETURN NULL;END IF;
  END IF;
 END LOOP;
 -- A second header beginning an incomplete tail is also ambiguous, not an
 -- excuse to copy the first one. Missing/unterminated first UNB stays held.
 IF u IS NULL OR unbs<>1 OR left(ltrim(convert_from(substr(body_bytes,segment_start),'UTF8'),E' \t'),4)='UNB'||sep THEN RETURN NULL;END IF;
 ref:=u#>>'{5,0}';indicator:=coalesce(u#>>'{11,0}','');
 IF nullif(ref,'') IS NULL OR length(ref)>512 OR ref~'[[:cntrl:]]' OR jsonb_array_length(u->5)<>1
  OR nullif(u#>>'{2,0}','') IS NULL OR nullif(u#>>'{3,0}','') IS NULL OR jsonb_array_length(u->2)>3 OR jsonb_array_length(u->3)>3
  OR EXISTS(SELECT FROM jsonb_array_elements_text((u->2)||(u->3))c WHERE length(c)>35)
  OR coalesce(jsonb_array_length(u->7),1)<>1 OR coalesce(jsonb_array_length(u->11),1)<>1 OR indicator NOT IN('','1') THEN RETURN NULL;END IF;
 RETURN jsonb_build_object('sender',u->2,'receiver',u->3,'interchangeReference',ref,'uciReference',left(ref,14),
  'applicationReference',coalesce(u#>>'{7,0}',''),'environment',CASE WHEN indicator='1' THEN 'test' ELSE 'production' END,'testIndicator',indicator);
END $$;

 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_received_sources.wire_tokens_bounded_v1(text,integer)'))
  IS DISTINCT FROM 'f449d6789e7509ed8db56a739029ff58' THEN

DO $gridex_envelope_fix$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_ediel_technical_ack.envelope(text)'))
  IS DISTINCT FROM 'ee96b6c9683bb6b26bfc3d4ced05b3af' THEN
  RAISE EXCEPTION 'ediel_technical_envelope_framer_postcondition_mismatch';
 END IF;
 IF EXISTS(SELECT proowner, proacl, provolatile, prosecdef, proconfig, prorettype, proargtypes
   FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('gridex_ediel_technical_ack.envelope(text)')
   EXCEPT SELECT * FROM gridex_envelope_fix_before)
  OR (SELECT count(*) FROM gridex_envelope_fix_before)<>1 THEN
  RAISE EXCEPTION 'ediel_technical_envelope_framer_identity_changed';
 END IF;
END
$gridex_envelope_fix$;
DROP TABLE gridex_envelope_fix_before;
RESET statement_timeout;
RESET lock_timeout;
