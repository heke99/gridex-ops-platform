-- r4456: 12.5, NY.42, KQ7. Keep fixed receipts and replays unchanged.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
 target regprocedure := 'public.ediel_apply_permission_source_v1(uuid,uuid,uuid,uuid)';
 original text;
 revised text;
 properties jsonb;
 selection constant text := $old$  seen:=array_append(seen,first_line);ids:=NULL;
$old$;
 refusal constant text := $new$  -- A sent CONTRL covers its original. The APERAK ledger also covers
  -- copies of the same original, but never a different object of a mixed reply.
  IF entry->>'applicationDecision'='accepted' AND (EXISTS (
   SELECT FROM gridex_ediel_ack_guide.outbound_prodat_scopes r
   JOIN public.ediel_messages a ON a.id=r.ack_message_id AND a.company_id=r.company_id
    AND a.environment=r.environment AND a.related_message_id=r.source_message_id
   WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.source_payload_sha256=canonical.source_payload_hash
    AND r.outcome='negative' AND (r.scope_kind='message' OR (r.scope_kind='object' AND r.scope_reference=first_line::text))
    AND a.direction='outbound' AND a.message_family='APERAK' AND a.message_sent_at IS NOT NULL
    AND a.status IN ('sent','provider_accepted','delivered','acknowledged')
  ) OR EXISTS (
   SELECT FROM public.ediel_messages a
   WHERE a.company_id=m.company_id AND a.environment=m.environment AND a.related_message_id=m.id
    AND a.direction='outbound' AND a.ack_outcome='negative' AND a.message_sent_at IS NOT NULL
    AND a.status IN ('sent','provider_accepted','delivered','acknowledged')
    AND (a.message_family='CONTRL' OR (a.message_family='APERAK' AND NOT EXISTS (
     SELECT FROM gridex_ediel_ack_guide.outbound_prodat_scopes r
     WHERE r.company_id=m.company_id AND r.environment=m.environment AND r.ack_message_id=a.id
    )))
  )) THEN
   manifest:=manifest||jsonb_build_array(jsonb_build_object('object',scope,'status','rejected','reason','own_application_not_accepted'));
   CONTINUE;
  END IF;
$new$;
BEGIN
 SELECT p.prosrc,to_jsonb(p)-'prosrc' INTO STRICT original,properties FROM pg_proc p WHERE oid=target;
 IF encode(sha256(convert_to(original,'UTF8')),'hex') IS DISTINCT FROM '0b24a3fec54ca9e73a235326fcfe3f9c75216a0b146bb1ed9c9d18924b42ec0e'
    OR cardinality(string_to_array(original,selection))<>2
 THEN RAISE EXCEPTION 'permission_refusal_predecessor_changed'; END IF;
 revised:=replace(original,selection,selection||refusal);
 EXECUTE replace(pg_get_functiondef(target),original,revised);
 IF NOT EXISTS(SELECT FROM pg_proc p WHERE oid=target AND p.prosrc=revised AND to_jsonb(p)-'prosrc'=properties)
 THEN RAISE EXCEPTION 'permission_refusal_postimage_changed'; END IF;
END $patch$;
COMMIT;
