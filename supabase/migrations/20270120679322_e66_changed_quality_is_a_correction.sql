-- E05 / OPS-039. En nyare E66 för samma period ersätter värdet även när bara kvaliteten är ändrad.
-- Ett tillfälligt värde (kvalitet 21) sänds om utan koden när det är säkert, ofta med samma mängd
-- (UTILTS-anvisningen avsnitt 3.6.6 och 3.6.9, exempel 2c och 2e). Förr blev det en konflikt, och
-- värdet förblev tillfälligt och gick inte att fakturera. Alla andra jämförelser är oförändrade:
-- nyare registreringstid, samma serie, samma bolag, kund, punkt och period krävs fortfarande.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;
DO $apply$
DECLARE target regprocedure; src text; updated text; attributes jsonb; change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],text,bytea)',
     $a$   -- Only a quantity difference may request correction. Environment, identity,
   -- normalized corruption and every other original error retain their checks.
   IF SQLERRM IS DISTINCT FROM 'utilts_consumption_existing_metering_conflict'
    OR v_result.value_kwh IS NOT DISTINCT FROM (v_payload->>'value_kwh')::numeric THEN RAISE; END IF;$a$,
     $b$   -- Only a quantity or quality difference may request correction. Environment, identity,
   -- normalized corruption and every other original error retain their checks.
   IF SQLERRM IS DISTINCT FROM 'utilts_consumption_existing_metering_conflict'
    OR (v_result.value_kwh IS NOT DISTINCT FROM (v_payload->>'value_kwh')::numeric
      AND v_result.quality_code IS NOT DISTINCT FROM v_payload->>'quality_code') THEN RAISE; END IF;$b$),
    ('gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],text,bytea)',
     $a$(v_payload-ARRAY['value_kwh','source_request_id',$a$,
     $b$(v_payload-ARRAY['value_kwh','quality_code','source_request_id',$b$),
    ('gridex_e66_intake.consume_e66_value_v1(uuid,uuid,text,integer,uuid,jsonb,uuid[],text,bytea)',
     $a$(sc046_old_payload-ARRAY['value_kwh','source_request_id',$a$,
     $b$(sc046_old_payload-ARRAY['value_kwh','quality_code','source_request_id',$b$),
    ('gridex_e66_intake.newer_period_owns_hour_v1(uuid,uuid)',
     $a$THEN m.value_kwh IS DISTINCT FROM (o->>'quantity')::numeric ELSE$a$,
     $b$THEN m.value_kwh IS DISTINCT FROM (o->>'quantity')::numeric OR m.quality_code IS DISTINCT FROM o->>'quality' ELSE$b$)
  ) c(signature,old_text,new_text) LOOP
    target:=change.signature::regprocedure;
    SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT src,attributes FROM pg_proc p WHERE p.oid=target;
    IF cardinality(string_to_array(src,change.old_text))<>2 THEN RAISE EXCEPTION 'e66_quality_predecessor_changed: %',change.signature; END IF;
    updated:=replace(src,change.old_text,change.new_text);
    EXECUTE replace(pg_get_functiondef(target),src,updated);
    IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=updated AND to_jsonb(p)-'prosrc'=attributes)
    THEN RAISE EXCEPTION 'e66_quality_attributes_changed: %',change.signature; END IF;
  END LOOP;
END $apply$;
COMMIT;
