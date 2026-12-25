-- 19.0b. Releasing E13 quarantine alone does not prove a successful E66 replay.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_utilts_binding.resolve_period_review_v1(co uuid,p_source uuid,point uuid,actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE env text;
BEGIN
  SELECT m.environment INTO env FROM public.ediel_messages m
  WHERE (m.company_id,m.id,m.direction,m.message_family,m.message_code)=(co,p_source,'inbound','UTILTS','E66')
    AND EXISTS (SELECT FROM public.ediel_unresolved_items i
      WHERE (i.company_id,i.source_message_id,i.environment)=(co,p_source,m.environment)
        AND i.issue_type='billing_period_missing' AND i.status IN ('open','manual_review')
        AND i.extracted_identifiers->>'reason'='metering_ownership_changed');
  IF NOT FOUND THEN RETURN; END IF;

  -- The original review is shared by the observations of one received source.
  -- Serialize with record_period_review_v1 and check every interval, including
  -- observations in other transactions on that source.
  PERFORM pg_advisory_xact_lock(hashtextextended('period-review:'||co::text||':'||p_source::text,0));
  IF NOT EXISTS (
    SELECT FROM gridex_utilts_binding.contracts k JOIN gridex_utilts_binding.e66_period_owners x
      ON (x.company_id,x.series_id)=(k.company_id,k.series_id)
    WHERE (k.company_id,k.environment,k.source_message_id,x.point_id)=(co,env,p_source,point)
  ) OR EXISTS (
    SELECT FROM gridex_utilts_binding.contracts k JOIN gridex_utilts_binding.e66_period_owners x
      ON (x.company_id,x.series_id)=(k.company_id,k.series_id)
    LEFT JOIN public.metering_points mp ON (mp.company_id,mp.id)=(x.company_id,x.point_id)
    WHERE (k.company_id,k.environment,k.source_message_id)=(co,env,p_source)
      AND (x.assignment->>'periodId' IS NULL OR mp.id IS NULL
        OR x.live_owner IS DISTINCT FROM jsonb_build_array(mp.customer_id,mp.site_id,mp.customer_site_id,mp.grid_owner_id))
  ) OR EXISTS (
    SELECT FROM public.metering_values m
    WHERE m.company_id=co AND m.source_ediel_message_id=p_source AND m.status='quarantined'
  ) OR EXISTS (
    SELECT FROM public.normalized_metering_values n
    WHERE n.company_id=co AND n.source_message_id=p_source AND n.status='quarantined'
  ) THEN RETURN; END IF;

  -- The point's present customer does not vouch for the previous customer's
  -- site or request. Repeat the writer's ownership checks once per distinct
  -- attribution. All assignments above are already frozen, so this is read-only.
  BEGIN
    PERFORM gridex_utilts_binding.e66_observation_owner_v1(co,k.series_id,k.contract->'metering',first_hour.o)
    FROM gridex_utilts_binding.contracts k
    CROSS JOIN LATERAL (
      SELECT DISTINCT ON (x.assignment) o
      FROM jsonb_array_elements(k.contract->'observations') o
      JOIN gridex_utilts_binding.e66_period_owners x
        ON (x.company_id,x.series_id)=(co,k.series_id)
        AND (x.period_start,x.period_end)=((o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz)
      WHERE o->>'direction'='consumption'
      ORDER BY x.assignment,x.period_start
    ) first_hour
    WHERE (k.company_id,k.environment,k.source_message_id)=(co,env,p_source)
      AND k.contract->>'messageCode'='E66' AND k.contract#>>'{metering,capability}'='write';

    -- Reuse the receipt fingerprints that project just the original fields
    -- without serializing the entire source payload for every interval.
    IF EXISTS (
      SELECT FROM gridex_utilts_binding.contracts k
      CROSS JOIN LATERAL jsonb_array_elements(k.contract->'observations') WITH ORDINALITY AS obs(o,ord)
      WHERE (k.company_id,k.environment,k.source_message_id)=(co,env,p_source)
        AND k.contract->>'messageCode'='E66' AND k.contract#>>'{metering,capability}'='write'
        AND o->>'direction'='consumption'
        AND NOT EXISTS (
          SELECT FROM gridex_utilts_binding.e66_period_owners x
          JOIN gridex_utilts_binding.metering_application_receipts r
            ON (r.company_id,r.environment,r.source_message_id,r.transaction_id,r.observation_ordinal)
              =(co,env,p_source,k.transaction_id,obs.ord-1)
          JOIN public.metering_values m ON (m.company_id,m.id)=(co,r.value_id)
          JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)=(co,r.normalized_id,m.id)
          JOIN public.metering_value_sources l
            ON (l.company_id,l.id,l.metering_value_id,l.normalized_metering_value_id,l.source_ediel_message_id,l.source_transaction_reference)
              =(co,r.source_link_id,m.id,n.id,p_source,k.transaction_id)
            AND l.source_line_reference IS NOT DISTINCT FROM o->>'sourceLineReference'
          JOIN public.ediel_messages original
            ON (original.company_id,original.id,original.environment)=(co,m.source_ediel_message_id,env)
          WHERE (x.company_id,x.series_id,x.point_id)=(co,k.series_id,(k.contract#>>'{metering,meteringPointId}')::uuid)
            AND (x.period_start,x.period_end)=((o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz)
            AND (m.metering_point_id,m.period_start,m.period_end)=(x.point_id,x.period_start,x.period_end)
            AND (n.metering_point_id,n.period_start,n.period_end)=(x.point_id,x.period_start,x.period_end)
            AND m.status IS DISTINCT FROM 'quarantined' AND n.status<>'quarantined'
            AND (m.customer_id,m.supply_period_id)=(n.customer_id,n.supply_period_id)
            AND (m.customer_id::text,m.supply_period_id::text)=(x.assignment->>'customerId',x.assignment->>'periodId')
            AND NOT EXISTS (
              SELECT FROM public.metering_value_sources other
              LEFT JOIN public.ediel_messages src ON (src.company_id,src.id)=(other.company_id,other.source_ediel_message_id)
              WHERE (other.company_id,other.metering_value_id)=(co,m.id)
                AND (src.environment IS DISTINCT FROM env OR (other.id<>l.id
                  AND (other.source_ediel_message_id,other.source_transaction_reference)=(p_source,k.transaction_id)
                  AND other.source_line_reference IS NOT DISTINCT FROM l.source_line_reference))
            )
            AND r.contract_hash=decode(k.contract_hash,'hex')
            AND r.value_hash=gridex_e66_intake.mixed_e73_value_fingerprint_v1(m)
            AND r.normalized_hash=gridex_e66_intake.mixed_e73_normalized_fingerprint_v1(n)
            AND CASE WHEN m.is_current THEN m.revision_status='current' AND n.revision_status='current'
              ELSE (gridex_utilts_binding.replay_metering_application_v1(
                co,p_source,k.contract,(obs.ord-1)::integer,m.canonical_dedupe_key)).id=m.id END
            AND x.assignment=gridex_utilts_binding.e66_assignment_v1(co,x.point_id,x.period_start,x.period_end)
          FOR SHARE OF m,n,l
        )
    ) THEN RETURN; END IF;
  EXCEPTION WHEN SQLSTATE 'P0U01' THEN
    -- Another observation still needs review. Keep this successful write.
    RETURN;
  END;

  WITH closed AS (
    UPDATE public.ediel_unresolved_items i
    SET status='resolved',resolved_at=statement_timestamp(),updated_at=statement_timestamp(),
        resolved_by=actor,resolution_status='supply_period_registered'
    WHERE (i.company_id,i.source_message_id,i.environment)=(co,p_source,env)
      AND i.issue_type='billing_period_missing' AND i.status IN ('open','manual_review')
      AND i.extracted_identifiers->>'reason'='metering_ownership_changed'
      AND (NOT (i.extracted_identifiers ? 'meteringPointId') OR i.extracted_identifiers->>'meteringPointId'=point::text)
    RETURNING i.id
  )
  INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
  SELECT co,p_source,'validated','success','Alla mätvärden har efter omläsning rätt kund och leveransperiod.',
    jsonb_build_object('reason','metering_ownership_changed','result','resolved','reviewId',closed.id,'meteringPointId',point),actor
  FROM closed;
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.resolve_period_review_v1(uuid,uuid,uuid,uuid)
  FROM PUBLIC,anon,authenticated,service_role;

-- Finish only after the existing writer has succeeded, also when a correction
-- has already superseded the original observation. No receipt is modified.
DO $apply$
DECLARE
  writer regprocedure:='gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])'::regprocedure;
  src text; updated text; attributes jsonb;
  historical text:=$a$RETURN gridex_utilts_binding.replay_metering_application_v1(
    p_company_id,p_source_message_id,v_contract,p_observation_ordinal,v_key);$a$;
  finish text:=$b$IF v_contract->>'messageCode'='E66' AND v_observation->>'direction'='consumption'
    AND v_result.status IS DISTINCT FROM 'quarantined' THEN
    PERFORM gridex_utilts_binding.resolve_period_review_v1(p_company_id,p_source_message_id,v_result.metering_point_id,p_actor_id);
  END IF;
  RETURN v_result;$b$;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE oid=writer;
  IF cardinality(string_to_array(src,historical))<>2 OR cardinality(string_to_array(src,'RETURN v_result;'))<>2
    OR position('gridex_utilts_binding.resolve_period_review_v1' in src)>0
  THEN RAISE EXCEPTION 'e66_resolve_review_predecessor_changed'; END IF;
  updated:=replace(replace(src,'RETURN v_result;',finish),historical,
    replace(historical,'RETURN ','v_result:=')||E'\n  '||finish);
  EXECUTE replace(pg_get_functiondef(writer),src,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=writer AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
  THEN RAISE EXCEPTION 'e66_resolve_review_attributes_changed'; END IF;
END $apply$;
COMMIT;
