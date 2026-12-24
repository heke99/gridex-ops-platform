-- r4456: PM.10, NY.63
-- The national supply path still checks every accepted object. Only an
-- executed request needs the additional bilateral profile and its replay.
BEGIN;
SET LOCAL check_function_bodies=on;
SET LOCAL lock_timeout='5s';

DO $migration$
DECLARE
 target regprocedure;
 before_hash text;
 body text;
 attributes jsonb;
 object_gate constant text:=$a$wire->>'code'='Z05' AND o->>'reason'='Z23'$a$;
 accepted_gate constant text:=$a$wire->>'code'='Z05' AND own->>'reason'='Z23'$a$;
BEGIN
 PERFORM 'gridex_bilateral_prodat.own_z05lk_v1(public.ediel_messages,jsonb,boolean)'::regprocedure;
 FOR target,before_hash IN SELECT * FROM (VALUES
   ('public.ediel_require_prodat_bilateral_positive_source_v1(uuid,uuid)'::regprocedure,
    'fa4bb43e5868ac4a29cd2811aad857a3b0c46d8d88a24f12d234c302db2c0fea'),
   ('public.ediel_require_recorded_prodat_bilateral_ack_source_v1(uuid,uuid,text)'::regprocedure,
    'a0966487263d60a68bb9745433aa6541e5f310f113881fb4dc86cf04cff74e99')
 ) AS expected(signature,digest) LOOP
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT body,attributes FROM pg_proc p WHERE oid=target
   AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')=before_hash;
  -- An unexpected receipt on this source must never make the check optional.
  body:=replace(body,object_gate,object_gate||$a$ AND (
   gridex_bilateral_prodat.own_z05lk_v1(m,o,true) OR EXISTS (
     SELECT FROM gridex_bilateral_prodat.closure_end_receipts r0
     WHERE r0.company_id=m.company_id AND r0.source_message_id=m.id
   ))$a$);
  body:=replace(body,accepted_gate,accepted_gate||' AND gridex_bilateral_prodat.own_z05lk_v1(m,own,true)');
  EXECUTE body;
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid=target AND to_jsonb(p)-'prosrc'=attributes
     AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')<>before_hash)
  THEN RAISE EXCEPTION 'z05lk_ack_properties_changed: %',target; END IF;
 END LOOP;
END $migration$;
COMMIT;
