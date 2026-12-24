-- r4456: PM.10, NY.63. The caller records a single effect for each
-- admitted scope. Never run its siblings again in the same invocation.
-- Builds on the version from 20261229500000.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';
DO $migration$
DECLARE
 target regprocedure:='gridex_received_sources.other_supply_scope_effect_v1(uuid,uuid,uuid,jsonb,uuid[],uuid)';
 original text;
 attributes jsonb;
 revised text;
 needle constant text:=$a$ FOR own IN SELECT o FROM jsonb_array_elements(wire->'objects') o ORDER BY o->>'point' LOOP$a$;
BEGIN
 SELECT prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,attributes FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM
    '85c11bd0544d08117cf014de0cd010be1987d0cb0ca377fb37773ba095cab04e'
    OR cardinality(string_to_array(original,needle))<>2
 THEN RAISE EXCEPTION 'z05lk_effect_source_changed'; END IF;
 revised:=replace(original,needle,$a$ IF wire->>'code'='Z05' AND reason='Z23' THEN
  SELECT o INTO STRICT own FROM jsonb_array_elements(wire->'objects') o
    WHERE o->>'point'=p_scope->>'objectId' AND o->>'identityAgency'=p_scope->>'identityAgency';
  wire:=jsonb_set(wire,'{objects}',jsonb_build_array(own));
 END IF;
$a$||needle);
 EXECUTE replace(pg_get_functiondef(target),original,revised);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE p.oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=attributes)
 THEN RAISE EXCEPTION 'z05lk_effect_properties_changed'; END IF;
END $migration$;
COMMIT;
