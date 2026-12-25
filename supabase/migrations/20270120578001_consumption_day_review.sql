-- r4456: 15.4, NY.29. Billing only. No change to acceptance or acknowledgement.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

CREATE TABLE gridex_billing_source.consumption_reviews (
 company_id uuid NOT NULL, period_id uuid NOT NULL, point_id uuid NOT NULL, customer_id uuid NOT NULL,
 day date NOT NULL, version text NOT NULL, reason text NOT NULL, task_id uuid NOT NULL UNIQUE,
 released_at timestamptz, released_by uuid, explanation text,
 PRIMARY KEY(company_id,period_id,point_id,day,version,reason),
 CHECK (reason IN ('negative_day','annual_limit','history_limit')),
 CHECK ((released_by IS NULL AND released_at IS NULL AND explanation IS NULL) OR
   (released_by IS NOT NULL AND released_at IS NOT NULL AND length(btrim(explanation)) BETWEEN 1 AND 1000))
);
ALTER TABLE gridex_billing_source.consumption_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_billing_source.consumption_reviews FROM PUBLIC,anon,authenticated,service_role;

-- A day version covers the actual current rows, including a replacement
-- with the same quantity and a new identity. No date depends on session TZ.
CREATE FUNCTION gridex_billing_source.consumption_days_v1(
 p_company uuid,p_period uuid,p_first date,p_last date,p_prior_to date DEFAULT NULL)
RETURNS TABLE(day date,version text,day_kwh numeric,hour_kwh numeric,largest_interval numeric,complete boolean)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $days$
 WITH readings AS (
  SELECT n.*, (n.period_start AT TIME ZONE INTERVAL '+01:00')::date AS d,
    date_trunc('hour',n.period_start AT TIME ZONE 'UTC') AS h
  FROM public.normalized_metering_values n
  JOIN public.customer_supply_periods s ON (s.company_id,s.id,s.customer_id,s.metering_point_id)=
    (n.company_id,n.supply_period_id,n.customer_id,n.metering_point_id)
  JOIN public.customer_supply_periods target ON target.company_id=s.company_id AND target.id=p_period
    AND target.customer_id=s.customer_id AND target.metering_point_id=s.metering_point_id
  WHERE n.company_id=p_company AND n.direction='consumption'
    AND (n.supply_period_id=p_period OR (p_prior_to IS NOT NULL AND
      n.period_end<=p_prior_to::timestamp AT TIME ZONE INTERVAL '+01:00'))
    AND n.revision_status='current' AND n.billing_status='billable' AND n.billing_gate_status='eligible'
    AND n.period_start>=p_first::timestamp AT TIME ZONE INTERVAL '+01:00'
    AND n.period_end<=(p_last+1)::timestamp AT TIME ZONE INTERVAL '+01:00'
    AND n.period_end-n.period_start IN (interval '15 minutes',interval '1 hour') AND n.unit='kWh'
 ), hours AS (
  SELECT d,h,sum(quantity_kwh) AS kwh,max(quantity_kwh) AS peak,
    range_agg(tstzrange(period_start,period_end,'[)')) AS span, sum(period_end-period_start) AS duration,
    jsonb_agg(jsonb_build_array(id,revision_number,quantity_kwh,extract(epoch from period_start),
      extract(epoch from period_end),source_message_id) ORDER BY period_start,id) AS ids
  FROM readings GROUP BY d,h
 )
 SELECT d,encode(sha256(convert_to(jsonb_agg(ids ORDER BY h)::text,'UTF8')),'hex'),
   sum(kwh),max(kwh),max(peak),sum(duration)=interval '24 hours' AND
     range_agg(span)=tstzmultirange(tstzrange(d::timestamp AT TIME ZONE INTERVAL '+01:00',
       (d+1)::timestamp AT TIME ZONE INTERVAL '+01:00','[)'))
 FROM hours GROUP BY d ORDER BY d
