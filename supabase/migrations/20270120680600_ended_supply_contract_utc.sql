-- Z04 sparar det signerade avtalet med tidsstämplar i UTC. Läs kvittot i
-- samma tidszon när E66 kommer efter leveransens slut, oavsett session.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $migration$
DECLARE
  target constant regprocedure := 'gridex_billing_source.ordinary_ended_supply_v1(public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz)'::regprocedure;
  prior constant text[] := ARRAY['search_path=pg_catalog'];
  wanted constant text[] := prior || ARRAY['TimeZone=UTC'];
  attrs jsonb;
  settings text[];
  digest text;
BEGIN
  SELECT to_jsonb(p)-'proconfig', p.proconfig, encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')
    INTO STRICT attrs, settings, digest FROM pg_catalog.pg_proc p WHERE p.oid=target;
  -- Kroppen efter 680562. Varken villkoren, ägaren eller behörigheterna får ändras.
  IF digest IS DISTINCT FROM '03f6086f717db1801f066577a802d4bca6ec76d00bce8666613f199977045746'
     OR (settings IS DISTINCT FROM prior AND settings IS DISTINCT FROM wanted) THEN
    RAISE EXCEPTION 'ended_supply_utc_predecessor_changed';
  END IF;
  IF settings = prior THEN
    ALTER FUNCTION gridex_billing_source.ordinary_ended_supply_v1(
      public.customer_supply_periods,public.customer_contracts,timestamptz,timestamptz
    ) SET TimeZone TO 'UTC';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_proc p WHERE p.oid=target
                 AND p.proconfig=wanted AND to_jsonb(p)-'proconfig'=attrs) THEN
    RAISE EXCEPTION 'ended_supply_utc_attributes_changed';
  END IF;
END
$migration$;
COMMIT;
