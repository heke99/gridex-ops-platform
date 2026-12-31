-- r4456: PF.12, PM.10
-- Kundens val om negativt spotpris gäller från leveransens första timme. Startar både produktionen och
-- uttaget vid marknadens midnatt på sommaren är det klockan 01:00 svensk tid, och då svarade beviset nej
-- för hela startmånaden. Jämför med produktionens egna exakta gränser. Uttaget måste fortfarande täcka
-- hela den tid som ersätts.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';
DO $spot$
DECLARE
  target constant regprocedure:='gridex_production_settings.receipt_spot_accepted_v1(uuid,uuid,uuid,uuid,date,date)'::regprocedure;
  prior text; updated text; attrs jsonb;
  needle constant text:=$n$   SELECT first_day::timestamp AT TIME ZONE 'Europe/Stockholm' AS lo,
          (last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm' AS hi
$n$;
  replacement constant text:=$r$   SELECT coalesce((SELECT max(own.market_start_at) FROM public.customer_supply_periods own
       WHERE own.company_id=company AND own.customer_id=customer AND own.metering_point_id=point
         AND own.status IN ('active','ending','ended','confirmed_by_grid_owner')
         AND own.market_start_at=first_day::timestamp AT TIME ZONE INTERVAL '+01:00'),
       first_day::timestamp AT TIME ZONE 'Europe/Stockholm') AS lo,
     coalesce((SELECT max(own.market_end_at) FROM public.customer_supply_periods own
       WHERE own.company_id=company AND own.customer_id=customer AND own.metering_point_id=point
         AND own.status IN ('active','ending','ended','confirmed_by_grid_owner')
         AND own.market_end_at=(last_day+1)::timestamp AT TIME ZONE INTERVAL '+01:00'),
       (last_day+1)::timestamp AT TIME ZONE 'Europe/Stockholm') AS hi
$r$;
BEGIN
  SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT prior,attrs FROM pg_proc p WHERE oid=target;
  IF cardinality(string_to_array(prior,needle))<>2 THEN RAISE EXCEPTION 'negative_spot_market_day_predecessor_changed'; END IF;
  updated:=replace(prior,needle,replacement);
  EXECUTE replace(pg_get_functiondef(target),prior,updated);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attrs)
  THEN RAISE EXCEPTION 'negative_spot_market_day_attributes_changed'; END IF;
END $spot$;
COMMIT;