$days$;
REVOKE ALL ON FUNCTION gridex_billing_source.consumption_days_v1(uuid,uuid,date,date,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.gridex_review_consumption_days_v1(p_company uuid,p_period uuid,p_from timestamptz,p_until timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $check$
DECLARE
 scope record; d record; issue text; why text; assigned uuid; max_hour numeric; max_day numeric;
 missing boolean:=false; held boolean:=false;
 first_day date:=(p_from AT TIME ZONE INTERVAL '+01:00')::date;
 last_day date:=((p_until-interval '1 microsecond') AT TIME ZONE INTERVAL '+01:00')::date;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_from IS NULL OR p_until IS NULL
   OR NOT isfinite(p_from) OR NOT isfinite(p_until) OR p_until<=p_from OR last_day-first_day>31
 THEN RAISE EXCEPTION 'consumption_review_scope_required'; END IF;
 SELECT s.customer_id,s.metering_point_id AS point,m.site_id,m.metering_point_id AS point_label,m.estimated_annual_consumption_kwh AS annual,
    c.energy_direction='consumption' AND m.measurement_type='consumption' AND m.metering_type='consumption'
    AND NOT EXISTS (SELECT FROM public.metering_points linked WHERE linked.company_id=s.company_id
      AND linked.consumption_metering_point_id=m.id AND linked.customer_id=s.customer_id
      AND coalesce(linked.product_direction,linked.measurement_type)='production')
    AND NOT EXISTS (SELECT FROM public.customer_contracts other WHERE other.company_id=s.company_id
      AND other.customer_id=s.customer_id AND other.metering_point_id=m.id AND other.energy_direction='production'
      AND other.status IN ('signed','active'))
    AND NOT EXISTS (SELECT FROM public.energy_sharing_case_points shared WHERE shared.company_id=s.company_id
      AND shared.metering_point_id IN (m.metering_point_id,m.ediel_metering_point_id)) AS ordinary
 INTO STRICT scope
 FROM public.customer_supply_periods s
 JOIN public.customer_contracts c ON (c.company_id,c.customer_id,c.metering_point_id,c.id)=
    (s.company_id,s.customer_id,s.metering_point_id,s.contract_id)
 JOIN public.metering_points m ON (m.company_id,m.customer_id,m.id)=(s.company_id,s.customer_id,s.metering_point_id)
 WHERE s.company_id=p_company AND s.id=p_period FOR UPDATE OF m;
 IF scope.ordinary IS NOT TRUE THEN RETURN '{}'::jsonb; END IF;
 FOR d IN
   WITH days AS MATERIALIZED (SELECT * FROM gridex_billing_source.consumption_days_v1(
     p_company,p_period,CASE WHEN scope.annual>0 THEN first_day ELSE first_day-30 END,last_day,first_day))
   SELECT today.*, (SELECT sum(old.day_kwh) FROM days old
       WHERE old.day BETWEEN today.day-30 AND today.day-1 AND old.complete HAVING count(*)=30) AS history
   FROM days today WHERE today.day>=first_day ORDER BY today.day
 LOOP
   max_hour:=greatest(max_hour,d.hour_kwh);
   max_day:=greatest(max_day,d.day_kwh);
   IF coalesce(scope.annual,0)<=0 AND d.history IS NULL THEN missing:=true; END IF;
   issue:=CASE WHEN d.day_kwh<0 THEN 'negative_day'
     WHEN scope.annual>0 AND d.largest_interval>scope.annual THEN 'annual_limit'
     WHEN coalesce(scope.annual,0)<=0 AND d.history IS NOT NULL AND d.hour_kwh>d.history THEN 'history_limit' END;
   -- Only a complete replacement series can finish a previous negative day.
   IF d.complete THEN
    UPDATE public.customer_operation_tasks t SET status='done',updated_at=now(),resolved_at=now(),
       metadata=t.metadata||jsonb_build_object('resolution','Värdeserien har prövats på nytt.')
    FROM gridex_billing_source.consumption_reviews r
    WHERE r.company_id=p_company AND r.period_id=p_period AND r.point_id=scope.point AND r.day=d.day
      AND (r.version<>d.version OR (r.reason<>'negative_day' AND r.reason IS DISTINCT FROM issue))
      AND r.task_id=t.id AND r.company_id=t.company_id AND r.customer_id=t.customer_id
      AND t.task_type='billing_consumption_review' AND t.status IN ('open','in_progress','blocked','action_required');
   ELSIF EXISTS (
     SELECT FROM gridex_billing_source.consumption_reviews r
     JOIN public.customer_operation_tasks t ON (t.company_id,t.customer_id,t.id)=(r.company_id,r.customer_id,r.task_id)
     WHERE r.company_id=p_company AND r.customer_id=scope.customer_id AND r.period_id=p_period
       AND r.point_id=scope.point AND r.day=d.day AND r.reason='negative_day'
       AND t.status IN ('open','in_progress','blocked','action_required')
   ) THEN
     held:=true;
     CONTINUE;
   END IF;
   IF issue IS NULL THEN CONTINUE; END IF;
   SELECT r.task_id INTO assigned FROM gridex_billing_source.consumption_reviews r
     WHERE r.company_id=p_company AND r.customer_id=scope.customer_id AND r.period_id=p_period
       AND r.point_id=scope.point AND r.day=d.day AND r.version=d.version AND r.reason=issue
       AND r.released_at IS NOT NULL;
   IF FOUND AND issue<>'negative_day' THEN CONTINUE; END IF;
   held:=true;
   why:=CASE issue WHEN 'negative_day' THEN 'Dygnets förbrukning är negativ. Kontrollera rättelsen mot originalet.'
      WHEN 'annual_limit' THEN 'Ett mätvärde överstiger punktens beräknade årsförbrukning.'
      ELSE 'En timme överstiger förbrukningen under de föregående 30 dygnen.' END;
   INSERT INTO gridex_billing_source.consumption_reviews(company_id,customer_id,point_id,period_id,day,version,reason,task_id)
    VALUES(p_company,scope.customer_id,scope.point,p_period,d.day,d.version,issue,gen_random_uuid())
    ON CONFLICT DO NOTHING RETURNING task_id INTO assigned;
   IF FOUND THEN
     INSERT INTO public.customer_operation_tasks(id,company_id,customer_id,site_id,metering_point_id,task_type,priority,title,description,metadata)
     VALUES(assigned,p_company,scope.customer_id,scope.site_id,scope.point,'billing_consumption_review','high',
       'Kontrollera förbrukningen för '||d.day::text,why||' Öppna Fakturering och välj Fakturaunderlag.',
       jsonb_build_object('point',scope.point_label,'day',d.day,'version',d.version,'reason',issue,'periodId',p_period,'hourKwh',d.hour_kwh::text,
         'dayKwh',d.day_kwh::text,'thresholdKwh',CASE WHEN scope.annual>0 THEN scope.annual ELSE d.history END));
   ELSE
     -- Closing a generic task neither releases the day nor loses the route to a decision.
     UPDATE public.customer_operation_tasks t SET status='open',updated_at=now(),resolved_at=NULL
     FROM gridex_billing_source.consumption_reviews r
     WHERE r.company_id=p_company AND r.customer_id=scope.customer_id AND r.period_id=p_period
       AND r.point_id=scope.point AND r.day=d.day AND r.version=d.version AND r.reason=issue
       AND r.released_at IS NULL AND (t.company_id,t.customer_id,t.id)=(r.company_id,r.customer_id,r.task_id)
       AND t.task_type='billing_consumption_review' AND t.status NOT IN ('open','in_progress','blocked','action_required');
   END IF;
 END LOOP;
 RETURN jsonb_build_object('held',held,'maxHourKwh',max_hour::text,'maxDayKwh',max_day::text,'noReference',missing);
END $check$;
REVOKE ALL ON FUNCTION public.gridex_review_consumption_days_v1(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_review_consumption_days_v1(uuid,uuid,timestamptz,timestamptz) TO service_role;

-- No generic task update can authorise billing. Re-read the current series
-- under the point lock and bind the decision to the exact day and version.
CREATE FUNCTION public.gridex_release_consumption_day_v1(p_company uuid,p_task uuid,p_version text,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $release$
DECLARE actor uuid:=auth.uid(); r gridex_billing_source.consumption_reviews%rowtype;
BEGIN
 IF actor IS NULL OR public.gridex_can_read_company(p_company) IS NOT TRUE
   OR public.gridex_can_write_company(p_company) IS NOT TRUE OR
   public.gridex_actor_has_company_permission(actor,p_company,'billing_underlay.write') IS NOT TRUE
   OR p_reason IS NULL OR p_reason!~'[^[:space:]]' OR length(p_reason)>1000
 THEN RETURN false; END IF;
 SELECT * INTO r FROM gridex_billing_source.consumption_reviews
 WHERE company_id=p_company AND task_id=p_task AND version=p_version AND released_at IS NULL
   AND reason IN ('annual_limit','history_limit')
   AND customer_id NOT IN (SELECT gridex_protected_customers.hidden_links_from_caller_v1(true));
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.metering_points m WHERE m.company_id=p_company AND m.id=r.point_id
    AND m.customer_id=r.customer_id FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT FROM gridex_billing_source.consumption_days_v1(p_company,r.period_id,r.day,r.day) d
        WHERE d.version=r.version AND d.day=r.day AND d.day_kwh>=0)
 THEN RETURN false; END IF;
 UPDATE public.customer_operation_tasks SET status='done',updated_by=actor,updated_at=now(),resolved_at=now(),
    metadata=metadata||jsonb_build_object('resolution','Förbrukningen är granskad. Kör om fakturaunderlaget.')
 WHERE company_id=p_company AND id=p_task AND metering_point_id=r.point_id AND customer_id=r.customer_id
    AND task_type='billing_consumption_review' AND status IN ('open','in_progress','blocked','action_required')
    AND metadata->>'version'=p_version AND metadata->>'day'=r.day::text AND metadata->>'periodId'=r.period_id::text;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE gridex_billing_source.consumption_reviews SET released_at=now(),released_by=actor,explanation=btrim(p_reason)
    WHERE company_id=p_company AND task_id=p_task AND version=p_version AND released_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'consumption_day_changed'; END IF;
 RETURN true;
END $release$;
REVOKE ALL ON FUNCTION public.gridex_release_consumption_day_v1(uuid,uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_release_consumption_day_v1(uuid,uuid,text,text) TO authenticated;
COMMIT;
