-- Privat arbetsnummer. Återställ enbart saknat lookupEmail på befintligt
-- aktörsblad. Under ett prov återställs hela förändringen. Beständig
-- komplettering får ske endast i samma transaktion som godkänd PKIX
-- och den fullständiga, versionsbundna mottagarregistreringen.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_certificate_trust.project_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text
) RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 hit record; source_id uuid; confirmed jsonb; scope jsonb; changed uuid[];
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 LOCK TABLE public.platform_actor_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE gridex_certificate_trust.directory_searches IN SHARE MODE NOWAIT;
 SELECT x.* INTO STRICT hit FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 WHERE x.route_id=p_route_id AND x.family='PRODAT';
 SELECT s.id INTO STRICT source_id FROM gridex_certificate_trust.directory_searches s
 WHERE s.address=hit.address AND s.answered_by IS NULL
   AND s.requested_at=(SELECT max(t.requested_at) FROM gridex_certificate_trust.directory_searches t
                        WHERE t.address=hit.address AND t.answered_by IS NULL);
 confirmed:=public.ediel_registry_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,source_id);
 scope:=confirmed->'scope';
 IF (scope->>'actorId'=hit.actor_id::text AND scope->>'receiverEdielId'=p_receiver
     AND scope->>'address'=hit.address AND scope->>'ownerId'=hit.owner_id::text
     AND scope->>'routeId'=p_route_id::text AND scope->>'companyId'=p_company_id::text
     AND confirmed#>>'{answer,result}'='found'
     AND jsonb_array_length(confirmed#>'{answer,certificates}') BETWEEN 1 AND 16)
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_current_proof_required'; END IF;

 -- Samma offentliga DER i aktörens egen post och på exakt denna adress.
 -- Stoppad post, motstridigt id, annan registrerad adress eller annan
 -- tidigare väg går till granskning. Inget blad skapas eller återaktiveras.
 IF EXISTS(
    SELECT FROM public.platform_actor_certificates c
    WHERE (c.actor_id=hit.actor_id OR c.ediel_id=p_receiver)
      AND c.environment='production' AND c.purpose='encryption'
      AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp())
      AND (c.valid_to IS NULL OR c.valid_to>clock_timestamp())
      AND (c.actor_id=hit.actor_id AND c.ediel_id=p_receiver
        AND jsonb_typeof(c.metadata)='object'
        AND coalesce(c.metadata->>'ownerEdielId',p_receiver)=p_receiver
        AND coalesce(c.metadata->>'owner_ediel_id',p_receiver)=p_receiver
        AND coalesce(lower(c.metadata->>'lookupMail'),hit.address)=hit.address
        AND coalesce(lower(c.metadata->>'lookupEmail'),hit.address)=hit.address
        AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.metadata->>'crlStatus',c.metadata->>'crl_status']) state
          WHERE lower(btrim(state)) IN ('revoked','invalid','suspended','inactive','validation_failed','archived','deleted','mismatch','not_yet_valid')))
          IS NOT TRUE
 ) THEN RAISE EXCEPTION 'directory_actor_evidence_conflict'; END IF;
 WITH amended AS (
   UPDATE public.platform_actor_certificates c
   SET metadata=c.metadata||jsonb_build_object('lookupEmail',hit.address),updated_at=clock_timestamp()
   WHERE c.actor_id=hit.actor_id AND c.ediel_id=p_receiver AND c.environment='production'
     AND c.purpose='encryption' AND c.certificate_type='smime' AND c.source='expisoft_ldap'
     AND c.status IN ('valid','expires_soon') AND c.valid_from<=clock_timestamp() AND c.valid_to>clock_timestamp()
     AND jsonb_typeof(c.metadata)='object' AND NOT c.metadata ? 'lookupEmail'
     AND coalesce(c.metadata->>'routeId',p_route_id::text)=p_route_id::text
     AND coalesce(c.metadata->>'ownerEdielId',p_receiver)=p_receiver
     AND coalesce(c.metadata->>'owner_ediel_id',p_receiver)=p_receiver
     AND coalesce(lower(c.metadata->>'lookupMail'),hit.address)=hit.address
     AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.metadata->>'crlStatus',c.metadata->>'crl_status']) state
          WHERE lower(btrim(state)) IN ('revoked','invalid','suspended','inactive','validation_failed'))
     AND gridex_certificate_trust.platform_public_pem_v1(c.raw_certificate_pem,false)
     AND (SELECT count(*) FROM jsonb_array_elements_text(confirmed#>'{answer,certificates}') der
          WHERE decode(der,'base64')=decode(split_part(split_part(c.raw_certificate_pem,
              '-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')
          AND lower(replace(c.fingerprint_sha256,':',''))=encode(sha256(decode(der,'base64')),'hex'))=1
   RETURNING c.id
 )
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO changed FROM amended;
 RETURN changed;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.project_recipient_lookup_v1(uuid,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.ediel_registry_recipient_lookup_projection_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_family text,p_snapshot jsonb,p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE result jsonb; changed uuid[];
BEGIN
 IF p_family IS DISTINCT FROM 'PRODAT' THEN RETURN NULL; END IF;
 BEGIN
   changed:=gridex_certificate_trust.project_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver);
   IF p_snapshot IS NOT NULL AND (
      p_snapshot#>>'{projection,method}'='lookup-v1' AND p_snapshot#>'{projection,metadataRepairs}'=to_jsonb(changed))
      IS NOT TRUE THEN RAISE EXCEPTION 'directory_projection_scope_changed'; END IF;
   result:=public.ediel_registry_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
      p_family,p_snapshot#-'{projection,method}'#-'{projection,metadataRepairs}',p_expected);
   IF p_snapshot IS NULL AND result IS NOT NULL THEN
     result:=jsonb_set(result,'{projection}',(result->'projection')||jsonb_build_object(
        'method','lookup-v1','metadataRepairs',changed));
   END IF;
   RAISE EXCEPTION 'directory_projection_complete' USING ERRCODE='GX272';
 EXCEPTION WHEN SQLSTATE 'GX272' THEN NULL;
 END;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_lookup_projection_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_lookup_projection_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 TO service_role;

CREATE FUNCTION public.ediel_register_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE receipt jsonb; changed uuid[]; audit_id uuid;
BEGIN
 -- Ett gammalt kvitto kan läsas igen men ger aldrig rätt att ändra metadata.
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,NULL);
 IF receipt IS NOT NULL OR p_verified IS NULL THEN RETURN receipt; END IF;
 changed:=gridex_certificate_trust.project_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver);
 IF (p_verified#>>'{candidate,projection,method}'='lookup-v1'
    AND p_verified#>'{candidate,projection,metadataRepairs}'=to_jsonb(changed)) IS NOT TRUE
 THEN RAISE EXCEPTION 'directory_registration_scope_changed'; END IF;
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,
    p_verified#-'{candidate,projection,method}'#-'{candidate,projection,metadataRepairs}');
 IF (receipt->>'evidenceSha256'=p_evidence_sha256 AND receipt->>'registrationId' IS NOT NULL
    AND NOT EXISTS(SELECT FROM unnest(changed) k WHERE NOT EXISTS(
      SELECT FROM gridex_certificate_trust.registry_recipient_registrations r
      CROSS JOIN LATERAL jsonb_array_elements(r.leaves) v
      WHERE r.id::text=receipt->>'registrationId' AND r.evidence_sha256=p_evidence_sha256
        AND r.registered_by=p_actor_user_id AND r.company_id=p_company_id AND r.route_id=p_route_id
        AND r.receiver_ediel_id=p_receiver AND v->>'id'=k::text)))
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_registration_receipt_required'; END IF;
 IF cardinality(changed)>0 THEN
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,
       actor_type,request_id,correlation_id,resource_type,resource_id)
   VALUES(NULL,p_actor_user_id,'platform_actor_certificates',receipt->>'registrationId',
       'registry_recipient_lookup_email_completed',
       jsonb_build_object('routeId',p_route_id,'receiverEdielId',p_receiver,'actorCertificateIds',changed,
          'registrationId',receipt->>'registrationId','evidenceSha256',p_evidence_sha256),
       'user',gen_random_uuid()::text,receipt->>'registrationId','platform_actor_certificates',receipt->>'registrationId')
   RETURNING id INTO STRICT audit_id;
 END IF;
 RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb) TO service_role;
COMMIT;
