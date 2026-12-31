-- Nätägare som redan har certifikat ska kunna kontrolleras och få samma
-- registreringskvitto, utan nya certifikatrader. Tidigare hoppades de över och
-- fick aldrig något kvitto. Hela den sparade uppsättningen måste vara exakt den
-- som katalogen svarar för vägens adress, med samma kedje- och listkontroll.
-- En gammal sökadress av formen Ediel-id@ediel.se rättas bara när katalogen har
-- svarat med exakt samma certifikat för vägens adress och samma aktör äger det.
-- Det gamla värdet sparas på raden och i granskningsloggen.
-- Spärrade, avvikande och bolagsägda rader går fortfarande till granskning.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- none: inget att ta hänsyn till, högst certifikat som har gått ut utan spärr.
-- current: minst ett gemensamt certifikat gäller och ingen rad är oklar.
CREATE FUNCTION gridex_certificate_trust.existing_recipient_v1(p_receiver text,p_company uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN coalesce(bool_or(NOT x.ended AND NOT x.current),false) THEN 'review'
  WHEN coalesce(bool_or(x.current),false) THEN 'current' ELSE 'none' END
 FROM (SELECT s.clean AND t.ends<=clock_timestamp() ended,
   (s.clean AND t.starts<=clock_timestamp() AND t.ends>clock_timestamp() AND NOT c.needs_verification
    AND c.purpose IN ('encryption','both')
    AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical')) IS TRUE current
  FROM public.ediel_certificates c
  CROSS JOIN LATERAL (SELECT greatest(c.valid_from,c.certificate_valid_from) starts,least(c.valid_to,c.certificate_valid_to) ends) t
  CROSS JOIN LATERAL (SELECT c.company_id IS NULL AND c.scope='platform_shared' AND NOT EXISTS(
    SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) q
    WHERE lower(btrim(q,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed','archived','deleted',
      'mismatch','pending_identifier')) clean) s
  WHERE c.owner_ediel_id=p_receiver AND (c.company_id IS NULL OR c.company_id=p_company)
   AND c.environment='production' AND c.usage='outbound_recipient') x
$$;
CREATE FUNCTION gridex_certificate_trust.existing_leaves_v1(p_receiver text)
RETURNS SETOF public.ediel_certificates LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT c.* FROM public.ediel_certificates c
 WHERE c.owner_ediel_id=p_receiver AND c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production'
  AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
  AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical')
  AND greatest(c.valid_from,c.certificate_valid_from)<=clock_timestamp()
  AND least(c.valid_to,c.certificate_valid_to)>clock_timestamp()
 ORDER BY c.id
$$;
-- Vägens adress, eller den gamla sökadressen när samma aktör äger exakt samma certifikat.
CREATE FUNCTION gridex_certificate_trust.existing_address_v1(c public.ediel_certificates,p_actor uuid,p_address text)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN jsonb_typeof(c.metadata->'lookupMail') IS DISTINCT FROM 'string'
    OR lower(btrim(c.metadata->>'lookupEmail'))<>p_address THEN 'held'
  WHEN lower(btrim(c.metadata->>'lookupMail'))=p_address THEN 'same'
  WHEN lower(btrim(c.metadata->>'lookupMail'))=c.owner_ediel_id||'@ediel.se' AND EXISTS(
    SELECT FROM public.platform_actor_certificates a WHERE a.actor_id=p_actor AND a.ediel_id=c.owner_ediel_id
     AND a.environment='production' AND a.purpose='encryption' AND a.status IN ('valid','expires_soon')
     AND lower(replace(a.fingerprint_sha256,':',''))=gridex_certificate_trust.certificate_fingerprint_v1(c)) THEN 'correct'
  ELSE 'held' END
$$;
-- En känd spärr i aktörens egen certifikatpost gäller även det sparade certifikatet.
CREATE FUNCTION gridex_certificate_trust.require_existing_inventory_v1(p_actor uuid,p_receiver text)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF EXISTS(SELECT FROM public.platform_actor_certificates c
  WHERE (c.actor_id=p_actor OR c.ediel_id=p_receiver) AND c.environment='production' AND c.purpose='encryption'
   AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND (c.valid_to IS NULL OR c.valid_to>clock_timestamp())
   AND NOT (c.actor_id IS NOT DISTINCT FROM p_actor AND c.ediel_id IS NOT DISTINCT FROM p_receiver
    AND gridex_certificate_trust.empty_certificate_row_v1(c))
   AND (c.actor_id=p_actor AND c.ediel_id=p_receiver AND c.status IN ('valid','expires_soon') AND jsonb_typeof(c.metadata)='object'
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
      WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
    AND NOT EXISTS(SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
      WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) NOT IN ('string','null')
       OR lower(btrim(c.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
        'archived','deleted','mismatch','not_yet_valid')))) IS NOT TRUE)
 THEN RAISE EXCEPTION 'directory_actor_evidence_conflict' USING ERRCODE='GX274'; END IF;
END $$;
-- Kvittot gäller samma väg, exakt samma certifikat och rötter som fortfarande är godkända.
CREATE FUNCTION gridex_certificate_trust.current_receipt_v1(p_receiver text,p_route uuid,p_actor uuid,p_wire text)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT q.wire_sha256=p_wire
   AND (SELECT jsonb_agg(jsonb_build_array(v->>'id',v->>'fingerprintSha256') ORDER BY (v->>'id')::uuid)
        FROM jsonb_array_elements(q.leaves) v)
     =(SELECT jsonb_agg(jsonb_build_array(c.id,gridex_certificate_trust.certificate_fingerprint_v1(c)) ORDER BY c.id)
        FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) c)
   AND NOT EXISTS(SELECT FROM jsonb_array_elements(q.leaves) v WHERE NOT EXISTS(
     SELECT FROM gridex_certificate_trust.current_issuers_v1() d
     WHERE d.id::text=v->>'decisionId' AND d.root_sha256=v->>'rootSha256'))
  FROM gridex_certificate_trust.registry_recipient_registrations q
  WHERE q.receiver_ediel_id=p_receiver AND q.route_id=p_route AND q.actor_id=p_actor
  ORDER BY q.recorded_at DESC,q.id LIMIT 1),false)
