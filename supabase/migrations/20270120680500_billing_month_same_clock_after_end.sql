-- r4456: PM.10, NY.63
-- En leverans som bekräftats via Ediel faktureras i svensk normaltid även efter slutet, som den
-- redan gör medan den pågår. Tidigare bytte den till svensk midnatt vid slutet. På sommaren kom då
-- en timme med i två månader, och ett slut den 1:a gav en rest på en timme som inte gick att spara.
-- Inget sparat underlag ändras här.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- 1. Beviset för svensk kalendermånad gäller också månader före ett bekräftat slut. Annars skulle
--    en månad byta klocka när slutet kommer.
DO $authority$
DECLARE
  target constant regprocedure:='public.gridex_read_billing_civil_month_authority_v1(uuid,date,uuid[])'::regprocedure;
  prior text; updated text; attrs jsonb;
  needles constant text[]:=ARRAY[
$n$    SELECT p.id,p.source_message_id,p.market_start_at,p.market_state_version,$n$,
$n$      AND p.status IN ('active','confirmed_by_grid_owner') AND p.end_date IS NULL AND p.actual_end_date IS NULL
      AND p.market_end_at IS NULL AND p.source_end_message_id IS NULL AND isfinite(p.market_start_at) AND p.market_start_at<local_end
$n$,
$n$greatest(local_start,supply.market_start_at),local_end
$n$];
  replacements constant text[]:=ARRAY[
$r$    SELECT p.id,p.source_message_id,p.market_start_at,p.market_end_at,p.market_state_version,$r$,
$r$      AND ((p.status IN ('active','confirmed_by_grid_owner') AND p.end_date IS NULL AND p.actual_end_date IS NULL
          AND p.market_end_at IS NULL AND p.source_end_message_id IS NULL)
        OR (p.status IN ('ending','ended') AND p.source_end_message_id IS NOT NULL AND isfinite(p.market_end_at)
          AND p.market_end_at>greatest(local_start,p.market_start_at)))
      AND isfinite(p.market_start_at) AND p.market_start_at<local_end
$r$,
$r$greatest(local_start,supply.market_start_at),least(local_end,supply.market_end_at)
$r$];
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
  updated:=prior;
  FOR i IN 1..cardinality(needles) LOOP
    IF cardinality(string_to_array(updated,needles[i]))<>2 THEN RAISE EXCEPTION 'billing_civil_month_predecessor_changed %',i; END IF;
    updated:=replace(updated,needles[i],replacements[i]);
  END LOOP;
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
  THEN RAISE EXCEPTION 'billing_civil_month_attributes_changed'; END IF;
END $authority$;

