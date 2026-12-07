BEGIN;

-- Keep both earlier custody and the current request attribution. Only this
-- private predicate and the request coverage reader change. Existing public
-- RPCs, request CAS and ACLs are preserved.
DO $migration$
DECLARE
 target regprocedure := 'gridex_e66_intake.has_retained_e66_primary_v1(gridex_e66_metering_stage.jobs,integer,public.metering_values,public.normalized_metering_values)';
 previous record;
 replacement text := $body$
 SELECT EXISTS (
  SELECT FROM gridex_utilts_binding.contracts incoming
  JOIN public.ediel_messages envelope
    ON (envelope.company_id,envelope.environment,envelope.id)=(incoming.company_id,incoming.environment,incoming.source_message_id)
  JOIN gridex_utilts_binding.metering_application_receipts applied
    ON (applied.company_id,applied.environment,applied.source_message_id,applied.transaction_id,applied.observation_ordinal)
      =(incoming.company_id,incoming.environment,incoming.source_message_id,incoming.transaction_id,ordinal)
  JOIN public.metering_value_sources incoming_link ON incoming_link.id=applied.source_link_id
  JOIN public.ediel_messages primary_source
    ON (primary_source.company_id,primary_source.environment,primary_source.id)=(j.company_id,j.environment,m.source_ediel_message_id)
  JOIN gridex_utilts_binding.receipts primary_receipt
    ON (primary_receipt.company_id,primary_receipt.environment,primary_receipt.source_message_id)
      =(primary_source.company_id,primary_source.environment,primary_source.id)
  JOIN gridex_utilts_binding.contracts primary_contract
    ON (primary_contract.company_id,primary_contract.environment,primary_contract.source_message_id,primary_contract.transaction_id)
      =(primary_source.company_id,primary_source.environment,primary_source.id,m.source_transaction_reference)
  JOIN gridex_utilts_binding.metering_application_receipts primary_application
    ON (primary_application.company_id,primary_application.environment,primary_application.source_message_id,primary_application.transaction_id)
      =(primary_contract.company_id,primary_contract.environment,primary_contract.source_message_id,primary_contract.transaction_id)
   AND primary_application.observation_ordinal=CASE
       WHEN n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}' ~ '^[0-9]{1,9}$'
       THEN (n.billing_gate_snapshot#>>'{source_basis,observationOrdinal}')::integer END
  JOIN public.metering_value_sources primary_link ON primary_link.id=primary_application.source_link_id
  WHERE (incoming.company_id,incoming.environment,incoming.source_message_id,incoming.transaction_id,incoming.contract_hash)
      =(j.company_id,j.environment,j.source_id,j.transaction_id,j.contract_hash)
   AND envelope.direction='inbound' AND envelope.message_family='UTILTS' AND envelope.message_code='E66'
   AND incoming.contract#>>'{metering,capability}'='write' AND incoming.contract#>>'{billing,capability}'='skip'
   AND (m.company_id,n.company_id,n.source_metering_value_id,n.source_message_id,n.source_transaction_reference)
      =(j.company_id,j.company_id,m.id,m.source_ediel_message_id,m.source_transaction_reference)
   AND m.source_ediel_message_id<>j.source_id
   AND CASE WHEN m.source_request_id IS NULL THEN
     envelope.grid_owner_data_request_id IS NULL AND primary_source.grid_owner_data_request_id IS NULL
       AND incoming.contract#>>'{metering,sourceRequestId}' IS NULL
   ELSE
     -- The physical value belongs to the same request on both immutable originals.
     -- The later envelope owns a new application receipt, not new primary custody.
     (envelope.grid_owner_data_request_id,primary_source.grid_owner_data_request_id)
       =(m.source_request_id,m.source_request_id)
     AND incoming.contract#>>'{metering,sourceRequestId}'=m.source_request_id::text
     AND primary_contract.contract#>>'{metering,sourceRequestId}'=m.source_request_id::text
     AND primary_contract.contract#>>'{billing,capability}'='skip'
     AND EXISTS (
       SELECT FROM public.grid_owner_data_requests request
       JOIN gridex_e66_intake.matched_request_basis incoming_basis
         ON (incoming_basis.request_id,incoming_basis.company_id,incoming_basis.environment,incoming_basis.source_id,
             incoming_basis.source_sha256,incoming_basis.transaction_id,incoming_basis.contract_hash)
           =(request.id,j.company_id,j.environment,j.source_id,j.raw_hash,j.transaction_id,j.contract_hash)
       JOIN gridex_e66_intake.matched_request_basis primary_basis
         ON (primary_basis.request_id,primary_basis.company_id,primary_basis.environment,primary_basis.source_id,
             primary_basis.source_sha256,primary_basis.transaction_id,primary_basis.contract_hash)
           =(request.id,j.company_id,j.environment,primary_source.id,primary_receipt.raw_hash,
             primary_contract.transaction_id,primary_contract.contract_hash)
       JOIN gridex_e66_intake.completions primary_seal
         ON (primary_seal.company_id,primary_seal.environment,primary_seal.source_id,primary_seal.source_sha256,
             primary_seal.transaction_id,primary_seal.contract_hash,primary_seal.seal_actor)
           =(primary_basis.company_id,primary_basis.environment,primary_basis.source_id,primary_basis.source_sha256,
             primary_basis.transaction_id,primary_basis.contract_hash,primary_basis.actor_id)
       WHERE (request.id,request.company_id,request.customer_id,request.site_id,request.metering_point_id,request.grid_owner_id)
           =(m.source_request_id,j.company_id,m.customer_id,m.site_id,m.metering_point_id,m.grid_owner_id)
         AND request.request_scope='meter_values'
         AND primary_seal.billing_underlay_id IS NULL AND primary_seal.billing_underlay_fingerprint IS NULL
     )
   END
   AND m.is_current AND m.revision_status='current' AND n.revision_status='current'
   AND (applied.contract_hash,applied.value_id,applied.normalized_id)=(decode(j.contract_hash,'hex'),m.id,n.id)
   AND (incoming_link.company_id,incoming_link.metering_value_id,incoming_link.normalized_metering_value_id,
        incoming_link.source_ediel_message_id,incoming_link.source_transaction_reference)
      =(j.company_id,m.id,n.id,j.source_id,j.transaction_id)
   AND incoming_link.source_line_reference IS NOT DISTINCT FROM (incoming.contract->'observations'->ordinal->>'sourceLineReference')
   AND primary_source.direction='inbound' AND primary_source.message_family='UTILTS' AND primary_source.message_code='E66'
   AND primary_receipt.membership=jsonb_build_array(primary_contract.transaction_id)
   AND (primary_application.contract_hash,primary_application.value_id,primary_application.normalized_id)
      =(decode(primary_contract.contract_hash,'hex'),m.id,n.id)
   AND (primary_link.company_id,primary_link.metering_value_id,primary_link.normalized_metering_value_id,
        primary_link.source_ediel_message_id,primary_link.source_transaction_reference)
      =(j.company_id,m.id,n.id,m.source_ediel_message_id,m.source_transaction_reference)
   AND primary_link.source_line_reference IS NOT DISTINCT FROM
       (primary_contract.contract->'observations'->primary_application.observation_ordinal->>'sourceLineReference')
   AND (applied.value_hash,applied.normalized_hash)=(primary_application.value_hash,primary_application.normalized_hash)
   AND (applied.value_hash,applied.normalized_hash)=(gridex_utilts_binding.application_value_hash_v1(m),
       gridex_utilts_binding.application_normalized_hash_v1(n))
   AND m.billing_status='billable' AND m.billing_gate_status='eligible'
   AND n.billing_status='billable' AND n.billing_gate_status='eligible'
   AND m.billing_gate_snapshot=n.billing_gate_snapshot AND n.supply_period_id IS NOT NULL
   AND n.billing_gate_snapshot#>>'{supply_source_basis,qualified}'='true'
   AND n.billing_gate_snapshot#>>'{supply_source_basis,periodId}'=n.supply_period_id::text
   AND n.billing_gate_snapshot#>>'{source_basis,qualified}'='true'
   AND n.billing_gate_snapshot#>>'{source_basis,qualityEstablished}'='true'
   AND n.billing_gate_snapshot#>'{source_basis,quality}'='null'::jsonb
   AND n.billing_gate_snapshot#>>'{source_basis,sourceMessageId}'=m.source_ediel_message_id::text
   AND n.billing_gate_snapshot#>>'{source_basis,normalizedValueId}'=n.id::text
   AND n.billing_gate_snapshot#>>'{source_basis,contractHash}'=primary_contract.contract_hash
   AND n.billing_gate_snapshot#>>'{source_basis,sourcePayloadHash}'=primary_receipt.raw_hash
 );
