-- R44.5.6 19.0. Persist the review outside the failed chunk, never an ACK.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $apply$
DECLARE spec record; src text; updated text; attributes jsonb;
BEGIN
 FOR spec IN SELECT * FROM (VALUES
 ('public.gridex_consume_utilts_metering_v1(uuid,uuid,text,integer,uuid,jsonb)'::regprocedure,
 $a$RETURN gridex_e66_intake.consume_owned_e66_meter_v1(
  p_company_id,p_source_message_id,p_transaction_id,p_observation_ordinal,p_actor_id,p_expected_contract);$a$,
 $b$BEGIN
  RETURN gridex_e66_intake.consume_owned_e66_meter_v1(
   p_company_id,p_source_message_id,p_transaction_id,p_observation_ordinal,p_actor_id,p_expected_contract);
 EXCEPTION WHEN SQLSTATE 'P0U01' THEN
  IF SQLERRM <> 'metering_ownership_changed' THEN RAISE; END IF;
  PERFORM gridex_utilts_binding.record_period_review_v1(p_company_id,p_source_message_id);
  RETURN NULL;
 END;$b$),
 ('public.gridex_normalize_e66_with_customer_outcome_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)'::regprocedure,
 $a$EXCEPTION WHEN lock_not_available THEN$a$,
 $b$EXCEPTION WHEN SQLSTATE 'P0U01' THEN
  IF SQLERRM <> 'metering_ownership_changed' THEN RAISE; END IF;
  PERFORM gridex_utilts_binding.record_period_review_v1(p_company,p_source);
  UPDATE gridex_e66_intake.work w SET ready_at=clock_timestamp()+interval '1 hour',
    lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE (w.source_id,w.company_id,w.environment,w.mailbox_id,w.lease_actor,w.lease_token)
      =(p_source,p_company,p_environment,p_mailbox,p_actor,p_lease);
  RETURN jsonb_build_object('state','held','sourceId',p_source,'reason','metering_ownership_changed');
 WHEN lock_not_available THEN$b$),
 ('public.gridex_step_mixed_e66_worker_v1(uuid,text,uuid,uuid,text,uuid,text,uuid,uuid,jsonb)'::regprocedure,
 $a$PERFORM gridex_e66_metering_stage.consume_mixed_chunk_v1(
        p_company,p_environment,p_mailbox,p_source,p_actor,p_ide,coalesce(cursor_now,0),8);$a$,
 $b$BEGIN
        PERFORM gridex_e66_metering_stage.consume_mixed_chunk_v1(
          p_company,p_environment,p_mailbox,p_source,p_actor,p_ide,coalesce(cursor_now,0),8);
      EXCEPTION WHEN SQLSTATE 'P0U01' THEN
        IF SQLERRM <> 'metering_ownership_changed' THEN RAISE; END IF;
        PERFORM gridex_utilts_binding.record_period_review_v1(p_company,p_source);
        PERFORM gridex_e66_intake.yield_mixed_worker_attempt_v1(p_source,p_ide,p_worker_lease,true);
        UPDATE gridex_e66_intake.mixed_worker_attempts a SET next_attempt_at=clock_timestamp()+interval '1 hour'
          WHERE a.source_id=p_source AND a.transaction_id=p_ide AND a.lease_token IS NULL
          AND EXISTS (SELECT FROM gridex_e66_intake.work w WHERE (w.source_id,w.company_id,w.environment,w.mailbox_id)
            =(p_source,p_company,p_environment,p_mailbox));
        RETURN jsonb_build_object('kind','held','reason','metering_ownership_changed','progress',false);
      END;$b$)
 ) AS changes(target,needle,replacement)
 LOOP
   SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE oid=spec.target;
   IF cardinality(string_to_array(src,spec.needle))<>2 THEN RAISE EXCEPTION 'e66_review_predecessor_changed %',spec.target; END IF;
   updated:=replace(src,spec.needle,spec.replacement);
   EXECUTE replace(pg_get_functiondef(spec.target),src,updated);
   IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=spec.target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
   THEN RAISE EXCEPTION 'e66_review_attributes_changed %',spec.target; END IF;
 END LOOP;
END $apply$;
COMMIT;
