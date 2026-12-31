-- PROD-80: samma fel i spotprisimporten larmar en gång per svenskt dygn, inte varje timme.
-- Funktionen sparar dagens larm och svarar om något fel är nytt i dag. Marknadsdata har inget bolag.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION public.gridex_claim_spot_import_alarm_v1(p_source text, p_keys text[], p_failures jsonb) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_today timestamptz := date_trunc('day', now() AT TIME ZONE 'Europe/Stockholm') AT TIME ZONE 'Europe/Stockholm';
  v_new text[];
BEGIN
  IF p_source IS NULL OR coalesce(cardinality(p_keys), 0) = 0 OR array_position(p_keys, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'spot_import_alarm_invalid' USING ERRCODE = '22023';
  END IF;
  -- Två samtidiga körningar får inte larma för samma fel.
  PERFORM pg_advisory_xact_lock(hashtextextended('spot_import_alarm:' || p_source, 0));
  SELECT array_agg(DISTINCT k.key) INTO v_new FROM unnest(p_keys) AS k(key)
    WHERE NOT EXISTS (SELECT FROM public.canonical_energy_flow_events e
      WHERE e.event_type = 'market_price.import.alarm' AND e.event_scope = 'platform' AND e.source = p_source
        AND e.created_at >= v_today AND e.payload->'keys' ? k.key);
  IF v_new IS NULL THEN RETURN false; END IF;
  INSERT INTO public.canonical_energy_flow_events(event_type, event_scope, source, payload)
    VALUES ('market_price.import.alarm', 'platform', p_source, jsonb_build_object('keys', to_jsonb(v_new), 'failures', coalesce(p_failures, '[]'::jsonb)));
  RETURN true;
END
$function$;
REVOKE ALL ON FUNCTION public.gridex_claim_spot_import_alarm_v1(text,text[],jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_claim_spot_import_alarm_v1(text,text[],jsonb) TO service_role;
COMMIT;
