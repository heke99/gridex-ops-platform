-- 24.6. A periodic E66 with known deliveries and unknown objects. The worker
-- holds the source lease through reply creation. A crash resumes from the
-- immutable native transaction receipts, never from a reconstructed message.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_e66_intake.point_deliveries (
  -- The row is written first, so that the qualification owner can see that a
  -- late older version belongs to a stepwise delivery.
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.mixed_qualification_receipts(source_id) DEFERRABLE INITIALLY DEFERRED,
  source_sha256 text NOT NULL,
  normalized_at timestamptz,
  evaluated_count integer NOT NULL DEFAULT 0,
  finalized_count integer NOT NULL DEFAULT 0,
  completed_at timestamptz,
  completed_by uuid
);
ALTER TABLE gridex_e66_intake.point_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.point_deliveries FROM PUBLIC, anon, authenticated, service_role;

-- One IDE that cannot be stored now. The other IDEs of the source continue.
CREATE TABLE gridex_e66_intake.point_delivery_holds (
  source_id uuid NOT NULL,
  transaction_id text NOT NULL,
  reason text NOT NULL,
  lease_token uuid NOT NULL,
  actor_id uuid NOT NULL,
  held_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  PRIMARY KEY (source_id,transaction_id),
  FOREIGN KEY (source_id,transaction_id) REFERENCES gridex_e66_intake.mixed_accepted_transactions(source_id,transaction_id)
);
ALTER TABLE gridex_e66_intake.point_delivery_holds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.point_delivery_holds FROM PUBLIC, anon, authenticated, service_role;

