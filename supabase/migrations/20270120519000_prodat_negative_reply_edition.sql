-- r4456: VD-02, J10, J11. Keep the original edition and its receipt unchanged.
BEGIN;
SET LOCAL check_function_bodies = on;
SET LOCAL lock_timeout = '5s';

-- Only the last component of the APERAK type follows the reply date.
-- A historical scope read for 311 reconstructs m from raw bytes, without an
-- id. Only an exact, consumed, sent response to this source can supply a
-- historical instant. Never trust a timestamp supplied in an input record.
CREATE FUNCTION gridex_ediel_header_negative_birth.reply_profile_v1(m public.ediel_messages, profile jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog AS $$
DECLARE
 at_time timestamptz;
 codes jsonb;
BEGIN
 IF jsonb_typeof(profile) IS DISTINCT FROM 'array' OR jsonb_array_length(profile)<>5
    OR profile-4 IS DISTINCT FROM '["APERAK","D","96A","UN"]'::jsonb THEN
  RAISE EXCEPTION 'assigned_prodat_negative_ack_scope_required';
 END IF;
 at_time:=(SELECT a.message_sent_at
 FROM public.ediel_messages a
 JOIN gridex_ediel_common_header.negative_consumptions c
   ON c.ack_message_id=a.id AND c.company_id=a.company_id AND c.environment=a.environment
 JOIN gridex_ediel_common_header.negative_witnesses w
   ON w.id=c.witness_id AND w.company_id=c.company_id AND w.environment=c.environment
   AND w.source_message_id=a.related_message_id AND w.payload_sha256=c.payload_sha256
 WHERE a.company_id=m.company_id AND a.environment=m.environment AND a.related_message_id=m.related_message_id
   AND a.direction='outbound' AND a.message_family='APERAK' AND a.message_code='APERAK'
   AND a.message_sent_at IS NOT NULL AND (m.id IS NULL OR a.id=m.id)
   AND a.raw_payload=m.raw_payload AND c.payload_sha256=encode(sha256(convert_to(m.raw_payload,'UTF8')),'hex')
   AND a.execution_context_snapshot->>'prodatCommonHeaderNegativeWitnessId'=w.id::text);
 at_time:=coalesce(at_time,clock_timestamp());
 codes:=gridex_ediel_rules.param('PRODAT-VERSION-SAND','versioner',at_time);
 IF (jsonb_array_length(codes)=1 AND jsonb_typeof(codes->0)='string'
     AND codes->>0 ~ '^[A-Z0-9]{1,6}$'
     AND gridex_ack_authority.prodat_original_edition_v1(m.raw_payload,'APERAK')=
         gridex_ediel_source_rules.prodat_send_edition_v1((at_time AT TIME ZONE 'Europe/Stockholm')::date)) IS NOT TRUE THEN
  RAISE EXCEPTION 'assigned_prodat_negative_ack_scope_required';
 END IF;
 RETURN jsonb_set(profile,'{4}',codes->0,false);
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_header_negative_birth.reply_profile_v1(public.ediel_messages,jsonb)
 FROM PUBLIC, anon, authenticated, service_role;

DO $migration$
DECLARE
 target constant regprocedure:='gridex_ediel_header_negative_birth.assert_ack_v1(public.ediel_messages,jsonb)'::regprocedure;
 old_check constant text:=$old$h->2 IS DISTINCT FROM e#>'{familyEdition,sourceProjection,catalog,ackConstraints,technicalProfile}'$old$;
 new_check constant text:=$new$h->2 IS DISTINCT FROM gridex_ediel_header_negative_birth.reply_profile_v1(m,e#>'{familyEdition,sourceProjection,catalog,ackConstraints,technicalProfile}')$new$;
 definition text;
 metadata jsonb;
BEGIN
 SELECT pg_get_functiondef(p.oid), to_jsonb(p)-'prosrc' INTO STRICT definition,metadata
 FROM pg_proc p WHERE oid=target AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='2dd44334566e9e0d4fae7ee4afd227906f2a53c00ae053fc136d3d2c2ea51435';
 IF cardinality(string_to_array(definition,old_check))<>2 THEN RAISE EXCEPTION 'unexpected_negative_ack_profile'; END IF;
 EXECUTE replace(definition,old_check,new_check);
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid=target) IS DISTINCT FROM metadata THEN
  RAISE EXCEPTION 'negative_ack_metadata_changed';
 END IF;
END $migration$;
COMMIT;
