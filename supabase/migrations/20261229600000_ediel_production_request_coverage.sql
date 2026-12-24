-- PM.14 / NY.61: a request for fed-in energy is answered by values stored as
-- production. The coverage counted consumption only, so such a request stayed open.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DO $r4456_coverage$
DECLARE
 target CONSTANT regprocedure:='gridex_utilts_binding.e66_protected_request_coverage_v1(uuid,uuid,text,tstzrange)';
 predecessor CONSTANT text:='34c944966fe621a60b2f11543220353dd71fde52313be3be520b59fd4dc8f98d';
 successor CONSTANT text:='70836406c3e179085813e5b83af6f0ccacaa9014769a95f5d00dc1a29316c95b';
 before_metadata jsonb;current_hash text;
BEGIN
 SELECT to_jsonb(p)-'prosrc',encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') INTO before_metadata,current_hash FROM pg_proc p WHERE p.oid=target;
 IF current_hash=successor THEN RETURN;END IF;
 IF current_hash IS DISTINCT FROM predecessor THEN RAISE EXCEPTION 'e66_production_coverage_predecessor_changed' USING ERRCODE='55000';END IF;
 -- CREATE OR REPLACE keeps the owner and the grants. Nobody but the owner may execute it.
 CREATE OR REPLACE FUNCTION gridex_utilts_binding.e66_protected_request_coverage_v1(p_company_id uuid, p_request_id uuid, p_environment text, p_sent_range tstzrange) RETURNS tstzmultirange
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
 WITH point AS (
  -- NY.61/PM.14: the direction belongs to the requested metering point, never to
  -- the received value. Anything but a production point counts as before.
  SELECT CASE WHEN coalesce(mp.product_direction,mp.measurement_type)='production' THEN 'production' ELSE 'consumption' END AS direction
  FROM public.grid_owner_data_requests q
  LEFT JOIN public.metering_points mp ON (mp.company_id,mp.id)=(q.company_id,q.metering_point_id)
  WHERE (q.company_id,q.id)=(p_company_id,p_request_id)
 ), qualified_periods AS (
  SELECT tstzrange(v.period_start,v.period_end,'[)') AS period
  FROM public.grid_owner_data_requests q
  CROSS JOIN point p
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
    AND (v.reading_type,v.direction)=(p.direction,p.direction)
    AND isfinite(v.period_start) AND isfinite(v.period_end) AND v.period_start<v.period_end
    AND v.period_end>lower(p_sent_range) AND v.period_start<upper(p_sent_range)
  UNION ALL
  -- Only completed, current durable single-IDE meter-values evidence may
  -- contribute a retained value to this exact request. Direct and mixed
  -- paths still use their ordinary source and receipt checks above.
  SELECT tstzrange(v.period_start,v.period_end,'[)')
  FROM public.grid_owner_data_requests q
  CROSS JOIN point p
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
    AND v.source_system='ediel_utilts' AND (v.reading_type,v.direction)=(p.direction,p.direction)
    AND isfinite(v.period_start) AND isfinite(v.period_end) AND v.period_start<v.period_end
    AND v.period_end>lower(p_sent_range) AND v.period_start<upper(p_sent_range)
    AND gridex_e66_intake.has_retained_e66_primary_v1(j,e.ordinal,v,n)
 )
 SELECT coalesce(range_agg(p_sent_range * period),'{}'::tstzmultirange) FROM qualified_periods
$$;
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND to_jsonb(p)-'prosrc'=before_metadata
   AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')=successor) THEN
  RAISE EXCEPTION 'e66_production_coverage_postimage_changed' USING ERRCODE='55000';
 END IF;
END
$r4456_coverage$;
