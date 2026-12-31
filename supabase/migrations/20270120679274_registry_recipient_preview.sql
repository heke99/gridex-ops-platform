-- Skrivskyddad rapport efter 79270. Ingen aktivering eller schemaläggning.
-- Endast en sida ur den senaste kompletta publikationen för en superadmin.
-- En rapport är inte ett kvitto för uppslag, registrering eller leverans.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION public.ediel_registry_recipient_preview_v1(
 p_actor_user_id uuid,p_company_id uuid,p_plan_id uuid,p_offset integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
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
COMMIT;
