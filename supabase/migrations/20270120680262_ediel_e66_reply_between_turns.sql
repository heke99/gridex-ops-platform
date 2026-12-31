-- SIM-65: ett köat svar på en serie misslyckades för gott om det skulle sändas i pausen mellan två turer på samma fil.
-- Kravet på en pågående tur gäller den som skapar svaret. Avsändaren är en annan och har aldrig haft turen.
-- Ett svar som redan är bokfört på serien får sändas. Varje timme prövas fortfarande mot det som är lagrat nu.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $apply$
DECLARE target regprocedure:='gridex_e66_intake.point_delivery_stored_v1(uuid,text,uuid,text,text,text)'; src text; updated text; attributes jsonb;
 old_text text:='(d.completed_at IS NULL AND w.phase=''qualification'' AND w.lease_token IS NOT NULL AND w.lease_until>statement_timestamp()))';
 new_text text:='(d.completed_at IS NULL AND w.phase=''qualification'' AND w.lease_token IS NOT NULL AND w.lease_until>statement_timestamp()) OR
       (d.completed_at IS NULL AND w.phase=''qualification'' AND EXISTS(SELECT FROM public.ediel_ack_transaction_results r
         WHERE (r.company_id,r.environment,r.source_message_id,r.source_transaction_id,r.persisted_series_id)=(w.company_id,w.environment,w.source_id,a.transaction_id,a.series_id)
           AND r.disposition=''accepted'' AND r.final_response_type=''positive_aperak'' AND r.response_message_id IS NOT NULL AND r.finalized_at IS NOT NULL)))';
BEGIN
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE p.oid=target;
 IF md5(src)<>'24091a1f786db60672b3d52a77070220' OR cardinality(string_to_array(src,old_text))<>2 THEN RAISE EXCEPTION 'e66_reply_between_turns_predecessor_changed'; END IF;
 updated:=replace(src,old_text,new_text);
 EXECUTE replace(pg_get_functiondef(target),src,updated);
 IF (SELECT p.prosrc IS DISTINCT FROM updated OR to_jsonb(p)-'prosrc' IS DISTINCT FROM attributes FROM pg_proc p WHERE p.oid=target)
 THEN RAISE EXCEPTION 'e66_reply_between_turns_attributes_changed'; END IF;
END $apply$;
COMMIT;
