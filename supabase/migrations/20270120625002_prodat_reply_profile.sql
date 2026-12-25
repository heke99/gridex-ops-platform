-- r4456: V03, J10, J11. Keep existing original projections immutable.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- The guide checks run after source_match_v1. Bind only the last component
-- of the comparison profile to the registered edition for the physical UNB
-- day of the reply. Never select by its asserted UNH or today's replay date.
-- require_prodat_scope_v1 also enforces the actual Swedish dispatch day.
DO $profiles$
DECLARE
 target regprocedure;
 definition text;
 body text;
 metadata jsonb;
 codes constant jsonb:=gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',
    TIMESTAMP '2027-04-01' AT TIME ZONE 'Europe/Stockholm');
 anchor constant text := $sql$IF cfg IS NULL OR a->'type' IS DISTINCT FROM cfg->'technicalProfile' THEN RETURN false;END IF;$sql$;
 extension constant text := format($sql$IF NOT is_utilts THEN
  DECLARE
   original_edition constant text:=gridex_ack_authority.prodat_original_edition_v1(gridex_received_sources.received_prodat_spacing_v1(p_source_raw),'PRODAT');
   stamp text;
  BEGIN
   IF original_edition IS NULL THEN RETURN false; END IF;
   SELECT seg#>>'{elements,4,0}' INTO STRICT stamp FROM jsonb_array_elements(tokens)seg WHERE seg->>'tag'='UNB';
   IF (stamp ~ '^(20)?[0-9]{6}$') IS NOT TRUE THEN RETURN false; END IF;
   CASE gridex_ediel_source_rules.prodat_send_edition_v1(
    make_date(2000+left(right(stamp,6),2)::int,left(right(stamp,4),2)::int,right(stamp,2)::int))
   WHEN '27.A:r1' THEN cfg:=jsonb_set(cfg,'{technicalProfile,4}',%L::jsonb,false);
   WHEN '26.A:r3' THEN IF original_edition<>'26.A:r3' THEN RETURN false; END IF;
   ELSE RETURN false;
   END CASE;
  END;
 END IF;
 $sql$,codes->0);
BEGIN
 IF (jsonb_array_length(codes)=1 AND jsonb_typeof(codes->0)='string' AND codes->>0 ~ '^[A-Z0-9]{1,6}$') IS NOT TRUE
    OR NOT EXISTS (
      SELECT FROM gridex_ediel_ack_guide.editions e, jsonb_array_elements(e.projection->'registeredGuideScopes') g
      WHERE g->>'family'='PRODAT' AND g->>'version'='27.A:r1' AND g->'associationAssignedCode'=codes->0
    ) THEN RAISE EXCEPTION 'missing_registered_prodat_reply_profile'; END IF;
 FOREACH target IN ARRAY ARRAY[
  'gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)'::regprocedure,
  'gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)'::regprocedure
 ] LOOP
  SELECT pg_get_functiondef(p.oid),p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT definition,body,metadata FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(body,anchor))<>2 OR strpos(body,extension)>0
     OR strpos(left(body,strpos(body,anchor)-1),'gridex_ack_authority.source_match_v1(a,s)')=0 THEN
   RAISE EXCEPTION 'unexpected_prodat_ack_profile: %',target;
  END IF;
  EXECUTE replace(definition,anchor,extension||anchor);
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND to_jsonb(p)-'prosrc'=metadata
     AND p.prosrc=replace(body,anchor,extension||anchor)) THEN
   RAISE EXCEPTION 'changed_prodat_ack_body_or_metadata: %',target;
  END IF;
 END LOOP;
END $profiles$;
COMMIT;