-- The receipt "replaced": a newer file owns the current value of this hour.
CREATE TABLE gridex_e66_intake.point_replaced_hours (
  source_id uuid NOT NULL,
  transaction_id text NOT NULL,
  ordinal integer NOT NULL CHECK (ordinal>=0),
  contract_hash text NOT NULL,
  current_value_id uuid NOT NULL,
  current_source_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (source_id,transaction_id,ordinal),
  FOREIGN KEY (source_id,transaction_id) REFERENCES gridex_e66_intake.mixed_accepted_transactions(source_id,transaction_id)
);
ALTER TABLE gridex_e66_intake.point_replaced_hours ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.point_replaced_hours FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_commit_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,
  p_assessment uuid,p_transactions jsonb
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  m public.ediel_messages;
  tx jsonb;
  tokens jsonb;
  point text;
  ide integer;
  boundary integer;
  unknown_count integer:=0;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE company_id=p_company AND id=p_source;
  tokens:=gridex_utilts_binding.wire_tokens_v1(m.raw_payload);
  IF m.grid_owner_data_request_id IS NOT NULL OR gridex_e66_intake.sg11_forbidden_timestamp_v2(m.raw_payload) IS NOT NULL
    OR NOT EXISTS(SELECT FROM public.ediel_rule_packs p
      WHERE p.id=(gridex_ediel_source_rules.require_v1(p_company,p_source)->>'rulePackId')::uuid
        AND p.family='UTILTS' AND p.guide_version='25-A-5')
    OR NOT EXISTS(SELECT FROM jsonb_array_elements(tokens) t WHERE t->>'tag'='MKS' AND t#>>'{elements,2,0}' IN ('E02','E03'))
    OR jsonb_typeof(p_transactions) IS DISTINCT FROM 'array' OR jsonb_array_length(p_transactions)<2
    OR gridex_ack_authority.wire_v1(m.raw_payload)->'ide' IS DISTINCT FROM
      (SELECT jsonb_agg(txn->>'transactionId' ORDER BY ord) FROM jsonb_array_elements(p_transactions) WITH ORDINALITY a(txn,ord))
  THEN RAISE EXCEPTION 'e66_point_delivery_original_required'; END IF;

  FOR tx IN SELECT value FROM jsonb_array_elements(p_transactions) LOOP
    IF tx->>'disposition'='accepted' THEN CONTINUE; END IF;
    IF (tx->>'disposition',tx->>'responseType',tx->'issueCodes') IS DISTINCT FROM
      ('processability_rejected'::text,'utilts_err'::text,'["UTILTS_E66_UNKNOWN_METERING_POINT"]'::jsonb)
    THEN RAISE EXCEPTION 'e66_point_delivery_e10_required'; END IF;
    SELECT (t->>'index')::integer INTO STRICT ide FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='IDE' AND t#>>'{elements,2,0}'=tx->>'transactionId';
    SELECT min((t->>'index')::integer) INTO boundary FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag' IN ('SEQ','IDE','UNT') AND (t->>'index')::integer>ide;
    SELECT t#>>'{elements,2,0}' INTO STRICT point FROM jsonb_array_elements(tokens) t
      WHERE t->>'tag'='LOC' AND t#>>'{elements,1,0}'='172'
        AND (t->>'index')::integer>ide AND (t->>'index')::integer<boundary;
    IF point IS NULL OR point !~ '^[0-9]{18}$' OR EXISTS(
        SELECT FROM public.metering_points p WHERE p.company_id=p_company
          AND (point IN (p.meter_point_id,p.metering_point_id,p.ediel_reference,p.ediel_metering_point_id,p.site_facility_id)
            OR p.normalized_metering_point_id=public.gridex_normalize_metering_point_id(point)))
    THEN RAISE EXCEPTION 'e66_point_delivery_unknown_required'; END IF;
    PERFORM gridex_e66_intake.record_point_review_v1(w,point,true);
    unknown_count:=unknown_count+1;
  END LOOP;
  IF unknown_count=jsonb_array_length(p_transactions)
  THEN RAISE EXCEPTION 'e66_point_delivery_mixed_required'; END IF;
  IF EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source) THEN
    IF NOT EXISTS(SELECT FROM gridex_e66_intake.mixed_qualification_receipts q
      JOIN gridex_e66_intake.point_deliveries d USING(source_id)
      WHERE (d.source_id,d.source_sha256,q.command_hash)
        =(p_source,w.payload_sha256,encode(sha256(convert_to(p_transactions::text,'UTF8')),'hex'))
        AND d.completed_at IS NULL)
    THEN RAISE EXCEPTION 'e66_point_delivery_replay_changed'; END IF;
    RETURN p_source;
  END IF;

  -- The private storage owners have no environment switch. Their transient
  -- phase never commits or becomes eligible for the separate test worker.
  INSERT INTO gridex_e66_intake.point_deliveries(source_id,source_sha256) VALUES(p_source,w.payload_sha256);
  PERFORM gridex_e66_intake.commit_mixed_qualification_v1(
    p_company,p_environment,p_mailbox,p_source,p_actor,p_lease,p_assessment,p_transactions);
  -- The file has no reference to a request. The values are stored, but only a
  -- person can tell whether it also answers an open request for a point.
  INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
  SELECT p_company,p_source,'business_match_or_authorization','warning',p_environment,
    'Kontrollera om filen även besvarar den öppna begäran om mätvärden för punkten.',
    jsonb_build_object('reason','e66_open_request_not_referenced','dataRequestId',r.id,'meteringPointId',r.metering_point_id),'open'
  FROM public.grid_owner_data_requests r
  WHERE r.company_id=p_company AND r.request_scope IN ('meter_values','billing_underlay') AND r.status IN ('pending','sent')
    AND EXISTS(SELECT FROM jsonb_array_elements(p_transactions) t WHERE t->>'disposition'='accepted'
      AND t#>>'{consumptionContract,metering,meteringPointId}'=r.metering_point_id::text)
    AND NOT EXISTS(SELECT FROM public.ediel_unresolved_items i WHERE i.company_id=p_company
      AND i.extracted_identifiers->>'dataRequestId'=r.id::text AND i.status IN ('open','manual_review','in_review'));
  UPDATE gridex_e66_intake.work SET phase='qualification',lease_actor=p_actor,lease_token=p_lease,lease_until=clock_timestamp()+interval '60 seconds'
    WHERE source_id=p_source AND phase='mixed_qualified' AND w.lease_until>clock_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'e66_point_delivery_claim_changed'; END IF;
  RETURN p_source;
END $$;
REVOKE ALL ON FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_commit_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)
 TO service_role;

