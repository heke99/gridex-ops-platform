-- r4456: 21.4, PM.10, NY.63
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- 20.7 identifies planned move-outs. Also use the billing engine's fixed
-- offset for ongoing received supply. A proven civil-month request remains
-- an exception for that period and month only. Keep the delivery windows
-- intact, including any earlier verified end.
DO $portal$
DECLARE
  target regprocedure;
  prior text;
  updated text;
  attrs jsonb;
  supply constant text := 'select w.*, w.confirmed and exists (';
  received constant text := $s$select w.*,
        case when w.confirmed and w.ends_at = 'infinity'::timestamptz then (
          select sp.id from public.customer_supply_periods sp
          where (sp.company_id,sp.customer_id,sp.metering_point_id) = (p_company_id,w.customer_id,w.metering_point_id)
            and sp.source='ediel_qualified_source' and sp.source_message_id is not null
            and sp.status in ('active','confirmed_by_grid_owner')
            and sp.end_date is null and sp.actual_end_date is null and sp.market_end_at is null
            and sp.actual_start_date is not null and isfinite(sp.market_start_at)
            and greatest(sp.actual_start_date::timestamp at time zone 'Europe/Stockholm',sp.market_start_at)=w.starts_at
        ) end as received_period,
        w.confirmed and exists ($s$;
  calendar constant text := 'from month_bounds cal';
  clock_choice constant text := $s$from month_bounds cal
      cross join lateral (
        select case
          when b.market_clock then true
          when b.received_period is null then false
          when cal.local_start::date not between date '2000-01-01' and date '2200-12-01' then true
          when not exists (select from public.grid_owner_data_requests r
             where r.company_id=p_company_id and r.metering_point_id=b.metering_point_id
               and r.automation_key='meter-values:'||p_company_id::text||':'||b.metering_point_id::text||':'||cal.month_key
               and r.status in ('sent','received')) then true
          else not exists (select from public.gridex_read_billing_civil_month_authority_v1(
            p_company_id,cal.local_start::date,array[b.received_period]) proof
            where proof.period_id=b.received_period)
        end as fixed
        offset 0
      ) basis$s$;
  -- The same customers as before. Named here so that the planner reads the
  -- requested customers' values and not every value of the company (API-166).
  reading constant text := 'on mv.company_id = p_company_id and mv.customer_id = w.customer_id';
  own_reading constant text := reading||' and mv.customer_id = any(p_customer_ids)';
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'gridex_private.portal_monthly_consumption_v2(uuid,uuid[],date,date)'::regprocedure,
    'gridex_private.portal_site_monthly_consumption_v1(uuid,uuid[],date,date)'::regprocedure
  ] LOOP
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
    IF cardinality(string_to_array(prior,supply))<>2 OR cardinality(string_to_array(prior,calendar))<>2
       OR cardinality(string_to_array(prior,'case when b.market_clock then'))<>3
       OR cardinality(string_to_array(prior,reading))<>2 THEN
      RAISE EXCEPTION 'portal_billing_month_predecessor_changed %',target;
    END IF;
    updated := replace(prior,supply,received);
    updated := replace(updated,'supply_bounds as (','supply_bounds as materialized (');
    updated := replace(updated,'case when b.market_clock then','case when basis.fixed then');
    updated := replace(updated,calendar,clock_choice);
    updated := replace(updated,reading,own_reading);
    EXECUTE replace(pg_get_functiondef(target),prior,updated);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
    THEN RAISE EXCEPTION 'portal_billing_month_attributes_changed %',target; END IF;
  END LOOP;
END $portal$;

-- Legacy response shape, same confirmed intervals, revisions and month.
CREATE OR REPLACE FUNCTION public.gridex_portal_monthly_consumption_v1(
 p_company_id uuid, p_customer_ids uuid[], p_from_month date, p_to_month date
) RETURNS TABLE(month_key text, total_kwh numeric, value_count bigint, metering_point_count bigint,
                 covered_seconds bigint, expected_seconds bigint, is_complete boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public AS $$
BEGIN
  RETURN QUERY SELECT m.month_key,m.total_kwh,m.value_count,m.metering_point_count,
    m.covered_seconds,m.expected_seconds,m.is_complete
    FROM gridex_private.portal_monthly_consumption_v2(p_company_id,p_customer_ids,p_from_month,p_to_month) m
    ORDER BY m.month_key DESC;
END $$;

-- The civil-month proof reads the original request FOR SHARE. PostgREST
-- must allow that lock, including when a legacy caller requests a summary.
-- Keep the existing owners, execution grants, bodies and all other attributes.
DO $locks$
DECLARE
  target regprocedure;
  attributes jsonb;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'gridex_private.portal_monthly_consumption_v2(uuid,uuid[],date,date)',
    'gridex_private.portal_site_monthly_consumption_v1(uuid,uuid[],date,date)',
    'public.gridex_portal_monthly_consumption_v1(uuid,uuid[],date,date)',
    'public.gridex_portal_monthly_consumption_v2(uuid,uuid[],date,date)',
    'public.gridex_portal_consumption_page_v1(uuid,uuid[],date,date)'
  ]::regprocedure[] LOOP
    SELECT to_jsonb(p)-'provolatile' INTO STRICT attributes
      FROM pg_catalog.pg_proc p WHERE oid=target AND provolatile='s';
    EXECUTE format('ALTER FUNCTION %s VOLATILE', target);
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE oid=target AND provolatile='v'
      AND to_jsonb(p)-'provolatile'=attributes)
    THEN RAISE EXCEPTION 'portal_month_lock_attributes_changed %', target; END IF;
  END LOOP;
END $locks$;
COMMIT;