$$;

-- Kopior av de gällande funktionerna. Bara vägen för befintliga certifikat är tillagd.
-- Ersätt bara den version som ändringen utgår från. En annan version stoppar migreringen.
DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_registry_recipient_lookup_v1(uuid,uuid,uuid,text,uuid)'::pg_catalog.regprocedure)
   NOT IN ('4af9e02b2c2d3693a14258e3223965c8','aa9a31b1a20d3121d662ec8a9b6d4019') THEN RAISE EXCEPTION 'ediel_registry_recipient_lookup_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_registry_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)'::pg_catalog.regprocedure)
   NOT IN ('2c25224f4b4fed76fb853008c8382705','3ee53199bbe194cf21ae8d1e759ced79') THEN RAISE EXCEPTION 'ediel_registry_recipient_candidates_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.project_recipient_lookup_v1(uuid,uuid,uuid,text)'::pg_catalog.regprocedure)
   NOT IN ('064a1b5dcb1b36d7a1dd51c7a0422faa','74b79745d1f6e4b952f03546864ff0d6') THEN RAISE EXCEPTION 'project_recipient_lookup_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb)'::pg_catalog.regprocedure)
   NOT IN ('fafd4b2847d719dbc1a50c3cb9d82f73','0fe7f809d779c582f63d96a87e20028d') THEN RAISE EXCEPTION 'ediel_register_recipient_candidates_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb)'::pg_catalog.regprocedure)
   NOT IN ('d2bb304d9a57d87f31e4b9d90627a717','e4e9d4f37aa44825c003549655c8b735') THEN RAISE EXCEPTION 'ediel_register_recipient_lookup_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer)'::pg_catalog.regprocedure)
   NOT IN ('5fec8c031fbfca55ee4cb080b741ad8e','173e292cfd53fd5fc4a36aa5bc13c153') THEN RAISE EXCEPTION 'ediel_registry_recipient_preview_v1_predecessor_required'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ediel_registry_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_existing uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 hit record; pinned_owner uuid; pinned_plan uuid; roots jsonb; answer jsonb; checked_at timestamptz;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999')) IS NOT TRUE THEN RETURN NULL; END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 SELECT x.owner_id,s.plan_id INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family='PRODAT'
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e);
 IF gridex_registry_import.published_route_hold_v1(p_company_id,p_route_id,hit.owner_id,hit.plan_id) IS NOT NULL
 THEN RETURN NULL; END IF;
 pinned_owner:=hit.owner_id;
 pinned_plan:=hit.plan_id;
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.ediel_certificates,public.ediel_parties IN SHARE MODE NOWAIT;
 SELECT x.*,s.plan_id,gridex_certificate_trust.ca_route_digest_v1(p_receiver,r) AS wire
 INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
   AND a.ediel_id=p_receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
   AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
 JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
 JOIN public.companies c ON c.id=p_company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family='PRODAT'
   AND r.message_family='PRODAT' AND r.environment='production' AND r.registry_market='EL'
   AND r.party_id=p_receiver AND r.interchange_party_id=p_receiver AND r.status='active' AND r.is_verified
   AND x.address=lower(r.communication_address) AND nullif(r.subaddress,'') IS NOT DISTINCT FROM x.subaddress
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e)
   AND x.owner_id=pinned_owner AND s.plan_id=pinned_plan FOR SHARE OF c NOWAIT;
 IF gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id)='review' THEN RETURN NULL; END IF;
 checked_at:=clock_timestamp();
 SELECT jsonb_agg(jsonb_build_object('decisionId',d.id,'version',d.version,'rootSha256',d.root_sha256) ORDER BY d.version)
 INTO roots FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations t WHERE t.decision_id=d.id)
 HAVING count(*) BETWEEN 1 AND 2 AND count(*)=count(DISTINCT d.version) AND count(*)=count(DISTINCT d.root_sha256)
   AND bool_and((d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)) IS TRUE);
 IF roots IS NULL THEN RETURN NULL; END IF;

 IF p_existing IS NULL THEN
    -- Bara den offentliga plattformssökningen. Inget klientvalt sökvillkor.
    answer:=gridex_certificate_trust.directory_search_claim_v1(hit.address,'missing',NULL);
 ELSE
    -- Kontrollera att sökningen fortfarande är den senaste för adressen.
    -- En annan frågeställares svar kräver alltid plattformens eget kvitto.
    SELECT gridex_certificate_trust.directory_search_answer_v1(a.id) INTO STRICT answer
    FROM gridex_certificate_trust.directory_searches a
    WHERE a.id=p_existing AND a.address=hit.address AND a.answered_by IS NULL
      AND a.requested_at>checked_at-interval '1 hour' AND a.completed_at BETWEEN a.requested_at AND checked_at
      AND a.result IN ('found','not_found')
      AND NOT EXISTS(SELECT FROM gridex_certificate_trust.directory_searches b
         WHERE b.address=hit.address AND b.answered_by IS NULL AND b.id<>a.id AND b.requested_at>=a.requested_at)
      AND (a.company_id IS NULL OR EXISTS(
         SELECT FROM gridex_certificate_trust.directory_searches r
         WHERE r.company_id IS NULL AND r.address=hit.address AND r.answered_by=a.id AND r.result='reused'
           AND r.requested_at BETWEEN a.requested_at AND checked_at
           AND r.completed_at BETWEEN r.requested_at AND checked_at AND r.certificates='[]'::jsonb));
 END IF;
 RETURN jsonb_build_object('answer',answer,'scope',jsonb_build_object(
   'companyId',p_company_id,'actorId',hit.actor_id,'ownerId',hit.owner_id,'receiverEdielId',p_receiver,
   'routeId',p_route_id,'planId',hit.plan_id,'wire',hit.wire,'roots',roots,
   'address',hit.address,'subaddress',hit.subaddress));
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available OR data_exception THEN RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.ediel_registry_recipient_candidates_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_family text,p_snapshot jsonb,p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 hit record; answer record; item record; result jsonb; seen text[]:='{}';
 checked_at timestamptz; projection jsonb; first_read boolean; fp text; certificate_der bytea; existing text;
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
 existing:=gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id);
 IF existing='review' THEN RETURN NULL; END IF;
 IF existing='current' THEN PERFORM gridex_certificate_trust.require_existing_inventory_v1(hit.actor_id,p_receiver); END IF;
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
   -- Befintliga certifikat jämförs direkt med katalogens svar. Inga rader läggs till.
   IF existing='current' THEN
     FOR item IN SELECT c.*,gridex_certificate_trust.certificate_fingerprint_v1(c) AS fp,
         gridex_certificate_trust.existing_address_v1(c,hit.actor_id,hit.address) AS mail
       FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) c
     LOOP
       IF (item.mail='same' AND gridex_certificate_trust.platform_public_pem_v1(item.public_certificate_pem,false)
         AND NOT item.fp=ANY(seen)
         AND (SELECT count(*) FROM jsonb_array_elements_text(answer.certificates) raw
           WHERE encode(sha256(decode(raw,'base64')),'hex')=item.fp)=1) IS NOT TRUE
       THEN RAISE EXCEPTION 'registry_candidate_evidence_mismatch' USING ERRCODE='GX269'; END IF;
       seen:=array_append(seen,item.fp);
     END LOOP;
   END IF;
   FOR item IN SELECT c.* FROM public.platform_actor_certificates c
     WHERE existing='none' AND (c.actor_id=hit.actor_id OR c.ediel_id=p_receiver)
       AND c.environment='production' AND c.purpose='encryption'
       AND (c.valid_to IS NULL OR c.valid_to>checked_at)
       AND (c.valid_from IS NULL OR c.valid_from<=checked_at)
       AND NOT (c.actor_id IS NOT DISTINCT FROM hit.actor_id AND c.ediel_id IS NOT DISTINCT FROM p_receiver
         AND gridex_certificate_trust.empty_certificate_row_v1(c))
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

