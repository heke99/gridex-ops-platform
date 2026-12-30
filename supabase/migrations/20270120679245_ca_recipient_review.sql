-- Endast förhandsprövning. Inget skrivs, publiceras eller får sändrätt.
-- En tidigare verifierad registerväg kan jämföras med filbeslutets exakta
-- väg. Vid publicering ändras registerbilden. Då ska en separat kontroll
-- kräva den faktiskt publicerade, oföränderliga källan även vid köhantering.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Samma JSON-strängarray som routeDigest i registryPublicationPlan.ts.
-- array_to_json ger kompakta avgränsare utan att byta ut tecken i fälten.
CREATE FUNCTION gridex_certificate_trust.ca_route_digest_v1(p_receiver text,r public.platform_actor_routes)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(array_to_json(ARRAY['gridex/registry-route/v1',p_receiver,r.registry_market,
   r.environment,r.message_family,r.communication_type,r.communication_address,r.subaddress,r.party_id,
   r.party_id_qualifier,r.party_id_responsible,r.interchange_party_id,r.interchange_id_qualifier,
   r.application_reference,r.edi_charset,r.edi_syntax])::text,'UTF8')),'hex')
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.ca_route_digest_v1(text,public.platform_actor_routes)
 FROM PUBLIC,anon,authenticated,service_role;

-- Samma ögonblicksbild för källurval, spärrar, rötter, blad och kontroll av hela mängden.
CREATE FUNCTION gridex_certificate_trust.ca_recipient_preview_v1(p_receiver text,p_snapshot text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 file record; roots jsonb; fingerprints jsonb; binding jsonb; result jsonb; checked_at timestamptz:=clock_timestamp();
BEGIN
 -- Endast den senaste beslutade filen när ingen nyare eller motstridig uppladdning finns.
 SELECT d.id,d.source_sha256,d.plan_sha256,d.generated_at,v.review_plan->'publication' AS plan
 INTO STRICT file
 FROM gridex_registry_import.xml_file_decisions d
 JOIN gridex_registry_import.xml_previews v ON v.id=d.preview_id AND v.actor_user_id=d.actor_user_id
 WHERE v.source_sha256=d.source_sha256 AND v.plan_sha256=d.plan_sha256
   AND v.snapshot_sha256=d.snapshot_sha256 AND d.snapshot_sha256=p_snapshot
   AND v.source_sha256=encode(sha256(v.source_bytes),'hex')
   AND v.plan_sha256=encode(sha256(convert_to(v.review_plan::text,'UTF8')),'hex')
   AND v.generated_at=d.generated_at AND d.generated_at>=timestamptz '2026-12-27 15:52:55+00'
   AND v.generated_at<=v.received_at AND v.received_at<=d.approved_at AND d.approved_at<=checked_at
   AND v.review_plan->'version'='1'::jsonb AND jsonb_typeof(v.review_plan->'rows')='array'
   AND v.review_plan->'rows'<>'[]'::jsonb AND jsonb_typeof(v.review_plan->'publication')='object'
   AND NOT EXISTS(SELECT FROM gridex_registry_import.xml_previews n
     WHERE n.generated_at>v.generated_at OR (n.generated_at=v.generated_at AND n.source_sha256<>v.source_sha256)
       OR (n.source_sha256=v.source_sha256 AND n.received_at>=v.received_at
          AND (n.snapshot_sha256<>v.snapshot_sha256 OR n.plan_sha256<>v.plan_sha256)))
   AND NOT EXISTS(SELECT FROM gridex_registry_import.batches b WHERE b.created_at>=v.received_at OR b.source_sha256=v.source_sha256);
 PERFORM gridex_registry_import.validate_publication_plan_v1(file.plan);
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(file.plan->'entries') e WHERE e->>'edielId'=p_receiver
   AND e->>'role'='grid_owner' AND e->>'status'='candidate' AND e->'reasons'='[]'::jsonb)
 THEN RAISE EXCEPTION 'ca_recipient_xml_role_held'; END IF;

 SELECT jsonb_agg(jsonb_build_object('decisionId',d.id,'version',d.version,'rootSha256',d.root_sha256) ORDER BY d.version)
 INTO roots FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations r WHERE r.decision_id=d.id)
 HAVING count(*)=count(DISTINCT d.version);
 IF roots IS NULL THEN RAISE EXCEPTION 'ca_recipient_active_root_required'; END IF;

 -- Samma fullständighetsurval som 79093. Ingen filtrering på vald familj, adress eller blad.
 SELECT jsonb_agg(gridex_certificate_trust.certificate_fingerprint_v1(c) ORDER BY c.id)
 INTO fingerprints FROM public.ediel_certificates c
 WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production' AND c.owner_ediel_id=p_receiver
   AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
   AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
   AND greatest(c.valid_from,c.certificate_valid_from)<=now() AND least(c.valid_to,c.certificate_valid_to)>now()
 HAVING bool_and((greatest(c.valid_from,c.certificate_valid_from)<=checked_at
   AND least(c.valid_to,c.certificate_valid_to)>checked_at
   AND gridex_certificate_trust.recipient_revocation_known_v1(NULL,c) IS FALSE) IS TRUE);
 IF fingerprints IS NULL THEN RAISE EXCEPTION 'ca_recipient_current_set_required'; END IF;
 binding:=gridex_certificate_trust.platform_recipient_binding_v1(p_receiver,fingerprints,false);
 IF binding IS NULL OR jsonb_array_length(binding->'recipients') IS DISTINCT FROM jsonb_array_length(fingerprints)
    OR NOT EXISTS(SELECT FROM public.platform_market_actors a
         WHERE a.id::text=binding->>'actorId' AND a.status='active' AND a.match_status='verified'
           AND a.country_code='SE' AND (a.metadata->>'market' IS NULL OR a.metadata->>'market'='EL'))
    OR (SELECT count(*) FROM public.platform_actor_identifiers i
         WHERE lower(i.identifier_type) IN ('edielid','ediel_id') AND btrim(i.identifier_value)=p_receiver)<>1
 THEN RAISE EXCEPTION 'ca_recipient_binding_required'; END IF;

 -- En spärrad XML-väg får aldrig följa med svaret. En kandidat med en
 -- annan adress eller underadress får aldrig ersättas av en äldre väg.
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(binding->'routes'))
    OR EXISTS(
     SELECT FROM jsonb_array_elements(binding->'routes') t WHERE NOT EXISTS(
      SELECT FROM public.platform_actor_routes r JOIN jsonb_array_elements(file.plan->'routes') q
       ON q->>'edielId'=p_receiver AND q->>'family'=r.message_family AND q->>'status'='candidate'
       AND q->>'routeSha256'=gridex_certificate_trust.ca_route_digest_v1(p_receiver,r)
      WHERE r.id::text=t->>'registryId' AND r.actor_id::text=binding->>'actorId'
       AND r.registry_market='EL' AND r.environment='production' AND r.message_family=t->>'family'
       AND lower(r.communication_address) NOT LIKE '%@ediel.se'
       AND (r.message_family<>'PRODAT' OR EXISTS(
        SELECT FROM jsonb_array_elements(binding->'recipients') x WHERE x->'registryIds' ? r.id::text))))
    OR EXISTS(
      SELECT FROM jsonb_array_elements(file.plan->'routes') q
      WHERE q->>'edielId'=p_receiver AND q->>'status'='candidate'
       AND NOT EXISTS(SELECT FROM jsonb_array_elements(binding->'routes') t WHERE t->>'family'=q->>'family'))
 THEN RAISE EXCEPTION 'ca_recipient_route_held'; END IF;

 result:=jsonb_build_object('receiverEdielId',p_receiver,'environment','production','previewOnly',true,
   'sendAuthorized',false,'fileDecisionId',file.id,'sourceSha256',file.source_sha256,'planSha256',file.plan_sha256,
   'snapshotSha256',p_snapshot,'generatedAt',file.generated_at,'roots',roots,'binding',binding);
 RETURN result||jsonb_build_object('reviewSha256',encode(sha256(convert_to(result::text,'UTF8')),'hex'));
