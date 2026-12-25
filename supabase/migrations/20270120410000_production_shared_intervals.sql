-- NY.66, PF.13, GD3, GD5, GD6. The reviewed share is a fraction of
-- measured input. The two independent point-register shares are never multiplied.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE INDEX energy_sharing_cases_production_scope ON public.energy_sharing_cases(company_id,metering_point_id,sharing_start_date);
CREATE INDEX energy_sharing_points_production_scope ON public.energy_sharing_case_points(company_id,metering_point_id,point_type,valid_from);

CREATE FUNCTION gridex_production_settings.sharing_day_v1(
 p_company uuid,p_point uuid,p_day date,p_values jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE
 held constant jsonb:='{"hold":"sharing_review"}'; day_start timestamptz:=p_day::timestamp AT TIME ZONE 'Europe/Stockholm';
 day_end timestamptz:=(p_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm';
 producer public.metering_points; recipient public.metering_points; notice public.energy_sharing_cases;
 input public.energy_sharing_case_points; output public.energy_sharing_case_points; supply public.customer_supply_periods;
 activation uuid; brp jsonb; review jsonb; result jsonb; area text; matches uuid[];
 recipients uuid[]:='{}'; allocations jsonb:='[]'; share_total numeric:=0;
BEGIN
 IF p_day<DATE '2027-01-01' THEN RETURN NULL; END IF;
 SELECT * INTO STRICT producer FROM public.metering_points m WHERE m.company_id=p_company AND m.id=p_point;
 SELECT array_agg(c.id) INTO matches FROM public.energy_sharing_cases c
 WHERE c.company_id=p_company AND c.status<>'avvisad' AND (c.sharing_start_date IS NULL OR c.sharing_start_date<=p_day)
  -- A gap before a declared input begins is unresolved. A stated end day
  -- is inclusive. Administrative closure alone gives no metering end date.
  AND (SELECT coalesce(bool_or(i.valid_to IS NULL OR i.valid_to>=p_day),
     c.metering_point_id IN (producer.ediel_metering_point_id,producer.metering_point_id,producer.meter_point_id))
    FROM public.energy_sharing_case_points i WHERE i.company_id=p_company AND i.case_id=c.id AND i.point_type='inmatning'
      AND i.metering_point_id IN (producer.ediel_metering_point_id,producer.metering_point_id,producer.meter_point_id));
 IF matches IS NULL THEN RETURN NULL; END IF;
 IF cardinality(matches)<>1 THEN RETURN held; END IF;
 SELECT * INTO STRICT notice FROM public.energy_sharing_cases c WHERE c.company_id=p_company AND c.id=matches[1] FOR SHARE;
 IF notice.status<>'bekraftad' OR notice.sharing_start_date IS NULL OR notice.sharing_start_date<DATE '2027-01-01'
  OR notice.sharing_start_date>p_day OR notice.confirmed_at IS NULL THEN RETURN held; END IF;
 SELECT * INTO STRICT input FROM public.energy_sharing_case_points i WHERE i.company_id=p_company AND i.case_id=notice.id
  AND i.point_type='inmatning' AND i.valid_from<=p_day AND (i.valid_to IS NULL OR i.valid_to>=p_day);
 area:=coalesce(producer.price_area_code,producer.price_area,producer.bidding_zone_code);
 IF input.metering_point_id IS DISTINCT FROM producer.ediel_metering_point_id
  OR producer.archived_at IS NOT NULL OR producer.is_test_data OR area IS NULL OR area NOT IN ('SE1','SE2','SE3','SE4')
  OR EXISTS (SELECT FROM public.metering_points m WHERE m.company_id=p_company AND m.id<>producer.id
    AND m.ediel_metering_point_id=input.metering_point_id AND m.archived_at IS NULL) THEN RETURN held; END IF;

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

 FOR output IN SELECT o.* FROM public.energy_sharing_case_points o WHERE o.company_id=p_company AND o.case_id=notice.id
  AND o.point_type='uttag' AND o.valid_from<=p_day AND (o.valid_to IS NULL OR o.valid_to>=p_day) ORDER BY o.id
 LOOP
  -- Another input or case can already claim part of this quarter's withdrawal.
  IF EXISTS (SELECT FROM public.energy_sharing_case_points o JOIN public.energy_sharing_cases c ON c.company_id=o.company_id AND c.id=o.case_id
    WHERE o.company_id=p_company AND o.id<>output.id AND o.point_type='uttag' AND o.metering_point_id=output.metering_point_id
     AND o.valid_from<=p_day AND (o.valid_to IS NULL OR o.valid_to>=p_day) AND c.status<>'avvisad'
     AND (c.sharing_start_date IS NULL OR c.sharing_start_date<=p_day)) THEN RETURN held; END IF;
  review:=gridex_production_settings.sharing_review_v1(p_company,notice.id,input.id,output.id,p_day);
  IF review->>'reviewId' IS NULL OR ((review->>'share')::numeric>0 AND (review->>'share')::numeric<=1) IS NOT TRUE THEN RETURN held; END IF;
  share_total:=share_total+(review->>'share')::numeric;
  IF share_total>1 THEN RETURN held; END IF;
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
  recipients:=array_append(recipients,recipient.id);
  allocations:=allocations||jsonb_build_object('reviewId',review->>'reviewId','pointId',recipient.id,
    'customerId',recipient.customer_id,'supplyId',supply.id,'share',review->>'share');
 END LOOP;
 IF share_total=0 THEN RETURN held; END IF;

 -- Validate the complete day in one batch. Only the capped quantity and
 -- trace identifiers leave this helper. No recipient address or surplus usage.
 WITH vals AS MATERIALIZED (
  SELECT n.* FROM public.normalized_metering_values n WHERE n.company_id=p_company AND n.metering_point_id=ANY(recipients)
   AND n.direction='consumption' AND n.revision_status='current' AND n.period_start<day_end AND n.period_end>day_start
 ), evidence AS MATERIALIZED (
  SELECT e->'b' b FROM jsonb_array_elements(gridex_billing_source.bases_v1(p_company,ARRAY(SELECT id FROM vals ORDER BY id),true,true)) e
 ), outputs AS (
  SELECT t->>'id' input_id, a->>'pointId' point,
   CASE WHEN count(n.id)=1 AND bool_and(n.customer_id=(a->>'customerId')::uuid AND n.supply_period_id=(a->>'supplyId')::uuid
     AND n.period_start=(t->>'start')::timestamptz AND n.period_end=(t->>'end')::timestamptz
     AND n.period_end-n.period_start=interval '15 minutes' AND n.quantity_kwh>=0 AND n.unit='kWh'
     AND n.billing_status='billable' AND n.billing_gate_status='eligible' AND n.quality_status IS NULL
     AND b @> '{"version":1,"qualified":true,"qualityEstablished":true,"quality":null}'
     AND b->>'sourceMessageId'=n.source_message_id::text AND b->>'quantityKwh'=gridex_utilts_binding.canonical_decimal_v2(n.quantity_kwh::text))
   THEN (jsonb_agg((a-'customerId'-'supplyId')||jsonb_build_object('valueId',n.id,'sourceMessageId',n.source_message_id,
       'kwh',trim_scale(least(n.quantity_kwh,(t->>'kwh')::numeric*(a->>'share')::numeric))::text))->0) END item
  FROM jsonb_array_elements(p_values) t CROSS JOIN jsonb_array_elements(allocations) a
  LEFT JOIN vals n ON n.metering_point_id=(a->>'pointId')::uuid AND n.period_start<(t->>'end')::timestamptz AND n.period_end>(t->>'start')::timestamptz
  LEFT JOIN evidence ON b->>'normalizedValueId'=n.id::text
  GROUP BY t->>'id',a->>'pointId'
 ), intervals AS (
  SELECT input_id,CASE WHEN bool_and(item IS NOT NULL) THEN jsonb_build_object('caseId',notice.id,'activationId',activation,
    'brpGroundId',brp->>'registryGroundId','share',trim_scale(share_total)::text,'hold',NULL,
    'outputs',jsonb_agg(item ORDER BY point)) ELSE held END allocation
  FROM outputs GROUP BY input_id
 )
 SELECT jsonb_object_agg(input_id,allocation) INTO result FROM intervals;
 RETURN coalesce(result,held);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN held;
END $$;

CREATE FUNCTION gridex_production_settings.attach_sharing_v1(p_basis jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE
 company uuid:=(p_basis->>'companyId')::uuid; point uuid:=(p_basis->>'meteringPointId')::uuid;
 readings jsonb;
BEGIN
 IF p_basis->>'periodMonth'<'2027-01' OR p_basis->'intervals'='[]' THEN RETURN p_basis; END IF;
 WITH meters AS MATERIALIZED (
  SELECT n,pos,((n->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date AS day
  FROM jsonb_array_elements(p_basis->'intervals') WITH ORDINALITY t(n,pos)
 ), days AS MATERIALIZED (
  SELECT day,gridex_production_settings.sharing_day_v1(company,point,day,jsonb_agg(n ORDER BY pos)) shares
  FROM meters GROUP BY day ORDER BY day
 ), prior AS MATERIALIZED (
  -- A later case edit must not silently restore the gross quantity.
  SELECT DISTINCT ((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date AS day
  FROM gridex_production_settings.compensation_statements s
  CROSS JOIN LATERAL jsonb_array_elements(s.basis->'intervals') i
  WHERE s.company_id=company AND s.customer_id=(p_basis->>'customerId')::uuid AND s.metering_point_id=point
   AND s.supply_period_id=(p_basis->>'supplyPeriodId')::uuid AND s.period_month=p_basis->>'periodMonth'
   AND i#>>'{sharing,caseId}' IS NOT NULL
 )
 SELECT jsonb_agg(CASE WHEN d.shares IS NULL AND NOT EXISTS (SELECT FROM prior h WHERE h.day=d.day) THEN m.n
   ELSE m.n||jsonb_build_object('sharing',coalesce(d.shares->(m.n->>'id'),'{"hold":"sharing_review"}'::jsonb)) END ORDER BY m.pos)
 INTO readings FROM meters m JOIN days d USING(day);
 RETURN jsonb_set(p_basis,'{intervals}',readings);
END $$;

-- Reconcile each line with the measured, allocated and actually used quantities.
-- No amount or quantity is rounded here.
CREATE FUNCTION gridex_production_settings.sharing_lines_valid_v1(p_basis jsonb,p_lines jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path TO pg_catalog SET timezone TO 'UTC' AS $$
DECLARE valid boolean;
BEGIN
 -- A longer reading may span the start of sharing. As in calculateStatement,
 -- no purchase can be posted without actual, aligned quarters.
 IF EXISTS (SELECT FROM jsonb_array_elements(p_basis->'intervals') i
  WHERE (i->>'end')::timestamptz-(i->>'start')::timestamptz IS DISTINCT FROM interval '15 minutes'
    OR mod(extract(epoch FROM (i->>'start')::timestamptz),900) IS DISTINCT FROM 0)
 THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT FROM jsonb_array_elements(p_basis->'intervals') i WHERE i?'sharing') THEN
  RETURN (SELECT sum((l->>'kwh')::numeric) FROM jsonb_array_elements(p_lines) l)
   IS NOT DISTINCT FROM (SELECT sum((i->>'kwh')::numeric) FROM jsonb_array_elements(p_basis->'intervals') i)
   AND NOT EXISTS (SELECT FROM jsonb_array_elements(p_lines) l WHERE l ?| ARRAY['sharedKwh','totalKwh','unusedSharedKwh']);
 END IF;
 IF EXISTS (SELECT FROM jsonb_array_elements(p_basis->'intervals') i WHERE i?'sharing' AND i#>'{sharing,hold}' IS DISTINCT FROM 'null'::jsonb)
 THEN RETURN false; END IF;
 WITH quantities AS (
  SELECT ((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date AS day,
    (i->>'kwh')::numeric measured,i?'sharing' has_sharing,
    (i->>'kwh')::numeric*coalesce((i#>>'{sharing,share}')::numeric,0) allocated,
    coalesce((SELECT sum((o->>'kwh')::numeric) FROM jsonb_array_elements(i#>'{sharing,outputs}') o),0) used
  FROM jsonb_array_elements(p_basis->'intervals') i
 ), days AS (
  SELECT day,sum(measured) measured,sum(allocated) allocated,sum(used) used,bool_or(has_sharing) has_sharing
  FROM quantities GROUP BY day
 ), matched AS (
  SELECT d.*,model.t->>'id' model_id,
   CASE WHEN p_basis->>'contractId' IS NULL THEN model.t#>'{model,sharedUnusedCompensated}'
    ELSE p_basis#>'{contractProduction,price_model,sharedUnusedCompensated}' END pay_unused,
   d.has_sharing AND p_basis->>'contractId' IS NOT NULL AND p_basis#>>'{contractProduction,price_model}' IS NULL
    AND model.t#>'{model,sharedUnusedCompensated}'='true'::jsonb unsupported
  FROM days d LEFT JOIN LATERAL (
    SELECT t FROM jsonb_array_elements(p_basis->'models') t WHERE (t->>'validFrom')::date<=d.day
    ORDER BY (t->>'sequence')::bigint DESC LIMIT 1
  ) model ON true
 ), reconciled AS (
  SELECT pos,l,sum(measured) total,sum(CASE WHEN pay_unused='true'::jsonb THEN used ELSE allocated END) shared,
    sum(allocated-used) unused,bool_or(has_sharing) included,
    bool_and((NOT coalesce(unsupported,false)) AND model_id IS NOT DISTINCT FROM l->>'modelId') models_match
  FROM jsonb_array_elements(p_lines) WITH ORDINALITY lines(l,pos)
  LEFT JOIN matched d ON d.day BETWEEN (l->>'firstDay')::date AND (l->>'lastDay')::date GROUP BY pos,l
 )
 SELECT bool_and(models_match AND total IS NOT NULL AND total-shared IS NOT DISTINCT FROM (l->>'kwh')::numeric AND
   CASE WHEN included THEN total IS NOT DISTINCT FROM (l->>'totalKwh')::numeric
    AND shared IS NOT DISTINCT FROM (l->>'sharedKwh')::numeric AND unused IS NOT DISTINCT FROM (l->>'unusedSharedKwh')::numeric
   ELSE NOT l ?| ARRAY['sharedKwh','totalKwh','unusedSharedKwh'] END)
   AND NOT EXISTS (SELECT FROM days d WHERE (SELECT count(*) FROM reconciled r
    WHERE d.day BETWEEN (r.l->>'firstDay')::date AND (r.l->>'lastDay')::date)<>1)
 INTO valid FROM reconciled;
 RETURN coalesce(valid,false);
END $$;
REVOKE ALL ON FUNCTION gridex_production_settings.sharing_day_v1(uuid,uuid,date,jsonb),
 gridex_production_settings.attach_sharing_v1(jsonb),gridex_production_settings.sharing_lines_valid_v1(jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing version, mandate, pricing and actor checks. Each
-- replacement must match once, otherwise installation stops.
DO $migration$
DECLARE
 inputs text:=pg_get_functiondef('gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)'::regprocedure);
 save_fn text:=pg_get_functiondef('public.ediel_save_production_compensation_v1(uuid,text,uuid,uuid,jsonb,jsonb,uuid,uuid)'::regprocedure);
 opening constant text:=$a$ SELECT jsonb_build_object(
  'companyId',p.company_id,$a$;
 closing constant text:=$a$'spotPrices',coalesce(spot.prices,'[]'))$a$;
 gross_check constant text:=$a$OR (SELECT sum((l->>'kwh')::numeric) FROM jsonb_array_elements(p_result->'lines') l)
     IS DISTINCT FROM (SELECT sum((n->>'kwh')::numeric) FROM jsonb_array_elements(actual->'intervals') n)$a$;
BEGIN
 IF array_length(string_to_array(inputs,opening),1) IS DISTINCT FROM 2
  OR array_length(string_to_array(inputs,closing),1) IS DISTINCT FROM 2
  OR array_length(string_to_array(save_fn,gross_check),1) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'production_sharing_source_changed';
 END IF;
 inputs:=replace(inputs,opening,replace(opening,'jsonb_build_object(','gridex_production_settings.attach_sharing_v1(jsonb_build_object('));
 EXECUTE replace(inputs,closing,closing||')');
 EXECUTE replace(save_fn,gross_check,$b$OR gridex_production_settings.sharing_lines_valid_v1(actual,p_result->'lines') IS NOT TRUE$b$);
END $migration$;

CREATE OR REPLACE FUNCTION gridex_production_settings.self_billing_delta_v1(p_before jsonb,p_after jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
 WITH entries AS (
  SELECT x.kind,v.pos,v.item||jsonb_build_object('amountSekExVat',-(v.item->>'amountSekExVat')::numeric,
    'vatSek',-(v.item->>'vatSek')::numeric)||
    CASE WHEN x.kind='lines' THEN jsonb_build_object('kwh',trim_scale(-(v.item->>'kwh')::numeric)::text) ELSE '{}'::jsonb END||
    CASE WHEN x.kind='lines' AND v.item?'sharedKwh' THEN jsonb_build_object(
     'totalKwh',trim_scale(-(v.item->>'totalKwh')::numeric)::text,
     'sharedKwh',trim_scale(-(v.item->>'sharedKwh')::numeric)::text,
     'unusedSharedKwh',trim_scale(-(v.item->>'unusedSharedKwh')::numeric)::text) ELSE '{}'::jsonb END item
   FROM (VALUES ('lines'),('fees'),('groups')) x(kind)
   CROSS JOIN LATERAL jsonb_array_elements(p_before->x.kind) WITH ORDINALITY v(item,pos)
 ), parts AS (
  SELECT x.kind,coalesce((SELECT jsonb_agg(e.item ORDER BY e.pos) FROM entries e WHERE e.kind=x.kind),'[]')||
   coalesce(p_after->x.kind,'[]') items FROM (VALUES ('lines'),('fees'),('groups')) x(kind)
 ), sums AS (
  SELECT kind,items,(SELECT sum((l->>'kwh')::numeric) FROM jsonb_array_elements(items) l) kwh,
   (SELECT coalesce(sum((l->>'amountSekExVat')::numeric*100),0)::bigint FROM jsonb_array_elements(items) l) net,
   (SELECT coalesce(sum((l->>'vatSek')::numeric*100),0)::bigint FROM jsonb_array_elements(items) l) vat
  FROM parts
 )
 SELECT jsonb_build_object('lines',energy.items,'fees',fee.items,'groups',g.items,
   'kwh',trim_scale(energy.kwh)::text,'amountOre',energy.net::text,'vatOre',energy.vat::text,
   'totalOre',(energy.net+energy.vat)::text,'feeOre',fee.net::text,'feeVatOre',fee.vat::text)
 || CASE WHEN EXISTS (SELECT FROM jsonb_array_elements(energy.items) e WHERE e?'sharedKwh')
    THEN (SELECT jsonb_build_object(
      'totalKwh',trim_scale(sum(coalesce(e->>'totalKwh',e->>'kwh')::numeric))::text,
      'sharedKwh',trim_scale(sum((e->>'sharedKwh')::numeric))::text,
      'unusedSharedKwh',trim_scale(sum((e->>'unusedSharedKwh')::numeric))::text)
     FROM jsonb_array_elements(energy.items) e) ELSE '{}'::jsonb END
 FROM sums energy,sums fee,sums g WHERE energy.kind='lines' AND fee.kind='fees' AND g.kind='groups'
$$;

COMMIT;