CREATE OR REPLACE FUNCTION gridex_certificate_trust.project_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text
) RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 hit record; source_id uuid; confirmed jsonb; scope jsonb; changed uuid[]; existing text;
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

 existing:=gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id);
 IF existing='review' THEN RAISE EXCEPTION 'directory_actor_evidence_conflict' USING ERRCODE='GX274'; END IF;
 IF existing='current' THEN
   LOCK TABLE public.ediel_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
   PERFORM gridex_certificate_trust.require_existing_inventory_v1(hit.actor_id,p_receiver);
   IF EXISTS(SELECT FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) c
      WHERE gridex_certificate_trust.existing_address_v1(c,hit.actor_id,hit.address)='held'
       OR (SELECT count(*) FROM jsonb_array_elements_text(confirmed#>'{answer,certificates}') der
           WHERE encode(sha256(decode(der,'base64')),'hex')=gridex_certificate_trust.certificate_fingerprint_v1(c))<>1)
   THEN RAISE EXCEPTION 'directory_actor_evidence_conflict' USING ERRCODE='GX274'; END IF;
   WITH amended AS (
     UPDATE public.ediel_certificates c
     SET metadata=c.metadata||jsonb_build_object('lookupMail',hit.address,'previousLookupMail',c.metadata->'lookupMail'),
       updated_at=clock_timestamp()
     WHERE c.id IN (SELECT x.id FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) x
       WHERE gridex_certificate_trust.existing_address_v1(x,hit.actor_id,hit.address)='correct')
     RETURNING c.id)
   SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO changed FROM amended;
   RETURN changed;
 END IF;

 -- Samma offentliga DER i aktörens egen post och på exakt denna adress.
 -- Stoppad post, motstridigt id, annan registrerad adress eller annan
 -- tidigare väg går till granskning. Inget blad skapas eller återaktiveras.
 PERFORM gridex_certificate_trust.require_registration_inventory_v1(
    hit.actor_id,p_receiver,p_route_id,hit.address,true);
 WITH amended AS (
   UPDATE public.platform_actor_certificates c
   SET metadata=c.metadata||jsonb_build_object('lookupEmail',hit.address),updated_at=clock_timestamp()
   WHERE c.actor_id=hit.actor_id AND c.ediel_id=p_receiver AND c.environment='production'
     AND c.purpose='encryption' AND c.certificate_type='smime' AND c.source='expisoft_ldap'
     AND c.status IN ('valid','expires_soon') AND c.valid_from<=clock_timestamp() AND c.valid_to>clock_timestamp()
     AND jsonb_typeof(c.metadata)='object' AND NOT c.metadata ? 'lookupEmail'
     -- Ett blad kan ha börjat gälla sedan den låsta inventeringskontrollen.
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
       WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
       WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
       WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) IS DISTINCT FROM 'string'
         OR lower(c.metadata->>k) IS DISTINCT FROM hit.address))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
       WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) NOT IN ('string','null')
         OR lower(btrim(c.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
           'archived','deleted','mismatch','not_yet_valid')))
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

