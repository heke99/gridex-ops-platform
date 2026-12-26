-- 25.9. No single-series E66 may retry forever in silence, an older file that a
-- newer one has replaced is answered, and a person can decide about a file that
-- is stuck. A value never reaches another customer than its own period names.
BEGIN;
SET LOCAL lock_timeout='5s';

-- An older single-series file whose hours a newer file has taken over. The
-- evidence names the value and the file that own each replaced hour.
CREATE TABLE gridex_e66_intake.replaced_deliveries (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.work(source_id),
  contract_hash text NOT NULL,
  replaced_hours jsonb NOT NULL,
  actor_id uuid NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_e66_intake.replaced_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.replaced_deliveries FROM PUBLIC, anon, authenticated, service_role;

-- What a person decided about a stuck file or series. The original and the
-- first decision are never changed. The earlier owners are kept in the row.
CREATE TABLE gridex_e66_intake.delivery_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES gridex_e66_intake.work(source_id),
  transaction_id text,
  series_id uuid,
  decision text NOT NULL CHECK (decision IN ('retry','close')),
  reattributed boolean NOT NULL DEFAULT false,
  previous_owners jsonb,
  note text,
  actor_id uuid NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (decision='retry' OR (note ~ '[^[:space:]]' AND NOT reattributed)),
  CHECK (NOT reattributed OR series_id IS NOT NULL)
);
CREATE INDEX delivery_decisions_source_idx ON gridex_e66_intake.delivery_decisions(source_id);
CREATE INDEX delivery_decisions_series_idx ON gridex_e66_intake.delivery_decisions(series_id) WHERE reattributed;
ALTER TABLE gridex_e66_intake.delivery_decisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.delivery_decisions FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER delivery_decisions_immutable BEFORE UPDATE OR DELETE ON gridex_e66_intake.delivery_decisions
  FOR EACH ROW EXECUTE FUNCTION gridex_utilts_binding.immutable_v1();

ALTER TABLE gridex_e66_intake.point_delivery_holds ADD COLUMN waiting_since timestamptz, ADD COLUMN closed_at timestamptz;

CREATE FUNCTION gridex_e66_intake.delivery_case_text_v1(p_code text,p_series boolean) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE
    WHEN p_code='e66_newer_file_pending' THEN 'Filen väntar på en nyare fil för samma mätpunkt och period. Den nyare filen är inte klar. Åtgärda den nyare filen först.'
    WHEN p_series THEN 'Kontrollera mätpunktens kund, anläggning, nätägare och tidigare mätvärden för perioden. Alla värden för punkten är inte inlästa.'
    WHEN p_code ~ 'several_points' THEN 'Filen besvarar en begäran men innehåller flera serier. Kontrollera begäran och hantera filen manuellt.'
    WHEN p_code ~ '^e66_request_' THEN 'Mätvärdena är inlästa men begäran kunde inte uppdateras. Filen är inte besvarad. Kontrollera begäran.'
    ELSE 'E66-filen kunde inte behandlas. Kontrollera filen mot mätpunkt, period och tidigare mätvärden.' END
$$;

-- One open case per source. A new cause updates the same case.
CREATE FUNCTION gridex_e66_intake.open_delivery_case_v1(w gridex_e66_intake.work,p_code text) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE public.ediel_unresolved_items i SET updated_at=clock_timestamp(),
      reason=gridex_e66_intake.delivery_case_text_v1(p_code,false),
      extracted_identifiers=i.extracted_identifiers||jsonb_build_object('cause',p_code)
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.status IN ('open','manual_review','in_review');
  IF FOUND THEN RETURN; END IF;
  INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  VALUES(w.company_id,w.source_id,'business_match_or_authorization','warning',w.environment,
    gridex_e66_intake.delivery_case_text_v1(p_code,false),
    jsonb_strip_nulls(jsonb_build_object('reason','e66_delivery_failed','cause',p_code,'dataRequestId',
      (SELECT m.grid_owner_data_request_id FROM public.ediel_messages m WHERE (m.company_id,m.id)=(w.company_id,w.source_id)))),'open');
END $$;

