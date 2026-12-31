-- Privat jämförelse efter publicering. Inget publikt anrop, godkännande eller sändbeslut.
-- Ingen klient får leverera p_expected. Underlaget måste skapas av en separat
-- PKIX-kontroll för varje blad och aktuell signerad spärrlista. Den finns ännu
-- inte för publicerad källa. Förhandskontroll 79245 gäller före import.
-- Samma jämförelse behövs vid koppling och omedelbart före transport.
-- Låt ordinarie read_v1 och PKIX-, tillits-, kod- och svarskontroller gälla.
-- Inga långlivade lås över nätverksanrop. Vid ny transaktion måste allt omprövas.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE FUNCTION gridex_certificate_trust.registry_ca_review_v1(
 p_company uuid,p_owner uuid,p_plan uuid,p_route uuid,
 p_receiver text,p_family text,p_address text,p_subaddress text,p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 preview constant jsonb:='{"previewOnly":true,"sendAuthorized":false,"approved":false}';
 failed constant jsonb:=preview||'{"comparison":"held"}'::jsonb;
 b jsonb; fingerprints jsonb; checked jsonb; item jsonb; live record;
 checked_at timestamptz; expires timestamptz; issued timestamptz;
BEGIN
 IF (current_setting('transaction_isolation')='read committed'
   AND p_company IS NOT NULL AND p_owner IS NOT NULL AND p_plan IS NOT NULL AND p_route IS NOT NULL
   AND p_receiver ~ '^[0-9]{5}$' AND p_receiver NOT IN ('91100','91109','91999','65999')
   AND p_family IN ('PRODAT','UTILTS') AND p_address=lower(btrim(p_address)) AND p_address<>''
   AND jsonb_typeof(p_expected)='object'
   AND p_expected-ARRAY['binding','leaves','routeSha256']=jsonb_build_object(
     'companyId',p_company,'ownerId',p_owner,'planId',p_plan,'routeId',p_route,
     'receiverEdielId',p_receiver,'environment','production')
   AND jsonb_typeof(p_expected->'routeSha256')='string' AND p_expected->>'routeSha256' ~ '^[0-9a-f]{64}$'
   AND jsonb_typeof(p_expected->'binding')='object' AND jsonb_typeof(p_expected->'leaves')='array'
 ) IS NOT TRUE THEN RETURN failed; END IF;
 checked:=p_expected->'leaves';
 IF jsonb_array_length(checked) NOT BETWEEN 1 AND 16 THEN RETURN failed; END IF;

 -- Samma rotlåsordning som 79243/45. Vid konkurrerande beslut, stoppa omedelbart.
 LOCK TABLE gridex_certificate_trust.ca_root_decisions,gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 IF gridex_registry_import.published_route_hold_v1(p_company,p_route,p_owner,p_plan) IS NOT NULL
   OR NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company AND c.status='active'
     AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
     AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL)
 THEN RETURN failed; END IF;
 SELECT x.actor_id,x.address,x.subaddress INTO STRICT live
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company) x
 JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
 WHERE x.route_id=p_route AND x.owner_id=p_owner AND x.family=p_family
   AND x.address=p_address AND x.subaddress IS NOT DISTINCT FROM p_subaddress
   AND r.party_id=p_receiver AND r.interchange_party_id=p_receiver
   AND gridex_certificate_trust.ca_route_digest_v1(p_receiver,r)=p_expected->>'routeSha256';

 -- Fullständigt urval, utan att filtrera på en gemensam e-postadress.
 -- Färskt tidsprov vid urval och ett nytt om en gräns passerats under anropet.
 checked_at:=clock_timestamp();
 SELECT jsonb_agg(gridex_certificate_trust.certificate_fingerprint_v1(c) ORDER BY c.id),
        min(least(c.valid_to,c.certificate_valid_to))
 INTO fingerprints,expires FROM public.ediel_certificates c
 WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production'
   AND c.owner_ediel_id=p_receiver AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
   AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
   AND greatest(c.valid_from,c.certificate_valid_from)<=checked_at
   AND least(c.valid_to,c.certificate_valid_to)>checked_at
 HAVING count(*)>0 AND count(*)=count(DISTINCT gridex_certificate_trust.certificate_fingerprint_v1(c))
    AND bool_and(gridex_certificate_trust.recipient_revocation_known_v1(NULL,c) IS FALSE
             AND gridex_certificate_trust.recipient_revocation_known_v1(p_company,c) IS FALSE);
 IF fingerprints IS NULL OR jsonb_array_length(fingerprints)<>jsonb_array_length(checked)
   OR EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company
      AND c.environment='production' AND c.owner_ediel_id=p_receiver AND c.usage='outbound_recipient'
      AND (EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status]) state
          WHERE lower(btrim(state)) IN ('suspended','inactive','invalid','pending_identifier','validation_failed'))
        OR (fingerprints ? gridex_certificate_trust.certificate_fingerprint_v1(c)
          AND EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) state
          WHERE lower(btrim(state))='revoked'))))
 THEN RETURN failed; END IF;

 b:=gridex_certificate_trust.platform_recipient_binding_v1(p_receiver,fingerprints,false);
 IF (b=p_expected->'binding' AND b->>'actorId'=live.actor_id::text AND b->>'ownerId'=p_owner::text
    AND jsonb_array_length(b->'recipients')=jsonb_array_length(checked)
    AND EXISTS(SELECT FROM jsonb_array_elements(b->'routes') r
       WHERE r=jsonb_build_object('registryId',p_route,'family',p_family,'address',p_address,'subaddress',p_subaddress))
    AND EXISTS(SELECT FROM jsonb_array_elements(b->'recipients') leaf
       WHERE leaf->'registryIds' ? p_route::text AND leaf->'addresses' ? p_address)
 ) IS NOT TRUE THEN RETURN failed; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(b->'routes') LOOP
   IF gridex_registry_import.published_route_hold_v1(p_company,(item->>'registryId')::uuid,p_owner,p_plan) IS NOT NULL
   THEN RETURN failed; END IF;
 END LOOP;

 -- Ingen delsamling och ingen tvetydig, utgången eller återkallad rot.
 -- SQL kontrollerar att PKIX-stegets beslut fortfarande gäller, aldrig själva signaturen.
 FOR item IN SELECT value FROM jsonb_array_elements(checked) LOOP
   IF (jsonb_typeof(item)='object' AND item-ARRAY['id','fingerprintSha256','decisionId','version','rootSha256']='{}'::jsonb
      AND jsonb_typeof(item->'rootSha256')='string' AND item->>'rootSha256' ~ '^[0-9a-f]{64}$'
      AND item->>'fingerprintSha256' ~ '^[0-9a-f]{64}$' AND item->>'version' IN ('v2','v3')
      AND (SELECT count(*) FROM jsonb_array_elements(checked) x WHERE x->'id'=item->'id')=1
      AND EXISTS(SELECT FROM jsonb_array_elements(b->'recipients') leaf
          WHERE leaf->'id'=item->'id' AND leaf->'fingerprintSha256'=item->'fingerprintSha256')
   ) IS NOT TRUE THEN RETURN failed; END IF;
   SELECT d.valid_to INTO STRICT issued FROM gridex_certificate_trust.ca_root_decisions d
   WHERE d.environment='production' AND d.version=item->>'version'
     AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
     AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations x WHERE x.decision_id=d.id)
     AND d.id::text=item->>'decisionId' AND d.root_sha256=item->>'rootSha256'
     AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)
     AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_decisions other
       WHERE other.id<>d.id AND other.environment=d.environment AND other.version=d.version
         AND other.approved_at<=checked_at AND other.valid_from<=checked_at AND other.valid_to>checked_at
         AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations x WHERE x.decision_id=other.id));
   expires:=least(expires,issued);
 END LOOP;
 IF expires IS NULL OR expires<=clock_timestamp()
   OR EXISTS(SELECT FROM public.ediel_certificates c
     WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production'
       AND c.owner_ediel_id=p_receiver AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
       AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
       AND greatest(c.valid_from,c.certificate_valid_from)<=clock_timestamp()
       AND least(c.valid_to,c.certificate_valid_to)>clock_timestamp()
       AND (b->'recipientCertificateIds' ? c.id::text) IS NOT TRUE) THEN RETURN failed; END IF;
 RETURN preview||'{"comparison":"matches"}'::jsonb;
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception OR lock_not_available THEN RETURN failed;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.registry_ca_review_v1(uuid,uuid,uuid,uuid,text,text,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