CREATE OR REPLACE FUNCTION public.ediel_register_recipient_candidates_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 receipt gridex_certificate_trust.registry_recipient_registrations%ROWTYPE;
 candidate jsonb:=p_verified->'candidate'; trusted jsonb:=p_verified->'expected';
 lists jsonb:=p_verified->'lists'; capture jsonb:=candidate->'snapshot'; scope jsonb:=capture->'scope';
 binding jsonb:=capture->'binding'; checked_at timestamptz; expires timestamptz;
 result jsonb; reg uuid; n integer; existing text;
 compared constant jsonb:='{"previewOnly":true,"sendAuthorized":false,"approved":false,"comparison":"matches"}';
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999')
     AND p_evidence_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ca_registration_scope_required'; END IF;
 SELECT * INTO receipt FROM gridex_certificate_trust.registry_recipient_registrations t
 WHERE t.evidence_sha256=p_evidence_sha256 AND t.company_id=p_company_id AND t.route_id=p_route_id
    AND t.receiver_ediel_id=p_receiver AND t.registered_by=p_actor_user_id;
 IF NOT FOUND THEN
    IF p_verified IS NULL THEN RETURN NULL; END IF;
    checked_at:=(p_verified->>'verifiedAt')::timestamptz;
    IF (current_setting('transaction_isolation')='read committed'
      AND jsonb_typeof(p_verified)='object' AND octet_length(p_verified::text)<=54525952
      AND p_verified-ARRAY['verifiedAt','candidate','expected','lists','evidenceSha256']='{}'::jsonb
      AND p_verified->>'evidenceSha256'=p_evidence_sha256
      AND isfinite(checked_at) AND checked_at BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
      AND jsonb_typeof(lists)='array' AND jsonb_array_length(lists) BETWEEN 1 AND 2
      AND scope->>'routeId'=p_route_id::text AND scope->>'companyId'=p_company_id::text
      AND scope->>'receiverEdielId'=p_receiver AND scope->>'environment'='production'
      AND scope->>'family'='PRODAT' AND jsonb_typeof(trusted)='object'
      AND jsonb_typeof(trusted->'leaves')='array'
      AND jsonb_array_length(trusted->'leaves') BETWEEN 1 AND 16
      AND (SELECT jsonb_agg(x-ARRAY['crlPem','crlSha256'] ORDER BY i)
             FROM jsonb_array_elements(lists) WITH ORDINALITY AS p(x,i))=capture->'roots')
    IS NOT TRUE THEN RAISE EXCEPTION 'ca_registration_evidence_invalid'; END IF;

    -- 79269 räknar om hela uppsättningen under lås och återställer sin
    -- tillfälliga projektion. Den verkliga transaktionen börjar inte skriva
    -- förrän 79268/62/60 har bekräftat det ursprungliga säkerhetsunderlaget.
    result:=public.ediel_registry_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
       'PRODAT',candidate,trusted);
    IF result IS DISTINCT FROM compared THEN RAISE EXCEPTION 'ca_registration_projection_changed'; END IF;
    LOCK TABLE public.ediel_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE gridex_certificate_trust.authority_versions,gridex_certificate_trust.platform_recipient_proposals,
      gridex_certificate_trust.platform_recipient_decisions IN SHARE MODE NOWAIT;
    IF EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
       WHERE e.receiver_ediel_id=p_receiver AND e.valid_to>clock_timestamp())
      OR EXISTS(SELECT FROM gridex_certificate_trust.authority_versions t
       WHERE t.environment='production' AND t.receiver_ediel_id=p_receiver AND t.valid_to>clock_timestamp()
         AND t.recipient_fingerprints ?| ARRAY(SELECT jsonb_array_elements_text(candidate#>'{projection,fingerprints}')))
    THEN RAISE EXCEPTION 'ca_registration_existing_trust_review_required'; END IF;
    SELECT min(until_at) INTO expires FROM (
       SELECT gridex_certificate_trust.registration_list_end_v1(v,checked_at) AS until_at
       FROM jsonb_array_elements(lists) v
    ) x HAVING count(until_at)=jsonb_array_length(lists);
    IF expires IS NULL OR expires<=clock_timestamp()
    THEN RAISE EXCEPTION 'ca_registration_list_changed'; END IF;

    -- 79269:s innersta simulering har släppt sina lås vid återställning.
    -- Hämta därför om den exakta ögonblicksbilden innan vi sätter in något.
    IF public.ediel_registry_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
         'PRODAT',NULL,NULL) IS DISTINCT FROM candidate
    THEN RAISE EXCEPTION 'ca_registration_projection_changed'; END IF;
    existing:=gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id);
    reg:=gen_random_uuid();
    IF existing='current' THEN
      -- Certifikaten finns redan. Bara kvittot läggs till.
      PERFORM gridex_certificate_trust.require_existing_inventory_v1((binding->>'actorId')::uuid,p_receiver);
      SELECT count(*) INTO n FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) c
      JOIN jsonb_array_elements(binding->'recipients') leaf ON leaf->>'id'=c.id::text
        AND leaf->>'fingerprintSha256'=gridex_certificate_trust.certificate_fingerprint_v1(c)
        AND leaf->>'publicCertificatePem'=c.public_certificate_pem;
    ELSIF existing='none' THEN
    PERFORM gridex_certificate_trust.require_registration_inventory_v1(
      (binding->>'actorId')::uuid,p_receiver,p_route_id,scope->>'address',false);
    INSERT INTO public.ediel_certificates(
       id,company_id,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,
       certificate_type,message_family,message_type,source,certificate_fingerprint,fingerprint_sha256,
       public_certificate_pem,valid_from,valid_to,certificate_valid_from,certificate_valid_to,
       status,encryption_status,secret_reference,metadata,created_by,updated_by,last_validation_at,last_verified_at)
    SELECT item.id,NULL,'platform_shared','production','outbound_recipient','encryption',p_receiver,scope->>'subaddress',
       'smime','PRODAT','PRODAT','expisoft_ldap',upper(leaf->>'fingerprintSha256'),upper(leaf->>'fingerprintSha256'),
       item.raw_certificate_pem,item.valid_from,item.valid_to,item.valid_from,item.valid_to,
       'active','valid','public://ediel-certificates/'||(leaf->>'fingerprintSha256'),
       jsonb_build_object('lookupMail',scope->>'address','ownerEdielId',p_receiver,'edifactPartyId',p_receiver,
           'publicCertificateOnly',true,'crlStatus','checked','registrationId',reg),
       p_actor_user_id,p_actor_user_id,checked_at,checked_at
    FROM jsonb_array_elements(binding->'recipients') leaf
    JOIN public.platform_actor_certificates item ON item.id::text=leaf->>'id'
      AND item.actor_id::text=binding->>'actorId' AND item.ediel_id=p_receiver
      AND item.environment='production' AND item.purpose='encryption' AND item.source='expisoft_ldap'
      AND lower(replace(item.fingerprint_sha256,':',''))=leaf->>'fingerprintSha256'
      AND item.raw_certificate_pem=leaf->>'publicCertificatePem'
      AND item.valid_from<=clock_timestamp() AND item.valid_to>clock_timestamp();
    GET DIAGNOSTICS n=ROW_COUNT;
    ELSE RAISE EXCEPTION 'ca_registration_existing_review_required'; END IF;
    IF n<>jsonb_array_length(trusted->'leaves') OR n NOT BETWEEN 1 AND 16
       OR public.ediel_registry_recipient_comparison_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
         'PRODAT',capture,trusted) IS DISTINCT FROM compared
    THEN RAISE EXCEPTION 'ca_registration_after_image_invalid'; END IF;
    PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
    INSERT INTO gridex_certificate_trust.registry_recipient_registrations(
       id,receiver_ediel_id,actor_id,company_id,route_id,plan_id,registered_by,checked_at,evidence_sha256,
       source_sha256,wire_sha256,search_id,file_decision_id,leaves,lists,binding_sha256)
    VALUES(reg,p_receiver,(binding->>'actorId')::uuid,p_company_id,p_route_id,(scope->>'planId')::uuid,
       p_actor_user_id,checked_at,p_evidence_sha256,capture->>'sourceSha256',scope->>'routeSha256',
       (candidate#>>'{projection,searchId}')::uuid,(capture->>'fileDecisionId')::uuid,trusted->'leaves',
       (SELECT jsonb_agg(x-'crlPem' ORDER BY i) FROM jsonb_array_elements(lists) WITH ORDINALITY AS t(x,i)),
       encode(sha256(convert_to(jsonb_build_array('gridex/registered-candidates/v1',p_verified)::text,'UTF8')),'hex'))
    RETURNING * INTO STRICT receipt;
    -- Återanvändning ger ett nytt plattformskvitto men inga nya 60 minuter.
    -- Läs den ursprungliga söktiden efter alla införanden. Även vid delat
    -- offentligt svar måste det egna kvittot gälla rätt adress.
    IF NOT EXISTS (
       SELECT FROM gridex_certificate_trust.directory_searches r
       JOIN gridex_certificate_trust.directory_searches a ON a.id=coalesce(r.answered_by,r.id)
       WHERE r.id=receipt.search_id AND r.company_id IS NULL AND r.address=scope->>'address'
         AND a.address=r.address AND a.answered_by IS NULL AND a.result='found'
         AND a.requested_at>clock_timestamp()-interval '1 hour'
         AND a.completed_at BETWEEN a.requested_at AND checked_at
         AND ((r.answered_by IS NULL AND r.result='found')
            OR (a.company_id IS NOT NULL AND r.answered_by=a.id AND r.result='reused'
              AND r.requested_at BETWEEN a.requested_at AND checked_at
              AND r.completed_at BETWEEN r.requested_at AND checked_at AND r.certificates='[]'::jsonb))
         AND NOT EXISTS(SELECT FROM gridex_certificate_trust.directory_searches newer
            WHERE newer.address=a.address AND newer.answered_by IS NULL AND newer.id<>a.id
              AND newer.requested_at>=a.requested_at)
    ) THEN RAISE EXCEPTION 'ca_registration_original_search_expired'; END IF;
    IF expires<=clock_timestamp() OR checked_at<=clock_timestamp()-interval '60 seconds'
       OR EXISTS(SELECT FROM public.ediel_certificates c JOIN jsonb_array_elements(trusted->'leaves') v
                 ON c.id::text=v->>'id' WHERE least(c.valid_to,c.certificate_valid_to)<=clock_timestamp())
    THEN RAISE EXCEPTION 'ca_registration_evidence_expired'; END IF;
 END IF;
 -- Ett kvitto intygar bara en redan utförd registrering. Det utgör varken
 -- en aktuell giltighetskontroll, en godkänd sändväg eller en tillitsutgåva.
 RETURN jsonb_build_object('registrationId',receipt.id,'recordedAt',receipt.recorded_at,
    'count',jsonb_array_length(receipt.leaves),'evidenceSha256',receipt.evidence_sha256,
    'sendAuthorized',false,'approved',false);
END $$;

CREATE OR REPLACE FUNCTION public.ediel_register_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s'
 SET statement_timeout='60s' AS $$
DECLARE receipt jsonb; changed uuid[]; audit_id uuid; existing text; source_table text;
BEGIN
 -- Ett gammalt kvitto kan läsas igen men ger aldrig rätt att ändra metadata.
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,NULL);
 IF receipt IS NOT NULL OR p_verified IS NULL THEN RETURN receipt; END IF;
 existing:=gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id);
 source_table:=CASE existing WHEN 'current' THEN 'ediel_certificates' ELSE 'platform_actor_certificates' END;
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
   VALUES(NULL,p_actor_user_id,source_table,receipt->>'registrationId',
       CASE existing WHEN 'current' THEN 'registry_recipient_lookup_address_corrected' ELSE 'registry_recipient_lookup_email_completed' END,
       jsonb_build_object('routeId',p_route_id,'receiverEdielId',p_receiver,'actorCertificateIds',changed,
          'registrationId',receipt->>'registrationId','evidenceSha256',p_evidence_sha256)
         ||CASE existing WHEN 'current' THEN jsonb_build_object('previousAddresses',(
           SELECT jsonb_object_agg(c.id,jsonb_build_object('from',c.metadata->'previousLookupMail','to',c.metadata->'lookupMail'))
           FROM public.ediel_certificates c WHERE c.id=ANY(changed))) ELSE '{}'::jsonb END,
       'user',gen_random_uuid()::text,receipt->>'registrationId',source_table,receipt->>'registrationId')
   RETURNING id INTO STRICT audit_id;
 END IF;
 RETURN receipt;
