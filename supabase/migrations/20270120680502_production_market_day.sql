-- r4456: PM.10, NY.63
-- Marknadens dygn börjar 00:00 svensk normaltid. På sommaren är det klockan 01:00 svensk tid.
-- Ersättningen läste det som en delad dag. Då hölls hela månaden vid en start eller ett slut.
-- Dagens gräns följer nu leveransens exakta start och slut, om den ligger vid marknadens midnatt.
-- Övriga avbrutna dygn hålls för granskning som förut. Sparade avräkningar ändras inte.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

-- Finns bara när gränsen inte är svensk midnatt, så att andra perioders underlag är exakt som förut.
CREATE FUNCTION gridex_production_settings.delivery_edges_v1(first_day date, last_day date, from_at timestamptz, until_at timestamptz)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog' SET "TimeZone" TO 'UTC' AS $edges$
  SELECT CASE WHEN from_at<>first_day::timestamp AT TIME ZONE 'Europe/Stockholm' THEN jsonb_build_object('deliveryFrom',from_at) ELSE '{}'::jsonb END
    || CASE WHEN until_at<>(last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm' THEN jsonb_build_object('deliveryUntil',until_at) ELSE '{}'::jsonb END
$edges$;
REVOKE ALL ON FUNCTION gridex_production_settings.delivery_edges_v1(date,date,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

DO $day$
DECLARE
  change record; prior text; updated text; attrs jsonb;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    -- Slutets datum är det sista marknadsdygnet, även när sommartid gäller.
    (1,'gridex_production_settings.compensation_scope_v1(uuid,text,uuid)',2,
      $n$(p.market_end_at-interval '1 microsecond') AT TIME ZONE 'Europe/Stockholm'$n$,
      $r$(p.market_end_at-interval '1 microsecond') AT TIME ZONE INTERVAL '+01:00'$r$),
    (2,'gridex_production_settings.compensation_scope_v1(uuid,text,uuid)',1,
      $n$first_day::timestamp AT TIME ZONE 'Europe/Stockholm' from_at,
   (last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm' until_at,$n$,
      $r$CASE WHEN p.market_start_at=first_day::timestamp AT TIME ZONE INTERVAL '+01:00' THEN p.market_start_at
     ELSE first_day::timestamp AT TIME ZONE 'Europe/Stockholm' END from_at,
   -- Ett slut mellan de två midnatterna täcker inte marknadsdygnet och hålls därför.
   CASE WHEN p.market_end_at>(last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm'
      AND p.market_end_at<=(last_day+1)::timestamp AT TIME ZONE INTERVAL '+01:00' THEN (last_day+1)::timestamp AT TIME ZONE INTERVAL '+01:00'
     ELSE (last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm' END until_at,$r$),
    (3,'gridex_production_settings.compensation_inputs_v1(uuid,text,uuid)',1,
      $n$'intervals',coalesce(readings.intervals,'[]'),'spotPrices',coalesce(spot.prices,'[]'))$n$,
      $r$'intervals',coalesce(readings.intervals,'[]'),'spotPrices',coalesce(spot.prices,'[]'))
    || CASE WHEN p.cancelled THEN '{}'::jsonb ELSE gridex_production_settings.delivery_edges_v1(p.first_day,p.last_day,p.from_at,p.until_at) END$r$),
    -- Den sista timmen hör till det sista marknadsdygnet i kontrollerna och på Mina sidor.
    (4,'gridex_production_settings.sharing_lines_valid_v1(jsonb,jsonb)',1,
      $n$SELECT ((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date AS day,$n$,
      $r$SELECT least(((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,(p_basis->>'lastDay')::date) AS day,$r$),
    (5,'gridex_production_settings.receipt_spot_lines_valid_v1(jsonb,jsonb)',1,
      $n$JOIN days d ON d.day=((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date$n$,
      $r$JOIN days d ON d.day=least(((i->>'start')::timestamptz AT TIME ZONE 'Europe/Stockholm')::date,(b->>'lastDay')::date)$r$),
    (6,'public.gridex_read_portal_production_day_v1(uuid,uuid,uuid,date)',1,
      $n$WHERE gridex_production_settings.stockholm_day_v1((i->>'start')::timestamptz) = p_day$n$,
      $r$WHERE least(gridex_production_settings.stockholm_day_v1((i->>'start')::timestamptz),(s.basis->>'lastDay')::date) = p_day$r$)
  ) v(n,target,times,needle,replacement) ORDER BY n LOOP
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=change.target::regprocedure;
    IF cardinality(string_to_array(prior,change.needle))<>change.times+1 THEN RAISE EXCEPTION 'production_market_day_predecessor_changed %',change.n; END IF;
    updated:=replace(prior,change.needle,change.replacement);
    EXECUTE replace(pg_get_functiondef(change.target::regprocedure),prior,updated);
    IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=change.target::regprocedure AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
    THEN RAISE EXCEPTION 'production_market_day_attributes_changed %',change.n; END IF;
  END LOOP;
END $day$;
COMMIT;