-- The third failure in a row opens the case and moves the source to an hourly
-- attempt. The caller holds the claim that failed.
CREATE FUNCTION gridex_e66_intake.count_delivery_failure_v1(w gridex_e66_intake.work,p_actor uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  attempts integer;
  code text:=CASE WHEN p_reason ~ '^[a-z][a-z0-9_]{2,99}$' THEN p_reason ELSE 'e66_unexpected_error' END;
BEGIN
  INSERT INTO gridex_e66_intake.delivery_failures AS f(source_id,reason,actor_id) VALUES(w.source_id,code,p_actor)
    ON CONFLICT (source_id) DO UPDATE SET failures=f.failures+1,reason=excluded.reason,actor_id=excluded.actor_id,last_at=clock_timestamp()
    RETURNING f.failures INTO attempts;
  -- These cannot succeed on a new attempt with the same data.
  IF attempts<3 AND code !~ '(unsupported|several_points)' AND code !~ '^utilts_consumption_(correction|existing|application)_'
  THEN RETURN false; END IF;
  PERFORM gridex_e66_intake.open_delivery_case_v1(w,code);
  UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp()+interval '1 hour',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=w.source_id;
  RETURN true;
END $$;

CREATE FUNCTION gridex_e66_intake.resolve_delivery_failure_v1(w gridex_e66_intake.work) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM gridex_e66_intake.delivery_failures f WHERE f.source_id=w.source_id;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
      resolution_status='source_processed'
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.status IN ('open','manual_review','in_review');
END $$;

CREATE OR REPLACE FUNCTION public.gridex_record_e66_failure_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_reason text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
BEGIN
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  -- An expired claim still counts, unless another worker has taken over. In
  -- the phase complete the values are stored and the reply is what remains.
  SELECT * INTO w FROM gridex_e66_intake.work x
    WHERE (x.company_id,x.environment,x.mailbox_id,x.source_id,x.lease_actor,x.lease_token)
      =(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease)
      AND x.phase IN ('qualification','normalization','readiness','complete') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  RETURN gridex_e66_intake.count_delivery_failure_v1(w,p_actor,p_reason);
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.close_delivery_failure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM gridex_e66_intake.resolve_delivery_failure_v1(NEW);
  RETURN NULL;
END $$;

-- In the phase complete the finished reply is what moves the source on.
CREATE FUNCTION gridex_e66_intake.close_reply_failure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM gridex_e66_intake.resolve_delivery_failure_v1(w) FROM gridex_e66_intake.work w
    WHERE (w.company_id,w.environment,w.source_id,w.phase)=(NEW.company_id,NEW.environment,NEW.source_message_id,'complete');
  RETURN NULL;
END $$;
CREATE TRIGGER close_reply_failure AFTER UPDATE OF finalized_at ON public.ediel_ack_transaction_results FOR EACH ROW
  WHEN (OLD.finalized_at IS NULL AND NEW.finalized_at IS NOT NULL)
  EXECUTE FUNCTION gridex_e66_intake.close_reply_failure_v1();

-- A failed attempt is rolled back and counted on its own source. The other
-- requests of the company continue.
CREATE OR REPLACE FUNCTION public.gridex_drain_sealed_e66_request_v1(p_company uuid,p_environment text,p_mailbox uuid,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  cmd gridex_e66_request_retry.commands;
  w gridex_e66_intake.work;
  sealed_billing uuid;
  sealed_hash text;
  result jsonb;
  cause text;
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role'
    OR public.gridex_actor_has_company_permission(p_actor,p_company,'communication.send') IS DISTINCT FROM true
  THEN RAISE EXCEPTION 'e66_request_retry_scope_required' USING ERRCODE='42501'; END IF;
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  SELECT c.* INTO cmd FROM gridex_e66_request_retry.commands c
  JOIN gridex_e66_intake.matched_request_basis b ON b.source_id=c.source_id AND b.response_base IS NULL
    AND (b.company_id,b.environment,b.request_id,b.actor_id)=(c.company_id,c.environment,c.request_id,c.actor_id)
  JOIN gridex_e66_intake.work x ON x.source_id=c.source_id AND x.reception_id=c.reception_id
    AND x.company_id=c.company_id AND x.environment=c.environment AND x.mailbox_id=c.mailbox_id
    AND x.phase='complete' AND x.payload_sha256=b.source_sha256
  JOIN gridex_e66_intake.completions d ON d.source_id=x.source_id AND d.source_sha256=x.payload_sha256
    AND d.company_id=c.company_id AND d.environment=c.environment
    AND (d.transaction_id,d.contract_hash)=(b.transaction_id,b.contract_hash)
  WHERE c.company_id=p_company AND c.environment=p_environment AND c.mailbox_id=p_mailbox
    AND c.actor_id=p_actor AND c.outcome IS NULL AND x.ready_at<=clock_timestamp()
    AND NOT EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions n WHERE n.source_id=c.source_id AND n.decision='close')
  ORDER BY c.last_attempt_at,c.source_id LIMIT 1 FOR UPDATE OF c SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT d.billing_underlay_id,d.billing_underlay_fingerprint INTO STRICT sealed_billing,sealed_hash
    FROM gridex_e66_intake.completions d WHERE d.source_id=cmd.source_id;
  BEGIN
    -- The canonical CAS obtains its own domain locks first. Its effect and the
    -- terminal marker remain provisional until the sealed underlay proof agrees.
    result:=gridex_e66_request_retry.attempt(cmd,true);
    IF result->>'status' IN ('received','partial') AND (
      cmd.response_patch->>'billingUnderlayId' IS DISTINCT FROM sealed_billing::text
      OR (sealed_billing IS NOT NULL AND
        gridex_e66_intake.bound_underlay_fingerprint_v1(cmd.company_id,cmd.source_id,sealed_billing) IS DISTINCT FROM sealed_hash)
    ) THEN RAISE EXCEPTION 'e66_sealed_request_underlay_proof_changed' USING ERRCODE='P0U01'; END IF;
    cause:=result->>'deferredReason';
  EXCEPTION WHEN OTHERS OR query_canceled THEN
    IF SQLSTATE='P0U01' AND SQLERRM='e66_sealed_request_underlay_proof_changed' THEN
      result:=jsonb_build_object('status','held','reason','underlay_scope_changed');
      UPDATE gridex_e66_request_retry.commands
        SET outcome=result,response_patch=NULL,attempts=attempts+1,last_attempt_at=clock_timestamp()
        WHERE source_id=cmd.source_id;
      result:=result||jsonb_build_object('sourceId',cmd.source_id);
    ELSE
      cause:=SQLERRM;
      UPDATE gridex_e66_request_retry.commands SET attempts=attempts+1,last_attempt_at=clock_timestamp()
        WHERE source_id=cmd.source_id;
    END IF;
  END;
  IF cause IS NULL AND result->>'status'='deferred' THEN RETURN result; END IF;
  SELECT * INTO STRICT w FROM gridex_e66_intake.work x WHERE x.source_id=cmd.source_id FOR UPDATE;
  IF cause IS NOT NULL THEN
    PERFORM gridex_e66_intake.count_delivery_failure_v1(w,p_actor,cause);
    RETURN jsonb_build_object('status','failed','reason',CASE WHEN cause ~ '^[a-z][a-z0-9_]{2,99}$' THEN cause ELSE 'e66_unexpected_error' END,
      'sourceId',cmd.source_id);
  END IF;
  PERFORM gridex_e66_intake.resolve_delivery_failure_v1(w);
  -- The request can no longer be updated by this file, so no reply follows.
  IF result->>'status' IN ('held','cancelled') THEN
    PERFORM gridex_e66_intake.open_delivery_case_v1(w,'e66_request_'||coalesce(result->>'reason',result->>'status'));
  END IF;
  RETURN result;
END $$;

CREATE FUNCTION gridex_e66_intake.newer_value_v1(
  p_company uuid,p_environment text,p_source uuid,own public.meter_reading_series,p_dedupe text
) RETURNS public.metering_values LANGUAGE plpgsql SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  current_value public.metering_values;
BEGIN
  SELECT m.* INTO current_value FROM public.metering_values m
    WHERE m.company_id=p_company AND m.canonical_dedupe_key=p_dedupe AND m.is_current AND m.revision_status='current' FOR SHARE;
  -- A late older version is born replaced: higher number, no predecessor and
  -- never current. The newer file can then be the first version.
  IF NOT FOUND OR NOT EXISTS(
    SELECT FROM gridex_utilts_binding.metering_application_receipts r
    JOIN gridex_utilts_binding.contracts c
      ON (c.company_id,c.environment,c.source_message_id,c.transaction_id)=(r.company_id,r.environment,r.source_message_id,r.transaction_id)
    JOIN public.meter_reading_series h ON (h.company_id,h.id)=(c.company_id,c.series_id)
    WHERE (r.company_id,r.environment,r.value_id)=(p_company,p_environment,current_value.id)
      AND r.source_message_id<>p_source
      AND r.value_hash=gridex_utilts_binding.application_value_hash_v1(current_value)
      -- A newer file for another period has its own version chain.
      AND ((h.period_start,h.period_end) IS DISTINCT FROM (own.period_start,own.period_end)
        OR (h.version_no>1 AND h.supersedes_series_id IS NOT NULL)
        OR (own.version_no>1 AND own.supersedes_series_id IS NULL AND NOT own.is_current))
      AND (h.series_kind,h.message_code,h.external_metering_point_id,h.resolution)
        =(own.series_kind,own.message_code,own.external_metering_point_id,own.resolution)
      AND (h.grid_area_id,h.product_id) IS NOT DISTINCT FROM (own.grid_area_id,own.product_id)
      AND coalesce(h.latest_update_date,h.registration_date)>coalesce(own.latest_update_date,own.registration_date))
  THEN
    -- Wait only while the newer file is still being processed.
    IF EXISTS(SELECT FROM public.meter_reading_series h
      JOIN gridex_e66_intake.work open ON (open.company_id,open.environment,open.source_id)=(p_company,p_environment,h.source_ediel_message_id)
      WHERE h.company_id=p_company AND open.source_id<>p_source
        AND open.phase IN ('qualification','mixed_qualified','normalization')
        AND (h.series_kind,h.message_code,h.external_metering_point_id,h.period_start,h.period_end,h.resolution)
          =(own.series_kind,own.message_code,own.external_metering_point_id,own.period_start,own.period_end,own.resolution)
        AND (h.grid_area_id,h.product_id) IS NOT DISTINCT FROM (own.grid_area_id,own.product_id)
        AND coalesce(h.latest_update_date,h.registration_date)>coalesce(own.latest_update_date,own.registration_date))
    THEN RAISE EXCEPTION 'e66_newer_file_pending' USING ERRCODE='P0U01'; END IF;
    RAISE EXCEPTION 'e66_newer_value_missing' USING ERRCODE='P0U01';
  END IF;
  RETURN current_value;
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.record_point_replaced_hour_v1(
  p_company uuid,p_environment text,p_source uuid,p_ide text,p_ordinal integer,p_contract jsonb,p_actor uuid
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  o jsonb:=p_contract->'observations'->p_ordinal;
  own public.meter_reading_series;
  own_hash text;
  current_value public.metering_values;
  dedupe text;
BEGIN
  SELECT t.contract_hash INTO STRICT own_hash FROM gridex_e66_intake.mixed_accepted_transactions t
    WHERE (t.source_id,t.transaction_id)=(p_source,p_ide);
  SELECT h.* INTO STRICT own FROM gridex_e66_intake.mixed_accepted_transactions t
    JOIN public.meter_reading_series h ON (h.company_id,h.id)=(p_company,t.series_id)
    WHERE (t.source_id,t.transaction_id)=(p_source,p_ide);
  dedupe:=concat_ws('|',p_company::text,p_contract#>>'{metering,meteringPointId}',o->>'periodStart',o->>'periodEnd',
    coalesce(o->>'registerCode','default-register'),coalesce(o->>'productCode','default-product'),o->>'direction',o->>'unit');
  IF EXISTS(SELECT FROM gridex_e66_metering_stage.mixed_effects e
            WHERE (e.source_id,e.transaction_id,e.ordinal)=(p_source,p_ide,p_ordinal)) THEN
    -- Checks this file's own receipt and every link to the current value.
    PERFORM gridex_utilts_binding.replay_metering_application_v1(p_company,p_source,p_contract,p_ordinal,dedupe);
  END IF;
  current_value:=gridex_e66_intake.newer_value_v1(p_company,p_environment,p_source,own,dedupe);
  INSERT INTO gridex_e66_intake.point_replaced_hours
    (source_id,transaction_id,ordinal,contract_hash,current_value_id,current_source_id,actor_id)
    VALUES(p_source,p_ide,p_ordinal,own_hash,current_value.id,current_value.source_ediel_message_id,p_actor)
    ON CONFLICT DO NOTHING;
END $$;

-- Finishes an older single-series file that a newer file has replaced. Each
-- hour is either this file's own current value or proven to belong to the newer
-- file. A correct older version is answered positively (SC-046, U-04).
CREATE FUNCTION public.gridex_finish_replaced_e66_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  w gridex_e66_intake.work;
  own public.meter_reading_series;
  k gridex_utilts_binding.contracts;
  request uuid;
  hour record;
  value public.metering_values;
  newer public.metering_values;
  dedupe text;
  taken jsonb:='[]';
  evaluate boolean:=false;
  waiting boolean:=false;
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
  SELECT * INTO STRICT own FROM public.meter_reading_series h WHERE (h.company_id,h.id)=(p_company,k.series_id) FOR SHARE;
  IF own.is_current IS DISTINCT FROM false THEN RAISE EXCEPTION 'e66_delivery_not_replaced' USING ERRCODE='P0U01'; END IF;

  FOR hour IN SELECT ord::integer-1 ordinal,o,e.metering_id,e.normalized_id
    FROM jsonb_array_elements(k.contract->'observations') WITH ORDINALITY x(o,ord)
    LEFT JOIN gridex_e66_metering_stage.effects e ON (e.source_id,e.ordinal)=(p_source,ord::integer-1) ORDER BY ord LOOP
    dedupe:=concat_ws('|',p_company::text,k.contract#>>'{metering,meteringPointId}',hour.o->>'periodStart',hour.o->>'periodEnd',
      coalesce(hour.o->>'registerCode','default-register'),coalesce(hour.o->>'productCode','default-product'),hour.o->>'direction',hour.o->>'unit');
    IF hour.metering_id IS NOT NULL THEN
      SELECT * INTO STRICT value FROM public.metering_values m WHERE (m.company_id,m.id)=(p_company,hour.metering_id) FOR SHARE;
      IF value.is_current AND value.revision_status='current' THEN
        -- The newer file keeps this row when the value is the same, and then
        -- relies on the billing decision that belongs to this file.
        evaluate:=evaluate OR EXISTS(SELECT FROM public.normalized_metering_values n
          WHERE (n.company_id,n.id,n.source_message_id,n.revision_status)=(p_company,hour.normalized_id,p_source,'current')
            AND n.billing_gate_evaluated_at IS NULL);
        CONTINUE;
      END IF;
      PERFORM gridex_utilts_binding.replay_metering_application_v1(p_company,p_source,k.contract,hour.ordinal,dedupe);
    END IF;
    BEGIN
      newer:=gridex_e66_intake.newer_value_v1(p_company,p_environment,p_source,own,dedupe);
      taken:=taken||jsonb_build_object('ordinal',hour.ordinal,'valueId',newer.id,'sourceId',newer.source_ediel_message_id);
    EXCEPTION WHEN SQLSTATE 'P0U01' THEN
      IF SQLERRM<>'e66_newer_file_pending' THEN RAISE; END IF;
      waiting:=true;
    END;
  END LOOP;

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
    WHERE w.source_id=p_source AND w.phase='complete' AND d.historical_only
      AND s.message_code='E66' AND NOT s.is_current
      AND NOT EXISTS (SELECT FROM gridex_e66_request_retry.commands r WHERE r.source_id=w.source_id)
      AND (EXISTS (SELECT FROM gridex_e66_intake.replaced_deliveries x WHERE (x.source_id,x.contract_hash)=(d.source_id,d.contract_hash))
        OR (s.version_no>1 AND s.supersedes_series_id IS NULL
          AND NOT EXISTS (SELECT FROM gridex_e66_metering_stage.jobs j WHERE j.source_id=w.source_id)))
  )
$$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.hold_point_delivery_v1(
  w gridex_e66_intake.work,p_ide text,p_lease uuid,p_reason text,p_actor uuid
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  evidence jsonb;
  waiting timestamptz;
BEGIN
  INSERT INTO gridex_e66_intake.point_delivery_holds AS h(source_id,transaction_id,reason,lease_token,actor_id,waiting_since)
    VALUES(w.source_id,p_ide,p_reason,p_lease,p_actor,CASE WHEN p_reason='e66_newer_file_pending' THEN clock_timestamp() END)
    ON CONFLICT (source_id,transaction_id) DO UPDATE
      SET reason=excluded.reason,lease_token=excluded.lease_token,actor_id=excluded.actor_id,held_at=clock_timestamp(),resolved_at=NULL,
        waiting_since=CASE WHEN h.resolved_at IS NULL AND excluded.waiting_since IS NOT NULL
          THEN coalesce(h.waiting_since,excluded.waiting_since) ELSE excluded.waiting_since END
    RETURNING h.waiting_since INTO waiting;
  -- The source row names the first point of the file. If that point now belongs
  -- to another company, the link must not block the replies for the others.
  UPDATE public.ediel_messages m SET metering_point_id=NULL
    WHERE (m.company_id,m.id)=(w.company_id,w.source_id) AND m.metering_point_id IS NOT NULL
      AND NOT EXISTS(SELECT FROM public.metering_points p WHERE (p.company_id,p.id)=(w.company_id,m.metering_point_id));
  -- The newer file is already in the queue. After an hour it is stuck as well,
  -- and a person must be able to see that this file waits for it.
  IF waiting>clock_timestamp()-interval '1 hour' THEN RETURN; END IF;
  SELECT jsonb_build_object('reason',p_reason,'transactionId',p_ide,
      'externalMeteringPointId',c.contract#>>'{observations,0,externalPoint}',
      'meteringPointId',c.contract#>>'{metering,meteringPointId}') INTO STRICT evidence
    FROM gridex_e66_intake.mixed_accepted_transactions t
    JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id)=(w.company_id,t.series_id)
    WHERE (t.source_id,t.transaction_id)=(w.source_id,p_ide);
  UPDATE public.ediel_unresolved_items i SET extracted_identifiers=evidence,updated_at=clock_timestamp(),
      reason=gridex_e66_intake.delivery_case_text_v1(p_reason,true)
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'transactionId'=p_ide AND i.status IN ('open','manual_review','in_review');
  IF NOT FOUND THEN
    INSERT INTO public.ediel_unresolved_items
      (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
    VALUES(w.company_id,w.source_id,
      CASE WHEN p_reason='metering_ownership_changed' THEN 'billing_period_missing' ELSE 'business_match_or_authorization' END,
      'warning',w.environment,
      gridex_e66_intake.delivery_case_text_v1(p_reason,true),
      evidence,'open');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION gridex_e66_intake.store_point_chunk_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_ide text
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  c gridex_utilts_binding.contracts;
  total integer;
  cursor_before integer;
  cursor_now integer;
  saved integer;
  item integer;
  effects jsonb;
  cause text;
BEGIN
  SELECT k.* INTO STRICT c FROM gridex_e66_intake.mixed_accepted_transactions t
    JOIN gridex_utilts_binding.contracts k ON
      (k.source_message_id,k.company_id,k.environment,k.transaction_id,k.series_id,k.contract_hash)
      =(t.source_id,p_company,p_environment,t.transaction_id,t.series_id,t.contract_hash)
    WHERE (t.source_id,t.transaction_id)=(p_source,p_ide);
  total:=jsonb_array_length(c.contract->'observations');
  SELECT j.next_ordinal INTO cursor_before FROM gridex_e66_metering_stage.mixed_jobs j
    WHERE (j.source_id,j.transaction_id)=(p_source,p_ide);
  cursor_before:=coalesce(cursor_before,0);
  cursor_now:=cursor_before;
  -- An earlier step may have stored every hour before the seal was refused.
  IF cursor_before<total THEN
    BEGIN
      cursor_now:=(gridex_e66_metering_stage.consume_mixed_chunk_v1(
        p_company,p_environment,p_mailbox,p_source,p_actor,p_ide,cursor_before,8)->>'nextOrdinal')::integer;
    EXCEPTION WHEN SQLSTATE 'P0U01' THEN
      IF SQLERRM NOT IN ('utilts_consumption_stale_version','utilts_consumption_late_history','utilts_consumption_correction_binding_invalid') THEN RAISE; END IF;
      -- A newer file owns at least one of these hours. Take them one by one.
      WHILE cursor_now<least(cursor_before+8,total) LOOP
        BEGIN
          PERFORM gridex_e66_metering_stage.consume_mixed_chunk_v1(
            p_company,p_environment,p_mailbox,p_source,p_actor,p_ide,cursor_now,1);
        EXCEPTION WHEN SQLSTATE 'P0U01' THEN
          IF SQLERRM NOT IN ('utilts_consumption_stale_version','utilts_consumption_late_history','utilts_consumption_correction_binding_invalid') THEN RAISE; END IF;
          cause:=SQLERRM;
          BEGIN
            PERFORM gridex_e66_intake.record_point_replaced_hour_v1(
              p_company,p_environment,p_source,p_ide,cursor_now,c.contract,p_actor);
          EXCEPTION WHEN SQLSTATE 'P0U01' THEN
            -- Keep the hours before this one. The next step meets it first.
            IF cursor_now=cursor_before THEN
              -- The stored value belongs to another period but not to a newer file.
              IF cause='utilts_consumption_correction_binding_invalid' AND SQLERRM='e66_newer_value_missing'
              THEN RAISE EXCEPTION '%',cause USING ERRCODE='P0U01'; END IF;
              RAISE;
            END IF;
            EXIT;
          END;
          INSERT INTO gridex_e66_metering_stage.mixed_jobs(source_id,transaction_id,observation_count,next_ordinal)
            VALUES(p_source,p_ide,total,cursor_now+1)
            ON CONFLICT (source_id,transaction_id) DO UPDATE SET next_ordinal=excluded.next_ordinal;
          INSERT INTO gridex_e66_metering_stage.mixed_chunk_receipts
            (source_id,transaction_id,start_ordinal,actor_id,requested_limit,next_ordinal)
            VALUES(p_source,p_ide,cursor_now,p_actor,1,cursor_now+1);
        END;
        cursor_now:=cursor_now+1;
      END LOOP;
    END;
    IF cursor_now IS NULL OR cursor_now<=cursor_before OR cursor_now>least(cursor_before+8,total)
    THEN RAISE EXCEPTION 'e66_point_cursor_invalid'; END IF;
  END IF;
  SELECT j.next_ordinal INTO STRICT saved FROM gridex_e66_metering_stage.mixed_jobs j
    WHERE (j.source_id,j.transaction_id,j.observation_count)=(p_source,p_ide,total);
  IF saved IS DISTINCT FROM cursor_now THEN RAISE EXCEPTION 'e66_point_cursor_invalid'; END IF;
  IF cursor_now<total THEN RETURN; END IF;

  FOR item IN SELECT e.ordinal FROM gridex_e66_metering_stage.mixed_effects e
    JOIN public.metering_values m ON (m.company_id,m.id)=(p_company,e.metering_id)
    WHERE (e.source_id,e.transaction_id)=(p_source,p_ide) AND NOT (m.is_current AND m.revision_status='current')
    ORDER BY e.ordinal LOOP
    PERFORM gridex_e66_intake.record_point_replaced_hour_v1(p_company,p_environment,p_source,p_ide,item,c.contract,p_actor);
  END LOOP;
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_replaced_hours x WHERE (x.source_id,x.transaction_id)=(p_source,p_ide)) THEN
    PERFORM gridex_e66_metering_stage.seal_mixed_normalization_v1(
      p_company,p_environment,p_mailbox,p_source,p_actor,p_ide);
    RETURN;
  END IF;
  IF gridex_utilts_binding.stored_contract_v1(p_company,p_source,p_ide) IS DISTINCT FROM c.contract
  THEN RAISE EXCEPTION 'mixed_normalization_child_unavailable' USING ERRCODE='55000'; END IF;
  SELECT jsonb_agg(CASE WHEN x.source_id IS NOT NULL
      THEN jsonb_build_object('ordinal',i,'replaced',true,'meteringId',x.current_value_id)
      ELSE jsonb_build_object('ordinal',i,'meteringId',e.metering_id,'normalizedId',e.normalized_id) END ORDER BY i)
    INTO effects
    FROM generate_series(0,total-1) i
    LEFT JOIN gridex_e66_intake.point_replaced_hours x
      ON (x.source_id,x.transaction_id,x.ordinal,x.contract_hash)=(p_source,p_ide,i,c.contract_hash)
    LEFT JOIN gridex_e66_metering_stage.mixed_effects e ON (e.source_id,e.transaction_id,e.ordinal)=(p_source,p_ide,i)
    WHERE x.source_id IS NOT NULL OR gridex_e66_metering_stage.current_mixed_application_v1(
      p_company,p_environment,p_source,p_ide,i,e.metering_id,c.contract)=e.normalized_id;
  IF jsonb_array_length(effects) IS DISTINCT FROM total
  THEN RAISE EXCEPTION 'mixed_normalization_effect_unavailable' USING ERRCODE='55000'; END IF;
  INSERT INTO gridex_e66_metering_stage.mixed_normalization_receipts
    (source_id,transaction_id,actor_id,contract_hash,ordered_effects)
    VALUES(p_source,p_ide,p_actor,c.contract_hash,effects);
END $$;

CREATE OR REPLACE FUNCTION public.gridex_step_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  ide text;
  hour record;
  evaluated integer;
  replies integer;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  -- Any authorized actor may continue under a valid claim. The chunk, the
  -- seal, a hold and a replaced hour each keep the actor that wrote them.
  PERFORM FROM gridex_e66_intake.point_deliveries d
  WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256)
    AND d.completed_at IS NULL FOR UPDATE OF d;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_receipt_required'; END IF;

  SELECT a.transaction_id INTO ide
  FROM gridex_e66_intake.mixed_accepted_transactions a
  LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
  LEFT JOIN gridex_e66_intake.point_delivery_holds h
    ON (h.source_id,h.transaction_id,h.lease_token)=(a.source_id,a.transaction_id,p_lease) AND h.resolved_at IS NULL
  WHERE a.source_id=p_source AND n.source_id IS NULL AND h.source_id IS NULL
    AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds x WHERE (x.source_id,x.transaction_id)=(a.source_id,a.transaction_id) AND x.closed_at IS NOT NULL)
  ORDER BY a.transaction_index LIMIT 1;
  IF NOT FOUND THEN
    -- A newer file can replace a stored hour before the reply is created.
    FOR hour IN SELECT a.transaction_id,min(a.contract_hash) contract_hash,array_agg(e.ordinal ORDER BY e.ordinal) ordinals
      FROM gridex_e66_intake.mixed_accepted_transactions a
      JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
      JOIN gridex_e66_metering_stage.mixed_effects e USING(source_id,transaction_id)
      JOIN public.metering_values m ON (m.company_id,m.id)=(p_company,e.metering_id)
      LEFT JOIN gridex_e66_intake.point_replaced_hours x USING(source_id,transaction_id,ordinal)
      WHERE a.source_id=p_source AND x.source_id IS NULL AND NOT (m.is_current AND m.revision_status='current')
        AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds c WHERE (c.source_id,c.transaction_id)=(p_source,a.transaction_id) AND c.closed_at IS NOT NULL)
      GROUP BY a.transaction_id LOOP
      BEGIN
        PERFORM gridex_e66_intake.record_point_replaced_hour_v1(p_company,p_environment,p_source,hour.transaction_id,o,c.contract,p_actor)
          FROM gridex_utilts_binding.contracts c CROSS JOIN LATERAL unnest(hour.ordinals) o
          WHERE (c.company_id,c.source_message_id,c.transaction_id,c.contract_hash)
            =(p_company,p_source,hour.transaction_id,hour.contract_hash);
        PERFORM gridex_e66_intake.release_point_delivery_hold_v1(w,hour.transaction_id,p_actor);
      EXCEPTION WHEN SQLSTATE 'P0U01' THEN
        PERFORM gridex_e66_intake.hold_point_delivery_v1(w,hour.transaction_id,p_lease,SQLERRM,p_actor);
      END;
    END LOOP;
    -- Billing and response creation run in separate transactions too. Replaying
    -- the step without new work cannot keep a stalled claim alive. A replaced
    -- value was still evaluated, so it stays in the count.
    SELECT count(v.billing_gate_evaluated_at) INTO evaluated FROM public.normalized_metering_values v
      WHERE (v.company_id,v.source_message_id)=(p_company,p_source);
    SELECT count(*) INTO replies FROM public.ediel_ack_transaction_results a
      WHERE (a.company_id,a.environment,a.source_message_id)=(p_company,p_environment,p_source)
        AND a.finalized_at IS NOT NULL;
    UPDATE gridex_e66_intake.point_deliveries d
      SET evaluated_count=greatest(d.evaluated_count,evaluated), finalized_count=greatest(d.finalized_count,replies)
      WHERE d.source_id=p_source AND (evaluated>d.evaluated_count OR replies>d.finalized_count);
    IF FOUND THEN
      UPDATE gridex_e66_intake.work SET lease_until=clock_timestamp()+interval '60 seconds'
        WHERE source_id=p_source AND lease_until>clock_timestamp();
      IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
    END IF;
    RETURN true;
  END IF;

  UPDATE gridex_e66_intake.work SET phase='mixed_qualified',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  BEGIN
    PERFORM gridex_e66_intake.store_point_chunk_v1(p_company,p_environment,p_mailbox,p_source,p_actor,ide);
    IF EXISTS(SELECT FROM gridex_e66_metering_stage.mixed_normalization_receipts n
              WHERE (n.source_id,n.transaction_id)=(p_source,ide)) THEN
      PERFORM gridex_e66_intake.release_point_delivery_hold_v1(w,ide,p_actor);
      UPDATE gridex_e66_intake.point_deliveries SET normalized_at=clock_timestamp()
        WHERE source_id=p_source AND NOT EXISTS(
          SELECT FROM gridex_e66_intake.mixed_accepted_transactions a
          LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
          WHERE a.source_id=p_source AND n.source_id IS NULL
            AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds x WHERE (x.source_id,x.transaction_id)=(a.source_id,a.transaction_id) AND x.closed_at IS NOT NULL));
    END IF;
  EXCEPTION WHEN SQLSTATE 'P0U01' OR SQLSTATE '55000' OR integrity_constraint_violation OR data_exception THEN
    -- Nothing from this chunk is kept. A changed customer, company or point
    -- can therefore never receive a value while the IDE waits for review.
    IF SQLERRM IN ('utilts_consumption_graph_changed_retry','mixed_stage_work_unavailable','mixed_normalization_work_unavailable')
    THEN RAISE; END IF;
    PERFORM gridex_e66_intake.hold_point_delivery_v1(w,ide,p_lease,SQLERRM,p_actor);
  END;

  UPDATE gridex_e66_intake.work SET phase='qualification',lease_actor=p_actor,lease_token=p_lease,
      lease_until=clock_timestamp()+interval '60 seconds'
    WHERE source_id=p_source AND phase='mixed_qualified' AND w.lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
  RETURN false;