CREATE FUNCTION gridex_e66_intake.record_point_replaced_hour_v1(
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
  SELECT m.* INTO current_value FROM public.metering_values m
    WHERE m.company_id=p_company AND m.canonical_dedupe_key=dedupe AND m.is_current AND m.revision_status='current' FOR SHARE;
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
      AND ((h.version_no>1 AND h.supersedes_series_id IS NOT NULL)
        OR (own.version_no>1 AND own.supersedes_series_id IS NULL AND NOT own.is_current))
      AND (h.series_kind,h.message_code,h.external_metering_point_id,h.period_start,h.period_end,h.resolution)
        =(own.series_kind,own.message_code,own.external_metering_point_id,own.period_start,own.period_end,own.resolution)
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
  INSERT INTO gridex_e66_intake.point_replaced_hours
    (source_id,transaction_id,ordinal,contract_hash,current_value_id,current_source_id,actor_id)
    VALUES(p_source,p_ide,p_ordinal,own_hash,current_value.id,current_value.source_ediel_message_id,p_actor)
    ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION gridex_e66_intake.hold_point_delivery_v1(
  w gridex_e66_intake.work,p_ide text,p_lease uuid,p_reason text,p_actor uuid
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  evidence jsonb;
BEGIN
  INSERT INTO gridex_e66_intake.point_delivery_holds(source_id,transaction_id,reason,lease_token,actor_id)
    VALUES(w.source_id,p_ide,p_reason,p_lease,p_actor)
    ON CONFLICT (source_id,transaction_id) DO UPDATE
      SET reason=excluded.reason,lease_token=excluded.lease_token,actor_id=excluded.actor_id,held_at=clock_timestamp(),resolved_at=NULL;
  -- The source row names the first point of the file. If that point now belongs
  -- to another company, the link must not block the replies for the others.
  UPDATE public.ediel_messages m SET metering_point_id=NULL
    WHERE (m.company_id,m.id)=(w.company_id,w.source_id) AND m.metering_point_id IS NOT NULL
      AND NOT EXISTS(SELECT FROM public.metering_points p WHERE (p.company_id,p.id)=(w.company_id,m.metering_point_id));
  -- The newer file is already in the queue. Nobody has to act on it.
  IF p_reason='e66_newer_file_pending' THEN RETURN; END IF;
  SELECT jsonb_build_object('reason',p_reason,'transactionId',p_ide,
      'externalMeteringPointId',c.contract#>>'{observations,0,externalPoint}',
      'meteringPointId',c.contract#>>'{metering,meteringPointId}') INTO STRICT evidence
    FROM gridex_e66_intake.mixed_accepted_transactions t
    JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id)=(w.company_id,t.series_id)
    WHERE (t.source_id,t.transaction_id)=(w.source_id,p_ide);
  UPDATE public.ediel_unresolved_items i SET extracted_identifiers=evidence,updated_at=clock_timestamp()
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'transactionId'=p_ide AND i.status IN ('open','manual_review','in_review');
  IF NOT FOUND THEN
    INSERT INTO public.ediel_unresolved_items
      (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
    VALUES(w.company_id,w.source_id,
      CASE WHEN p_reason='metering_ownership_changed' THEN 'billing_period_missing' ELSE 'business_match_or_authorization' END,
      'warning',w.environment,
      'Kontrollera mätpunktens kund, anläggning, nätägare och tidigare mätvärden för perioden. Alla värden för punkten är inte inlästa.',
      evidence,'open');
  END IF;
END $$;

CREATE FUNCTION gridex_e66_intake.release_point_delivery_hold_v1(
  w gridex_e66_intake.work,p_ide text,p_actor uuid
) RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  UPDATE gridex_e66_intake.point_delivery_holds h SET resolved_at=clock_timestamp()
    WHERE (h.source_id,h.transaction_id)=(w.source_id,p_ide) AND h.resolved_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
      resolved_by=p_actor,resolution_status='point_stored'
    WHERE (i.company_id,i.environment,i.source_message_id)=(w.company_id,w.environment,w.source_id)
      AND i.extracted_identifiers->>'transactionId'=p_ide AND i.status IN ('open','manual_review','in_review');
END $$;

-- Stores at most eight hours of one IDE and seals it after the last one.
CREATE FUNCTION gridex_e66_intake.store_point_chunk_v1(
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
      IF SQLERRM NOT IN ('utilts_consumption_stale_version','utilts_consumption_late_history') THEN RAISE; END IF;
      -- A newer file owns at least one of these hours. Take them one by one.
      WHILE cursor_now<least(cursor_before+8,total) LOOP
        BEGIN
          PERFORM gridex_e66_metering_stage.consume_mixed_chunk_v1(
            p_company,p_environment,p_mailbox,p_source,p_actor,p_ide,cursor_now,1);
        EXCEPTION WHEN SQLSTATE 'P0U01' THEN
          IF SQLERRM NOT IN ('utilts_consumption_stale_version','utilts_consumption_late_history') THEN RAISE; END IF;
          BEGIN
            PERFORM gridex_e66_intake.record_point_replaced_hour_v1(
              p_company,p_environment,p_source,p_ide,cursor_now,c.contract,p_actor);
          EXCEPTION WHEN SQLSTATE 'P0U01' THEN
            -- Keep the hours before this one. The next step meets it first.
            IF cursor_now=cursor_before THEN RAISE; END IF;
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
REVOKE ALL ON FUNCTION gridex_e66_intake.record_point_replaced_hour_v1(uuid,text,uuid,text,integer,jsonb,uuid),
  gridex_e66_intake.hold_point_delivery_v1(gridex_e66_intake.work,text,uuid,text,uuid),
  gridex_e66_intake.release_point_delivery_hold_v1(gridex_e66_intake.work,text,uuid),
  gridex_e66_intake.store_point_chunk_v1(uuid,text,uuid,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

-- A durable step consumes at most eight observations of one IDE. Only this
-- transaction can see mixed_qualified. The ordinary queue resumes under a
-- fresh claim at the next native ordinal, including after a lost RPC reply.
-- True means that this claim has nothing more to store. An IDE that was set
-- aside is tried again under the next claim.
CREATE FUNCTION public.gridex_step_e66_point_delivery_v1(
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
  WHERE a.source_id=p_source AND n.source_id IS NULL AND h.source_id IS NULL ORDER BY a.transaction_index LIMIT 1;
  IF NOT FOUND THEN
    -- A newer file can replace a stored hour before the reply is created.
    FOR hour IN SELECT a.transaction_id,min(a.contract_hash) contract_hash,array_agg(e.ordinal ORDER BY e.ordinal) ordinals
      FROM gridex_e66_intake.mixed_accepted_transactions a
      JOIN gridex_e66_metering_stage.mixed_normalization_receipts n USING(source_id,transaction_id)
      JOIN gridex_e66_metering_stage.mixed_effects e USING(source_id,transaction_id)
      JOIN public.metering_values m ON (m.company_id,m.id)=(p_company,e.metering_id)
      LEFT JOIN gridex_e66_intake.point_replaced_hours x USING(source_id,transaction_id,ordinal)
      WHERE a.source_id=p_source AND x.source_id IS NULL AND NOT (m.is_current AND m.revision_status='current')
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
          WHERE a.source_id=p_source AND n.source_id IS NULL);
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
REVOKE ALL ON FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_step_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 TO service_role;

-- The saved decision of an open delivery, or null when the source has none.
-- A resumed claim continues from this and never qualifies the file again.
CREATE FUNCTION public.gridex_read_e66_point_delivery_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  saved jsonb;
BEGIN
  w:=gridex_e66_intake.require_registration_rejection_claim_v1(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease);
  IF NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
    WHERE (d.source_id,d.source_sha256)=(p_source,w.payload_sha256) AND d.completed_at IS NULL)
  THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('sourceId',p_source,
      'observations',coalesce(sum(jsonb_array_length(c.contract->'observations')),0),
      'transactions',jsonb_agg(jsonb_build_object('transactionId',a.source_transaction_id,'disposition',a.disposition,
        'finalized',a.finalized_at IS NOT NULL,
        'stored',n.source_id IS NOT NULL AND h.source_id IS NULL) ORDER BY i.ord)) INTO saved
    FROM jsonb_array_elements_text((SELECT gridex_ack_authority.wire_v1(m.raw_payload)->'ide' FROM public.ediel_messages m
      WHERE (m.company_id,m.id)=(p_company,p_source))) WITH ORDINALITY i(ide,ord)
    JOIN public.ediel_ack_transaction_results a
      ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)=(p_company,p_environment,p_source,i.ide)
    LEFT JOIN gridex_e66_intake.mixed_accepted_transactions t ON (t.source_id,t.transaction_id)=(p_source,i.ide)
    LEFT JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id)=(p_company,t.series_id)
    LEFT JOIN gridex_e66_metering_stage.mixed_normalization_receipts n ON (n.source_id,n.transaction_id)=(p_source,i.ide)
    LEFT JOIN gridex_e66_intake.point_delivery_holds h ON (h.source_id,h.transaction_id)=(p_source,i.ide) AND h.resolved_at IS NULL;
  RETURN saved;
END $$;
REVOKE ALL ON FUNCTION public.gridex_read_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 TO service_role;

-- A positive acknowledgement can use only its own stored observations. Each
-- hour needs its own receipt: the current value, or a newer file's value.
CREATE FUNCTION gridex_e66_intake.point_delivery_stored_v1(
  p_company uuid,p_environment text,p_source uuid,p_ide text,p_hash text,p_contract_hash text
) RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(
   SELECT FROM gridex_e66_intake.work w
   JOIN gridex_e66_intake.point_deliveries d ON (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256)
   JOIN gridex_e66_intake.mixed_accepted_transactions a ON a.source_id=d.source_id
   JOIN gridex_e66_metering_stage.mixed_normalization_receipts n
     ON (n.source_id,n.transaction_id,n.contract_hash)=(a.source_id,a.transaction_id,a.contract_hash)
   JOIN gridex_utilts_binding.contracts c
     ON (c.source_message_id,c.company_id,c.environment,c.transaction_id,c.series_id,c.contract_hash)
       =(a.source_id,w.company_id,w.environment,a.transaction_id,a.series_id,a.contract_hash)
   WHERE (w.company_id,w.environment,w.source_id,w.payload_sha256,a.transaction_id,a.contract_hash)
     =(p_company,p_environment,p_source,p_hash,p_ide,p_contract_hash)
     AND ((d.completed_at IS NOT NULL AND d.normalized_at IS NOT NULL AND w.phase='points_complete') OR
       (d.completed_at IS NULL AND w.phase='qualification' AND w.lease_token IS NOT NULL AND w.lease_until>statement_timestamp()))
     AND c.contract#>>'{billing,capability}'='skip' AND c.contract#>>'{metering,sourceRequestId}' IS NULL
     AND jsonb_array_length(c.contract->'observations')=jsonb_array_length(n.ordered_effects)
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(n.ordered_effects) WITH ORDINALITY AS e(item,ord)
       WHERE NOT EXISTS(SELECT FROM gridex_e66_intake.point_replaced_hours x
           WHERE (x.source_id,x.transaction_id,x.ordinal,x.contract_hash)=(a.source_id,a.transaction_id,ord::int-1,a.contract_hash))
         AND gridex_e66_metering_stage.current_mixed_application_v1(p_company,p_environment,p_source,
           p_ide,ord::int-1,(item->>'meteringId')::uuid,c.contract) IS DISTINCT FROM (item->>'normalizedId')::uuid
         -- The finished delivery proved every hour. A later file may since
         -- have replaced a value before the reply was sent.
         AND NOT (d.completed_at IS NOT NULL AND EXISTS(
           SELECT FROM gridex_utilts_binding.metering_application_receipts r
           JOIN public.metering_values m ON (m.company_id,m.id)=(r.company_id,r.value_id)
           WHERE (r.company_id,r.environment,r.source_message_id,r.transaction_id,r.observation_ordinal,r.value_id)
               =(p_company,p_environment,p_source,p_ide,ord::int-1,(item->>'meteringId')::uuid)
             AND r.contract_hash=sha256(convert_to(c.contract::text,'UTF8'))
             AND r.value_hash=gridex_utilts_binding.application_value_hash_v1(m)
             AND NOT m.is_current AND m.revision_status='replaced' AND m.replaced_by_value_id IS NOT NULL)))
 )
$$;
REVOKE ALL ON FUNCTION gridex_e66_intake.point_delivery_stored_v1(uuid,text,uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;

DO $patch$
DECLARE
  target regprocedure;
  body text;
  def text;
  anchor text;
  extra text;
BEGIN
  target:='gridex_utilts_binding.require_positive_storage_authority_v1(uuid,text,uuid,text,uuid,text)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='AND NOT gridex_e66_intake.has_mixed_positive_create_context_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,p_ack_message_id)';
  IF md5(body)<>'a8f292738190f1c81ca13f80ae645cea' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_positive_predecessor_changed: %',md5(body);
  END IF;
  extra:=' AND NOT gridex_e66_intake.point_delivery_stored_v1(p_company_id,p_environment,source.id,p_transaction_id,source_hash,stored.contract_hash)';
  EXECUTE replace(def,body,replace(body,anchor,anchor||extra));

  target:='gridex_e66_intake.request_upgrade_state_v1(uuid)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='IF w.phase=''qualification'' THEN';
  IF md5(body)<>'70c028342c47b1858ca0e469d604ec86' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_resume_predecessor_changed: %',md5(body);
  END IF;
  extra:=$resume$
   IF EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
     WHERE (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256) AND d.completed_at IS NULL)
   THEN RETURN 'qualify_normally'; END IF;
