-- R44.5.6 D-MATVARDE-PERIOD, NY.54. Never rewrite a received contract.
-- Capture the point at acceptance, distinct from the owner of each measured interval.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_utilts_binding.e66_period_owners (
  series_id uuid NOT NULL REFERENCES gridex_utilts_binding.contracts(series_id) ON DELETE CASCADE,
  company_id uuid NOT NULL, point_id uuid NOT NULL, live_owner jsonb NOT NULL,
  period_start timestamptz NOT NULL, period_end timestamptz NOT NULL, assignment jsonb NOT NULL,
  PRIMARY KEY(series_id,period_start,period_end)
);
ALTER TABLE gridex_utilts_binding.e66_period_owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_utilts_binding.e66_period_owners FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_utilts_binding.record_period_review_v1(co uuid,source uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('period-review:'||co::text||':'||source::text,0));
 INSERT INTO public.ediel_unresolved_items
   (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
 SELECT m.company_id,m.id,'billing_period_missing','warning',m.environment,
   'Kontrollera kund och leveransperiod innan mätvärdena läses in igen.',
   jsonb_build_object('reason','metering_ownership_changed'),'open'
 FROM public.ediel_messages m
 WHERE m.company_id=co AND m.id=source AND m.message_family='UTILTS' AND m.message_code='E66' AND m.direction='inbound'
 AND NOT EXISTS (SELECT FROM public.ediel_unresolved_items i WHERE i.company_id=co AND i.source_message_id=source
   AND i.issue_type='billing_period_missing' AND i.extracted_identifiers->>'reason'='metering_ownership_changed'
   AND i.status IN ('open','manual_review'));
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.record_period_review_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_utilts_binding.e66_assignment_v1(co uuid,point uuid,a timestamptz,b timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce((
    SELECT jsonb_build_object('periodId',s.id,'customerId',s.customer_id,'contractId',c.id,
      'siteId',CASE WHEN s.contract_id IS NULL THEN coalesce(m.site_id,m.customer_site_id) ELSE coalesce(c.site_id,c.customer_site_id) END,
      'customerSiteId',CASE WHEN s.contract_id IS NULL THEN coalesce(m.customer_site_id,m.site_id) ELSE coalesce(c.customer_site_id,c.site_id) END)
    FROM public.customer_supply_periods s
    JOIN public.metering_points m ON (m.company_id,m.id)=(s.company_id,s.metering_point_id)
    LEFT JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.metering_point_id,c.id)=
      (s.company_id,s.customer_id,s.metering_point_id,s.contract_id)
    WHERE (s.company_id,s.metering_point_id)=(co,point)
      AND (c.id IS NOT NULL OR (s.contract_id IS NULL AND s.customer_id=m.customer_id))
      AND s.id=(public.gridex_metering_supply_period_match_v1(co,point,a,b)->>'supplyPeriodId')::uuid
  ),'{}'::jsonb)
$$;

CREATE FUNCTION gridex_utilts_binding.record_e66_owners_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  mp public.metering_points;
  periods uuid[];
  request_id uuid;
BEGIN
  SELECT * INTO mp FROM public.metering_points
    WHERE company_id=NEW.company_id AND id=(NEW.contract#>>'{metering,meteringPointId}')::uuid FOR SHARE;
  -- Leave observation-only companies without a transfer on the existing path.
  IF FOUND AND (public.gridex_metering_period_attribution_mode_v1(NEW.company_id)<>'aktiv'
    AND NOT EXISTS (SELECT FROM public.customer_supply_periods s WHERE s.company_id=mp.company_id
      AND s.metering_point_id=mp.id AND s.customer_id IS DISTINCT FROM mp.customer_id)) THEN RETURN NEW; END IF;
  INSERT INTO gridex_utilts_binding.e66_period_owners
    SELECT NEW.series_id,NEW.company_id,(NEW.contract#>>'{metering,meteringPointId}')::uuid,jsonb_build_array(mp.customer_id,mp.site_id,mp.customer_site_id,mp.grid_owner_id),
      a,b,gridex_utilts_binding.e66_assignment_v1(mp.company_id,mp.id,a,b)
    FROM (SELECT DISTINCT (o->>'periodStart')::timestamptz a,(o->>'periodEnd')::timestamptz b
      FROM jsonb_array_elements(NEW.contract->'observations') o WHERE o->>'direction'='consumption') spans;
  -- A billing request belongs to one customer. Preserve both periods on the
  -- review and keep the individual observations available for monthly billing.
  IF NEW.contract#>>'{billing,requestScope}'='billing_underlay' THEN
    request_id:=(NEW.contract#>>'{billing,sourceRequestId}')::uuid;
    SELECT array_agg(p.id ORDER BY p.first_at,p.id) INTO periods FROM (
      SELECT (x.assignment->>'periodId')::uuid id,x.assignment->>'customerId' customer,min(x.period_start) first_at
      FROM gridex_utilts_binding.e66_period_owners x
      JOIN gridex_utilts_binding.contracts k ON (k.series_id,k.company_id)=(x.series_id,x.company_id)
      WHERE (k.company_id,k.source_message_id,x.point_id)=(NEW.company_id,NEW.source_message_id,mp.id)
        AND k.contract#>>'{billing,sourceRequestId}'=request_id::text AND x.assignment->>'periodId' IS NOT NULL
      GROUP BY 1,2
    ) p HAVING count(DISTINCT p.customer)>1;
    IF periods IS NOT NULL THEN
      INSERT INTO public.ediel_unresolved_items
        (company_id,source_message_id,issue_type,severity,environment,reason,extracted_identifiers,status)
      SELECT q.company_id,NEW.source_message_id,'billing_period_missing','warning',NEW.environment,
        'Begäran omfattar flera kunder. Kontrollera varje leveransperiod i månadskörningen.',
        jsonb_build_object('reason','e73_multiple_customers','requestId',q.id,'supplyPeriodIds',periods),'open'
      FROM public.grid_owner_data_requests q
      WHERE (q.company_id,q.metering_point_id,q.id,q.request_scope)=(NEW.company_id,mp.id,request_id,'billing_underlay')
      AND NOT EXISTS (SELECT FROM public.ediel_unresolved_items i WHERE i.company_id=q.company_id
        AND i.source_message_id=NEW.source_message_id AND i.extracted_identifiers->>'requestId'=q.id::text
        AND i.extracted_identifiers->>'reason'='e73_multiple_customers');
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER e66_period_owners_v1 AFTER INSERT ON gridex_utilts_binding.contracts
FOR EACH ROW WHEN (NEW.contract->>'messageCode'='E66' AND NEW.contract#>>'{metering,capability}'='write')
EXECUTE FUNCTION gridex_utilts_binding.record_e66_owners_v1();

CREATE FUNCTION gridex_utilts_binding.e66_observation_owner_v1(co uuid,series uuid,original jsonb,o jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  owner gridex_utilts_binding.e66_period_owners;
  mp public.metering_points;
  chosen jsonb;
  request_owner jsonb;
  candidate jsonb;
BEGIN
  SELECT * INTO owner FROM gridex_utilts_binding.e66_period_owners x
    WHERE x.series_id=series AND x.company_id=co AND x.point_id=(original->>'meteringPointId')::uuid
      AND (x.period_start,x.period_end)=((o->>'periodStart')::timestamptz,(o->>'periodEnd')::timestamptz) FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM gridex_utilts_binding.lock_attribution_v1(co,original,false);
    RETURN original;
  END IF;
  SELECT * INTO mp FROM public.metering_points WHERE company_id=co AND id=owner.point_id FOR SHARE;
  IF NOT FOUND OR owner.live_owner IS DISTINCT FROM jsonb_build_array(mp.customer_id,mp.site_id,mp.customer_site_id,mp.grid_owner_id)
    OR mp.grid_owner_id::text IS DISTINCT FROM original->>'gridOwnerId'
  THEN RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01'; END IF;
  -- Freeze the first unambiguous attribution. Replaying a held file must
  -- never replace a previously verified period, even for the same customer.
  PERFORM FROM public.customer_supply_periods s
    WHERE (s.company_id,s.metering_point_id)=(co,mp.id)
      AND (owner.assignment->>'periodId' IS NULL OR s.id=(owner.assignment->>'periodId')::uuid)
    ORDER BY s.id FOR SHARE;
  PERFORM FROM public.customer_contracts c JOIN public.customer_supply_periods s
    ON (c.company_id,c.id)=(s.company_id,s.contract_id)
    WHERE (s.company_id,s.metering_point_id)=(co,mp.id)
      AND (owner.assignment->>'periodId' IS NULL OR s.id=(owner.assignment->>'periodId')::uuid)
    ORDER BY c.id FOR SHARE OF c;
  candidate:=gridex_utilts_binding.e66_assignment_v1(co,mp.id,owner.period_start,owner.period_end);
  IF owner.assignment->>'periodId' IS NULL THEN
    IF candidate->>'periodId' IS NULL THEN
      -- E13 owns unresolved intervals. In active mode the insert triggers
      -- remove the customer and block billing until the period is released.
      IF public.gridex_metering_supply_period_match_v1(co,mp.id,owner.period_start,owner.period_end)->>'status'
         IN ('none','ambiguous') THEN
        PERFORM gridex_utilts_binding.lock_attribution_v1(co,original,false);
        PERFORM gridex_utilts_binding.record_period_review_v1(co,k.source_message_id)
          FROM gridex_utilts_binding.contracts k WHERE k.company_id=co AND k.series_id=series;
        RETURN original;
      END IF;
      RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01';
    END IF;
    UPDATE gridex_utilts_binding.e66_period_owners x SET assignment=candidate
      WHERE (x.company_id,x.series_id,x.point_id,x.period_start,x.period_end)=(co,series,mp.id,owner.period_start,owner.period_end)
        AND x.assignment->>'periodId' IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01'; END IF;
    owner.assignment:=candidate;
  ELSIF owner.assignment IS DISTINCT FROM candidate THEN
    RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01';
  END IF;
  chosen:=original||owner.assignment;
  IF chosen->>'customerId' IS DISTINCT FROM original->>'customerId' THEN
    -- A file spanning a handover has a single source. Never attach the other
    -- customer's request to this value. The original request is checked separately.
    IF original->>'customerId' IS DISTINCT FROM mp.customer_id::text THEN
      SELECT x.assignment INTO request_owner FROM gridex_utilts_binding.e66_period_owners x
      WHERE (x.company_id,x.series_id,x.point_id)=(co,series,mp.id)
        AND x.assignment->>'customerId'=original->>'customerId'
        AND x.assignment->>'siteId' IS NOT DISTINCT FROM original->>'siteId'
        AND x.assignment->>'customerSiteId' IS NOT DISTINCT FROM original->>'customerSiteId'
        AND x.assignment=gridex_utilts_binding.e66_assignment_v1(co,mp.id,x.period_start,x.period_end)
      ORDER BY x.period_start LIMIT 1;
      IF NOT FOUND THEN RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01'; END IF;
    END IF;
    PERFORM gridex_utilts_binding.lock_attribution_v1(co,original||coalesce(request_owner,'{}'),false);
    chosen:=chosen||jsonb_build_object('sourceRequestId',null);
  ELSIF chosen->>'siteId' IS DISTINCT FROM original->>'siteId'
     OR chosen->>'customerSiteId' IS DISTINCT FROM original->>'customerSiteId' THEN
    RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01';
  END IF;
  PERFORM gridex_utilts_binding.lock_attribution_v1(co,chosen,false);
  RETURN chosen;
EXCEPTION WHEN SQLSTATE 'P0U01' THEN
  IF SQLERRM IN ('utilts_consumption_site_ownership_changed','utilts_consumption_point_ownership_changed',
     'utilts_consumption_customer_changed','utilts_consumption_request_changed') THEN
    RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01';
  END IF;
  RAISE;
END $$;
REVOKE ALL ON FUNCTION gridex_utilts_binding.e66_assignment_v1(uuid,uuid,timestamptz,timestamptz),
 gridex_utilts_binding.record_e66_owners_v1(),gridex_utilts_binding.e66_observation_owner_v1(uuid,uuid,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

DO $apply$
DECLARE spec record; src text; updated text; attributes jsonb;
  writer_target regprocedure;
  guard text:='PERFORM gridex_utilts_binding.lock_attribution_v1(p_company_id,v_context,true);';
  writer regprocedure:='gridex_e66_intake.consume_owned_e66_meter_scoped_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[])'::regprocedure;
BEGIN
  -- Check even replay and previously prepared contracts that still request a
  -- direct write. The caller cannot use this path to aggregate another owner.
  FOREACH writer_target IN ARRAY ARRAY[
    'gridex_e66_intake.consume_owned_utilts_billing_v1(uuid,uuid,uuid,jsonb)'::regprocedure,
    'gridex_e66_intake.consume_owned_utilts_billing_v2(uuid,uuid,uuid,jsonb,uuid)'::regprocedure
  ] LOOP
    SELECT p.prosrc INTO STRICT src FROM pg_proc p WHERE oid=writer_target;
    IF cardinality(string_to_array(src,guard))<>2 THEN RAISE EXCEPTION 'e66_billing_predecessor_changed'; END IF;
    updated:=replace(src,guard,$check$
 IF EXISTS (
   SELECT FROM gridex_utilts_binding.e66_period_owners x JOIN gridex_utilts_binding.contracts k
     ON (k.series_id,k.company_id)=(x.series_id,x.company_id)
   WHERE k.company_id=p_company_id AND k.source_message_id=p_source_message_id
     AND x.point_id::text=v_context->>'meteringPointId'
     AND (x.assignment->>'customerId' IS DISTINCT FROM v_context->>'customerId'
       OR x.assignment IS DISTINCT FROM gridex_utilts_binding.e66_assignment_v1(x.company_id,x.point_id,x.period_start,x.period_end))
 ) THEN RAISE EXCEPTION 'metering_ownership_changed' USING ERRCODE='P0U01'; END IF;
 $check$||guard);
    EXECUTE replace(pg_get_functiondef(writer_target),src,updated);
  END LOOP;
  -- A quarantined observation has no customer. Compare all remaining
  -- fields before and after ingest. Only released rows can seal a receipt.
  SELECT p.prosrc INTO STRICT src FROM pg_proc p WHERE oid=writer;
  guard:='gridex_utilts_binding.check_metering_result_v1(v_result,v_payload,v_contract->>''environment'')';
  IF cardinality(string_to_array(src,guard))<>3 THEN RAISE EXCEPTION 'e66_result_predecessor_changed'; END IF;
  updated:=replace(src,guard,$result$gridex_utilts_binding.check_metering_result_v1(v_result,
    CASE WHEN v_result.status='quarantined' AND v_result.customer_id IS NULL AND v_result.supply_period_id IS NULL
      AND v_result.billing_gate_status='blocked' AND v_result.billing_status='blocked'
      AND v_result.billing_gate_reasons @> '["supply_period_quarantine"]'::jsonb
      AND v_contract->>'messageCode'='E66' AND v_observation->>'direction'='consumption'
      AND public.gridex_metering_period_attribution_mode_v1(p_company_id)='aktiv'
      AND public.gridex_metering_supply_period_match_v1(p_company_id,v_result.metering_point_id,v_result.period_start,v_result.period_end)->>'status' IN ('none','ambiguous')
      THEN v_payload||jsonb_build_object('customer_id',NULL) ELSE v_payload END,v_contract->>'environment')$result$);
  EXECUTE replace(pg_get_functiondef(writer),src,updated);
  FOR spec IN SELECT * FROM (VALUES
    (writer,$a$PERFORM gridex_utilts_binding.record_metering_application_v1(
     v_result,v_contract,p_observation_ordinal,p_source_message_id);$a$,
     $b$IF v_result.status IS DISTINCT FROM 'quarantined' THEN
   PERFORM gridex_utilts_binding.record_metering_application_v1(
     v_result,v_contract,p_observation_ordinal,p_source_message_id);
 END IF;$b$),
    (writer,'PERFORM gridex_utilts_binding.lock_attribution_v1(p_company_id,v_attribution,false);',
       'v_attribution:=gridex_utilts_binding.e66_observation_owner_v1(p_company_id,sc046_own.id,v_attribution,v_observation);'),
    (writer,$a$PERFORM gridex_utilts_binding.lock_attribution_v1(p_company_id,sc046_old_contract->'metering',false);$a$,
       $b$sc046_old_contract:=jsonb_set(sc046_old_contract,'{metering}',gridex_utilts_binding.e66_observation_owner_v1(
          p_company_id,sc046_old.id,sc046_old_contract->'metering',sc046_old_observation));$b$),
    ('gridex_utilts_binding.lock_attribution_v1(uuid,jsonb,boolean)'::regprocedure,
     $a$IF NOT FOUND OR v_point.customer_id IS DISTINCT FROM v_customer
   OR coalesce(v_point.site_id,v_point.customer_site_id)::text IS DISTINCT FROM p_attribution->>'siteId'
   OR coalesce(v_point.customer_site_id,v_point.site_id)::text IS DISTINCT FROM p_attribution->>'customerSiteId'$a$,
     $b$IF NOT FOUND OR ((v_point.customer_id IS DISTINCT FROM v_customer
   OR coalesce(v_point.site_id,v_point.customer_site_id)::text IS DISTINCT FROM p_attribution->>'siteId'
   OR coalesce(v_point.customer_site_id,v_point.site_id)::text IS DISTINCT FROM p_attribution->>'customerSiteId')
   AND NOT (NOT p_billing AND EXISTS (SELECT FROM public.customer_supply_periods sp
    WHERE (sp.company_id,sp.id,sp.customer_id,sp.metering_point_id,sp.contract_id)=
      (p_company,(p_attribution->>'periodId')::uuid,v_customer,v_point.id,(p_attribution->>'contractId')::uuid))))$b$),
    ('public.gridex_ingest_metering_value_atomic(jsonb)'::regprocedure,
     $a$and id=v_metering_point_id and customer_id=v_customer_id) then$a$,
     $b$and id=v_metering_point_id and customer_id=v_customer_id)
     and not exists (
       select from gridex_utilts_binding.e66_period_owners x
       join gridex_utilts_binding.contracts k on k.series_id=x.series_id and k.company_id=x.company_id
       where (k.company_id,k.source_message_id,k.transaction_id,x.point_id)=(v_company_id,v_source_message_id,v_source_tx,v_metering_point_id)
         and (x.period_start,x.period_end)=((p_payload->>'period_start')::timestamptz,(p_payload->>'period_end')::timestamptz)
         and k.contract=v_raw->'consumptionContract' and k.contract->>'messageCode'='E66'
         and v_direction='consumption' and p_payload->>'source_system'=k.contract->>'sourceType'
         and exists (select from public.metering_points live where (live.company_id,live.id)=(x.company_id,x.point_id)
           and x.live_owner=jsonb_build_array(live.customer_id,live.site_id,live.customer_site_id,live.grid_owner_id))
         and exists (select from jsonb_array_elements(k.contract->'observations') o
           where o->'sourceOrdinal'=v_raw->'sourceOrdinal' and o->>'direction'=v_direction and o->>'unit'=v_unit
             and (o->>'periodStart')::timestamptz=x.period_start and (o->>'periodEnd')::timestamptz=x.period_end
             and (o->>'quantity')::numeric=(p_payload->>'value_kwh')::numeric
             and o->>'quality' is not distinct from p_payload->>'quality_code')
         and x.assignment->>'customerId'=v_customer_id::text
         and x.assignment->>'siteId' is not distinct from v_site_id::text
         and x.assignment->>'customerSiteId' is not distinct from v_customer_site_id::text
         and x.assignment=gridex_utilts_binding.e66_assignment_v1(x.company_id,x.point_id,x.period_start,x.period_end)
       ) then$b$),
    ('gridex_billing_source.bases_v1(uuid,uuid[],boolean,boolean)'::regprocedure,
     $a$OR c#>>'{metering,customerId}' IS DISTINCT FROM n.customer_id::text THEN EXIT before_precision;$a$,
     $b$OR (c#>>'{metering,customerId}' IS DISTINCT FROM n.customer_id::text AND NOT EXISTS (
       SELECT FROM gridex_utilts_binding.e66_period_owners x JOIN gridex_utilts_binding.contracts k
         ON k.series_id=x.series_id AND k.company_id=x.company_id
       WHERE (x.company_id,x.point_id,x.period_start,x.period_end,k.source_message_id,k.transaction_id)=
         (p_company,n.metering_point_id,n.period_start,n.period_end,n.source_message_id,n.source_transaction_reference)
         AND k.contract=c AND x.assignment->>'periodId'=n.supply_period_id::text AND x.assignment->>'customerId'=n.customer_id::text
         AND x.assignment=gridex_utilts_binding.e66_assignment_v1(x.company_id,x.point_id,x.period_start,x.period_end)
     )) THEN EXIT before_precision;$b$)
  ) AS changes(target,needle,replacement)
  LOOP
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE oid=spec.target;
    IF cardinality(string_to_array(src,spec.needle))<>2 THEN RAISE EXCEPTION 'e66_scope_predecessor_changed %',spec.target; END IF;
    updated:=replace(src,spec.needle,spec.replacement);
    EXECUTE replace(pg_get_functiondef(spec.target),src,updated);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=spec.target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
    THEN RAISE EXCEPTION 'e66_scope_attributes_changed %',spec.target; END IF;
  END LOOP;
END $apply$;
COMMIT;
