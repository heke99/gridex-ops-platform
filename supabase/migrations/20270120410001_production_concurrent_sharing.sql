-- NY.66. Multiple independently reviewed claims can coexist only when
-- their exact sum fits in the same measured quarter. No priority order.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION gridex_production_settings.sharing_day_v1(
 p_company uuid,p_point uuid,p_day date,p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE
 held constant jsonb:='{"hold":"sharing_review"}'; day_start timestamptz:=p_day::timestamp AT TIME ZONE 'Europe/Stockholm';
 day_end timestamptz:=(p_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm';
 producer public.metering_points; recipient public.metering_points;
 output public.energy_sharing_case_points; supply public.customer_supply_periods;
 activation uuid; brp jsonb; review jsonb; result jsonb; area text; matches uuid[];
 peer public.metering_points; peer_supply public.customer_supply_periods; peer_brp jsonb;
 pair record; matched uuid[]:='{}'; claims jsonb; own_fraction numeric; reviews uuid[]; reviewed_cases uuid[]; sources uuid[]:='{}';
 recipients uuid[]:='{}'; allocations jsonb:='[]'; share_total numeric:=0;
BEGIN
 IF p_day<DATE '2027-01-01' THEN RETURN NULL; END IF;
 SELECT * INTO STRICT producer FROM public.metering_points m WHERE m.company_id=p_company AND m.id=p_point;
 SELECT array_agg(c.id ORDER BY c.id) INTO matches FROM public.energy_sharing_cases c
 WHERE c.company_id=p_company AND c.status<>'avvisad' AND (c.sharing_start_date IS NULL OR c.sharing_start_date<=p_day)
  -- A gap before a declared input begins is unresolved. A stated end day
  -- is inclusive. Administrative closure alone gives no metering end date.
  AND (SELECT coalesce(bool_or(i.valid_to IS NULL OR i.valid_to>=p_day),
     c.metering_point_id IN (producer.ediel_metering_point_id,producer.metering_point_id,producer.meter_point_id))
    FROM public.energy_sharing_case_points i WHERE i.company_id=p_company AND i.case_id=c.id AND i.point_type='inmatning'
      AND i.metering_point_id IN (producer.ediel_metering_point_id,producer.metering_point_id,producer.meter_point_id));
 IF matches IS NULL THEN RETURN NULL; END IF;
 area:=coalesce(producer.price_area_code,producer.price_area,producer.bidding_zone_code);
 IF producer.ediel_metering_point_id IS NULL
  OR producer.archived_at IS NOT NULL OR producer.is_test_data OR area IS NULL OR area NOT IN ('SE1','SE2','SE3','SE4')
  OR EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=p_company AND m.id<>producer.id
    AND m.ediel_metering_point_id=producer.ediel_metering_point_id AND m.archived_at IS NULL) THEN RETURN held; END IF;

 SELECT a.id INTO STRICT activation FROM public.ediel_energy_sharing_s_activations a
  WHERE a.company_id=p_company AND a.environment='production' AND a.revoked_at IS NULL AND a.effective_from<=p_day
   AND a.edition=CASE WHEN public.gridex_ediel_smode_effective_v1(day_start) THEN 'P27' ELSE 'P26' END
   AND public.gridex_ediel_smode_version_tested_v1(a.tested_association_code,(p_day+TIME '12:00') AT TIME ZONE 'Europe/Stockholm')
  FOR SHARE;
 -- Both ends must belong to the same registered undertaking. If it changes
 -- within the day the case goes to an operator instead of prorating a quarter.
 IF nullif(producer.grid_owner_ediel_id,'') IS NULL OR nullif(producer.grid_area_code,'') IS NULL THEN RETURN held; END IF;
 brp:=gridex_brp_changes.registered_brp_v1(p_company,'production',producer.grid_owner_ediel_id,producer.grid_area_code,'production',day_start);
 IF brp->>'status' IS DISTINCT FROM 'authorized' OR brp->>'registryGroundId' IS NULL
  OR brp->>'registryGroundId' IS DISTINCT FROM gridex_brp_changes.registered_brp_v1(
   p_company,'production',producer.grid_owner_ediel_id,producer.grid_area_code,'production',day_end-interval '1 microsecond')->>'registryGroundId'
 THEN RETURN held; END IF;

 -- Each declared pair is reviewed separately. Repeated references to
 -- one withdrawal are grouped only after validating their individual shares.
 FOR output IN SELECT DISTINCT ON (o.metering_point_id) o.*
  FROM public.energy_sharing_case_points o WHERE o.company_id=p_company AND o.case_id=ANY(matches)
   AND o.point_type='uttag' AND o.valid_from<=p_day AND (o.valid_to IS NULL OR o.valid_to>=p_day)
  ORDER BY o.metering_point_id,o.case_id,o.id
 LOOP
  SELECT * INTO STRICT recipient FROM public.metering_points m WHERE m.company_id=p_company
    AND m.ediel_metering_point_id=output.metering_point_id AND m.archived_at IS NULL;
  IF gridex_protected_customers.is_protected_v1(p_company,recipient.customer_id) IS NOT FALSE
   OR recipient.is_test_data OR recipient.id=p_point OR recipient.id=ANY(recipients)
   OR coalesce(recipient.product_direction,recipient.measurement_type) IS DISTINCT FROM 'consumption'
   OR coalesce(recipient.price_area_code,recipient.price_area,recipient.bidding_zone_code) IS DISTINCT FROM area
  THEN RETURN held; END IF;
  SELECT * INTO STRICT supply FROM public.customer_supply_periods p WHERE p.company_id=p_company
   AND p.metering_point_id=recipient.id AND p.status IN ('active','ending','ended','confirmed_by_grid_owner')
   AND coalesce(p.actual_start_date,p.start_date)<=p_day AND coalesce(p.actual_end_date,p.end_date,p_day)>=p_day;
  IF supply.customer_id<>recipient.customer_id OR NOT EXISTS (
   SELECT FROM public.customer_contracts ct WHERE ct.company_id=p_company AND ct.customer_id=recipient.customer_id AND ct.metering_point_id=recipient.id
    AND ct.id=coalesce(supply.contract_id,supply.customer_contract_id) AND (supply.customer_contract_id IS NULL OR ct.id=supply.customer_contract_id)
    AND ct.energy_direction='consumption' AND ct.status IN ('signed','active','terminated') AND ct.starts_at<=p_day
    AND (ct.ends_at IS NULL OR ct.ends_at>=p_day))
   OR gridex_received_sources.supply_period_source_basis_v1(p_company,supply.id,day_start,day_end)->>'qualified' IS DISTINCT FROM 'true'
  THEN RETURN held; END IF;
  claims:='[]'; own_fraction:=0; reviews:='{}'; reviewed_cases:='{}';
  FOR pair IN
   SELECT c.id AS notice_id,c.status,c.confirmed_at,c.sharing_start_date,
    i.id AS source_id,i.metering_point_id AS source_point,o.id AS output_id
   FROM public.energy_sharing_case_points o
   JOIN public.energy_sharing_cases c ON c.company_id=o.company_id AND c.id=o.case_id
   LEFT JOIN public.energy_sharing_case_points i ON i.company_id=c.company_id AND i.case_id=c.id AND i.point_type='inmatning'
    AND i.valid_from<=p_day AND (i.valid_to IS NULL OR i.valid_to>=p_day)
   WHERE o.company_id=p_company AND o.point_type='uttag' AND o.metering_point_id=output.metering_point_id
    AND o.valid_from<=p_day AND (o.valid_to IS NULL OR o.valid_to>=p_day) AND c.status<>'avvisad'
    AND (c.sharing_start_date IS NULL OR c.sharing_start_date<=p_day)
   ORDER BY c.id,i.id,o.id FOR SHARE OF c
  LOOP
   IF pair.status<>'bekraftad' OR pair.confirmed_at IS NULL OR pair.sharing_start_date IS NULL
    OR pair.sharing_start_date<DATE '2027-01-01' OR pair.source_id IS NULL THEN RETURN held; END IF;
   review:=gridex_production_settings.sharing_review_v1(p_company,pair.notice_id,pair.source_id,pair.output_id,p_day);
   IF review->>'reviewId' IS NULL OR ((review->>'share')::numeric>0 AND (review->>'share')::numeric<=1) IS NOT TRUE THEN RETURN held; END IF;
   SELECT * INTO STRICT peer FROM public.metering_points m WHERE m.company_id=p_company
    AND m.ediel_metering_point_id=pair.source_point AND m.archived_at IS NULL;
   IF EXISTS (SELECT FROM jsonb_array_elements(claims) x WHERE x->>'caseId'=pair.notice_id::text AND x->>'point'=peer.id::text)
   THEN RETURN held; END IF;
   IF peer.id=p_point THEN
    IF pair.notice_id=ANY(reviewed_cases) THEN RETURN held; END IF;
    reviewed_cases:=array_append(reviewed_cases,pair.notice_id);
    matched:=array_append(matched,pair.notice_id);
    reviews:=array_append(reviews,(review->>'reviewId')::uuid);
    own_fraction:=own_fraction+(review->>'share')::numeric;
   ELSE
    -- A competing claim needs the same proof of origin, area, balance
    -- responsibility and day coverage as the producer being settled.
    IF peer.is_test_data OR coalesce(peer.product_direction,peer.measurement_type) IS DISTINCT FROM 'production'
     OR coalesce(peer.price_area_code,peer.price_area,peer.bidding_zone_code) IS DISTINCT FROM area
     OR gridex_protected_customers.is_protected_v1(p_company,peer.customer_id) IS NOT FALSE
     OR nullif(peer.grid_owner_ediel_id,'') IS NULL OR nullif(peer.grid_area_code,'') IS NULL THEN RETURN held; END IF;
    peer_brp:=gridex_brp_changes.registered_brp_v1(p_company,'production',peer.grid_owner_ediel_id,peer.grid_area_code,'production',day_start);
    IF peer_brp->>'status' IS DISTINCT FROM 'authorized' OR peer_brp->>'registryGroundId' IS NULL
     OR peer_brp->>'registryGroundId' IS DISTINCT FROM gridex_brp_changes.registered_brp_v1(
      p_company,'production',peer.grid_owner_ediel_id,peer.grid_area_code,'production',day_end-interval '1 microsecond')->>'registryGroundId'
    THEN RETURN held; END IF;
    SELECT * INTO STRICT peer_supply FROM public.customer_supply_periods p WHERE p.company_id=p_company
     AND p.metering_point_id=peer.id AND p.status IN ('active','ending','ended','confirmed_by_grid_owner')
     AND coalesce(p.actual_start_date,p.start_date)<=p_day AND coalesce(p.actual_end_date,p.end_date,p_day)>=p_day;
    IF peer_supply.customer_id IS DISTINCT FROM peer.customer_id
     OR gridex_received_sources.supply_period_source_basis_v1(p_company,peer_supply.id,day_start,day_end)->>'qualified' IS DISTINCT FROM 'true'
    THEN RETURN held; END IF;
    sources:=array_append(sources,peer.id);
    claims:=claims||jsonb_build_object('caseId',pair.notice_id,'reviewId',review->>'reviewId','point',peer.id,
     'customer',peer.customer_id,'supply',peer_supply.id,'share',review->>'share','ground',peer_brp->>'registryGroundId');
   END IF;
  END LOOP;
  share_total:=share_total+own_fraction;
  IF own_fraction<=0 OR share_total>1 THEN RETURN held; END IF;
  recipients:=array_append(recipients,recipient.id);
  allocations:=allocations||(jsonb_build_object('reviewId',reviews[1],'pointId',recipient.id,'customerId',recipient.customer_id,
   'supplyId',supply.id,'share',trim_scale(own_fraction)::text,'claims',claims)
   ||CASE WHEN cardinality(reviews)>1 THEN jsonb_build_object('reviewIds',reviews) ELSE '{}'::jsonb END);
 END LOOP;
 IF share_total=0 OR NOT matches<@matched THEN RETURN held; END IF;

 -- A producer cannot commit more than its entire measured production.
 IF EXISTS (
  SELECT FROM jsonb_array_elements(allocations) a CROSS JOIN LATERAL jsonb_array_elements(a->'claims') x
  GROUP BY x->>'point' HAVING sum((x->>'share')::numeric)>1
 ) THEN RETURN held; END IF;

 -- Qualify all withdrawals and competing production readings together.
 WITH vals AS MATERIALIZED (
  SELECT n.* FROM public.normalized_metering_values n WHERE n.company_id=p_company
   AND ((n.metering_point_id=ANY(recipients) AND n.direction='consumption')
     OR (n.metering_point_id=ANY(sources) AND n.direction='production'))
   AND n.revision_status='current' AND n.period_start<day_end AND n.period_end>day_start
 ), evidence AS MATERIALIZED (
  SELECT e->'b' b FROM jsonb_array_elements(gridex_billing_source.bases_v1(p_company,ARRAY(SELECT id FROM vals ORDER BY id),true,true)) e
 ), aligned AS MATERIALIZED (
  SELECT t->>'id' input_id,n.metering_point_id point,
   CASE WHEN count(*)=1 AND bool_and(n.period_start=(t->>'start')::timestamptz AND n.period_end=(t->>'end')::timestamptz
     AND n.period_end-n.period_start=interval '15 minutes' AND n.quantity_kwh>=0 AND n.unit='kWh'
     AND n.billing_status='billable' AND n.billing_gate_status='eligible' AND n.quality_status IS NULL
     AND b @> '{"version":1,"qualified":true,"qualityEstablished":true,"quality":null}'
     AND b->>'sourceMessageId'=n.source_message_id::text AND b->>'quantityKwh'=gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))
   THEN max(n.quantity_kwh) END measured,
   max(n.id::text) value_id,max(n.source_message_id::text) message_id,
   max(n.customer_id::text) customer,max(n.supply_period_id::text) period
  FROM jsonb_array_elements(p_values) t JOIN vals n
   ON n.period_start<(t->>'end')::timestamptz AND n.period_end>(t->>'start')::timestamptz
  LEFT JOIN evidence ON b->>'normalizedValueId'=n.id::text
  GROUP BY t->>'id',n.metering_point_id
 ), outputs AS (
  SELECT t->>'id' input_id, a->>'pointId' point,
   CASE WHEN n.measured IS NOT NULL AND n.customer=a->>'customerId' AND n.period=a->>'supplyId'
     AND (a->'claims'='[]' AND NOT a?'reviewIds' OR
       peers.valid AND n.measured >= own.amount+peers.amount)
   THEN (a-'customerId'-'supplyId'-'claims')||jsonb_build_object('valueId',n.value_id,'sourceMessageId',n.message_id,
       'kwh',trim_scale(least(n.measured,own.amount))::text)||
    CASE WHEN peers.digest IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('claimProof',peers.digest) END END item
  FROM jsonb_array_elements(p_values) t CROSS JOIN jsonb_array_elements(allocations) a
  CROSS JOIN LATERAL (SELECT (t->>'kwh')::numeric*(a->>'share')::numeric amount) own
  LEFT JOIN aligned n ON n.point=(a->>'pointId')::uuid AND n.input_id=t->>'id'
  CROSS JOIN LATERAL (
   -- Never expose another producer's quantities or customer identifiers.
   SELECT count(*)=count(m.measured) valid,coalesce(sum(m.measured*(x->>'share')::numeric),0) amount,
    encode(sha256(convert_to(jsonb_agg(jsonb_build_array(x,m.value_id,m.message_id,m.measured) ORDER BY x->>'reviewId')::text,'UTF8')),'hex') digest
   FROM jsonb_array_elements(a->'claims') x
   LEFT JOIN aligned m ON m.input_id=t->>'id' AND m.point=(x->>'point')::uuid AND m.customer=x->>'customer' AND m.period=x->>'supply'
  ) peers
 ), intervals AS (
  SELECT input_id,CASE WHEN bool_and(item IS NOT NULL) THEN jsonb_build_object('caseId',matches[1],'activationId',activation,
    'brpGroundId',brp->>'registryGroundId','share',trim_scale(share_total)::text,'hold',NULL,
    'outputs',jsonb_agg(item ORDER BY point))||
    CASE WHEN cardinality(matches)>1 THEN jsonb_build_object('caseIds',matches) ELSE '{}'::jsonb END
   ELSE held END allocation
  FROM outputs GROUP BY input_id
 )
 SELECT jsonb_object_agg(input_id,allocation) INTO result FROM intervals;
 RETURN coalesce(result,held);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN held;
END $$;

COMMIT;