$resume$;
  EXECUTE replace(def,body,replace(body,anchor,anchor||extra));

  -- A late older version is stored history. Each hour then needs the receipt
  -- "replaced" before the file is answered. Other callers still refuse it.
  target:='gridex_e66_intake.commit_mixed_qualification_v1(uuid,text,uuid,uuid,uuid,uuid,uuid,jsonb)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='OR result->>''versionState''=''late_older_history''';
  IF md5(body)<>'18a98b85a4afd9a40e378269bd618615' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_commit_predecessor_changed: %',md5(body);
  END IF;
  EXECUTE replace(def,body,replace(body,anchor,'OR (result->>''versionState''=''late_older_history''
           AND NOT EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d WHERE d.source_id=p_source AND d.completed_at IS NULL))'));

  -- The worker learns in the claim itself that a saved decision exists.
  target:='public.gridex_claim_e66_qualification_v1(uuid,text,uuid,uuid)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='''leaseUntil'',w.lease_until)';
  IF md5(body)<>'4ae9c04f162e10d4165f0aa4d51332e4' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_claim_predecessor_changed: %',md5(body);
  END IF;
  extra:=$claim$ || CASE WHEN EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
    WHERE (d.source_id,d.source_sha256)=(w.source_id,w.payload_sha256) AND d.completed_at IS NULL)
    THEN '{"openPointDelivery":true}'::jsonb ELSE '{}'::jsonb END$claim$;
  EXECUTE replace(def,body,replace(body,anchor,anchor||extra));

  target:='public.gridex_can_acknowledge_verified_imap_source_v1(uuid,text,timestamptz,uuid,text,text,bigint,bigint,text)'::regprocedure;
  SELECT pg_get_functiondef(target),p.prosrc INTO STRICT def,body FROM pg_proc p WHERE oid=target;
  anchor:='IF work.phase=''mixed_qualified'' THEN';
  IF md5(body)<>'8be7df65fd07b2bcc9916b0bc3c581ec' OR strpos(body,anchor)=0 THEN
    RAISE EXCEPTION 'e66_point_seen_predecessor_changed: %',md5(body);
  END IF;
  extra:=$seen$
   IF work.phase='points_complete' THEN
     RETURN EXISTS(SELECT FROM gridex_e66_intake.point_deliveries d
       WHERE (d.source_id,d.source_sha256)=(work.source_id,work.payload_sha256) AND d.completed_at IS NOT NULL);
   END IF;
