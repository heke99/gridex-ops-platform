-- r4456: 21.4, PM.10, NY.63
-- Mina sidor visar samma månad som fakturaunderlaget även efter ett bekräftat slut.
-- Följer 20270120680500. Leveransens start och slut ändras inte.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';
DO $portal$
DECLARE
  target regprocedure;
  prior text; updated text; attrs jsonb;
  needles constant text[]:=ARRAY[
$n$            and greatest(sp.actual_start_date::timestamp at time zone 'Europe/Stockholm',sp.market_start_at)=w.starts_at
        ) end as received_period,
$n$,
$n$        case when basis.fixed then cal.local_start at time zone interval '+01:00' else cal.starts_at end as starts_at,
        case when basis.fixed then (cal.local_start + interval '1 month') at time zone interval '+01:00' else cal.ends_at end as ends_at
$n$,
$n$      ) basis
    ) m
$n$];
  replacements constant text[]:=ARRAY[
$r$            and greatest(sp.actual_start_date::timestamp at time zone 'Europe/Stockholm',sp.market_start_at)=w.starts_at
        ) when w.confirmed then (
          select sp.id from public.customer_supply_periods sp
          where (sp.company_id,sp.customer_id,sp.metering_point_id) = (p_company_id,w.customer_id,w.metering_point_id)
            and sp.source='ediel_qualified_source' and sp.source_message_id is not null
            and sp.status in ('ending','ended') and sp.source_end_message_id is not null
            and sp.actual_start_date is not null and isfinite(sp.market_start_at) and sp.market_end_at=w.ends_at
            and greatest(sp.actual_start_date::timestamp at time zone 'Europe/Stockholm',sp.market_start_at)=w.starts_at
          order by sp.id limit 1
        ) end as received_period,
$r$,
$r$        -- A supply can end in the hour between the two midnights. That hour belongs to its last month.
        coalesce(edge.starts_at, case
          when b.received_period is not null and b.ends_at > cal.starts_at
            and b.ends_at <= cal.local_start at time zone interval '+01:00'
            then cal.local_start at time zone interval '+01:00'
          -- Före första underlaget använder vi föregående månads slut, även
          -- när bara den senare månaden efterfrågas. Vid ny leverans gäller
          -- fortfarande dess egen klocka. Först sparat underlag har företräde.
          when b.received_period is not null and b.starts_at < cal.starts_at
            and cal.starts_at <> cal.local_start at time zone interval '+01:00'
            and cal.local_start::date between date '2000-02-01' and date '2201-01-01'
            then case when exists (select from public.grid_owner_data_requests r
              where r.company_id=p_company_id and r.metering_point_id=b.metering_point_id
              and r.automation_key='meter-values:'||p_company_id::text||':'||b.metering_point_id::text||':'||to_char(cal.local_start-interval '1 month','YYYY-MM')
              and r.status in ('sent','received')) then
              case when exists (select from public.gridex_read_billing_civil_month_authority_v1(
                 p_company_id,(cal.local_start-interval '1 month')::date,array[b.received_period]) proof
                 where proof.period_id=b.received_period)
              then cal.starts_at else cal.local_start at time zone interval '+01:00' end
            else cal.local_start at time zone interval '+01:00' end
          when basis.fixed then cal.local_start at time zone interval '+01:00'
          else cal.starts_at end) as starts_at,
        coalesce(edge.ends_at, case when basis.fixed or (b.received_period is not null and b.ends_at > cal.ends_at
            and b.ends_at <= (cal.local_start + interval '1 month') at time zone interval '+01:00')
          then (cal.local_start + interval '1 month') at time zone interval '+01:00' else cal.ends_at end) as ends_at
$r$,
$r$      ) basis
      -- Samma sparade gräns gäller på båda sidor av ett månadsskifte.
      left join lateral gridex_underlay_generation.month_edges_v1(
        p_company_id,cal.local_start::date,array[b.received_period]
      ) edge on edge.period_id=b.received_period
    ) m
$r$];
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'gridex_private.portal_monthly_consumption_v2(uuid,uuid[],date,date)'::regprocedure,
    'gridex_private.portal_site_monthly_consumption_v1(uuid,uuid[],date,date)'::regprocedure
  ] LOOP
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
    updated:=prior;
    FOR i IN 1..cardinality(needles) LOOP
      IF cardinality(string_to_array(updated,needles[i]))<>2 THEN RAISE EXCEPTION 'portal_month_end_predecessor_changed % %',target,i; END IF;
      updated:=replace(updated,needles[i],replacements[i]);
    END LOOP;
    EXECUTE replace(pg_get_functiondef(target),prior,updated);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
    THEN RAISE EXCEPTION 'portal_month_end_attributes_changed %',target; END IF;
  END LOOP;
END $portal$;
COMMIT;
