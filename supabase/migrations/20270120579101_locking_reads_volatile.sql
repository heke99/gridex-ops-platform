-- r4456: SV.08, NY.63, J04
-- Tre läsningar prövar bolagets registrerade balansansvariga och låser registerraderna med FOR SHARE.
-- PostgREST kör STABLE i en skrivskyddad transaktion. Så snart ett underlag finns ger låset då 25006
-- i stället för ett svar. Funktionerna är oförändrade i övrigt, med samma rättigheter.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $volatile$
DECLARE target regprocedure; before_row jsonb;
BEGIN
 FOREACH target IN ARRAY ARRAY[
  'public.ediel_production_supply_start_gaps_v1(uuid)',
  'public.ediel_read_production_settings_v1(uuid,uuid)',
  'public.gridex_last_resort_lookup_v1(uuid,text,text,date,text,text)']::regprocedure[] LOOP
  SELECT to_jsonb(p)-'provolatile' INTO STRICT before_row FROM pg_proc p WHERE oid=target AND provolatile='s';
  EXECUTE format('ALTER FUNCTION %s VOLATILE',target);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE oid=target AND provolatile='v' AND to_jsonb(p)-'provolatile'=before_row)
  THEN RAISE EXCEPTION 'locking_read_attributes_changed %',target; END IF;
 END LOOP;
END $volatile$;
COMMIT;
