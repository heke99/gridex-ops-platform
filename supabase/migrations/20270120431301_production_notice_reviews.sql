-- r4456: PM.02, PM.08, NY.63. Internal review only. Never an outbound authority.
BEGIN;
CREATE TABLE gridex_received_sources.production_notice_reviews (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 company_id uuid NOT NULL, customer_id uuid NOT NULL,
 point_id uuid NOT NULL REFERENCES public.metering_points(id) ON DELETE CASCADE,
 case_id uuid REFERENCES public.customer_cases(id) ON DELETE SET NULL,
 actor_id uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 selection jsonb NOT NULL, fingerprint text NOT NULL, digest text NOT NULL
);
CREATE INDEX production_notice_review_latest ON gridex_received_sources.production_notice_reviews(company_id,customer_id,point_id,id DESC);
ALTER TABLE gridex_received_sources.production_notice_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_received_sources.production_notice_reviews FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_received_sources.production_notice_reviews FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.gridex_production_proposal_v1(p_company uuid,p_customer uuid,p_point uuid,p_case uuid,p_choice jsonb,p_expected text,p_digest text,p_writer uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 actor uuid:=auth.uid();
 point public.metering_points;
 choice text:=p_choice->>'kind';
 basis jsonb;
 snapshot jsonb;
 reported jsonb;
 receipt jsonb;
 supply_id uuid;
 effective timestamptz;
 switch_start boolean:=false;
 events jsonb;
 previous jsonb;
 facts jsonb;
 fingerprint text;
 history jsonb;
 messages jsonb;
 consumption jsonb;
BEGIN
 IF p_writer IS NOT NULL OR p_expected IS NOT NULL OR p_digest IS NOT NULL THEN
   IF auth.role() IS DISTINCT FROM 'service_role' OR p_writer IS NULL THEN
     RAISE EXCEPTION 'production_writer_required' USING ERRCODE='42501';
   END IF;
   actor:=p_writer;
 ELSIF p_writer IS NOT NULL OR public.gridex_can_read_company(p_company) IS NOT TRUE THEN
   RAISE EXCEPTION 'production_proposal_forbidden' USING ERRCODE='42501';
 END IF;
 IF actor IS NULL OR ((NOT gridex_protected_customers.is_protected_v1(p_company,p_customer)
     OR public.gridex_actor_has_company_permission(actor,p_company,'customers.protected_identity.manage'))
    AND public.gridex_actor_has_company_permission(actor,p_company,'customers.read')
    AND public.gridex_actor_has_company_permission(actor,p_company,'cases.write')
    AND public.gridex_actor_has_company_permission(actor,p_company,'communication.write')
) IS NOT TRUE
 THEN RAISE EXCEPTION 'production_proposal_forbidden' USING ERRCODE='42501'; END IF;
 PERFORM gridex_protected_customers.assert_caller_v1(p_company,p_customer);
 IF (jsonb_typeof(p_choice)='object' AND octet_length(p_choice::text)<2048) IS NOT TRUE OR EXISTS(
   SELECT FROM jsonb_each(p_choice) x WHERE jsonb_typeof(x.value)<>'string' OR x.key NOT IN
   ('kind','date','origin','supplies','z05l','consumption','supply','end','cancel'))
 THEN RAISE EXCEPTION 'production_selection_invalid'; END IF;
 SELECT m.* INTO point FROM public.metering_points m
 JOIN public.customer_sites s ON (s.company_id,s.customer_id,s.id)=(m.company_id,m.customer_id,m.site_id)
 WHERE (m.company_id,m.customer_id,m.id)=(p_company,p_customer,p_point)
 AND coalesce(m.customer_site_id,m.site_id)=s.id AND m.product_direction='production'
 AND nullif(m.ediel_metering_point_id,'') IS NOT NULL FOR SHARE OF m,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'production_proposal_point_required'; END IF;
 -- A point has a common proposal on both pages. A case may only open its own point.
 IF p_case IS NOT NULL THEN
  PERFORM FROM public.customer_cases c WHERE (c.company_id,c.customer_id,c.id)=(p_company,p_customer,p_case)
    AND (c.metering_point_id=p_point OR (c.metering_point_id IS NULL AND c.site_id=point.site_id))
    AND coalesce(c.site_id,point.site_id)=point.site_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'production_proposal_case_required'; END IF;
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.day DESC,x.id),'[]') INTO events FROM (
  SELECT id,event_kind kind,(boundary_at AT TIME ZONE 'Etc/GMT-1')::date AS day
  FROM gridex_received_sources.production_contract_events
  WHERE (company_id,customer_id,metering_point_id,environment)=(p_company,p_customer,p_point,'production')
  UNION ALL
  SELECT id,'brp',(effective_at AT TIME ZONE 'Etc/GMT-1')::date FROM gridex_brp_changes.events
  WHERE (company_id,customer_id,metering_point_id,environment)=(p_company,p_customer,p_point,'production')
 ) x;
 IF choice='cancel' AND EXISTS (
   SELECT FROM gridex_received_sources.production_contract_periods cp
    WHERE (cp.company_id,cp.customer_id,cp.metering_point_id,cp.environment)=(p_company,p_customer,p_point,'production')
    AND (cp.end_at IS NULL OR cp.end_at>(p_choice->>'date')::date::timestamp AT TIME ZONE 'Etc/GMT-1')
 ) THEN RAISE EXCEPTION 'production_contract_check_required'; END IF;
 IF events @> jsonb_build_array(jsonb_build_object('id',choice,'kind','brp')) THEN
   basis:=public.ediel_brp_change_source_v1(p_company,choice::uuid,actor);
   IF basis->>'status'='authorized' THEN
     IF p_writer IS NULL THEN RAISE EXCEPTION 'production_writer_required' USING ERRCODE='42501'; END IF;
     supply_id:=(basis->>'supplyPeriodId')::uuid;
     effective:=(basis->>'effectiveAt')::timestamptz;
     snapshot:=public.ediel_read_source_supply_at_v1(p_company,actor,supply_id,effective);
     IF snapshot#>>'{sourceObjects,0,reason}'='Z70' AND (snapshot->>'marketStartAt')::timestamptz=effective THEN
       receipt:=public.gridex_read_ediel_inbound_receipt_clock_v1(p_company,(basis->>'supplySourceMessageId')::uuid);
       reported:=gridex_brp_sources.require_source_v1(p_company,NULL,actor,'prepare','production',p_customer,
         point.site_id,p_point,effective,supply_id);
       IF reported->>'status' IS DISTINCT FROM 'authorized' OR reported->>'sourceMessageId' IS DISTINCT FROM basis->>'supplySourceMessageId'
         OR (receipt->>'source' IN ('imap_internal_date','poll_observed_at')) IS NOT TRUE THEN
         RAISE EXCEPTION 'production_original_brp_required';
       END IF;
     ELSE
       switch_start:=EXISTS(SELECT FROM public.customer_supply_periods s WHERE s.company_id=p_company
          AND s.id=supply_id AND s.customer_id=p_customer AND s.metering_point_id=p_point
          AND s.source_switch_request_id IS NOT NULL AND s.market_start_at=effective);
     END IF;
   END IF;
 ELSIF choice IS NOT NULL AND events @> jsonb_build_array(jsonb_build_object('id',choice)) THEN
   basis:=public.ediel_production_contract_source_v1(p_company,choice::uuid,actor);
 ELSIF choice IN ('move','other','connection','obligation') THEN
   basis:=gridex_production_settings.read_registered_brp_v1(p_company,'production',point.grid_owner_ediel_id,
     point.grid_area_code,'production',(p_choice->>'date')::date::timestamp AT TIME ZONE 'Etc/GMT-1');
 END IF;
 WITH linked AS (
   SELECT z.id supply_id, m.ediel_metering_point_id supply_point, l.end_source_id, l.cancellation_id,
     (s.market_end_at AT TIME ZONE 'Etc/GMT-1')::date AS boundary
   FROM public.customer_supply_periods p
   JOIN gridex_received_sources.regulated_supply_ground_versions g
     ON g.company_id=p.company_id AND g.id::text=p.metadata->>'sourceGroundId'
     AND g.process=p.source_process AND g.environment='production' AND g.revoked_at IS NULL
   JOIN public.customer_supply_periods s ON (s.company_id,s.customer_id,s.id)=(p.company_id,p.customer_id,g.consumption_supply_period_id)
   JOIN public.metering_points m ON (m.company_id,m.customer_id,m.id)=(s.company_id,s.customer_id,s.metering_point_id)
   JOIN public.ediel_messages z ON z.company_id=s.company_id AND z.id=s.source_end_message_id
   JOIN gridex_received_sources.supply_end_retraction_lookup l ON l.company_id=p.company_id AND l.supply_period_id=p.id
     AND p.metadata->>'endCancellationSource'=l.cancellation_id::text
   JOIN gridex_received_sources.supply_source_transitions t ON t.company_id=l.company_id AND t.source_message_id=l.end_source_id
   CROSS JOIN LATERAL jsonb_array_elements(t.resulting_states) old
   WHERE (p.company_id,p.customer_id,p.metering_point_id)=(p_company,p_customer,p_point)
     AND p.source_process='production_receipt_obligation' AND p.source_end_message_id IS NULL
     AND m.product_direction='consumption' AND s.status IN ('ending','ended')
     AND old->>'id'=p.id::text AND old->>'market_state_version'=l.end_version
     AND (old->>'market_end_at')::timestamptz=s.market_end_at
     AND NOT EXISTS (
       SELECT FROM (VALUES (z.id,m.ediel_metering_point_id,'Z22'),(l.end_source_id,point.ediel_metering_point_id,'Z22'),
         (l.cancellation_id,point.ediel_metering_point_id,'Z24')) expected(id,facility,reason)
       WHERE NOT EXISTS (
         SELECT FROM public.ediel_messages msg JOIN gridex_received_sources.supply_source_transitions tr
           ON tr.company_id=msg.company_id AND tr.source_message_id=msg.id
          AND tr.payload_hash=encode(sha256(convert_to(msg.raw_payload,'UTF8')),'hex')
         CROSS JOIN LATERAL jsonb_array_elements(tr.source_objects) obj
         WHERE msg.company_id=p_company AND msg.id=expected.id AND msg.environment='production'
           AND msg.direction='inbound' AND msg.message_family='PRODAT' AND msg.message_code='Z05'
           AND obj->>'point'=expected.facility AND obj->>'reason'=expected.reason
           AND gridex_received_sources.permission_time_v1(obj->>'end')=s.market_end_at))
 )
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id,x.point),'[]'),coalesce(jsonb_agg(DISTINCT x.point) FILTER(WHERE x.id=x.supply),'[]')
 INTO messages,consumption FROM (
   SELECT z.id,z.code,z.reference,z.point,l.boundary AS day,l.supply_id AS supply
   FROM linked l CROSS JOIN LATERAL (VALUES
     (l.supply_id,'Z05L',l.supply_id,l.supply_point),
     (l.end_source_id,'Z05L',l.end_source_id,point.ediel_metering_point_id),
     (l.cancellation_id,'Z05C',l.end_source_id,point.ediel_metering_point_id)
   ) z(id,code,reference,point)
 ) x;
 SELECT jsonb_agg(jsonb_build_array(s.id,s.market_state_version,s.updated_at,s.status,s.market_start_at,s.market_end_at) ORDER BY s.id)
 INTO history FROM public.customer_supply_periods s WHERE s.company_id=p_company AND s.customer_id=p_customer AND s.metering_point_id=p_point;
 IF EXISTS (SELECT FROM gridex_received_sources.production_contract_origins o WHERE o.company_id=p_company AND o.event_id::text=choice)
    OR EXISTS (SELECT FROM gridex_brp_changes.origins o WHERE o.company_id=p_company AND o.event_id::text=choice)
 THEN RAISE EXCEPTION 'production_event_already_reserved'; END IF;
 facts:=jsonb_build_object('companyId',p_company,'customerId',p_customer,'siteId',point.site_id,'pointId',point.id,
   'point',point.ediel_metering_point_id,'events',events,'messages',messages,'consumption',consumption,
   'snapshot',snapshot,'reportedBrp',reported->>'brpEdielId','receivedAt',receipt->>'receivedAt','switchStart',switch_start,
   'basis',basis,'brp',CASE WHEN basis->>'status'='authorized' THEN basis->>'brpEdielId' END);
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(p_choice,facts,history,reported,receipt,point.grid_area_code,point.grid_owner_ediel_id,point.updated_at)::text,'UTF8')),'hex');
 IF p_expected IS NOT NULL OR p_digest IS NOT NULL THEN
  IF choice IS NULL OR (choice='cancel' AND messages='[]'::jsonb) OR (choice IS DISTINCT FROM 'cancel' AND basis->>'status' IS DISTINCT FROM 'authorized')
     OR p_expected IS DISTINCT FROM fingerprint OR (p_digest ~ '^[0-9a-f]{64}$') IS NOT TRUE THEN RAISE EXCEPTION 'production_proposal_stale'; END IF;
  INSERT INTO gridex_received_sources.production_notice_reviews(company_id,customer_id,point_id,case_id,actor_id,selection,fingerprint,digest)
    VALUES(p_company,p_customer,p_point,p_case,actor,p_choice,fingerprint,p_digest);
 END IF;
 SELECT jsonb_build_object('selection',r.selection,'fingerprint',r.fingerprint,'digest',r.digest) INTO previous
 FROM gridex_received_sources.production_notice_reviews r WHERE (r.company_id,r.customer_id,r.point_id)=(p_company,p_customer,p_point)
 ORDER BY r.id DESC LIMIT 1;
 RETURN (CASE WHEN p_writer IS NULL THEN facts-'basis'-'snapshot' ELSE facts END) || jsonb_build_object('now',statement_timestamp(),'fingerprint',fingerprint,'previous',previous);
END $$;
REVOKE ALL ON FUNCTION public.gridex_production_proposal_v1(uuid,uuid,uuid,uuid,jsonb,text,text,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gridex_production_proposal_v1(uuid,uuid,uuid,uuid,jsonb,text,text,uuid) TO authenticated,service_role;
COMMIT;
