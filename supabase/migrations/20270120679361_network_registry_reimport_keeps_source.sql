-- EL-06, AT-60 (SIM-13): en ny inläsning av aktörsregistret märker om nätägarens id och roll med inläsningens nummer.
-- Kontrollsummorna i den granskade källan täckte även märkningen. Källan blev då ogiltig fast nätägaren var oförändrad.
-- Jämför det källan gäller: aktör, Ediel-id, namn, eget bolag, miljö och tid. claims_v1 kräver fortfarande exakt ett
-- verifierat gällande id och en aktiv nätägarroll. Källans egna bytes, granskning och underskrift prövas som förut.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $m$
DECLARE own regprocedure;body text;grants aclitem[];settings text[];anchor constant text:=' IF actual IS DISTINCT FROM a.claims OR receipt IS NULL';
BEGIN
 FOREACH own IN ARRAY ARRAY['gridex_network_registry_sources.current_v1(gridex_network_registry_sources.artifacts)',
  'gridex_network_registry_sources.bi_current_v1(gridex_network_registry_sources.artifacts)']::regprocedure[] LOOP
  body:=pg_get_functiondef(own);SELECT proacl,proconfig INTO grants,settings FROM pg_proc WHERE oid=own;
  IF (length(body)-length(replace(body,anchor,'')))/length(anchor)<>1 THEN RAISE EXCEPTION 'network_registry_reimport_anchor:%',own;END IF;
  EXECUTE replace(body,anchor,' IF actual-ARRAY[''identifierHash'',''roleHash''] IS DISTINCT FROM a.claims-ARRAY[''identifierHash'',''roleHash''] OR receipt IS NULL');
  IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=own AND p.proacl IS NOT DISTINCT FROM grants AND p.proconfig IS NOT DISTINCT FROM settings AND p.prosecdef) THEN RAISE EXCEPTION 'network_registry_reimport_rights:%',own;END IF;
 END LOOP;
END $m$;
COMMIT;
