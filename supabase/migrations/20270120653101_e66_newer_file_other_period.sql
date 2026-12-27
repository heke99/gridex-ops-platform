-- 25.9b. A newer E66 file for another period replaces the same hour. Before,
-- a monthly file with a changed hour was held when the hour came from a daily
-- file. The time of the version decides, never the order of arrival.
BEGIN;
SET LOCAL lock_timeout='5s';

-- Every stored hour is looked up by this key several times. Without the index
-- each lookup reads all the values of the company.
CREATE INDEX metering_values_current_dedupe_idx ON public.metering_values(company_id,canonical_dedupe_key) WHERE is_current;

-- At least one hour that this file has not stored, or no longer owns, belongs
-- to a newer file for another period. Such a file is finished hour by hour.
CREATE FUNCTION gridex_e66_intake.newer_period_owns_hour_v1(p_company uuid,p_source uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
  SELECT EXISTS (
    SELECT FROM gridex_e66_intake.qualified q
    JOIN gridex_utilts_binding.contracts c
      ON (c.company_id,c.source_message_id,c.transaction_id,c.series_id,c.contract_hash)
        =(p_company,q.source_id,q.transaction_id,q.series_id,q.contract_hash)
    JOIN public.meter_reading_series own ON (own.company_id,own.id)=(p_company,q.series_id)
    CROSS JOIN LATERAL jsonb_array_elements(c.contract->'observations') WITH ORDINALITY x(o,slot)
    JOIN public.metering_values m ON m.company_id=p_company AND m.is_current AND m.revision_status='current'
      AND m.canonical_dedupe_key=concat_ws('|',p_company::text,c.contract#>>'{metering,meteringPointId}',o->>'periodStart',o->>'periodEnd',
        coalesce(o->>'registerCode','default-register'),coalesce(o->>'productCode','default-product'),o->>'direction',o->>'unit')
    LEFT JOIN gridex_e66_metering_stage.effects e ON (e.source_id,e.ordinal)=(p_source,slot::integer-1)
    WHERE q.source_id=p_source
      AND CASE WHEN e.source_id IS NULL THEN m.value_kwh IS DISTINCT FROM (o->>'quantity')::numeric ELSE e.metering_id<>m.id END
      AND EXISTS (SELECT FROM gridex_utilts_binding.metering_application_receipts r
        JOIN gridex_utilts_binding.contracts k
          ON (k.company_id,k.environment,k.source_message_id,k.transaction_id)=(r.company_id,r.environment,r.source_message_id,r.transaction_id)
        JOIN public.meter_reading_series h ON (h.company_id,h.id)=(k.company_id,k.series_id)
        WHERE (r.company_id,r.environment,r.value_id)=(p_company,c.environment,m.id) AND r.source_message_id<>p_source
          AND (h.period_start,h.period_end) IS DISTINCT FROM (own.period_start,own.period_end)
          AND (h.series_kind,h.message_code,h.external_metering_point_id,h.resolution)
            =(own.series_kind,own.message_code,own.external_metering_point_id,own.resolution)
          AND (h.grid_area_id,h.product_id) IS NOT DISTINCT FROM (own.grid_area_id,own.product_id)
          AND coalesce(h.latest_update_date,h.registration_date)>coalesce(own.latest_update_date,own.registration_date)))
$$;
REVOKE ALL ON FUNCTION gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

-- As before, and for a file that is only partly replaced: the hours that no
-- newer file owns are stored first, at most 32 for each claim.
CREATE OR REPLACE FUNCTION public.gridex_finish_replaced_e66_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  w gridex_e66_intake.work;
  own public.meter_reading_series;
  k gridex_utilts_binding.contracts;
  job gridex_e66_metering_stage.jobs;
  request uuid;
  hour record;
  value public.metering_values;
  newer public.metering_values;
  normalized uuid;
  dedupe text;
  taken jsonb:='[]';
  evaluate boolean:=false;
  waiting boolean:=false;
  unfinished boolean:=false;
  stored integer:=0;
  started timestamptz:=clock_timestamp();
  since timestamptz;
BEGIN
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT * INTO w FROM gridex_e66_intake.work x
    WHERE (x.company_id,x.environment,x.mailbox_id,x.source_id)=(p_company,p_environment,p_mailbox,p_source) FOR UPDATE;
  IF w.source_id IS NULL OR p_lease IS NULL OR w.phase NOT IN ('normalization','readiness')
    OR w.lease_actor IS DISTINCT FROM p_actor OR w.lease_token IS DISTINCT FROM p_lease OR w.lease_until<=clock_timestamp()
  THEN RAISE EXCEPTION 'e66_dispatch_stale' USING ERRCODE='P0001'; END IF;
  IF gridex_e66_intake.request_upgrade_state_v1(p_source) NOT IN ('matched_basis','unmatched')
  THEN RAISE EXCEPTION 'e66_existing_work_held_for_qualified_reply' USING ERRCODE='55000'; END IF;
  SELECT c.* INTO STRICT k FROM gridex_e66_intake.qualified q JOIN gridex_utilts_binding.contracts c
      ON (c.company_id,c.environment,c.source_message_id,c.transaction_id,c.series_id,c.contract_hash)
        =(p_company,p_environment,q.source_id,q.transaction_id,q.series_id,q.contract_hash)
    WHERE q.source_id=p_source;
  SELECT * INTO STRICT own FROM public.meter_reading_series h WHERE (h.company_id,h.id)=(p_company,k.series_id);
  IF own.is_current IS DISTINCT FROM false AND NOT gridex_e66_intake.newer_period_owns_hour_v1(p_company,p_source)
  THEN RAISE EXCEPTION 'e66_delivery_not_replaced' USING ERRCODE='P0U01'; END IF;

  FOR hour IN SELECT ord::integer-1 ordinal,o,e.metering_id,e.normalized_id
    FROM jsonb_array_elements(k.contract->'observations') WITH ORDINALITY x(o,ord)
    LEFT JOIN gridex_e66_metering_stage.effects e ON (e.source_id,e.ordinal)=(p_source,ord::integer-1) ORDER BY ord LOOP
    dedupe:=concat_ws('|',p_company::text,k.contract#>>'{metering,meteringPointId}',hour.o->>'periodStart',hour.o->>'periodEnd',
      coalesce(hour.o->>'registerCode','default-register'),coalesce(hour.o->>'productCode','default-product'),hour.o->>'direction',hour.o->>'unit');
    normalized:=hour.normalized_id;
    IF hour.metering_id IS NOT NULL THEN
      SELECT * INTO STRICT value FROM public.metering_values m WHERE (m.company_id,m.id)=(p_company,hour.metering_id) FOR SHARE;
      IF NOT (value.is_current AND value.revision_status='current') THEN
        PERFORM gridex_utilts_binding.replay_metering_application_v1(p_company,p_source,k.contract,hour.ordinal,dedupe);
        normalized:=NULL;
      END IF;
    END IF;
    IF normalized IS NULL THEN
      BEGIN
        newer:=gridex_e66_intake.newer_value_v1(p_company,p_environment,p_source,own,dedupe);
        taken:=taken||jsonb_build_object('ordinal',hour.ordinal,'valueId',newer.id,'sourceId',newer.source_ediel_message_id);
        CONTINUE;
      EXCEPTION WHEN SQLSTATE 'P0U01' THEN
        IF SQLERRM='e66_newer_file_pending' THEN waiting:=true; CONTINUE; END IF;
        IF SQLERRM<>'e66_newer_value_missing' OR NOT own.is_current OR hour.metering_id IS NOT NULL THEN RAISE; END IF;
      END;
      -- No newer file has this hour, so it is still this file's hour to store.
      IF stored>=32 OR clock_timestamp()>started+interval '4 seconds' THEN unfinished:=true; CONTINUE; END IF;
      IF job.source_id IS NULL THEN
        INSERT INTO gridex_e66_metering_stage.jobs(source_id,company_id,environment,transaction_id,raw_hash,contract_hash,observation_count)
          VALUES(p_source,p_company,p_environment,k.transaction_id,w.payload_sha256,k.contract_hash,jsonb_array_length(k.contract->'observations'))
          ON CONFLICT (source_id) DO NOTHING;
        SELECT * INTO STRICT job FROM gridex_e66_metering_stage.jobs j
          WHERE (j.source_id,j.company_id,j.environment,j.transaction_id,j.raw_hash,j.contract_hash)
            =(p_source,p_company,p_environment,k.transaction_id,w.payload_sha256,k.contract_hash) FOR UPDATE;
      END IF;
      BEGIN
        SELECT * INTO STRICT value FROM gridex_e66_intake.consume_owned_e66_meter_v1(
          p_company,p_source,k.transaction_id,hour.ordinal,p_actor,k.contract);
        SELECT n.id INTO STRICT normalized FROM public.normalized_metering_values n
          WHERE n.company_id=p_company AND n.source_metering_value_id=value.id AND n.revision_status='current'
            AND CASE WHEN n.source_message_id=p_source THEN true
              ELSE gridex_e66_intake.has_retained_e66_primary_v1(job,hour.ordinal,value,n) END;
        INSERT INTO gridex_e66_metering_stage.effects VALUES(p_source,hour.ordinal,value.id,normalized);
      EXCEPTION WHEN SQLSTATE 'P0U01' THEN
        IF SQLERRM<>'metering_ownership_changed' THEN RAISE; END IF;
        PERFORM gridex_utilts_binding.record_period_review_v1(p_company,p_source);
        UPDATE gridex_e66_intake.work x SET ready_at=clock_timestamp()+interval '1 hour',lease_actor=NULL,lease_token=NULL,lease_until=NULL
          WHERE x.source_id=p_source;
        RETURN jsonb_build_object('sourceId',p_source,'state','held','transactionId',k.transaction_id);
      END;
      stored:=stored+1;
    END IF;
    -- The newer file keeps this row when the value is the same, and then
    -- relies on the billing decision that belongs to this file.
    evaluate:=evaluate OR EXISTS(SELECT FROM public.normalized_metering_values n
      WHERE (n.company_id,n.id,n.source_message_id,n.revision_status)=(p_company,normalized,p_source,'current')
        AND n.billing_gate_evaluated_at IS NULL);
  END LOOP;

  IF unfinished THEN
    UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp(),lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
    RETURN jsonb_build_object('sourceId',p_source,'state','progress','transactionId',k.transaction_id);
  END IF;
  IF evaluate THEN
    UPDATE gridex_e66_intake.work SET lease_until=clock_timestamp()+interval '60 seconds' WHERE source_id=p_source;
    RETURN jsonb_build_object('sourceId',p_source,'state','evaluate','transactionId',k.transaction_id);
  END IF;
  IF waiting THEN
    -- The newer file is in the queue. After an hour a person must see both.
    INSERT INTO gridex_e66_intake.delivery_failures AS f(source_id,reason,actor_id) VALUES(p_source,'e66_newer_file_pending',p_actor)
      ON CONFLICT (source_id) DO UPDATE SET reason=excluded.reason,actor_id=excluded.actor_id,last_at=clock_timestamp(),
        first_at=CASE WHEN f.reason=excluded.reason THEN f.first_at ELSE clock_timestamp() END
      RETURNING f.first_at INTO since;
    IF since<=clock_timestamp()-interval '1 hour' THEN
      PERFORM gridex_e66_intake.open_delivery_case_v1(w,'e66_newer_file_pending');
    END IF;
    UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp()+interval '5 minutes',lease_actor=NULL,lease_token=NULL,lease_until=NULL
      WHERE source_id=p_source;
    RETURN jsonb_build_object('sourceId',p_source,'state','waiting','transactionId',k.transaction_id);
  END IF;

  INSERT INTO gridex_e66_intake.replaced_deliveries(source_id,contract_hash,replaced_hours,actor_id)
    VALUES(p_source,k.contract_hash,taken,p_actor);
  INSERT INTO gridex_e66_intake.completions(source_id,company_id,environment,source_sha256,transaction_id,contract_hash,
      observation_count,seal_actor,seal_lease,historical_only)
    VALUES(p_source,p_company,p_environment,w.payload_sha256,k.transaction_id,k.contract_hash,0,p_actor,p_lease,true);
  UPDATE gridex_e66_intake.matched_request_basis b SET response_base=NULL WHERE b.source_id=p_source RETURNING b.request_id INTO request;
  UPDATE gridex_e66_intake.work SET phase='complete',lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
  IF NOT gridex_e66_intake.is_historical_completion_v1(p_source)
  THEN RAISE EXCEPTION 'e66_replaced_delivery_unavailable' USING ERRCODE='P0U01'; END IF;
  UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
      resolved_by=p_actor,resolution_status='source_replaced'
    WHERE (i.company_id,i.environment,i.source_message_id)=(p_company,p_environment,p_source)
      AND i.extracted_identifiers->>'reason'='metering_ownership_changed' AND i.status IN ('open','manual_review','in_review');
  -- The newer file may not refer to our request. Only a person can tell.
  INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT p_company,p_source,'business_match_or_authorization','warning',p_environment,
    'Svaret på begäran ersattes av en nyare fil innan det var klart. Kontrollera om begäran är besvarad.',
    jsonb_build_object('reason','e66_request_reply_replaced','dataRequestId',r.id,'meteringPointId',r.metering_point_id),'open'
  FROM public.grid_owner_data_requests r
  WHERE (r.company_id,r.id)=(p_company,request) AND r.status IN ('pending','sent')
    AND NOT EXISTS(SELECT FROM gridex_e66_intake.matched_request_basis b WHERE b.request_id=request AND b.source_id<>p_source);
  RETURN jsonb_build_object('sourceId',p_source,'state','complete','transactionId',k.transaction_id);
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.is_historical_completion_v1(p_source uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT EXISTS (
    SELECT FROM gridex_e66_intake.work w
    JOIN gridex_e66_intake.completions d
      ON (d.source_id,d.company_id,d.environment,d.source_sha256)=(w.source_id,w.company_id,w.environment,w.payload_sha256)
    JOIN gridex_e66_intake.qualified q ON (q.source_id,q.transaction_id,q.contract_hash)=(d.source_id,d.transaction_id,d.contract_hash)
    JOIN public.meter_reading_series s ON (s.id,s.company_id,s.source_ediel_message_id,s.source_transaction_reference)
      =(q.series_id,w.company_id,w.source_id,q.transaction_id)
    WHERE w.source_id=p_source AND w.phase='complete' AND d.historical_only AND s.message_code='E66'
      AND NOT EXISTS (SELECT FROM gridex_e66_request_retry.commands r WHERE r.source_id=w.source_id)
      -- A file that a newer one for another period has replaced is still the
      -- latest version of its own period.
      AND (EXISTS (SELECT FROM gridex_e66_intake.replaced_deliveries x WHERE (x.source_id,x.contract_hash)=(d.source_id,d.contract_hash)
          AND (NOT s.is_current OR jsonb_array_length(x.replaced_hours)>0))
        OR (NOT s.is_current AND s.version_no>1 AND s.supersedes_series_id IS NULL
          AND NOT EXISTS (SELECT FROM gridex_e66_metering_stage.jobs j WHERE j.source_id=w.source_id)))
  )
$$;

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])','6e4b494bde52c653b4c2ac689eba0fee',
     'sc046_current_count bigint;',
     'sc046_current_count bigint; other_period boolean;'),
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',NULL,
     'OR sc046_old.source_transaction_reference IS DISTINCT FROM v_result.source_transaction_reference
    OR jsonb_build_array(sc046_old.company_id::text,sc046_old.series_kind,sc046_old.message_code,coalesce(sc046_old.external_metering_point_id,''''),
    coalesce(sc046_old.grid_area_id,''''),sc046_old.period_start,sc046_old.period_end,sc046_old.resolution,coalesce(sc046_old.product_id,'''')) IS DISTINCT FROM sc046_cohort THEN
    RAISE EXCEPTION ''utilts_consumption_correction_binding_invalid'' USING ERRCODE=''P0U01''; END IF;',
     'OR sc046_old.source_transaction_reference IS DISTINCT FROM v_result.source_transaction_reference
    OR (sc046_old.company_id,sc046_old.series_kind,sc046_old.message_code,sc046_old.external_metering_point_id,sc046_old.grid_area_id,sc046_old.resolution,sc046_old.product_id)
      IS DISTINCT FROM (sc046_own.company_id,sc046_own.series_kind,sc046_own.message_code,sc046_own.external_metering_point_id,sc046_own.grid_area_id,sc046_own.resolution,sc046_own.product_id) THEN
    RAISE EXCEPTION ''utilts_consumption_correction_binding_invalid'' USING ERRCODE=''P0U01''; END IF;
   other_period:=(sc046_old.period_start,sc046_old.period_end) IS DISTINCT FROM (sc046_own.period_start,sc046_own.period_end);
   -- Every file for another period that has stated this amount must be older,
   -- not only the first one. The same time decides nothing: a person does.
   FOR sc046_previous_time IN SELECT coalesce(h.latest_update_date,h.registration_date) FROM public.meter_reading_series h
     WHERE h.company_id=p_company_id AND (h.period_start,h.period_end) IS DISTINCT FROM (sc046_own.period_start,sc046_own.period_end)
       AND (h.id=sc046_old.id OR h.id IN (SELECT a.persisted_series_id FROM public.metering_value_sources l
         JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.source_message_id,a.source_transaction_id)
           =(l.company_id,l.source_ediel_message_id,l.source_transaction_reference)
         WHERE (l.company_id,l.metering_value_id)=(p_company_id,v_result.id)))
     ORDER BY 1 DESC NULLS FIRST LIMIT 1 LOOP
    IF sc046_previous_time>sc046_time THEN
     RAISE EXCEPTION ''utilts_consumption_correction_binding_invalid'' USING ERRCODE=''P0U01'';
    ELSIF (sc046_previous_time<sc046_time) IS NOT TRUE THEN
     RAISE EXCEPTION ''utilts_consumption_correction_not_newer'' USING ERRCODE=''P0U01''; END IF;
   END LOOP;'),
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',NULL,
     'OR sc046_own.is_current IS DISTINCT FROM true OR sc046_own.version_no<=1
    OR sc046_own.supersedes_series_id IS NULL OR',
     'OR sc046_own.is_current IS DISTINCT FROM true OR (NOT other_period AND (sc046_own.version_no<=1
    OR sc046_own.supersedes_series_id IS NULL)) OR'),
    -- The two periods have separate version chains. The complete chain of this
    -- file was checked above, and the older file against its own contract.
    ('gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])',NULL,
     'LOOP
    sc046_id:=sc046_hop.supersedes_series_id;',
     'LOOP
    EXIT WHEN other_period;
    sc046_id:=sc046_hop.supersedes_series_id;'),
    ('public.gridex_claim_e66_normalization_v1(uuid,text,uuid,uuid)','96814d3282f5896df0846745274b8974',
     'AND NOT h.is_current)','AND NOT h.is_current) OR gridex_e66_intake.newer_period_owns_hour_v1(w.company_id,w.source_id)'),
    ('public.gridex_claim_e66_readiness_v1(uuid,text,uuid,uuid)','d32dc76581fc8287a0cf3063d9c2c278',
     'AND NOT h.is_current)','AND NOT h.is_current) OR gridex_e66_intake.newer_period_owns_hour_v1(w.company_id,w.source_id)')
  ) AS patches(target,predecessor,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF item.predecessor<>md5(body) THEN RAISE EXCEPTION 'e66_other_period_predecessor_changed: % %',item.target,md5(body); END IF;
    IF array_length(string_to_array(body,item.anchor),1)<>2 THEN RAISE EXCEPTION 'e66_other_period_anchor_changed: %',item.anchor; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
