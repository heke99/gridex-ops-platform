-- r4456: NY.46, NY.42. A grant revoked after the measured interval does not
-- change the identity of the already captured positive APERAK.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

DO $projection$
DECLARE
 target regprocedure := 'gridex_ediel_ack_replay.positive_service_scope_projection_v2(uuid,text,uuid,text,jsonb)'::regprocedure;
 original text;
 definition text;
 properties jsonb;
 revised text;
 checked constant text := $old$scopes:=gridex_ediel_ack_replay.current_service_grant_set_v2(c,env,ctx,sender,series.external_metering_point_id,series.product_id,series.period_start,series.period_end,contract,ids);$old$;
BEGIN
 SELECT p.prosrc, pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc'
 INTO STRICT original, definition, properties FROM pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex') <> 'dc90ca39c583e6ffdd24e6fd79664fa548f248507d609627c792c7976daf5e42'
    OR cardinality(string_to_array(original,checked)) <> 2 THEN
   RAISE EXCEPTION 'pre_stop_aperak_definition_changed';
 END IF;
 revised := replace(original,checked,checked || $new$
  -- The locked grant set just checked the captured IDs, the full series
  -- interval and late_value_scope_v1 for every revoked DGI grant. Compare
  -- against the original receipt only for a documented single revocation.
  -- All other facts still come from the current graph and must match exactly.
  IF sealed IS NOT NULL AND sealed_version IN (1,2)
     AND ctx->>'applicationReference' IN ('23-DGI-E66-T','23-DGI-E66-S')
     AND scopes @> '[{"grant":{"status":"revoked"}}]'::jsonb THEN
   SELECT jsonb_agg(
    CASE WHEN cur.item#>>'{grant,status}'='revoked' AND cur.item#>>'{grant,revoked_at}' IS NOT NULL
       AND prev.item#>>'{grant,status}'='active' AND prev.item#>'{grant,revoked_at}'='null'::jsonb
       AND (cur.item#>>'{grant,version}')::bigint=(prev.item#>>'{grant,version}')::bigint+1
       AND ((cur.item->'grant')-ARRAY['status','revoked_at','updated_at','version'])
           =((prev.item->'grant')-ARRAY['status','revoked_at','updated_at','version'])
       AND EXISTS (
         SELECT FROM public.ediel_service_history h
         WHERE h.company_id=c AND h.entity_table='ediel_data_access_grants'
           AND h.entity_id=(cur.item#>>'{grant,id}')::uuid
           AND to_jsonb(jsonb_populate_record(NULL::public.ediel_data_access_grants,h.before_record))=prev.item->'grant'
           AND to_jsonb(jsonb_populate_record(NULL::public.ediel_data_access_grants,h.after_record))=cur.item->'grant'
       )
     THEN jsonb_set(cur.item,'{grant}',prev.item->'grant',false)
     ELSE cur.item END ORDER BY cur.n)
   INTO scopes
   FROM jsonb_array_elements(scopes) WITH ORDINALITY AS cur(item,n)
   LEFT JOIN jsonb_array_elements(CASE sealed_version WHEN 1 THEN jsonb_build_array(chosen) ELSE chosen->'scopes' END) AS prev(item)
     ON prev.item#>>'{grant,id}'=cur.item#>>'{grant,id}';
  END IF;$new$);
 EXECUTE replace(definition,original,revised);
 IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties) THEN
   RAISE EXCEPTION 'pre_stop_aperak_properties_changed';
 END IF;
END $projection$;
COMMIT;
