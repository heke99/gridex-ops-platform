-- En tom platshållare är inget certifikat. Den nattliga kontrollen har lagt en
-- rad med status missing utan certifikat, fingeravtryck och datum bredvid ett
-- senare giltigt certifikat. Eftersom datumen saknas räknades raden som aktuell
-- och hela mottagaren hölls, i rapporten, i jämförelsen och vid registreringen.
-- Bara en helt tom rad med exakt samma aktör och Ediel-id hoppas över. En tom rad
-- med en annan eller okänd ägare är ett andra anspråk och håller fortfarande.
-- Varje annan rad utan datum, och varje rad med en egen uppgift om väg, ägare, adress eller spärr, prövas precis som förut.
-- Inga rader ändras eller raderas. Funktionerna är i övrigt oförändrade kopior
-- av 79270, 79275 och 79274 med tidsgränsen från 79802.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_certificate_trust.empty_certificate_row_v1(c public.platform_actor_certificates)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT (c.status='missing' AND c.raw_certificate_pem IS NULL AND c.fingerprint_sha256 IS NULL
   AND c.valid_from IS NULL AND c.valid_to IS NULL
   AND c.subject IS NULL AND c.issuer IS NULL AND c.serial_number IS NULL AND c.source_url IS NULL
   AND jsonb_typeof(c.metadata)='object'
   AND NOT c.metadata ?| ARRAY['routeId','route_id','ownerEdielId','owner_ediel_id',
     'lookupMail','lookupEmail','crlStatus','crl_status']) IS TRUE
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.empty_certificate_row_v1(public.platform_actor_certificates)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.require_registration_inventory_v1(
 p_actor_id uuid,p_receiver text,p_route_id uuid,p_address text,p_allow_missing boolean
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c record; checked_at timestamptz;
BEGIN
 IF (p_actor_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$' AND p_route_id IS NOT NULL
    AND p_address=lower(btrim(p_address)) AND p_address<>'' AND p_allow_missing IS NOT NULL)
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_actor_scope_required'; END IF;
 LOCK TABLE public.platform_actor_certificates IN SHARE MODE NOWAIT;
 checked_at:=clock_timestamp();
 FOR c IN SELECT actor_id,ediel_id,metadata FROM public.platform_actor_certificates t
   WHERE (actor_id=p_actor_id OR ediel_id=p_receiver)
     AND environment='production' AND purpose='encryption'
     AND (valid_from IS NULL OR valid_from<=checked_at) AND (valid_to IS NULL OR valid_to>checked_at)
     AND NOT (t.actor_id IS NOT DISTINCT FROM p_actor_id AND t.ediel_id IS NOT DISTINCT FROM p_receiver
       AND gridex_certificate_trust.empty_certificate_row_v1(t))
 LOOP
   IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
     WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
   THEN RAISE EXCEPTION 'directory_actor_route_changed' USING ERRCODE='GX273'; END IF;
   IF (c.actor_id=p_actor_id AND c.ediel_id=p_receiver
       AND jsonb_typeof(c.metadata)='object'
       AND (p_allow_missing OR c.metadata ? 'lookupEmail')
       AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
         WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
       AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
         WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) IS DISTINCT FROM 'string'
           OR lower(c.metadata->>k) IS DISTINCT FROM p_address))
       AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
         WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) NOT IN ('string','null')
           OR lower(btrim(c.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
             'archived','deleted','mismatch','not_yet_valid'))))
   IS NOT TRUE THEN RAISE EXCEPTION 'directory_actor_evidence_conflict' USING ERRCODE='GX274'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.require_registration_inventory_v1(uuid,text,uuid,text,boolean)
 FROM PUBLIC,anon,authenticated,service_role;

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
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.ediel_registry_recipient_preview_v1(
 p_actor_user_id uuid,p_company_id uuid,p_plan_id uuid,p_offset integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s'
 SET statement_timeout='60s' AS $$
DECLARE
 started_at constant timestamptz:=clock_timestamp();
 installed record; route_item jsonb; receiver text; item jsonb; matches record; row_in record; state text;
 page_rows jsonb:='[]'; root_hash text; checked_at timestamptz; total integer;
 previous_address text; seen text[]; leaf_hash text; fresh timestamptz; existing boolean;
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
         SELECT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=receiver
            AND (c.company_id IS NULL OR c.company_id=p_company_id)
            AND c.environment='production' AND c.usage='outbound_recipient') INTO existing;
         seen:='{}'; state:='existing';
         IF NOT existing THEN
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
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