EXCEPTION WHEN no_data_found OR too_many_rows THEN RAISE EXCEPTION 'ca_recipient_current_file_decision_required';
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.ca_recipient_preview_v1(text,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.ediel_ca_recipient_review_v1(p_actor_user_id uuid,p_receiver text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE snapshot text;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_receiver ~ '^[0-9]{5}$') IS NOT TRUE THEN RAISE EXCEPTION 'ca_recipient_id_required'; END IF;
 IF to_regclass('gridex_registry_import.xml_file_decisions') IS NULL
    OR to_regclass('gridex_registry_import.xml_previews') IS NULL
    OR to_regprocedure('gridex_registry_import.validate_publication_plan_v1(jsonb)') IS NULL
    OR to_regprocedure('public.ediel_registry_review_snapshot_v1(uuid)') IS NULL
 THEN RAISE EXCEPTION 'ca_recipient_review_unavailable'; END IF;
 snapshot:=public.ediel_registry_review_snapshot_v1(p_actor_user_id)->>'snapshotHash';
 RETURN gridex_certificate_trust.ca_recipient_preview_v1(p_receiver,snapshot);
END $$;
REVOKE ALL ON FUNCTION public.ediel_ca_recipient_review_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_ca_recipient_review_v1(uuid,text) TO service_role;
COMMIT;