-- 2. Var ett sparat underlag redan har dragit månadens gräns. Bara de två klockorna kan svaras.
--    Den egna månadens färdiga underlag går först, sedan grannmånadens. NULL: ingen gräns är satt.
CREATE FUNCTION public.gridex_read_billing_month_edges_v1(p_company_id uuid, p_month date, p_period_ids uuid[])
RETURNS TABLE(period_id uuid, starts_at timestamptz, ends_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $edges$
DECLARE
  starts timestamptz[]; ends timestamptz[];
BEGIN
  IF current_setting('role',true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'billing_month_edges_service_required' USING ERRCODE='42501';
  END IF;
  IF p_company_id IS NULL OR p_month IS NULL OR NOT isfinite(p_month)
    OR p_month NOT BETWEEN '2000-01-01'::date AND '2200-12-01'::date OR extract(day FROM p_month)<>1
    OR coalesce(cardinality(p_period_ids),0) NOT BETWEEN 1 AND 500 OR array_position(p_period_ids,NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'billing_month_edges_scope_invalid' USING ERRCODE='22023';
  END IF;
  RETURN QUERY SELECT e.period_id,e.starts_at,e.ends_at
    FROM gridex_underlay_generation.month_edges_v1(p_company_id,p_month,p_period_ids) e;
END $edges$;

CREATE FUNCTION gridex_underlay_generation.month_edges_v1(p_company_id uuid, p_month date, p_period_ids uuid[])
RETURNS TABLE(period_id uuid, starts_at timestamptz, ends_at timestamptz)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $edges$
  WITH clock AS (
    SELECT ARRAY[p_month::timestamp AT TIME ZONE 'Europe/Stockholm',p_month::timestamp AT TIME ZONE INTERVAL '+01:00'] AS opens,
      ARRAY[(p_month+interval '1 month') AT TIME ZONE 'Europe/Stockholm',(p_month+interval '1 month') AT TIME ZONE INTERVAL '+01:00'] AS closes
  ), stored AS (
    SELECT u.supply_period_id AS id, make_date(u.underlay_year,u.underlay_month,1) AS month, u.status='pending' AS unfinished,
      (u.payload->>'billing_period_start_instant')::timestamptz AS first_at,
      (u.payload->>'billing_period_end_instant')::timestamptz AS last_at
    FROM public.billing_underlays u
    WHERE u.company_id=p_company_id AND u.supply_period_id=ANY(p_period_ids) AND u.status<>'failed'
      AND u.billing_block_reason IS DISTINCT FROM 'billing_underlay_replaced' AND u.energy_direction='consumption'
      AND (u.underlay_year,u.underlay_month) IN (
        (extract(year FROM p_month-1)::int,extract(month FROM p_month-1)::int),
        (extract(year FROM p_month)::int,extract(month FROM p_month)::int),
        (extract(year FROM p_month+interval '1 month')::int,extract(month FROM p_month+interval '1 month')::int))
      AND u.payload ? 'billing_period_start_instant' AND u.payload ? 'billing_period_end_instant'
  ), edges AS (
    SELECT s.id,
      min(s.first_at) FILTER (WHERE s.month=p_month AND NOT s.unfinished) AS own_first,
      max(s.last_at) FILTER (WHERE s.month=p_month AND NOT s.unfinished) AS own_last,
      max(s.last_at) FILTER (WHERE s.month<p_month) AS prior_last,
      min(s.first_at) FILTER (WHERE s.month>p_month) AS next_first
    FROM stored s GROUP BY s.id
  )
  SELECT e.id,
    CASE WHEN e.own_first=ANY(c.opens) THEN e.own_first WHEN e.prior_last=ANY(c.opens) THEN e.prior_last END,
    CASE WHEN e.own_last=ANY(c.closes) THEN e.own_last WHEN e.next_first=ANY(c.closes) THEN e.next_first END
  FROM edges e CROSS JOIN clock c
$edges$;
REVOKE ALL ON FUNCTION public.gridex_read_billing_month_edges_v1(uuid,date,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_read_billing_month_edges_v1(uuid,date,uuid[]) TO service_role;
REVOKE ALL ON FUNCTION gridex_underlay_generation.month_edges_v1(uuid,date,uuid[]) FROM PUBLIC,anon,authenticated,service_role;

-- 3. Samma del av månaden som segmentBounds räknar fram i lib/billing/underlayIntervals.ts.
CREATE FUNCTION gridex_underlay_generation.received_supply_bounds_v1(
  supply public.customer_supply_periods, p_month date, p_calendar boolean, stored_start timestamptz, stored_end timestamptz
) RETURNS tstzrange LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $bounds$
  WITH frame AS (
    SELECT supply.status IN ('ending','ended') AS closed,
      coalesce(stored_start,CASE WHEN p_calendar THEN p_month::timestamp AT TIME ZONE 'Europe/Stockholm'
        ELSE p_month::timestamp AT TIME ZONE INTERVAL '+01:00' END) AS opens,
      coalesce(stored_end,CASE WHEN p_calendar THEN (p_month+interval '1 month') AT TIME ZONE 'Europe/Stockholm'
        ELSE (p_month+interval '1 month') AT TIME ZONE INTERVAL '+01:00' END) AS closes,
      -- least och greatest hoppar över NULL.
      least((supply.end_date+1)::timestamp AT TIME ZONE INTERVAL '+01:00',date_trunc('milliseconds',supply.market_end_at)) AS supply_end
  ), edge AS (
    SELECT f.*,
      f.closed AND stored_start IS NULL AND f.supply_end>f.opens
        AND f.supply_end<=(f.opens AT TIME ZONE 'Europe/Stockholm')::date::timestamp AT TIME ZONE INTERVAL '+01:00' AS leftover,
      f.closed AND stored_end IS NULL AND f.supply_end>f.closes
        AND f.supply_end<=(f.closes AT TIME ZONE 'Europe/Stockholm')::date::timestamp AT TIME ZONE INTERVAL '+01:00' AS last_hour
    FROM frame f
  ), period AS (
    SELECT leftover,
      greatest(opens,date_trunc('milliseconds',supply.market_start_at),
        CASE WHEN closed THEN supply.start_date::timestamp AT TIME ZONE 'Europe/Stockholm' END) AS first_at,
      CASE WHEN last_hour THEN supply_end ELSE least(closes,supply_end) END AS last_at
    FROM edge
  )
  SELECT CASE WHEN NOT coalesce(leftover,false) AND first_at<last_at THEN tstzrange(first_at,last_at,'[)') END FROM period
$bounds$;
REVOKE ALL ON FUNCTION gridex_underlay_generation.received_supply_bounds_v1(public.customer_supply_periods,date,boolean,timestamptz,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

-- 4. Historikbehovet ska ha samma gränser som underlaget.
DO $history$
DECLARE
  target constant regprocedure:='gridex_underlay_generation.require_history_needs_v1(uuid,jsonb,jsonb)'::regprocedure;
  prior text; updated text; attrs jsonb; first_at integer; last_at integer;
  opening constant text:=$t$    IF supply.source = 'ediel_qualified_source' AND supply.source_message_id IS NOT NULL
      AND supply.status IN ('active','confirmed_by_grid_owner') AND supply.end_date IS NULL
$t$;
  closing constant text:=$t$    ELSIF supply.status IN ('ending','ended') AND isfinite(supply.market_end_at) THEN
      -- Hours outside the exact market instants had no supply.
$t$;
  declared constant text:=$t$  need_position integer;
$t$;
  received constant text:=$r$    IF supply.source='ediel_qualified_source' AND supply.source_message_id IS NOT NULL AND isfinite(supply.market_start_at)
      AND (
        (supply.status IN ('active','confirmed_by_grid_owner') AND supply.end_date IS NULL
          AND supply.actual_end_date IS NULL AND supply.market_end_at IS NULL)
        -- The announced day is the last day of supply. An earlier market end still limits it.
        OR (supply.source_process='supplier_switch_confirmation' AND supply.source_end_message_id IS NULL
          AND supply.actual_end_date IS NULL AND supply.status IN ('active','confirmed_by_grid_owner')
          AND supply.metadata->>'planned_end_source'='customer_lifecycle_close'
          AND supply.metadata->>'planned_end_reason'='move_out' AND supply.metadata->>'planned_end_recorded_at' IS NOT NULL
          AND supply.end_date IS NOT NULL)
        OR (supply.status IN ('ending','ended') AND isfinite(supply.market_end_at) AND supply.market_start_at<supply.market_end_at)
      ) THEN
      month_start := NULL;
      month_end := NULL;
      SELECT e.starts_at,e.ends_at INTO month_start,month_end
        FROM gridex_underlay_generation.month_edges_v1(p_company_id,month_day,ARRAY[supply.id]) e;
      expected := gridex_underlay_generation.received_supply_bounds_v1(supply,month_day,false,month_start,month_end);
      IF expected IS DISTINCT FROM tstzrange(least(requested_start,requested_end),greatest(requested_start,requested_end),'[)') THEN
        -- The calendar month needs its own proof: one sent and current request for that month.
        calendar := gridex_underlay_generation.received_supply_bounds_v1(supply,month_day,true,month_start,month_end);
        IF calendar=tstzrange(least(requested_start,requested_end),greatest(requested_start,requested_end),'[)')
          AND EXISTS (SELECT FROM public.gridex_read_billing_civil_month_authority_v1(p_company_id,month_day,ARRAY[supply.id]) a
            WHERE a.period_id=supply.id AND a.source_message_id=supply.source_message_id AND a.market_start_at=supply.market_start_at) THEN
          expected := calendar;
        END IF;
      END IF;
      expected_start := lower(expected);
      expected_end := upper(expected);
$r$;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
  first_at:=position(opening IN prior); last_at:=position(closing IN prior);
  IF first_at=0 OR last_at<=first_at OR cardinality(string_to_array(prior,opening))<>2 OR cardinality(string_to_array(prior,closing))<>2
    OR cardinality(string_to_array(prior,declared))<>2
    OR cardinality(string_to_array(prior,'requested_start <> expected_start OR requested_end <> expected_end'))<>2 THEN
    RAISE EXCEPTION 'billing_history_month_predecessor_changed';
  END IF;
  updated:=left(prior,first_at-1)||received||substr(prior,last_at);
  updated:=replace(updated,declared,declared||E'  expected tstzrange;\n  calendar tstzrange;\n');
  -- Ingen leverans i månaden ger NULL och ska nekas, aldrig godtas.
  updated:=replace(updated,'requested_start <> expected_start OR requested_end <> expected_end',
    'requested_start IS DISTINCT FROM expected_start OR requested_end IS DISTINCT FROM expected_end');
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
  THEN RAISE EXCEPTION 'billing_history_month_attributes_changed'; END IF;
END $history$;
COMMIT;
