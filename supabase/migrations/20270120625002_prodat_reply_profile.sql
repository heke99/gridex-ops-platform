-- r4456: V03, J10, J11. Keep existing original projections immutable.
BEGIN;
SET LOCAL lock_timeout = '2s';

-- Both APERAK validators use the immutable source projection. The reply
-- may belong to a newer edition than its original. Use the same physical
-- envelope witness as prodat_outcomes_v2, including for historical replays.
-- The original comparison, all source matching and dispatch checks remain.
DO $profiles$
DECLARE
 target regprocedure;
 definition text;
 metadata jsonb;
 anchor constant text := $sql$IF cfg IS NULL OR a->'type' IS DISTINCT FROM cfg->'technicalProfile' THEN RETURN false;END IF;$sql$;
 extension constant text := $sql$IF NOT is_utilts AND gridex_ack_authority.prodat_original_edition_v1(p_raw,'APERAK')='27.A:r1' THEN
  cfg:=jsonb_set(cfg,'{technicalProfile,4}',a#>'{type,4}',false);
 END IF;
 $sql$;
BEGIN
 FOREACH target IN ARRAY ARRAY[
  'gridex_ediel_ack_guide.validate_before_registered_responses_v1(text,text,jsonb)'::regprocedure,
  'gridex_ediel_ack_guide.validate_prodat_planned_v1(text,text,jsonb,jsonb)'::regprocedure
 ] LOOP
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT definition,metadata FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(definition,anchor))<>2 OR strpos(definition,extension)>0
     OR strpos(definition,'gridex_ack_authority.source_match_v1(a,s)')=0 THEN
   RAISE EXCEPTION 'unexpected_prodat_ack_profile: %',target;
  END IF;
  EXECUTE replace(definition,anchor,extension||anchor);
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM metadata THEN
   RAISE EXCEPTION 'changed_prodat_ack_metadata: %',target;
  END IF;
 END LOOP;
END $profiles$;
COMMIT;
