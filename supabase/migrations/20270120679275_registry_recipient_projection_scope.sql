-- Privat prov av saknad gemensam registrering. Använder endast den
-- publicerade nätägarens eget underlag och ett färskt offentligt svar.
-- Sökningen utförs separat genom ordinarie TR.15-flöde. Denna funktion
-- gör aldrig kataloganrop och hela projektionen återställs före retur.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE OR REPLACE FUNCTION public.ediel_registry_recipient_candidates_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_family text,p_snapshot jsonb,p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 hit record; answer record; item record; result jsonb; seen text[]:='{}';
 checked_at timestamptz; projection jsonb; first_read boolean; fp text; certificate_der bytea;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 first_read:=p_snapshot IS NULL AND p_expected IS NULL;
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999') AND p_family='PRODAT'
     AND (first_read OR (jsonb_typeof(p_snapshot)='object' AND jsonb_typeof(p_expected)='object'
        AND octet_length(p_snapshot::text)<=20971520 AND octet_length(p_expected::text)<=20971520))
 ) IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT x.*,s.plan_id INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
   AND a.ediel_id=p_receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
   AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family=p_family
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e);
 IF gridex_registry_import.published_route_hold_v1(p_company_id,p_route_id,hit.owner_id,hit.plan_id) IS NOT NULL
 THEN RETURN NULL; END IF;
 LOCK TABLE public.platform_actor_certificates,gridex_certificate_trust.directory_searches,
   public.ediel_certificates IN SHARE MODE NOWAIT;
 -- Den gamla posten för ett annat Ediel-id får varken läsas som källa
 -- eller uppdateras. Gamla spärrar för samma mottagare går till kontroll.
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver
    AND (c.company_id IS NULL OR c.company_id=p_company_id)
    AND c.environment='production' AND c.usage='outbound_recipient')
 THEN RETURN NULL; END IF;
 checked_at:=clock_timestamp();
 -- TR.15 gäller per adress för hela plattformen. Kräver ett eget
 -- plattformskvitto även när söktjänsten återanvände ett offentligt svar.
 -- Visa endast plattformens kvitto, aldrig den som först frågade.
 SELECT receipt.id,a.certificates,a.requested_at INTO STRICT answer
 FROM gridex_certificate_trust.directory_searches a
 CROSS JOIN LATERAL (
    SELECT r.id FROM gridex_certificate_trust.directory_searches r
    WHERE r.company_id IS NULL AND r.address=hit.address
      AND ((r.id=a.id AND r.answered_by IS NULL AND r.result='found')
        OR (a.company_id IS NOT NULL AND r.answered_by=a.id AND r.result='reused'
          AND r.requested_at BETWEEN a.requested_at AND checked_at
          AND r.completed_at BETWEEN r.requested_at AND checked_at AND r.certificates='[]'::jsonb))
    ORDER BY r.requested_at,r.id LIMIT 1
 ) receipt
 WHERE a.address=hit.address AND a.answered_by IS NULL
   AND a.requested_at=(SELECT max(b.requested_at) FROM gridex_certificate_trust.directory_searches b
                       WHERE b.address=hit.address AND b.answered_by IS NULL)
   AND a.result='found' AND a.requested_at>checked_at-interval '1 hour'
   AND a.completed_at BETWEEN a.requested_at AND checked_at
   AND jsonb_array_length(a.certificates) BETWEEN 1 AND 16;
 -- Ett katalogsvar för en delad adress är bara kontrollmaterial. Säker
 -- koppling kräver också både nätägarens aktörs-id och dess eget Ediel-id.
 BEGIN
   FOR item IN SELECT c.* FROM public.platform_actor_certificates c
     WHERE (c.actor_id=hit.actor_id OR c.ediel_id=p_receiver)
       AND c.environment='production' AND c.purpose='encryption'
       AND (c.valid_to IS NULL OR c.valid_to>checked_at)
       AND (c.valid_from IS NULL OR c.valid_from<=checked_at)
     ORDER BY c.id
   LOOP
     -- Samma vägkrav på varje aktuellt blad som i rapporten och vid registrering.
     -- GX273 ska nå anroparen även när en annan väg upptäcks under projektionen.
     IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
       WHERE item.metadata ? k AND item.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
     THEN RAISE EXCEPTION 'directory_actor_route_changed' USING ERRCODE='GX273'; END IF;
     IF (item.actor_id=hit.actor_id AND item.ediel_id=p_receiver AND item.certificate_type='smime'
        AND item.source='expisoft_ldap' AND item.status IN ('valid','expires_soon')
        AND item.valid_from<=checked_at AND item.valid_to>checked_at
        AND jsonb_typeof(item.metadata)='object'
        AND lower(item.metadata->>'lookupEmail')=hit.address
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
          WHERE item.metadata ? k AND item.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
          WHERE item.metadata ? k AND (jsonb_typeof(item.metadata->k) IS DISTINCT FROM 'string'
            OR lower(item.metadata->>k) IS DISTINCT FROM hit.address))
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
          WHERE item.metadata ? k AND (jsonb_typeof(item.metadata->k) NOT IN ('string','null')
            OR lower(btrim(item.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
              'archived','deleted','mismatch','not_yet_valid')))
        AND octet_length(item.raw_certificate_pem) BETWEEN 1 AND 1048576
        AND gridex_certificate_trust.platform_public_pem_v1(item.raw_certificate_pem,false))
     IS NOT TRUE THEN RAISE EXCEPTION 'registry_candidate_input_mismatch' USING ERRCODE='GX269'; END IF;
     certificate_der:=decode(regexp_replace(split_part(split_part(item.raw_certificate_pem,
       '-----BEGIN CERTIFICATE-----',2),'-----END',1),'\s','','g'),'base64');
     fp:=encode(sha256(certificate_der),'hex');
     IF fp IS DISTINCT FROM lower(replace(item.fingerprint_sha256,':','')) OR fp=ANY(seen)
       OR (SELECT count(*) FROM jsonb_array_elements_text(answer.certificates) raw
           WHERE decode(raw,'base64')=certificate_der)<>1
     THEN RAISE EXCEPTION 'registry_candidate_evidence_mismatch' USING ERRCODE='GX269'; END IF;
     seen:=array_append(seen,fp);
     INSERT INTO public.ediel_certificates(
       id,company_id,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,
       certificate_type,message_family,message_type,source,certificate_fingerprint,fingerprint_sha256,
       public_certificate_pem,valid_from,valid_to,certificate_valid_from,certificate_valid_to,
       status,encryption_status,secret_reference,metadata)
     VALUES(item.id,NULL,'platform_shared','production','outbound_recipient','encryption',p_receiver,hit.subaddress,
       'smime','PRODAT','PRODAT','expisoft_ldap',upper(fp),upper(fp),item.raw_certificate_pem,
       item.valid_from,item.valid_to,item.valid_from,item.valid_to,'active','valid','public://ediel-certificates/'||fp,
       jsonb_build_object('lookupMail',hit.address,'ownerEdielId',p_receiver,'edifactPartyId',p_receiver,
           'publicCertificateOnly',true,'crlStatus','not_checked'));
   END LOOP;
   IF cardinality(seen)=jsonb_array_length(answer.certificates)
      AND answer.requested_at>clock_timestamp()-interval '1 hour'
   THEN
     projection:=jsonb_build_object('searchId',answer.id,'fingerprints',to_jsonb(seen));
     IF first_read THEN
        result:=public.ediel_registry_recipient_comparison_v1(
          p_actor_user_id,p_company_id,p_route_id,p_receiver,p_family,NULL,NULL);
        IF result IS NOT NULL THEN result:=jsonb_build_object('projection',projection,'snapshot',result); END IF;
     ELSIF p_snapshot->'projection'=projection AND p_snapshot-ARRAY['projection','snapshot']='{}'::jsonb
        AND jsonb_typeof(p_snapshot->'snapshot')='object' THEN
        result:=public.ediel_registry_recipient_comparison_v1(
          p_actor_user_id,p_company_id,p_route_id,p_receiver,p_family,p_snapshot->'snapshot',p_expected);
     END IF;
   END IF;
   RAISE EXCEPTION 'registry_candidate_projection_complete' USING ERRCODE='GX268';
 EXCEPTION WHEN SQLSTATE 'GX268' THEN NULL;
 END;
 IF answer.requested_at<=clock_timestamp()-interval '1 hour' THEN RETURN NULL; END IF;
 RETURN result;
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception OR lock_not_available OR integrity_constraint_violation
 OR SQLSTATE 'GX269' THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb,jsonb) TO service_role;
COMMIT;
