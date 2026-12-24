-- r4456: NY.42, NY.46
BEGIN;
SET LOCAL lock_timeout='5s';

-- The shared check can answer a raw reading without joining messages when
-- neither the reading nor any attached source supplies a permission or message.
-- Keep the existing check for every other case, including absent readings.
DO $migration$
DECLARE
  target regprocedure := 'gridex_ediel_ack_replay.metering_value_readable_v1(uuid,uuid,text)'::regprocedure;
  body text;
  original text := $old$m.permission_id IS NOT NULL INTO raw,direct,restricted
    FROM public.metering_values m WHERE m.company_id=c AND m.id=v;$old$;
  optimized text := $new$m.permission_id IS NOT NULL,
     m.permission_id IS NULL AND m.source_ediel_message_id IS NULL AND m.source_message_id IS NULL
      AND NOT EXISTS (SELECT FROM public.metering_value_sources s WHERE s.company_id=c AND s.metering_value_id=v)
    INTO raw,direct,restricted,unlinked
    FROM public.metering_values m WHERE m.company_id=c AND m.id=v;
   IF FOUND AND unlinked THEN RETURN true; END IF;$new$;
BEGIN
  SELECT prosrc INTO STRICT body FROM pg_proc WHERE oid=target;
  IF encode(sha256(convert_to(body,'UTF8')),'hex') <> '93a01d00570064a2ff5cea2897a4aaddf0b649be0fd72b5c04c358a61d419e84'
     OR strpos(body,original)=0 THEN
    RAISE EXCEPTION 'metering_read_rule_changed';
  END IF;
  EXECUTE replace(replace(pg_get_functiondef(target),'DECLARE raw uuid;',
    'DECLARE unlinked boolean; raw uuid;'),original,optimized);
END $migration$;

-- Same RLS, barrier and predicate as the raw read. Order inside the barrier
-- so the index can stop as soon as the requested page is full.
CREATE OR REPLACE VIEW public.metering_values_list_readable_v1
 WITH (security_barrier=true,security_invoker=true) AS
 SELECT m.* FROM public.metering_values m
 WHERE gridex_ediel_ack_replay.metering_value_readable_v1(m.company_id,m.id,'metering_values')
 ORDER BY m.company_id,m.read_at DESC,m.id ASC;

DROP VIEW gridex_ediel_ack_replay.open_metering_links_v1;
COMMIT;
