-- PROD-163, PROD-164: kundrader äldre än lagringstiden skrivs inte om, och lagringstiden läser bolagets alla roller.
-- PROD-325: analysen och portföljen räknar samma mätvärdesbegäran efter samma datum.
-- PROD-314: månadsgränsen är svensk tid.
-- PROD-270: en kund som slutar och kommer tillbaka räknas ut och in igen.
-- PROD-315: en fullmakt som gällde en viss månad gäller fortfarande i den månadens siffra när den senare löpt ut eller återkallats.
-- PROD-316: löpande och historisk begäran skiljs på beställningens typ, och bara skickade räknas.
BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_customer_data_purge_retention_months_v1(uuid,text)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$(p.actor_role IS NULL OR p.actor_role = co.actor_role)$a$, $b$(p.actor_role IS NULL OR p.actor_role = co.actor_role OR EXISTS (
      SELECT FROM public.tenant_actor_roles r
      WHERE r.company_id = p_company_id AND r.role_code = p.actor_role
        AND r.valid_from <= now() AND (r.valid_to IS NULL OR r.valid_to > now())))$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'purge_retention_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_rebuild_company_analytics_month(uuid,date)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$  v_run_id uuid;
$a$, $b$  v_month_start timestamptz := v_month::timestamp at time zone 'Europe/Stockholm';
  v_next_start timestamptz := v_next::timestamp at time zone 'Europe/Stockholm';
  v_customer_cutoff date := (date_trunc('month', now() at time zone 'Europe/Stockholm')
    - make_interval(months => public.gridex_customer_data_purge_retention_months_v1(p_company_id, 'customer_monthly_metrics')))::date;
  v_run_id uuid;