END $$;

CREATE OR REPLACE FUNCTION public.gridex_finish_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  m public.ediel_messages;
  ack public.ediel_messages;
  a public.ediel_ack_transaction_results;
  ide text;
  requested boolean;
  held boolean:=false;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=p_company AND id=p_source;
  SELECT EXISTS(SELECT FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(m.raw_payload)) t
    WHERE t->>'tag'='BGM' AND t#>>'{elements,4,0}'='AB') INTO requested;
  FOR ide IN SELECT jsonb_array_elements_text(gridex_ack_authority.wire_v1(m.raw_payload)->'ide') LOOP
    SELECT * INTO STRICT a FROM public.ediel_ack_transaction_results
      WHERE (company_id,environment,source_message_id,source_transaction_id)=(p_company,p_environment,p_source,ide)
      FOR SHARE;
    -- A person has closed this IDE with a reason. It gets no positive reply.
    IF a.disposition='accepted' AND a.response_message_id IS NULL AND EXISTS(
        SELECT FROM gridex_e66_intake.point_delivery_holds h
        WHERE (h.source_id,h.transaction_id)=(p_source,ide) AND h.closed_at IS NOT NULL)
    THEN CONTINUE; END IF;
    IF a.disposition='accepted' AND a.response_message_id IS NULL AND EXISTS(
        SELECT FROM gridex_e66_intake.point_delivery_holds h
        WHERE (h.source_id,h.transaction_id)=(p_source,ide) AND h.resolved_at IS NULL)
    THEN held:=true; CONTINUE; END IF;
    IF a.disposition='accepted' AND NOT requested AND a.response_message_id IS NULL THEN CONTINUE; END IF;
    SELECT * INTO STRICT ack FROM public.ediel_messages
      WHERE (company_id,environment,related_message_id,id,direction)=(p_company,p_environment,p_source,a.response_message_id,'outbound')
      FOR SHARE;
    IF a.finalized_at IS NULL OR a.final_response_type IS DISTINCT FROM a.planned_response_type
      OR ack.immutable_payload_hash IS DISTINCT FROM encode(sha256(convert_to(ack.raw_payload,'UTF8')),'hex')
    THEN RAISE EXCEPTION 'e66_point_delivery_response_required'; END IF;
    IF a.disposition='accepted' THEN
      PERFORM gridex_utilts_binding.require_positive_storage_authority_v1(p_company,p_environment,p_source,ide,ack.id,ack.raw_payload);
    ELSIF (a.disposition,a.final_response_type,ack.message_family,ack.ack_outcome)
          IS DISTINCT FROM ('processability_rejected'::text,'utilts_err'::text,'UTILTS_ERR'::text,'negative'::text)
      OR a.persisted_series_id IS NOT NULL
      OR gridex_ack_authority.wire_v1(ack.raw_payload)#>'{refs,TN}' IS DISTINCT FROM jsonb_build_array(ide)
      OR (SELECT jsonb_agg(t#>>'{elements,3,0}') FROM jsonb_array_elements(gridex_utilts_binding.wire_tokens_v1(ack.raw_payload)) t
          WHERE t->>'tag'='STS' AND t#>>'{elements,1,0}'='E01') IS DISTINCT FROM '["E10"]'::jsonb
    THEN RAISE EXCEPTION 'e66_point_delivery_e10_reply_required'; END IF;
  END LOOP;
  -- Also when an unrequested IDE is set aside: it says nothing about the request.
  -- A request that cannot be updated now is tried again every hour, until it
  -- succeeds or a person closes it with a reason.
  -- The link is taken away while the point belongs to another company.
  UPDATE public.ediel_messages x SET metering_point_id=p.id
    FROM public.grid_owner_data_requests r JOIN public.metering_points p ON (p.company_id,p.id)=(r.company_id,r.metering_point_id)
    WHERE (x.company_id,x.id)=(p_company,p_source) AND x.metering_point_id IS NULL
      AND (r.company_id,r.id)=(p_company,gridex_e66_intake.point_request_v1(p_source));
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions n
      WHERE n.source_id=p_source AND n.transaction_id IS NULL AND n.decision='close') THEN
    PERFORM gridex_e66_intake.sync_point_request_v1(w,p_actor);
    held:=held OR EXISTS(SELECT FROM gridex_e66_intake.point_request_basis b WHERE b.source_id=p_source AND b.outcome='held');
  END IF;
  IF held THEN
    UPDATE gridex_e66_intake.work SET lease_actor=NULL,lease_token=NULL,lease_until=NULL,
        ready_at=clock_timestamp()+CASE WHEN EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
          WHERE h.source_id=p_source AND h.resolved_at IS NULL AND h.closed_at IS NULL AND h.reason='e66_newer_file_pending')
          THEN interval '5 minutes' ELSE interval '1 hour' END
      WHERE source_id=p_source;
    RETURN NULL;
  END IF;
  UPDATE gridex_e66_intake.point_deliveries d SET completed_at=clock_timestamp(),completed_by=p_actor
    WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256)
      AND d.normalized_at IS NOT NULL AND d.completed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_receipt_required'; END IF;
  UPDATE gridex_e66_intake.work SET phase='points_complete',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  RETURN p_source;
