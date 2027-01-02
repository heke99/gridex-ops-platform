-- Samma avsändarnummer som vid godkännandet av profilen.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $patch$
DECLARE
  target regprocedure := 'public.ediel_production_activation_options_v1(uuid,uuid,text)'::regprocedure;
  definition text;
  source_hash text;
  anchor constant text := $s$AND bound.id::text=coalesce(r.actor_setting_id::text,r.metadata->>'sender_settings_id')$s$;
BEGIN
  SELECT pg_get_functiondef(oid), encode(sha256(convert_to(prosrc,'UTF8')),'hex')
    INTO STRICT definition, source_hash FROM pg_proc WHERE oid=target AND prosecdef;
  IF source_hash<>'672c8f1e0f68f18fcac89f2695d569c8e64d9a4f8b6bf26a3f7943746f7d994f'
    OR array_length(string_to_array(definition,anchor),1)<>2 THEN
    RAISE EXCEPTION 'metering_overview_binding_changed';
  END IF;
  EXECUTE replace(definition,anchor,$s$AND bound.actor_ediel_id=legal_id AND coalesce(bound.ediel_id,bound.actor_ediel_id)=legal_id
       $s$ || anchor);
END
$patch$;
COMMIT;