$body$;
BEGIN
 SELECT pg_get_functiondef(p.oid) AS ddl,p.prosrc,to_jsonb(p)-'prosrc' AS metadata
 INTO STRICT previous FROM pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(previous.prosrc,'UTF8')),'hex') <> 'a4ece2d3270f9e64153e34d3ff2e2f40645ec0e022ea3ef6c0fa2c831bbe3ffc'
 THEN RAISE EXCEPTION 'matched_e66_retained_primary_predecessor_changed'; END IF;
 IF encode(sha256(convert_to(replacement,'UTF8')),'hex') <> '2ce49e00d6be48647e933684372f8c7e2efe8aa606b3be234702163e629c03f6'
 THEN RAISE EXCEPTION 'matched_e66_retained_primary_replacement_changed'; END IF;
 EXECUTE replace(previous.ddl,previous.prosrc,replacement);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND (to_jsonb(p)-'prosrc',p.prosrc)=(previous.metadata,replacement))
 THEN RAISE EXCEPTION 'matched_e66_retained_primary_authority_changed'; END IF;
END
$migration$;
DO $migration$
DECLARE
 target regprocedure := 'gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)';
 previous record;
 replacement text := $body$
 WITH qualified_periods AS (
  SELECT tstzrange(v.period_start,v.period_end,'[)') AS period
  FROM public.grid_owner_data_requests q
  JOIN public.metering_values v ON (v.company_id,v.source_request_id,v.metering_point_id)=(q.company_id,q.id,q.metering_point_id)
    AND v.customer_id IS NOT DISTINCT FROM q.customer_id
  JOIN public.ediel_messages s ON (s.company_id,s.id,s.environment,s.grid_owner_data_request_id)=(v.company_id,v.source_ediel_message_id,p_environment,q.id)
    AND s.direction='inbound' AND s.message_standard='edifact' AND s.message_family='UTILTS' AND s.message_code='E66'
    AND s.metering_point_id=q.metering_point_id AND s.customer_id IS NOT DISTINCT FROM q.customer_id
    AND s.site_id IS NOT DISTINCT FROM q.site_id
  JOIN gridex_utilts_binding.metering_application_receipts r
    ON (r.company_id,r.environment,r.source_message_id,r.value_id,r.transaction_id)=(v.company_id,p_environment,s.id,v.id,v.source_transaction_reference)
  JOIN public.metering_value_sources l
    ON (l.id,l.company_id,l.source_ediel_message_id,l.metering_value_id,l.normalized_metering_value_id,l.source_transaction_reference)
      =(r.source_link_id,r.company_id,s.id,v.id,r.normalized_id,r.transaction_id) AND l.source_type='ediel_utilts'
  JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)=(v.company_id,r.normalized_id,v.id)
    AND n.revision_status='current'
    AND r.value_hash=gridex_utilts_binding.application_value_hash_v1(v)
    AND r.normalized_hash=gridex_utilts_binding.application_normalized_hash_v1(n)
  JOIN public.ediel_ack_transaction_results a ON (a.company_id,a.source_message_id,a.environment,a.source_transaction_id)
      =(r.company_id,s.id,p_environment,r.transaction_id)
    AND a.disposition='accepted' AND a.persistence_status='persisted'
    AND a.planned_response_type='positive_aperak' AND (a.final_response_type IS NULL OR a.final_response_type='positive_aperak')
  JOIN public.meter_reading_series h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,s.id)
    AND h.is_current
  JOIN gridex_utilts_binding.contracts c ON (c.company_id,c.series_id,c.environment,c.source_message_id,c.transaction_id)
      =(h.company_id,h.id,p_environment,s.id,r.transaction_id)
    AND decode(c.contract_hash,'hex')=r.contract_hash
    AND c.contract#>>'{metering,capability}'='write'
    AND c.contract#>>'{metering,sourceRequestId}'=q.id::text
    AND c.contract#>>'{metering,customerId}'=q.customer_id::text
    AND (c.contract#>>'{metering,siteId}') IS NOT DISTINCT FROM q.site_id::text
    AND c.contract#>>'{metering,meteringPointId}'=q.metering_point_id::text
  WHERE (q.company_id,q.id)=(p_company_id,p_request_id) AND q.request_scope IN ('meter_values','billing_underlay')
    AND v.is_current AND v.revision_status='current' AND v.source_system='ediel_utilts'
    AND v.reading_type='consumption' AND v.direction='consumption'
    AND isfinite(v.period_start) AND isfinite(v.period_end) AND v.period_start<v.period_end
    AND v.period_end>lower(p_sent_range) AND v.period_start<upper(p_sent_range)
  UNION ALL
  -- Only completed, current durable single-IDE meter-values evidence may
  -- contribute a retained value to this exact request. Direct and mixed
  -- paths still use their ordinary source and receipt checks above.
  SELECT tstzrange(v.period_start,v.period_end,'[)')
  FROM public.grid_owner_data_requests q
  JOIN public.metering_values v ON (v.company_id,v.source_request_id,v.metering_point_id)=(q.company_id,q.id,q.metering_point_id)
    AND v.customer_id IS NOT DISTINCT FROM q.customer_id
  JOIN public.metering_value_sources l ON (l.company_id,l.metering_value_id)=(v.company_id,v.id)
    AND l.source_ediel_message_id<>v.source_ediel_message_id AND l.source_type='ediel_utilts'
  JOIN gridex_e66_intake.matched_request_basis b
    ON (b.company_id,b.environment,b.request_id,b.source_id)=(q.company_id,p_environment,q.id,l.source_ediel_message_id)
    AND b.transaction_id=l.source_transaction_reference
  JOIN gridex_e66_intake.completions d
    ON (d.company_id,d.environment,d.source_id,d.source_sha256,d.transaction_id,d.contract_hash,d.seal_actor)
      =(b.company_id,b.environment,b.source_id,b.source_sha256,b.transaction_id,b.contract_hash,b.actor_id)
  JOIN gridex_e66_metering_stage.jobs j
    ON (j.company_id,j.environment,j.source_id,j.raw_hash,j.transaction_id,j.contract_hash,j.observation_count)
      =(d.company_id,d.environment,d.source_id,d.source_sha256,d.transaction_id,d.contract_hash,d.observation_count)
    AND j.next_ordinal=j.observation_count AND j.ready_ordinal=j.observation_count
  JOIN public.ediel_ack_transaction_results a
    ON (a.company_id,a.environment,a.source_message_id,a.source_transaction_id)
      =(j.company_id,j.environment,j.source_id,j.transaction_id)
    AND a.disposition='accepted' AND a.persistence_status='persisted'
    AND a.planned_response_type='positive_aperak' AND (a.final_response_type IS NULL OR a.final_response_type='positive_aperak')
  JOIN public.meter_reading_series h ON (h.company_id,h.id,h.source_ediel_message_id)=(a.company_id,a.persisted_series_id,j.source_id)
    AND h.is_current
  JOIN gridex_e66_metering_stage.effects e
    ON (e.source_id,e.metering_id,e.normalized_id)=(j.source_id,v.id,l.normalized_metering_value_id)
    AND e.ordinal>=0 AND e.ordinal<j.observation_count
  JOIN public.normalized_metering_values n ON (n.company_id,n.id,n.source_metering_value_id)=(j.company_id,e.normalized_id,v.id)
  WHERE (q.company_id,q.id,q.request_scope)=(p_company_id,p_request_id,'meter_values')
    AND d.billing_underlay_id IS NULL AND d.billing_underlay_fingerprint IS NULL
    AND v.source_system='ediel_utilts' AND v.reading_type='consumption' AND v.direction='consumption'
    AND isfinite(v.period_start) AND isfinite(v.period_end) AND v.period_start<v.period_end
    AND v.period_end>lower(p_sent_range) AND v.period_start<upper(p_sent_range)
    AND gridex_e66_intake.has_retained_e66_primary_v1(j,e.ordinal,v,n)
 )
 SELECT coalesce(range_agg(p_sent_range * period),'{}'::tstzmultirange) FROM qualified_periods
$body$;
BEGIN
 SELECT pg_get_functiondef(p.oid) AS ddl,p.prosrc,to_jsonb(p)-'prosrc' AS metadata
 INTO STRICT previous FROM pg_proc p WHERE p.oid=target;
 IF encode(sha256(convert_to(previous.prosrc,'UTF8')),'hex') <> 'cee3d68c10ebfb1c78536051993246f1a03916df7fa7a11f77e3be4cfce1a013'
 THEN RAISE EXCEPTION 'matched_e66_retained_coverage_predecessor_changed'; END IF;
 IF encode(sha256(convert_to(replacement,'UTF8')),'hex') <> '34c944966fe621a60b2f11543220353dd71fde52313be3be520b59fd4dc8f98d'
 THEN RAISE EXCEPTION 'matched_e66_retained_coverage_replacement_changed'; END IF;
 EXECUTE replace(previous.ddl,previous.prosrc,replacement);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND (to_jsonb(p)-'prosrc',p.prosrc)=(previous.metadata,replacement))
 THEN RAISE EXCEPTION 'matched_e66_retained_coverage_authority_changed'; END IF;
END
$migration$;
COMMIT;
