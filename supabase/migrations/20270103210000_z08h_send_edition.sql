-- r4456: J10, J11. Z08H sänds med den PRODAT-utgåva som gäller på sändningsdagen, svensk tid:
-- 26.A till och med 31 mars 2027 och 27.A från 1 april 2027. Ny sändning har ingen övergång.
-- Ett osänt original från mars skrivs aldrig om. Det stoppas och handläggaren gör ett nytt underlag.
-- Regelpaketet för 27.A läggs in för sig. Saknas det stoppas Z08H från 1 april.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION gridex_ediel_source_rules.prodat_send_edition_v1(p_day date)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT CASE WHEN p_day < DATE '2027-04-01' THEN '26.A:r3' WHEN p_day >= DATE '2027-04-01' THEN '27.A:r1' END
$function$;

-- Filens egen utgåva (UNH/S009) mot sändningsdagen. Koden läses ur regelutgåvan. Före bytet nekas bara den
-- kommande utgåvan här; övriga kontroller av 26.A är oförändrade.
CREATE FUNCTION gridex_ediel_source_rules.prodat_send_wire_v1(p_day date, p_tokens jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $function$
DECLARE
 edition CONSTANT text := gridex_ediel_source_rules.prodat_send_edition_v1(p_day);
 next_type CONSTANT jsonb := '["PRODAT","D","97A","UN"]'::jsonb || (gridex_ediel_rules.param('PRODAT-VERSION-SAND', 'versioner', TIMESTAMP '2027-04-01' AT TIME ZONE 'Europe/Stockholm')->0);
BEGIN
 IF edition = '26.A:r3' THEN
  RETURN NOT EXISTS (SELECT FROM jsonb_array_elements(p_tokens) t WHERE t->>'tag' = 'UNH' AND t#>'{elements,2,4}' = next_type->4);
 ELSIF edition = '27.A:r1' THEN
  RETURN coalesce((SELECT count(*) = 1 AND bool_and(t#>'{elements,2}' = next_type) FROM jsonb_array_elements(p_tokens) t WHERE t->>'tag' = 'UNH'), false);
 END IF;
 RETURN false;
END $function$;
REVOKE ALL ON FUNCTION gridex_ediel_source_rules.prodat_send_edition_v1(date), gridex_ediel_source_rules.prodat_send_wire_v1(date, jsonb)
 FROM PUBLIC, anon, authenticated, service_role;

DO $editions$
DECLARE
 lock record;
 change jsonb;
 target regprocedure;
 original text;
 revised text;
 properties jsonb;
BEGIN
 FOR lock IN SELECT * FROM (VALUES
  ('gridex_supply_rescission.scope_v1(uuid,jsonb)',
   '3217b98a75441b230a1e82006fcdb106436151e61ebd3996dec9b6470ac7d1a0',
   jsonb_build_array(
    jsonb_build_array($old$identity text;ids uuid[];BEGIN$old$, $new$identity text;ids uuid[];send_day date;send_edition text;BEGIN$new$),
    jsonb_build_array($old$ SELECT * INTO pack FROM public.ediel_rule_packs WHERE$old$,
     $new$ send_day:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;send_edition:=gridex_ediel_source_rules.prodat_send_edition_v1(send_day);
 SELECT * INTO pack FROM public.ediel_rule_packs WHERE$new$),
    jsonb_build_array($old$guide_version='26.A' AND guide_revision='3' AND valid_from<=(clock_timestamp()::date) AND(valid_to IS NULL OR (clock_timestamp()::date)<=valid_to)$old$,
     $new$guide_version||':r'||guide_revision=send_edition AND valid_from<=send_day AND(valid_to IS NULL OR send_day<=valid_to)$new$),
    jsonb_build_array($old$'PRODAT:Z08:H:26.A:r3'$old$, $new$'PRODAT:Z08:H:'||send_edition$new$),
    jsonb_build_array($old$'PRODAT:Z05:L:26.A:r3'$old$, $new$'PRODAT:Z05:L:'||send_edition$new$))),
  ('gridex_supply_rescission.outbound_source_capability_v1(uuid,uuid,text,text,uuid)',
   '035453d13f226e3a637da3e48b7f527ef7ff97a2bfcd301ab9287a38ab7ba82e',
   jsonb_build_array(
    jsonb_build_array($old$o jsonb;profile uuid;BEGIN$old$, $new$o jsonb;profile uuid;send_day date;BEGIN$new$),
    jsonb_build_array($old$ SELECT(p->>'id')::uuid INTO profile$old$,
     $new$ send_day:=(clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date;
 IF gridex_ediel_source_rules.prodat_send_wire_v1(send_day,gridex_received_sources.wire_tokens_bounded_v1(raw,10000)) IS NOT TRUE THEN RETURN NULL;END IF;
 SELECT(p->>'id')::uuid INTO profile$new$),
    jsonb_build_array($old$'PRODAT:Z08:H:26.A:r3'$old$, $new$'PRODAT:Z08:H:'||gridex_ediel_source_rules.prodat_send_edition_v1(send_day)$new$))),
  ('gridex_outbound_dispatch.mutate_before_observed_clock_v1(jsonb)',
   '6b833fded5eee4c4e049fd588c03d02a15283221f3ce39efc6c43e196eb553c2',
   jsonb_build_array(
    jsonb_build_array($old$observed timestamptz:=clock_timestamp();business_date date;$old$, $new$observed timestamptz:=clock_timestamp();business_date date;edition text;$new$),
    jsonb_build_array($old$ business_date:=(observed AT TIME ZONE 'Europe/Stockholm')::date;$old$,
     $new$ business_date:=(observed AT TIME ZONE 'Europe/Stockholm')::date;
 edition:=gridex_ediel_source_rules.prodat_send_edition_v1(business_date);$new$),
    jsonb_build_array($old$m.rule_profile_key='PRODAT:Z08:LK:26.A:r3'$old$,
     $new$m.rule_profile_key='PRODAT:Z08:LK:'||edition AND gridex_ediel_source_rules.prodat_send_wire_v1(business_date,tokens)$new$),
    jsonb_build_array($old$  IF m.direction IS DISTINCT FROM 'outbound' OR m.message_standard$old$,
     $new$  -- Orsaken till handläggaren när ett original från mars ligger kvar efter bytet.
  IF edition='27.A:r1' AND m.rule_profile_key IN('PRODAT:Z08:H:26.A:r3','PRODAT:Z08:LK:26.A:r3') THEN
   -- Är samma original redan utlämnat lämnas bara det sparade beskedet. Inget sänds igen.
   IF o.message_id IS NOT NULL AND o.company_id=c AND o.environment=env AND o.payload_hash=m.immutable_payload_hash AND o.raw_payload=m.raw_payload THEN
    SELECT * INTO r FROM gridex_outbound_dispatch.reservations WHERE message_id=mid FOR UPDATE;
    IF FOUND AND r.state<>'released' THEN
     SELECT ev.* INTO e FROM gridex_outbound_dispatch.events ev JOIN gridex_outbound_dispatch.witnesses w ON w.event_id=ev.id
      WHERE ev.attempt_id=r.attempt_id AND ev.kind='provider_result' AND ev.facts->>'classification'='accepted';
     RETURN jsonb_build_object('scoped',true,'proceed',false,'state',r.state,
      'acceptedReceipt',CASE WHEN e.id IS NOT NULL THEN (e.facts->'provider')||jsonb_build_object('observedAt',e.observed_at) ELSE NULL END);
    END IF;
   END IF;
   RAISE EXCEPTION 'outbound_dispatch_prodat_edition_expired' USING ERRCODE='23514',HINT='Meddelandet är skrivet med PRODAT 26.A, som inte får sändas från den 1 april 2027. Gör ett nytt underlag med 27.A.';
  END IF;
  IF m.direction IS DISTINCT FROM 'outbound' OR m.message_standard$new$),
    jsonb_build_array($old$m.rule_profile_key IS DISTINCT FROM 'PRODAT:Z08:H:26.A:r3'$old$,
     $new$m.rule_profile_key IS DISTINCT FROM 'PRODAT:Z08:H:'||edition
  OR gridex_ediel_source_rules.prodat_send_wire_v1(business_date,tokens) IS NOT TRUE$new$),
    jsonb_build_array($old$pack.guide_version='26.A' AND pack.guide_revision='3'$old$, $new$pack.guide_version||':r'||pack.guide_revision=edition$new$),
    jsonb_build_array($old$   UPDATE gridex_outbound_dispatch.reservations SET state='provider_call_entered' WHERE message_id=mid;$old$,
     $new$   -- Dygnet kan ha bytts sedan försöket förbereddes. Då har inget lämnats ut och försöket kan släppas.
   IF NOT EXISTS(SELECT FROM gridex_outbound_dispatch.originals sealed WHERE sealed.message_id=mid AND sealed.facts->>'profileKey'
     ='PRODAT:Z08:H:'||gridex_ediel_source_rules.prodat_send_edition_v1((clock_timestamp() AT TIME ZONE 'Europe/Stockholm')::date))
   THEN RAISE EXCEPTION 'outbound_dispatch_prodat_edition_expired' USING ERRCODE='23514',HINT='PRODAT-utgåvan byttes innan meddelandet lämnades ut. Gör ett nytt underlag med den utgåva som gäller.'; END IF;
   UPDATE gridex_outbound_dispatch.reservations SET state='provider_call_entered' WHERE message_id=mid;$new$))),
  -- Läsningen visar historik från båda utgåvorna, oavsett dag.
  ('gridex_outbound_dispatch.readset_v1(uuid,text,uuid,jsonb)',
   'fdf808dc7c56f873c15bed0d347caacb952322ea76e3f42021ff47fb683ad96f',
   jsonb_build_array(
    jsonb_build_array($old$m.rule_profile_key='PRODAT:Z08:H:26.A:r3'$old$, $new$m.rule_profile_key IN('PRODAT:Z08:H:26.A:r3','PRODAT:Z08:H:27.A:r1')$new$)))
 ) AS v(signature, before_hash, changes)
 LOOP
  target := lock.signature::regprocedure;
  SELECT p.prosrc, to_jsonb(p) - 'prosrc' INTO STRICT original, properties FROM pg_proc p WHERE p.oid = target;
  IF encode(sha256(convert_to(original, 'UTF8')), 'hex') <> lock.before_hash THEN
   RAISE EXCEPTION 'z08h_send_edition_source_changed:%', lock.signature;
  END IF;
  revised := original;
  FOR change IN SELECT value FROM jsonb_array_elements(lock.changes) LOOP
   IF cardinality(string_to_array(original, change->>0)) <> 2 THEN
    RAISE EXCEPTION 'z08h_send_edition_fragment_changed:%', lock.signature;
   END IF;
   revised := replace(revised, change->>0, change->>1);
  END LOOP;
  EXECUTE replace(pg_get_functiondef(target), original, revised);
  IF NOT EXISTS (SELECT FROM pg_proc p WHERE p.oid = target AND p.prosrc = revised AND to_jsonb(p) - 'prosrc' = properties) THEN
   RAISE EXCEPTION 'z08h_send_edition_properties_changed:%', lock.signature;
  END IF;
 END LOOP;
END $editions$;
COMMIT;