END $$;

-- The files and series of one company that a person can decide about.
CREATE FUNCTION public.gridex_list_stuck_e66_v1(p_company uuid,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor,p_company,'metering.write') IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_decision_forbidden' USING ERRCODE='42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.since,r."sourceId",r."transactionId"),'[]') FROM (
    SELECT w.source_id "sourceId",h.transaction_id "transactionId",w.environment,h.reason cause,
      coalesce(h.waiting_since,h.held_at) since,h.reason='e66_newer_file_pending' waiting,true "canRetry",true "canClose",
      c.contract#>>'{observations,0,externalPoint}' "externalPoint"
    FROM gridex_e66_intake.work w
    JOIN gridex_e66_intake.point_delivery_holds h ON h.source_id=w.source_id AND h.resolved_at IS NULL AND h.closed_at IS NULL
    JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.environment,c.source_message_id,c.transaction_id)
      =(w.company_id,w.environment,w.source_id,h.transaction_id)
    WHERE w.company_id=p_company AND w.phase='qualification'
    UNION ALL
    SELECT w.source_id,NULL,w.environment,coalesce(i.cause,f.reason),coalesce(i.created_at,f.first_at),
      coalesce(f.reason='e66_newer_file_pending',false),w.phase<>'complete',
      NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=w.source_id AND d.completed_at IS NULL)
        OR EXISTS(SELECT FROM gridex_e66_intake.point_request_basis b WHERE b.source_id=w.source_id AND b.outcome='held'),
      c.contract#>>'{observations,0,externalPoint}'
    FROM gridex_e66_intake.work w
    LEFT JOIN gridex_e66_intake.delivery_failures f ON f.source_id=w.source_id
    LEFT JOIN gridex_e66_intake.qualified q ON q.source_id=w.source_id
    LEFT JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id)=(w.company_id,q.series_id)
    LEFT JOIN LATERAL (SELECT coalesce(CASE WHEN x.extracted_identifiers->>'reason'='e66_delivery_failed' THEN x.extracted_identifiers->>'cause' END,
        x.extracted_identifiers->>'reason') cause,x.created_at
      FROM public.ediel_unresolved_items x
      WHERE (x.company_id,x.environment,x.source_message_id)=(w.company_id,w.environment,w.source_id)
        AND x.extracted_identifiers->>'reason' IN ('e66_delivery_failed','metering_ownership_changed','e66_request_not_updated')
        AND x.extracted_identifiers->>'transactionId' IS NULL AND x.status IN ('open','manual_review','in_review')
      ORDER BY x.created_at,x.id LIMIT 1) i ON true
    WHERE w.company_id=p_company AND w.phase IN ('qualification','normalization','readiness','complete')
      AND (i.cause IS NOT NULL OR f.reason='e66_newer_file_pending')
      AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h WHERE h.source_id=w.source_id AND h.resolved_at IS NULL AND h.closed_at IS NULL)
    ORDER BY 5,1,2 LIMIT 100) r);
