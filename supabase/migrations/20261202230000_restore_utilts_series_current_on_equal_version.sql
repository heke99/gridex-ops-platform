-- Forward restore of gridex_utilts_binding.persist_series_v2 to its exact pre-T3-017 body.
-- 20261202060700 (port of open PR #957, claude-track3/017) made an equal 532/512 non-current history.
-- That contradicts verified native contracts of the canonical consumer that run in clean-migration-replay:
--  * R1: an identical different-source version is reused with separate lineage, and a colliding stored
--    business row is refused with utilts_consumption_existing_(metering|normalized)_conflict;
--  * SC046: an equal own version time with different quantity is refused with
--    utilts_consumption_correction_not_newer (it was positively acknowledged as late history instead);
--  * a new correction with the same 532/512 supersedes the stored head.
-- The body is restored by the exact inverse of the four 20261202060700 needle/replacement pairs, from the
-- exact T3-017 body hash to the exact pre-T3-017 body hash (afd313ac...), with unchanged pg_proc metadata
-- (signature, SECURITY DEFINER, search_path, owner, ACL). No RLS, grant, table or data change.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $t3017r$DECLARE f record;pair text[];body text;
 pairs CONSTANT text[][]:=ARRAY[
  ARRAY[$n$        if v_same_time and not v_same_content then
          -- T3-017: same 532/512, different content: version conflict for review.
          insert into public.ediel_manual_review_items(company_id,ediel_message_id,issue_type,title,description,status,payload)
          values (p_company_id,p_source_message_id,'utilts_series_version_conflict',
            'UTILTS series version conflict',
            'Same 532/512 as the current series with different content; stored as non-current history.',
            'open',jsonb_build_object('environment',p_environment,'conflicts',jsonb_build_array(jsonb_build_object(
              'transactionId',v_transaction_id,'seriesId',v_series_id,'currentSeriesId',v_previous_id,
              'versionTime',coalesce(nullif(v_item->>'latestUpdateDate','')::timestamptz,nullif(v_item->>'registrationDate','')::timestamptz),
              'seriesHash',encode(digest(convert_to(v_item::text,'UTF8'),'sha256'),'hex'),
              'currentSeriesHash',(select p.immutable_hash from public.meter_reading_series p where p.id=v_previous_id)))))
          on conflict(ediel_message_id,issue_type) do update
            set payload=jsonb_set(ediel_manual_review_items.payload,'{conflicts}',
                  coalesce(ediel_manual_review_items.payload->'conflicts','[]'::jsonb)||(excluded.payload->'conflicts')),
                updated_at=now()
            where ediel_manual_review_items.company_id=p_company_id;
          if not found then raise exception 'utilts_series_version_conflict_unrecorded' using errcode='23514'; end if;
        end if;
        if v_previous_id is not null and not v_late_older then
          update public.meter_reading_series set is_current=false where id=v_previous_id;$n$,$n$        if v_previous_id is not null and not v_late_older then
          update public.meter_reading_series set is_current=false where id=v_previous_id;$n$],
  ARRAY[$n$        select coalesce(nullif(v_item->>'latestUpdateDate','')::timestamptz,nullif(v_item->>'registrationDate','')::timestamptz)
               < coalesce(p.latest_update_date,p.registration_date),
               coalesce(nullif(v_item->>'latestUpdateDate','')::timestamptz,nullif(v_item->>'registrationDate','')::timestamptz)
               = coalesce(p.latest_update_date,p.registration_date),
               ((v_item-'transactionId')#-'{consumptionContract,transactionId}')
               = ((p.raw_transaction-'transactionId')#-'{consumptionContract,transactionId}')
          into v_late_older,v_same_time,v_same_content from public.meter_reading_series p where p.id=v_previous_id;
        v_late_older := coalesce(v_late_older,false);
        -- T3-017: an equal 532/512 is not newer; the consumer refuses it, so it
        -- never displaces the current head. It is retained as history.
        v_same_time := coalesce(v_same_time,false);
        v_same_content := v_same_time and coalesce(v_same_content,false);
        v_late_older := v_late_older or v_same_time;
$n$,$n$        select coalesce(nullif(v_item->>'latestUpdateDate','')::timestamptz,nullif(v_item->>'registrationDate','')::timestamptz)
               < coalesce(p.latest_update_date,p.registration_date)
          into v_late_older from public.meter_reading_series p where p.id=v_previous_id;
        v_late_older := coalesce(v_late_older,false);
$n$],
  ARRAY[$n$      v_late_older := false;
      v_same_time := false;
      v_same_content := false;
$n$,$n$      v_late_older := false;
$n$],
  ARRAY[$n$  v_late_older boolean;
  v_same_time boolean;
  v_same_content boolean;
$n$,$n$  v_late_older boolean;
$n$]];
BEGIN
 SELECT p.oid,to_jsonb(p)-'prosrc' metadata,p.prosrc,pg_get_functiondef(p.oid) definition INTO STRICT f FROM pg_proc p
  WHERE oid='gridex_utilts_binding.persist_series_v2(uuid,text,uuid,text,jsonb)'::regprocedure;
 IF encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')<>'e82c1a961eedf9a44052266f5b5198e61f89f773e8ed47d8cf055de27265b11d'
 THEN RAISE EXCEPTION 'utilts_series_current_restore_predecessor_required';END IF;
 body:=f.prosrc;
 FOREACH pair SLICE 1 IN ARRAY pairs LOOP
  IF (length(body)-length(replace(body,pair[1],'')))/length(pair[1])<>1 THEN RAISE EXCEPTION 'utilts_series_current_restore_anchor_required';END IF;
  body:=replace(body,pair[1],pair[2]);
 END LOOP;
 IF encode(sha256(convert_to(body,'UTF8')),'hex')<>'afd313aca7c2ba1ef5022c766eb2852669042b6fc37c7fd3e8dffeb9624d712f'
 THEN RAISE EXCEPTION 'utilts_series_current_restore_result_mismatch';END IF;
 IF (length(f.definition)-length(replace(f.definition,f.prosrc,'')))/length(f.prosrc)<>1 THEN RAISE EXCEPTION 'utilts_series_current_restore_definition_conflict';END IF;
 EXECUTE replace(f.definition,f.prosrc,body);
 IF(SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=f.oid) IS DISTINCT FROM f.metadata THEN RAISE EXCEPTION 'utilts_series_current_restore_metadata_changed';END IF;
END$t3017r$;
COMMIT;
