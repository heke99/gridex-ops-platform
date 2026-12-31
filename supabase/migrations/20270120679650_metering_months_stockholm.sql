-- Månadsförbrukningen delades vid midnatt UTC. Timmarna kring månadsskiftet, och
-- månadsvärden som börjar vid svensk midnatt, hamnade därför i fel månad.
-- Månaden räknas nu i svensk tid i alla läsare av samma månadssumma.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE OR REPLACE FUNCTION public.gridex_rebuild_metering_monthly_consumption(p_company_id uuid, p_from_month date, p_to_month date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET "TimeZone" TO 'Europe/Stockholm'
AS $function$
DECLARE
  v_from date := date_trunc('month', p_from_month)::date;
  v_to date := date_trunc('month', p_to_month)::date;
  v_rows integer;
BEGIN
  IF p_company_id IS NULL OR v_from IS NULL OR v_to IS NULL OR v_from > v_to OR v_to-v_from > 800 THEN
    RAISE EXCEPTION 'Invalid company or month range' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('metering_monthly_consumption:'||p_company_id,0));
  WITH fresh AS MATERIALIZED (
    SELECT mv.metering_point_id, date_trunc('month',mv.period_start)::date AS month,
           sum(coalesce(mv.value_kwh,mv.quantity_kwh,mv.quantity)) AS kwh, count(*)::integer AS value_count
    FROM public.metering_values_readable_v1 mv
    WHERE mv.company_id=p_company_id AND mv.metering_point_id IS NOT NULL
      AND coalesce(mv.is_current,true) AND coalesce(mv.reading_type,'consumption')='consumption'
      AND coalesce(mv.value_kwh,mv.quantity_kwh,mv.quantity) IS NOT NULL
      AND mv.period_start>=v_from::timestamptz AND mv.period_start<(v_to+interval '1 month')::timestamptz
    GROUP BY 1,2
  ), cleared AS (
    UPDATE public.metering_point_monthly_consumption c SET kwh=0,value_count=0,computed_at=clock_timestamp()
    WHERE c.company_id=p_company_id AND c.month BETWEEN v_from AND v_to
      AND (c.value_count<>0 OR c.kwh<>0)
      AND NOT EXISTS (SELECT FROM fresh f WHERE f.metering_point_id=c.metering_point_id AND f.month=c.month)
  )
  INSERT INTO public.metering_point_monthly_consumption(company_id,metering_point_id,month,kwh,value_count,computed_at)
    SELECT p_company_id,metering_point_id,month,kwh,value_count,clock_timestamp() FROM fresh
    ON CONFLICT (company_id,metering_point_id,month) DO UPDATE
    SET kwh=excluded.kwh,value_count=excluded.value_count,computed_at=excluded.computed_at
    -- Oförändrade summor skrivs inte om.
    WHERE (metering_point_monthly_consumption.kwh,metering_point_monthly_consumption.value_count)
      IS DISTINCT FROM (excluded.kwh,excluded.value_count);
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows;
END $function$;

-- Samma månadsgräns när en låst eller öppnad rätt räknar om en enskild månad.
ALTER FUNCTION gridex_ediel_ack_replay.readable_point_month_v1(uuid,uuid,date) SET timezone='Europe/Stockholm';
ALTER FUNCTION gridex_ediel_ack_replay.refresh_locked_metering_months_v1(uuid,uuid) SET timezone='Europe/Stockholm';

CREATE OR REPLACE VIEW gridex_ediel_ack_replay.readable_months_v1 WITH (security_invoker='true') AS
 SELECT c.company_id,c.metering_point_id,c.month,
    COALESCE(live.kwh,c.kwh) AS kwh,
    COALESCE(live.value_count,c.value_count) AS value_count
   FROM public.metering_point_monthly_consumption c
   LEFT JOIN LATERAL (
     SELECT f.kwh,f.value_count
     FROM gridex_ediel_ack_replay.readable_point_month_v1(c.company_id,c.metering_point_id,c.month) f(kwh,value_count)
     WHERE EXISTS (
       SELECT FROM gridex_ediel_ack_replay.metering_value_permission_links l
       JOIN public.metering_values mv ON mv.company_id=l.company_id AND mv.id=l.metering_value_id
       WHERE l.company_id=c.company_id AND mv.metering_point_id=c.metering_point_id
         AND mv.period_start>=(c.month::timestamp AT TIME ZONE 'Europe/Stockholm')
         AND mv.period_start<((c.month+interval '1 month') AT TIME ZONE 'Europe/Stockholm')
     )
   ) live ON true;

CREATE OR REPLACE FUNCTION public.gridex_missing_metering_points_v1(p_company uuid, p_month date)
 RETURNS TABLE(metering_point_id uuid, grid_owner_id uuid)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
 with bounds as(select date_trunc('month',p_month)::date as month_start)
 select p.id,p.grid_owner_id from public.metering_points p cross join bounds b
 where p.company_id=p_company and b.month_start is not null
  and public.gridex_data_quality_source_exists_v1(p_company,'metering_point',p.id,true)
  and not exists(select 1 from public.metering_values_readable_v1 v
   where v.company_id=p_company and v.metering_point_id=p.id
    and v.period_start>=(b.month_start::timestamp at time zone 'Europe/Stockholm')
    and v.period_start<((b.month_start+interval '1 month')::timestamp at time zone 'Europe/Stockholm'))
$function$;

-- Bygg om månadssummorna från de mätvärden som finns. Första månaden tas i UTC så
-- att en gammal rad på fel sida om månadsskiftet också rättas. Tidigare månader
-- rörs inte. Inga mätvärden ändras eller tas bort.
DO $rebuild$
DECLARE
  item record;
  v_from date;
BEGIN
  FOR item IN
    SELECT mv.company_id,
      date_trunc('month',min(mv.period_start) AT TIME ZONE 'UTC')::date AS first_month,
      date_trunc('month',max(mv.period_start) AT TIME ZONE 'Europe/Stockholm')::date AS last_month
    FROM public.metering_values mv
    WHERE mv.company_id IS NOT NULL AND mv.metering_point_id IS NOT NULL AND isfinite(mv.period_start)
    GROUP BY mv.company_id ORDER BY mv.company_id
  LOOP
    v_from:=item.first_month;
    WHILE v_from<=item.last_month LOOP
      PERFORM public.gridex_rebuild_metering_monthly_consumption(item.company_id,v_from,
        least(item.last_month,(v_from+interval '11 months')::date));
      v_from:=(v_from+interval '12 months')::date;
    END LOOP;
  END LOOP;
END $rebuild$;
COMMIT;