END $$;

CREATE OR REPLACE FUNCTION public.ediel_registry_recipient_preview_v1(
 p_actor_user_id uuid,p_company_id uuid,p_plan_id uuid,p_offset integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s'
 SET statement_timeout='60s' AS $$
DECLARE
 started_at constant timestamptz:=clock_timestamp();
 installed record; route_item jsonb; receiver text; item jsonb; matches record; row_in record; state text;
 page_rows jsonb:='[]'; root_hash text; checked_at timestamptz; total integer;
 previous_address text; seen text[]; leaf_hash text; fresh timestamptz; existing boolean; prior text;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_offset BETWEEN 0 AND 4095 AND p_offset%8=0
     AND ((p_offset=0)=(p_plan_id IS NULL))) IS NOT TRUE THEN RETURN NULL; END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 -- Läs originalets ordning. Välj aldrig senaste publicering per mottagare.
 SELECT s.plan_id,p.publication,d.source_sha256,w.effects,prior.plan_id AS prior_plan,prior.source_sha256 AS prior_sha
 INTO STRICT installed FROM gridex_registry_import.electricity_sources s
 JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
 JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id AND d.actor_user_id=s.installed_by
 JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
 JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=d.preview_id
 LEFT JOIN LATERAL (
    SELECT old.plan_id,old_decision.source_sha256
    FROM gridex_registry_import.electricity_sources old
    LEFT JOIN gridex_registry_import.publication_plans preceding ON preceding.id=old.plan_id
    LEFT JOIN gridex_registry_import.xml_file_decisions old_decision ON old_decision.id=preceding.decision_id
    WHERE old.file_time<s.file_time ORDER BY old.file_time DESC LIMIT 1
 ) prior ON true
 WHERE s.file_time=(SELECT max(t.file_time) FROM gridex_registry_import.electricity_sources t)
   AND s.installed_at<=clock_timestamp() AND w.effects#>'{0,version}'='4'::jsonb
   AND (p_plan_id IS NULL OR p_plan_id=s.plan_id);
 PERFORM gridex_registry_import.validate_publication_plan_v1(installed.publication);
 SELECT count(*) INTO total FROM jsonb_array_elements(installed.publication->'routes') t WHERE t->>'family'='PRODAT';
 IF total<=p_offset OR total>4096 THEN RETURN NULL; END IF;

 FOR route_item IN SELECT t FROM jsonb_array_elements(installed.publication->'routes') WITH ORDINALITY AS r(t,n)
   WHERE t->>'family'='PRODAT' ORDER BY n LIMIT 8 OFFSET p_offset
 LOOP
   receiver:=route_item->>'edielId';
   item:=jsonb_build_object('state','held','reason','source',
     'receiverEdielId',CASE WHEN receiver ~ '^[0-9]{5}$' THEN receiver END);
   IF (route_item->>'status'='candidate' AND receiver ~ '^[0-9]{5}$'
      AND receiver NOT IN ('91100','91109','91999','65999')) IS TRUE THEN
     item:=item||jsonb_build_object('reason','route');
     BEGIN
       SELECT x.* INTO STRICT matches
       FROM gridex_certificate_trust.platform_recipient_routes_v1(receiver,p_company_id) x
       WHERE x.family='PRODAT';
       IF gridex_registry_import.published_route_hold_v1(p_company_id,matches.route_id,matches.owner_id,
          installed.plan_id) IS NULL THEN
         LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
           public.ediel_certificates,public.ediel_parties IN SHARE MODE NOWAIT;
         -- Efter publiceringslåset ska även aktör, roll, ägare och väg finnas
         -- på nytt för just det bolaget. En annan EL-väg är inte likvärdig.
         PERFORM FROM gridex_certificate_trust.platform_recipient_routes_v1(receiver,p_company_id) x
         JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
         JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
           AND a.ediel_id=receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
           AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
         WHERE x.family='PRODAT' AND r.message_family='PRODAT' AND r.environment='production' AND r.registry_market='EL'
           AND r.party_id=receiver AND r.interchange_party_id=receiver AND r.status='active' AND r.is_verified
           AND x.address=lower(r.communication_address) AND nullif(r.subaddress,'') IS NOT DISTINCT FROM x.subaddress
           AND x.route_id=matches.route_id AND x.actor_id=matches.actor_id AND x.owner_id=matches.owner_id
           AND x.address=matches.address AND x.subaddress IS NOT DISTINCT FROM matches.subaddress
           AND gridex_certificate_trust.ca_route_digest_v1(receiver,r)=route_item->>'routeSha256'
         HAVING count(*)=1;
         IF NOT FOUND THEN RAISE no_data_found; END IF;
         -- Utan en tidigare publicering är den gamla adressen okänd.
         -- En äldre importerad väg ensam kan aldrig styrka jämförelsen.
         SELECT CASE WHEN count(*)=1 THEN nullif(btrim(min(t.old_address)),'') END INTO previous_address
         FROM gridex_registry_import.previous_electricity_stops t
         JOIN jsonb_array_elements(installed.effects#>'{0,previousElectricityHolds,stops}') h
           ON t.route_id::text=h->>'routeId' AND t.actor_id::text=h->>'actorId' AND t.old_address=h->>'address'
         WHERE t.incoming_sha256=installed.source_sha256 AND t.actor_id=matches.actor_id AND t.reason='changed_wire'
           AND installed.prior_plan=t.prior_plan AND installed.prior_sha=t.previous_sha256
           AND t.prior_plan::text=installed.effects#>>'{0,previousElectricityHolds,priorPlanId}'
           AND t.previous_sha256=installed.effects#>>'{0,previousElectricityHolds,previousSha256}'
           AND t.incoming_sha256=installed.effects#>>'{0,previousElectricityHolds,newSha256}'
           AND h->>'family'='PRODAT' AND h->>'edielId'=receiver AND h->>'reason'=t.reason
           AND h->>'oldWireSha256'=t.old_wire AND h->>'candidateWireSha256'=route_item->>'routeSha256';
         prior:=gridex_certificate_trust.existing_recipient_v1(receiver,p_company_id);
         -- Bara den som redan har ett aktuellt kvitto räknas som registrerad.
         existing:=prior='current' AND gridex_certificate_trust.current_receipt_v1(receiver,matches.route_id,
           matches.actor_id,route_item->>'routeSha256');
         seen:='{}'; state:='existing';
         IF prior='review' THEN state:='inventory';
         ELSIF prior='current' AND NOT existing THEN
           BEGIN
             PERFORM gridex_certificate_trust.require_existing_inventory_v1(matches.actor_id,receiver);
             SELECT array_agg(gridex_certificate_trust.certificate_fingerprint_v1(c)),
               CASE WHEN bool_or(m.mail='held') OR count(*)>16 THEN 'inventory' WHEN bool_or(m.mail='correct') THEN 'refresh' ELSE 'unchecked' END
             INTO seen,state FROM gridex_certificate_trust.existing_leaves_v1(receiver) c
             CROSS JOIN LATERAL (SELECT gridex_certificate_trust.existing_address_v1(c,matches.actor_id,matches.address) mail) m;
             IF state='inventory' THEN seen:='{}'; END IF;
           EXCEPTION WHEN SQLSTATE 'GX274' OR data_exception THEN state:='inventory'; seen:='{}';
           END;
         ELSIF NOT existing THEN
           BEGIN
             PERFORM gridex_certificate_trust.require_registration_inventory_v1(
               matches.actor_id,receiver,matches.route_id,matches.address,true);
             fresh:=clock_timestamp(); state:='absent';
             FOR row_in IN SELECT c.* FROM public.platform_actor_certificates c
                WHERE (c.actor_id=matches.actor_id OR c.ediel_id=receiver)
                  AND c.environment='production' AND c.purpose='encryption'
                  AND (c.valid_from IS NULL OR c.valid_from<=fresh) AND (c.valid_to IS NULL OR fresh<c.valid_to)
                  AND NOT (c.actor_id IS NOT DISTINCT FROM matches.actor_id AND c.ediel_id IS NOT DISTINCT FROM receiver
                    AND gridex_certificate_trust.empty_certificate_row_v1(c))
                ORDER BY c.id
             LOOP
               IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k WHERE row_in.metadata ? k AND
                   row_in.metadata->k IS DISTINCT FROM to_jsonb(matches.route_id))
               THEN RAISE EXCEPTION 'route_changed' USING ERRCODE='GX273'; END IF;
               IF (row_in.actor_id=matches.actor_id AND row_in.ediel_id=receiver AND row_in.certificate_type='smime'
                   AND row_in.source='expisoft_ldap' AND row_in.status IN ('valid','expires_soon')
                   AND isfinite(row_in.valid_from) AND isfinite(row_in.valid_to)
                   AND row_in.valid_from<=fresh AND row_in.valid_to>fresh
                   -- Ett blad kan ha börjat gälla sedan förkontrollen i 79270.
                   -- Pröva även dess spärrar i just den mängd som räknas här.
                   AND jsonb_typeof(row_in.metadata)='object'
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY[row_in.metadata->>'crlStatus',row_in.metadata->>'crl_status']) flag
                     WHERE lower(btrim(flag)) IN ('revoked','invalid','suspended','inactive','validation_failed',
                       'archived','deleted','mismatch','not_yet_valid'))
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
                     WHERE row_in.metadata ? k AND row_in.metadata->k IS DISTINCT FROM to_jsonb(receiver))
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
                     WHERE row_in.metadata ? k AND lower(row_in.metadata->>k) IS DISTINCT FROM matches.address)
                   AND octet_length(row_in.raw_certificate_pem) BETWEEN 1 AND 1048576
                   AND gridex_certificate_trust.platform_public_pem_v1(row_in.raw_certificate_pem,false))
               IS NOT TRUE THEN RAISE EXCEPTION 'inventory_changed' USING ERRCODE='GX274'; END IF;
               leaf_hash:=encode(sha256(decode(split_part(split_part(row_in.raw_certificate_pem,
                  '-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')),'hex');
               IF leaf_hash IS DISTINCT FROM lower(replace(row_in.fingerprint_sha256,':',''))
                 OR cardinality(seen)>=16 OR leaf_hash=ANY(seen)
               THEN RAISE EXCEPTION 'inventory_changed' USING ERRCODE='GX274'; END IF;
               seen:=array_append(seen,leaf_hash);
               IF NOT row_in.metadata ? 'lookupEmail' THEN state:='refresh';
               ELSIF state='absent' THEN state:='candidate'; END IF;
             END LOOP;
           EXCEPTION WHEN SQLSTATE 'GX273' THEN state:='route_mismatch'; seen:='{}';
                     WHEN SQLSTATE 'GX274' OR data_exception THEN state:='inventory'; seen:='{}';
           END;
         END IF;
         item:=jsonb_build_object('state','selected','inventory',state,'leaves',cardinality(seen),
           'route',jsonb_build_object('companyId',p_company_id,'planId',installed.plan_id,
             'actorId',matches.actor_id,'ownerId',matches.owner_id,'routeId',matches.route_id,'receiverEdielId',receiver,
             'wire',route_item->>'routeSha256','address',matches.address,'subaddress',matches.subaddress,
             'market','EL','role','Netowner','family','PRODAT','environment','production','source','verified',
             'previousAddress',previous_address,'registration',CASE WHEN existing THEN 'present' ELSE 'absent' END));
       END IF;
     EXCEPTION WHEN no_data_found OR too_many_rows THEN NULL;
     END;
   END IF;
   page_rows:=page_rows||jsonb_build_array(item);
 END LOOP;
 -- Lös bolagets status under lås även när sidan bara innehåller stopp.
 LOCK TABLE gridex_registry_import.electricity_sources IN SHARE MODE NOWAIT;
 IF installed.plan_id IS DISTINCT FROM (SELECT plan_id FROM gridex_registry_import.electricity_sources
     ORDER BY file_time DESC LIMIT 1) THEN RETURN NULL; END IF;
 PERFORM FROM public.companies c WHERE c.id=p_company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL FOR SHARE OF c NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 checked_at:=clock_timestamp();
 SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(d.id,d.version,d.root_sha256)
    ORDER BY d.version)::text,'UTF8')),'hex') INTO root_hash
 FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations t WHERE t.decision_id=d.id)
 HAVING count(*) BETWEEN 1 AND 2 AND count(*)=count(DISTINCT d.version) AND count(*)=count(DISTINCT d.root_sha256)
   AND bool_and((d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)) IS TRUE);
 RETURN jsonb_build_object('companyId',p_company_id,'planId',installed.plan_id,'rootsDigest',root_hash,
    'hasPriorPublication',installed.prior_plan IS NOT NULL,
    'startedAtMs',floor(extract(epoch from started_at)*1000)::bigint,
    'finishedAtMs',floor(extract(epoch from clock_timestamp())*1000)::bigint,
    'offset',p_offset,'total',total,'rows',page_rows);
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available OR data_exception THEN RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.existing_recipient_v1(text,uuid),
 gridex_certificate_trust.existing_leaves_v1(text),
 gridex_certificate_trust.existing_address_v1(public.ediel_certificates,uuid,text),
 gridex_certificate_trust.require_existing_inventory_v1(uuid,text),
 gridex_certificate_trust.current_receipt_v1(text,uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