$seen$;
  EXECUTE replace(def,body,replace(body,anchor,extra||anchor));
END
$patch$;

-- Returns the source when it is finished. Null means that an IDE is still set
-- aside: the claim is released and the source comes back later for that IDE.
CREATE FUNCTION public.gridex_finish_e66_point_delivery_v1(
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
  IF held THEN
    UPDATE gridex_e66_intake.work SET lease_actor=NULL,lease_token=NULL,lease_until=NULL,
        ready_at=clock_timestamp()+CASE WHEN EXISTS(SELECT FROM gridex_e66_intake.point_delivery_holds h
          WHERE h.source_id=p_source AND h.resolved_at IS NULL AND h.reason='e66_newer_file_pending')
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
REVOKE ALL ON FUNCTION public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_finish_e66_point_delivery_v1(uuid,text,uuid,uuid,uuid,uuid)
 TO service_role;

-- No E66 may fail forever without anyone knowing. The worker reports the
-- failure of its own claim. A lasting failure becomes a case and the source is
-- tried again every hour. The case closes itself when the source moves on.
CREATE TABLE gridex_e66_intake.delivery_failures (
  source_id uuid PRIMARY KEY REFERENCES gridex_e66_intake.work(source_id),
  failures integer NOT NULL DEFAULT 1 CHECK (failures>0),
  reason text NOT NULL,
  actor_id uuid NOT NULL,
  first_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE gridex_e66_intake.delivery_failures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_e66_intake.delivery_failures FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_record_e66_failure_v1(
  p_company uuid,p_environment text,p_mailbox uuid,p_source uuid,p_actor uuid,p_lease uuid,p_reason text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  w gridex_e66_intake.work;
  attempts integer;
  code text:=CASE WHEN p_reason ~ '^[a-z][a-z0-9_]{2,99}$' THEN p_reason ELSE 'e66_unexpected_error' END;
BEGIN
  PERFORM gridex_e66_intake.require_dispatch_scope(p_company,p_environment,p_mailbox,p_actor);
  -- An expired claim still counts, unless another worker has taken over.
  SELECT * INTO w FROM gridex_e66_intake.work x
    WHERE (x.company_id,x.environment,x.mailbox_id,x.source_id,x.lease_actor,x.lease_token)
      =(p_company,p_environment,p_mailbox,p_source,p_actor,p_lease)
      AND x.phase IN ('qualification','normalization','readiness') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO gridex_e66_intake.delivery_failures AS f(source_id,reason,actor_id) VALUES(p_source,code,p_actor)
    ON CONFLICT (source_id) DO UPDATE SET failures=f.failures+1,reason=excluded.reason,actor_id=excluded.actor_id,last_at=clock_timestamp()
    RETURNING f.failures INTO attempts;
  -- These cannot succeed on a new attempt with the same data.
  IF attempts<3 AND code !~ '(unsupported|several_points)' AND code !~ '^utilts_consumption_(correction|existing|application)_'
  THEN RETURN false; END IF;
  UPDATE public.ediel_unresolved_items i SET updated_at=clock_timestamp(),
      extracted_identifiers=i.extracted_identifiers||jsonb_build_object('cause',code)
    WHERE (i.company_id,i.environment,i.source_message_id)=(p_company,p_environment,p_source)
      AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.status IN ('open','manual_review','in_review');
  IF NOT FOUND THEN
    INSERT INTO public.ediel_unresolved_items(company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
    VALUES(p_company,p_source,'business_match_or_authorization','warning',p_environment,
      CASE WHEN code ~ 'several_points' THEN 'Filen besvarar en begäran men innehåller flera serier. Kontrollera begäran och hantera filen manuellt.'
        ELSE 'E66-filen kunde inte behandlas. Kontrollera filen mot mätpunkt, period och tidigare mätvärden.' END,
      jsonb_strip_nulls(jsonb_build_object('reason','e66_delivery_failed','cause',code,'dataRequestId',
        (SELECT m.grid_owner_data_request_id FROM public.ediel_messages m WHERE (m.company_id,m.id)=(p_company,p_source)))),'open');
  END IF;
  UPDATE gridex_e66_intake.work SET ready_at=clock_timestamp()+interval '1 hour',lease_actor=NULL,lease_token=NULL,lease_until=NULL
    WHERE source_id=p_source;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.gridex_record_e66_failure_v1(uuid,text,uuid,uuid,uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_record_e66_failure_v1(uuid,text,uuid,uuid,uuid,uuid,text) TO service_role;

CREATE FUNCTION gridex_e66_intake.close_delivery_failure_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM gridex_e66_intake.delivery_failures f WHERE f.source_id=NEW.source_id;
  IF FOUND THEN
    UPDATE public.ediel_unresolved_items i SET status='resolved',resolved_at=clock_timestamp(),updated_at=clock_timestamp(),
        resolution_status='source_processed'
      WHERE (i.company_id,i.environment,i.source_message_id)=(NEW.company_id,NEW.environment,NEW.source_id)
        AND i.extracted_identifiers->>'reason'='e66_delivery_failed' AND i.status IN ('open','manual_review','in_review');
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_e66_intake.close_delivery_failure_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER close_delivery_failure AFTER UPDATE OF phase ON gridex_e66_intake.work FOR EACH ROW
  WHEN (OLD.phase IS DISTINCT FROM NEW.phase AND NEW.phase NOT IN ('qualification','mixed_qualified') AND NEW.phase !~ 'review')
  EXECUTE FUNCTION gridex_e66_intake.close_delivery_failure_v1();

SELECT gridex_ediel_wire_namespace.inspect_legacy_v1();
COMMIT;