END $$;

-- Retry reads the owner of every hour again from the original's own point and
-- period and today's supply periods. Nothing is guessed: one hour without
-- exactly one owner refuses the whole decision. Close needs a reason and
-- stores nothing more. Returns ok, or the reason why nothing was changed.
CREATE FUNCTION public.gridex_decide_stuck_e66_v1(
  p_company uuid,p_source uuid,p_transaction text,p_actor uuid,p_decision text,p_note text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET "TimeZone"='UTC' AS $$
DECLARE
  w gridex_e66_intake.work;
  k gridex_utilts_binding.contracts;
  mp public.metering_points;
  metering jsonb;
  live jsonb;
  assignment jsonb;
  previous jsonb;
  hour record;
  stepwise boolean;
  request_only boolean;
  changed boolean:=false;
  decision_note text:=nullif(btrim(p_note),'');
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' OR public.canonical_actor_is_platform_admin(p_actor) IS NOT TRUE
    OR public.gridex_actor_has_company_permission(p_actor,p_company,'metering.write') IS NOT TRUE
  THEN RAISE EXCEPTION 'e66_decision_forbidden' USING ERRCODE='42501'; END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('retry','close') OR length(decision_note)>1000
    OR (p_decision='close' AND decision_note IS NULL)
  THEN RAISE EXCEPTION 'e66_decision_invalid' USING ERRCODE='22023'; END IF;
  PERFORM gridex_utilts_binding.lock_storage_graph_v1();
  SELECT * INTO w FROM gridex_e66_intake.work x WHERE (x.company_id,x.source_id)=(p_company,p_source) FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF w.lease_until>clock_timestamp() THEN RETURN 'busy'; END IF;
  stepwise:=EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source AND d.completed_at IS NULL);
  -- Every value is stored. Only the update of our own request remains.
  request_only:=stepwise AND p_transaction IS NULL AND EXISTS(SELECT FROM gridex_e66_intake.point_request_basis b
    WHERE b.source_id=p_source AND b.outcome='held');
  IF p_transaction IS NOT NULL THEN
    PERFORM FROM gridex_e66_intake.point_delivery_holds h WHERE (h.source_id,h.transaction_id)=(p_source,p_transaction)
      AND h.resolved_at IS NULL AND h.closed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR NOT stepwise OR w.phase<>'qualification' THEN RETURN 'not_found'; END IF;
  ELSIF NOT EXISTS(SELECT FROM jsonb_array_elements(public.gridex_list_stuck_e66_v1(p_company,p_actor)) r
      WHERE r->>'sourceId'=p_source::text AND r->>'transactionId' IS NULL AND (r->>CASE p_decision WHEN 'close' THEN 'canClose' ELSE 'canRetry' END)::boolean) THEN RETURN 'not_found'; END IF;
  SELECT c.* INTO k FROM gridex_utilts_binding.contracts c
    WHERE (c.company_id,c.environment,c.source_message_id)=(p_company,w.environment,p_source)
      AND CASE WHEN p_transaction IS NOT NULL THEN c.transaction_id=p_transaction
        ELSE c.series_id=(SELECT q.series_id FROM gridex_e66_intake.qualified q WHERE q.source_id=p_source) END;

  IF p_decision='close' THEN
    INSERT INTO gridex_e66_intake.delivery_decisions(company_id,source_id,transaction_id,series_id,decision,note,actor_id)
      VALUES(p_company,p_source,p_transaction,k.series_id,'close',decision_note,p_actor);
    UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
        resolved_by=p_actor,resolution_status='closed_with_reason',resolution_notes=decision_note
      WHERE (i.company_id,i.environment,i.source_message_id)=(p_company,w.environment,p_source)
        AND i.extracted_identifiers->>'transactionId' IS NOT DISTINCT FROM p_transaction
        AND (p_transaction IS NOT NULL OR i.extracted_identifiers->>'reason' IN ('e66_delivery_failed','metering_ownership_changed','e66_request_not_updated'))
        AND i.status IN ('open','manual_review','in_review');
    IF p_transaction IS NOT NULL THEN
      UPDATE gridex_e66_intake.point_delivery_holds h SET closed_at=clock_timestamp() WHERE (h.source_id,h.transaction_id)=(p_source,p_transaction);
      UPDATE gridex_e66_intake.point_deliveries d SET normalized_at=clock_timestamp()
        WHERE d.source_id=p_source AND d.normalized_at IS NULL AND NOT EXISTS(
          SELECT FROM gridex_e66_intake.mixed_accepted_transactions a
          LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
          LEFT JOIN gridex_e66_intake.point_delivery_holds h USING(source_id,transaction_id)
          WHERE a.source_id=p_source AND n.source_id IS NULL AND h.closed_at IS NULL);
      UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp(),lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
    ELSIF request_only THEN
      -- The worker finishes the source without the request.
      UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp(),lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
    ELSE
      -- Stored values keep their completion. Only the reply is given up.
      UPDATE gridex_e66_intake.work SET phase=CASE phase WHEN 'complete' THEN phase ELSE 'closed' END,
        lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
      DELETE FROM gridex_e66_intake.delivery_failures f WHERE f.source_id=p_source;
    END IF;
    INSERT INTO public.ediel_message_events(company_id,ediel_message_id,event_type,event_status,message,payload,created_by)
      VALUES(p_company,p_source,'validated','warning',CASE WHEN request_only
          THEN 'En handläggare avslutade väntan på begäran. Mätvärdena och svaren står kvar. Begäran uppdateras inte av filen.'
          ELSE 'Filen avslutades av en handläggare. Inga fler mätvärden läses in och inget positivt svar skickas.' END,
        jsonb_strip_nulls(jsonb_build_object('reason','e66_closed_with_reason','transactionId',p_transaction)),p_actor);
    RETURN 'ok';
  END IF;

  IF k.series_id IS NOT NULL AND k.contract#>>'{metering,capability}'='write' THEN
    metering:=k.contract->'metering';
    SELECT * INTO mp FROM public.metering_points p WHERE (p.company_id,p.id)=(p_company,(metering->>'meteringPointId')::uuid) FOR SHARE;
    IF NOT FOUND THEN RETURN 'point_left_company'; END IF;
    IF mp.grid_owner_id::text IS DISTINCT FROM metering->>'gridOwnerId' THEN RETURN 'grid_owner_changed'; END IF;
    live:=jsonb_build_array(mp.customer_id,mp.site_id,mp.customer_site_id,mp.grid_owner_id);
    SELECT jsonb_agg(to_jsonb(x)-'series_id'-'company_id' ORDER BY x.period_start,x.period_end),
        bool_or(x.live_owner IS DISTINCT FROM live OR (x.assignment->>'periodId' IS NOT NULL
          AND x.assignment IS DISTINCT FROM gridex_utilts_binding.e66_assignment_v1(p_company,mp.id,x.period_start,x.period_end)))
      INTO previous,changed FROM gridex_utilts_binding.e66_period_owners x WHERE (x.company_id,x.series_id)=(p_company,k.series_id);
    changed:=coalesce(changed,(mp.customer_id::text,coalesce(mp.site_id,mp.customer_site_id)::text,coalesce(mp.customer_site_id,mp.site_id)::text)
      IS DISTINCT FROM (metering->>'customerId',metering->>'siteId',metering->>'customerSiteId'));
  END IF;
  IF changed THEN
    -- A refusal rolls every owner back. Nothing is changed for some hours only.
    BEGIN
    IF metering->>'sourceRequestId' IS NOT NULL OR k.contract#>>'{billing,sourceRequestId}' IS NOT NULL THEN RAISE EXCEPTION 'request_of_other_customer' USING ERRCODE='P0U02'; END IF;
    FOR hour IN SELECT x.a,x.b,x.other,m.id stored,m.customer_id,m.supply_period_id FROM (
        SELECT (o->>'periodStart')::timestamptz a,(o->>'periodEnd')::timestamptz b,o->>'direction' IS DISTINCT FROM 'consumption' other,ord-1 ordinal
        FROM jsonb_array_elements(k.contract->'observations') WITH ORDINALITY y(o,ord)) x
      LEFT JOIN gridex_utilts_binding.metering_application_receipts r ON
        (r.company_id,r.environment,r.source_message_id,r.transaction_id,r.observation_ordinal)=(p_company,w.environment,p_source,k.transaction_id,x.ordinal)
      LEFT JOIN public.metering_values m ON (m.company_id,m.id)=(r.company_id,r.value_id) ORDER BY x.ordinal LOOP
      IF hour.other THEN RAISE EXCEPTION 'direction_not_supported' USING ERRCODE='P0U02'; END IF;
      assignment:=gridex_utilts_binding.e66_assignment_v1(p_company,mp.id,hour.a,hour.b);
      IF assignment->>'periodId' IS NULL THEN RAISE EXCEPTION 'supply_period_missing' USING ERRCODE='P0U02'; END IF;
      IF hour.stored IS NOT NULL AND (hour.customer_id::text IS DISTINCT FROM assignment->>'customerId'
        OR hour.supply_period_id::text<>assignment->>'periodId') THEN RAISE EXCEPTION 'stored_for_other_customer' USING ERRCODE='P0U02'; END IF;
      INSERT INTO gridex_utilts_binding.e66_period_owners AS x(series_id,company_id,point_id,live_owner,period_start,period_end,assignment)
        VALUES(k.series_id,p_company,mp.id,live,hour.a,hour.b,assignment)
        ON CONFLICT (series_id,period_start,period_end) DO UPDATE SET live_owner=excluded.live_owner,assignment=excluded.assignment;
    END LOOP;
      PERFORM gridex_utilts_binding.lock_attribution_v1(p_company,metering||d.assignment,false)
        FROM (SELECT DISTINCT x.assignment FROM gridex_utilts_binding.e66_period_owners x WHERE (x.company_id,x.series_id)=(p_company,k.series_id)) d;
    EXCEPTION WHEN SQLSTATE 'P0U01' THEN RETURN 'attribution_unverified';
    WHEN SQLSTATE 'P0U02' THEN RETURN SQLERRM; END;
  END IF;
  INSERT INTO gridex_e66_intake.delivery_decisions(company_id,source_id,transaction_id,series_id,decision,reattributed,previous_owners,note,actor_id)
    VALUES(p_company,p_source,p_transaction,k.series_id,'retry',changed,CASE WHEN changed THEN coalesce(previous,jsonb_build_array(jsonb_build_object('live_owner',jsonb_build_array(
        metering->>'customerId',metering->>'siteId',metering->>'customerSiteId',metering->>'gridOwnerId')))) END,decision_note,p_actor);
  UPDATE gridex_e66_intake.delivery_failures f SET failures=1 WHERE f.source_id=p_source;
  UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp(),lease_actor=NULL,lease_token=NULL,lease_until=NULL WHERE source_id=p_source;
  RETURN 'ok';