$b$),
    ($a$where g.company_id = p_company_id and g.created_at >= v_month and g.created_at < v_next),
         (select count(*) from public.grid_owner_data_requests g
           where g.company_id = p_company_id and g.created_at >= v_month and g.created_at < v_next
             and g.status in ('completed'$a$, $b$where g.company_id = p_company_id and g.request_scope in ('meter_values', 'billing_underlay')
             and coalesce(g.sent_at is not null or g.status in ('sent', 'received', 'failed'), false)
             and g.requested_at >= v_month_start and g.requested_at < v_next_start),
         (select count(*) from public.grid_owner_data_requests g
           where g.company_id = p_company_id and g.request_scope in ('meter_values', 'billing_underlay')
             and coalesce(g.sent_at is not null or g.status in ('sent', 'received', 'failed'), false)
             and g.requested_at >= v_month_start and g.requested_at < v_next_start
             and g.status in ('completed'$b$),
    ($a$where g.company_id = p_company_id and g.created_at >= v_month and g.created_at < v_next
             and g.status in ('failed'$a$, $b$where g.company_id = p_company_id and g.request_scope in ('meter_values', 'billing_underlay')
             and coalesce(g.sent_at is not null or g.status in ('sent', 'received', 'failed'), false)
             and g.requested_at >= v_month_start and g.requested_at < v_next_start
             and g.status in ('failed'$b$),
    ($a$g.grid_owner_id is not null
      and g.created_at >= v_month and g.created_at < v_next$a$, $b$g.grid_owner_id is not null
      and g.request_scope in ('meter_values', 'billing_underlay')
             and coalesce(g.sent_at is not null or g.status in ('sent', 'received', 'failed'), false)
             and g.requested_at >= v_month_start and g.requested_at < v_next_start$b$),
    ($a$    where c.company_id = p_company_id
    on conflict (company_id, customer_id, month)$a$, $b$    where c.company_id = p_company_id
      and (v_customer_cutoff is null or v_month >= v_customer_cutoff)
    on conflict (company_id, customer_id, month)$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'company_analytics_month_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.gridex_customer_portfolio_monthly_internal(uuid,date,date)'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ($a$ SET "TimeZone" TO 'UTC'$a$, $b$ SET "TimeZone" TO 'Europe/Stockholm'$b$),
    ($a$  spans as (
    select sp.customer_id,
           min(sp.start_date) as first_start,
           case when bool_or(sp.end_date is null) then null else max(sp.end_date) end as last_end
    from public.customer_supply_periods sp
    where sp.company_id = p_company_id and sp.status <> 'cancelled'
    group by sp.customer_id
  ),$a$, $b$  -- Sammanhängande tid som kund, över alla mätpunkter. Slutdagen räknas inte med.
  ordered as (
    select sp.customer_id, sp.start_date, coalesce(sp.end_date, 'infinity'::date) as end_date,
           max(coalesce(sp.end_date, 'infinity'::date)) over (
             partition by sp.customer_id order by sp.start_date, coalesce(sp.end_date, 'infinity'::date)
             rows between unbounded preceding and 1 preceding) as covered_to
    from public.customer_supply_periods sp
    where sp.company_id = p_company_id and sp.status <> 'cancelled'
  ),
  numbered as (
    select o.*, count(*) filter (where o.covered_to is null or o.start_date > o.covered_to)
      over (partition by o.customer_id order by o.start_date, o.end_date rows unbounded preceding) as span_no
    from ordered o
  ),
  spans as (
    select n.customer_id, min(n.start_date) as first_start, nullif(max(n.end_date), 'infinity'::date) as last_end
    from numbered n
    group by n.customer_id, n.span_no
  ),$b$),
    ($a$count(*) as cnt
    from spans s where s.first_start >=$a$, $b$count(distinct s.customer_id) as cnt
    from spans s where s.first_start >=$b$),
    ($a$count(*) as cnt
    from spans s where s.last_end >=$a$, $b$count(distinct s.customer_id) as cnt
    from spans s where s.last_end >=$b$),
    ($a$           (x.valid_from::timestamptz at time zone 'UTC')::date as valid_from,
           (x.valid_to::timestamptz at time zone 'UTC')::date as valid_to, x.status
$a$, $b$           x.valid_from::date as valid_from,
           -- Sista giltiga dag. En återkallad fullmakt gäller till och med dagen före återkallelsen.
           least(x.valid_to::date, x.valid_until::date, (x.expires_at::date), (x.revoked_at::date - 1)) as valid_to,
           (x.status in ('signed', 'accepted', 'active', 'completed')
             or x.status = 'revoked' and x.signed_at is not null and x.revoked_at is not null
             or x.status = 'expired' and x.signed_at is not null
               and coalesce(x.valid_to::date, x.valid_until::date, x.expires_at::date) is not null) as was_valid
$b$),
    ($a$join poa x on x.status in ('signed', 'accepted', 'active', 'completed')
$a$, $b$join poa x on x.was_valid
$b$),
    ($a$             and x.requested_period_start is not null
             and x.requested_period_start < date_trunc('month', x.requested_at)::date) as historical$a$, $b$             and x.is_historical) as historical$b$),
    ($a$             and (x.requested_period_start is null
                  or x.requested_period_start >= date_trunc('month', x.requested_at)::date)) as ongoing$a$, $b$             and not x.is_historical) as ongoing$b$),
    ($a$    from public.grid_owner_data_requests x
    where x.company_id = p_company_id
      and x.requested_at >= v_from
      and x.requested_at < v_to + interval '1 month'
$a$, $b$    from (
      select g.requested_at, g.request_scope, g.status,
             -- Månadens ordinarie beställning gäller alltid en passerad månad men är löpande.
             coalesce(g.request_scope = 'meter_values'
               and coalesce(g.automation_key, '') not like 'meter-values:%'
               and coalesce(g.requested_period_end, g.requested_period_start) < g.requested_at::date
               and g.requested_period_start < date_trunc('month', g.requested_at)::date, false) as is_historical
      from public.grid_owner_data_requests g
      where g.company_id = p_company_id
        and g.requested_at >= v_from
        and g.requested_at < v_to + interval '1 month'
        and (g.sent_at is not null or g.status in ('sent', 'received', 'failed'))
    ) x
$b$)
  ) AS changes(anchor, replacement)
  LOOP
    IF cardinality(string_to_array(definition, change.anchor)) <> 2 THEN
      RAISE EXCEPTION 'customer_portfolio_monthly_prerequisite_changed: %', left(change.anchor, 80);
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

COMMIT;