END $$;

REVOKE ALL ON FUNCTION gridex_e66_intake.delivery_case_text_v1(text,boolean),
  gridex_e66_intake.open_delivery_case_v1(gridex_e66_intake.work,text),
  gridex_e66_intake.count_delivery_failure_v1(gridex_e66_intake.work,uuid,text),
  gridex_e66_intake.resolve_delivery_failure_v1(gridex_e66_intake.work),
  gridex_e66_intake.close_reply_failure_v1(),
  gridex_e66_intake.newer_value_v1(uuid,text,uuid,public.meter_reading_series,text)
 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.gridex_finish_replaced_e66_v1(uuid,text,uuid,uuid,uuid,uuid),
  public.gridex_list_stuck_e66_v1(uuid,uuid),
  public.gridex_decide_stuck_e66_v1(uuid,uuid,text,uuid,text,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finish_replaced_e66_v1(uuid,text,uuid,uuid,uuid,uuid),
  public.gridex_list_stuck_e66_v1(uuid,uuid),
  public.gridex_decide_stuck_e66_v1(uuid,uuid,text,uuid,text,text)
 TO service_role;

DO $patch$
DECLARE
  item record;
  def text;
  body text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    -- A person has already compared the changed owner with the original. The
    -- frozen owner of each hour then decides, still under the same locks.
    ('gridex_utilts_binding.e66_observation_owner_v1(uuid,uuid,jsonb,jsonb)','5eaa0ed0adcca9d2e6c98d98331ce2c0',
     '  IF chosen->>''customerId'' IS DISTINCT FROM original->>''customerId'' THEN',
     '  IF original->>''sourceRequestId'' IS NULL AND EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions d
      WHERE (d.company_id,d.series_id)=(co,series) AND d.reattributed) THEN NULL;
  ELSIF chosen->>''customerId'' IS DISTINCT FROM original->>''customerId'' THEN'),
    -- Tells the caller that the receipts are missing, not that a lock was busy.
    ('gridex_e66_request_retry.attempt(gridex_e66_request_retry.commands,boolean)','06b949413f7f9ac4951ba58fa29528e9',
     'RETURN jsonb_build_object(''status'',''deferred'',''sourceId'',cmd.source_id);
      END IF;',
     'RETURN jsonb_build_object(''status'',''deferred'',''sourceId'',cmd.source_id,''deferredReason'',SQLERRM);
      END IF;'),
    ('gridex_e66_intake.matched_request_ack_eligible_v1(uuid)','eae30d45ac73b2e7b97391e55d17a712',
     'IN (''matched_basis'',''unmatched'')
',
     'IN (''matched_basis'',''unmatched'')
   AND NOT EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions n WHERE n.source_id=p_source AND n.decision=''close'')
'),
    ('public.gridex_claim_e66_aperak_draft_v1(uuid,text,uuid,uuid)','c8bbe039838764b3d6135dd607aa515b',
     'AND x.phase=''complete'' AND (x.lease_until',
     'AND x.phase=''complete'' AND x.ready_at<=clock_timestamp() AND (x.lease_until'),
    ('public.gridex_claim_e66_aperak_draft_v1(uuid,text,uuid,uuid)',NULL,
     'WHERE x.source_id=w.source_id;',
     'WHERE x.source_id=w.source_id RETURNING x.* INTO w;'),
    ('public.gridex_claim_e66_aperak_draft_v1(uuid,text,uuid,uuid)',NULL,
     '''transactionId'',transaction_id)',
     '''transactionId'',transaction_id,''leaseToken'',w.lease_token)'),
    ('public.gridex_claim_e66_normalization_v1(uuid,text,uuid,uuid)','beb470bbb2ef741262b323e81af02bc9',
     '''leaseUntil'',w.lease_until)',
     '''leaseUntil'',w.lease_until,''replaced'',EXISTS(SELECT FROM gridex_e66_intake.qualified q
    JOIN public.meter_reading_series h ON (h.company_id,h.id)=(w.company_id,q.series_id) WHERE q.source_id=w.source_id AND NOT h.is_current))'),
    ('public.gridex_claim_e66_readiness_v1(uuid,text,uuid,uuid)','677a79fe8310d2cd4528dd35b13138a4',
     '''leaseUntil'',w.lease_until,',
     '''leaseUntil'',w.lease_until,''replaced'',EXISTS(SELECT FROM gridex_e66_intake.qualified q
    JOIN public.meter_reading_series h ON (h.company_id,h.id)=(w.company_id,q.series_id) WHERE q.source_id=w.source_id AND NOT h.is_current),'),
    ('public.gridex_can_acknowledge_verified_imap_source_v1(uuid,text,timestamptz,uuid,text,text,bigint,bigint,text)','9d775657940bbba9240cefae449a2348',
     'IF work.phase=''mixed_qualified'' THEN',
     'IF work.phase=''closed'' THEN
     RETURN EXISTS(SELECT FROM gridex_e66_intake.delivery_decisions n
       WHERE (n.company_id,n.source_id,n.decision)=(work.company_id,work.source_id,''close''));
   END IF;
   IF work.phase=''mixed_qualified'' THEN'),
    -- An hour that a newer file owns is accounted for by its own receipt.
    ('public.gridex_sync_current_e66_request_v1(uuid,uuid,uuid,uuid,uuid[],jsonb)','e696c5f9d9780e6b91d06ed673ac93ba',
     'AND r.value_id=ANY(p_meter_value_ids)
      )
  ) THEN',
     'AND r.value_id=ANY(p_meter_value_ids)
      )
      AND NOT EXISTS (SELECT FROM gridex_e66_intake.point_replaced_hours x
        WHERE (x.source_id,x.transaction_id,x.ordinal,x.contract_hash)=(c.source_message_id,c.transaction_id,expected.slot-1,c.contract_hash))
  ) THEN'),
    -- The alias had the name of the variable, so the hold failed and rolled
    -- back its own case.
    ('public.gridex_normalize_e66_with_customer_outcome_v1(uuid,text,uuid,uuid,uuid,uuid,integer,integer)','e76342ca2fc995cce66ed5b7ee8d2945',
     'UPDATE gridex_e66_intake.work w SET ready_at=clock_timestamp()+interval ''1 hour'',
    lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE (w.source_id,w.company_id,w.environment,w.mailbox_id,w.lease_actor,w.lease_token)',
     'UPDATE gridex_e66_intake.work x SET ready_at=clock_timestamp()+interval ''1 hour'',
    lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE (x.source_id,x.company_id,x.environment,x.mailbox_id,x.lease_actor,x.lease_token)'),
    -- A decision that is not billable took the source row before the audit and
    -- cache rows. The E66 storage takes them after its graph, so the two could
    -- wait for each other. Every decision now starts with the same graph.
    ('public.gridex_set_metering_billing_gate(uuid,uuid,uuid,jsonb)','8d9de9a9f2e63870709298da7d74e6a1',
     ' -- Use the market owner order before any source message lock.',
     ' PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 -- Use the market owner order before any source message lock.')
  ) AS patches(target,predecessor,anchor,replacement) LOOP
    SELECT pg_get_functiondef(p.oid),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE p.oid=item.target::regprocedure;
    IF item.predecessor<>md5(body) THEN RAISE EXCEPTION 'e66_stuck_predecessor_changed: % %',item.target,md5(body); END IF;
    IF array_length(string_to_array(body,item.anchor),1)<>2 THEN RAISE EXCEPTION 'e66_stuck_anchor_changed: %',item.target; END IF;
    EXECUTE replace(def,body,replace(body,item.anchor,item.replacement));
  END LOOP;
END
$patch$;

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
