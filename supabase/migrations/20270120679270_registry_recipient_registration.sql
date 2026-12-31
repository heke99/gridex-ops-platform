-- Registrera en tidigare saknad hel uppsättning. Ingen routning, inget
-- bolagsgodkännande och inget nytt tillitsbeslut. Återkallade och avvikande
-- rader får aldrig repareras av denna funktion.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.registry_recipient_registrations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 actor_id uuid NOT NULL, company_id uuid NOT NULL, route_id uuid NOT NULL, plan_id uuid NOT NULL,
 registered_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_at timestamptz NOT NULL, evidence_sha256 text NOT NULL UNIQUE CHECK(evidence_sha256 ~ '^[0-9a-f]{64}$'),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 wire_sha256 text NOT NULL CHECK(wire_sha256 ~ '^[0-9a-f]{64}$'),
 search_id uuid NOT NULL, file_decision_id uuid NOT NULL,
 leaves jsonb NOT NULL CHECK(jsonb_typeof(leaves)='array' AND jsonb_array_length(leaves) BETWEEN 1 AND 16),
 lists jsonb NOT NULL CHECK(jsonb_typeof(lists)='array' AND jsonb_array_length(lists) BETWEEN 1 AND 2),
 binding_sha256 text NOT NULL CHECK(binding_sha256 ~ '^[0-9a-f]{64}$'),
 CHECK(isfinite(checked_at) AND checked_at<=recorded_at AND checked_at>recorded_at-interval '60 seconds')
);
ALTER TABLE gridex_certificate_trust.registry_recipient_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.registry_recipient_registrations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_certificate_trust.registry_recipient_registrations FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_registration BEFORE UPDATE OR DELETE OR TRUNCATE
 ON gridex_certificate_trust.registry_recipient_registrations
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_certificate_trust'
           AND tablename='registry_recipient_registrations')
 THEN RAISE EXCEPTION 'ca_registration_private_storage_required'; END IF;
END $guard$;

-- Infoga i den ännu opublicerade 79270 efter kvittotabellen.
-- 79270 tar SHARE ROW EXCLUSIVE på ediel_certificates före slutkontrollen.
-- Nuvarande katalogskrivare gör först SELECT och därefter INSERT i en annan
-- transaktion med ett annat primärnyckel-id. Påbörjas INSERT först, ser
-- 79270 antingen den nya raden eller en låskonflikt. Börjar 79270 först
-- väntar INSERT med sitt ROW EXCLUSIVE-lås tills 79270 avslutats. VOLATILE
-- och read committed gör att nedanstående kontroll då ser det nya kvittot.
-- Ingen tillit, sammanslagning eller ändring av någon befintlig rad.
CREATE FUNCTION gridex_certificate_trust.guard_registered_recipient_insert_v1()
RETURNS trigger LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 fp text;
BEGIN
 IF TG_OP<>'INSERT' OR TG_RELID<>'public.ediel_certificates'::regclass
 THEN RAISE EXCEPTION 'ca_registration_trigger_scope_required'; END IF;
 IF current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted')
 THEN RAISE EXCEPTION 'ca_registration_new_snapshot_required'; END IF;
 fp:=gridex_certificate_trust.certificate_fingerprint_v1(NEW::public.ediel_certificates);
 IF EXISTS(
   SELECT FROM public.ediel_certificates c
   JOIN gridex_certificate_trust.registry_recipient_registrations r
     ON r.receiver_ediel_id=c.owner_ediel_id
     AND r.leaves @> jsonb_build_array(jsonb_build_object('id',c.id,'fingerprintSha256',fp))
   WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production'
     AND c.usage='outbound_recipient' AND c.purpose='encryption' AND c.source='expisoft_ldap'
     AND c.message_family='PRODAT' AND c.message_type='PRODAT' AND c.certificate_type='smime'
     AND c.owner_ediel_id=NEW.owner_ediel_id AND c.owner_party_id IS NULL
     AND nullif(c.owner_subaddress,'') IS NOT DISTINCT FROM nullif(NEW.owner_subaddress,'')
     AND c.id<>NEW.id
 ) THEN
   -- Räkna aldrig ett stoppat nyförsök som en lyckad registrering.
   RAISE EXCEPTION 'ca_registration_shared_recipient_exists' USING ERRCODE='GX270';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.guard_registered_recipient_insert_v1()
 FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER registry_recipient_insert_guard BEFORE INSERT ON public.ediel_certificates
 FOR EACH ROW WHEN (
   NEW.company_id IS NULL AND NEW.scope='platform_shared' AND NEW.environment='production'
   AND NEW.usage='outbound_recipient' AND NEW.purpose='encryption' AND NEW.source='expisoft_ldap'
   AND NEW.message_family='PRODAT' AND NEW.message_type='PRODAT' AND NEW.certificate_type='smime'
   AND NEW.owner_ediel_id ~ '^[0-9]{5}$' AND NEW.owner_party_id IS NULL
   AND NOT NEW.is_private_material_available AND NOT NEW.has_private_material
 )
 EXECUTE FUNCTION gridex_certificate_trust.guard_registered_recipient_insert_v1();

-- Servern har verifierat listornas signaturer och samtliga blad mot
-- samma rötter och listor. Verifiera här även att tider och utfärdare
-- kommer från just dessa registrerade rot- och spärrlisteoriginal.
CREATE FUNCTION gridex_certificate_trust.registration_list_end_v1(
 p_item jsonb,p_checked_at timestamptz
) RETURNS timestamptz LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 ca gridex_certificate_trust.ca_root_decisions%ROWTYPE;
 pem text:=p_item->>'crlPem'; head record; start_at timestamptz;
 pos integer:=0; h int[]; tag integer; issuer bytea;
BEGIN
 IF (jsonb_typeof(p_item)='object' AND p_item-ARRAY['decisionId','version','rootSha256','crlPem','crlSha256']='{}'::jsonb
     AND jsonb_typeof(p_item->'crlPem')='string'
     AND gridex_certificate_trust.platform_public_pem_v1(pem,true)
     AND p_item->>'crlSha256'=encode(sha256(decode(split_part(split_part(pem,
         '-----BEGIN X509 CRL-----',2),'-----END',1),'base64')),'hex'))
 IS NOT TRUE THEN RETURN NULL; END IF;
 SELECT * INTO STRICT ca FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.id::text=p_item->>'decisionId' AND d.version=p_item->>'version'
   AND d.root_sha256=p_item->>'rootSha256' AND d.environment='production'
   AND d.approved_at<=p_checked_at AND d.valid_from<=p_checked_at AND d.valid_to>clock_timestamp()
   AND d.root_sha256=encode(sha256(d.root_der),'hex')
   AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations x WHERE x.decision_id=d.id);
 SELECT * INTO STRICT head FROM gridex_certificate_trust.crl_head_v1(pem);
 start_at:=gridex_certificate_trust.platform_crl_start_v1(pem);
 -- Samma namnfält som ca_root_fields_v1 validerar på den självsignerade roten.
 FOR i IN 1..2 LOOP
   h:=gridex_certificate_trust.der_header_v1(ca.root_der,pos);
   IF h[1] IS DISTINCT FROM 48 THEN RETURN NULL; END IF;
   pos:=pos+h[2];
 END LOOP;
 FOREACH tag IN ARRAY ARRAY[160,2,48,48] LOOP
   h:=gridex_certificate_trust.der_header_v1(ca.root_der,pos);
   IF h[1] IS DISTINCT FROM tag THEN RETURN NULL; END IF;
   issuer:=substring(ca.root_der FROM pos+1 FOR h[2]+h[3]);
   pos:=pos+h[2]+h[3];
 END LOOP;
 IF (issuer=head.issuer AND start_at>=ca.valid_from AND start_at<=p_checked_at
   AND head.next_update>clock_timestamp() AND head.next_update<=ca.valid_to) IS NOT TRUE THEN RETURN NULL; END IF;
 RETURN head.next_update;
EXCEPTION WHEN no_data_found OR too_many_rows OR data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.registration_list_end_v1(jsonb,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

-- Samma låsta inventeringskontroll före båda sorternas registrering.
-- Det enda undantaget under förhandsvisningen är en helt saknad
-- lookupEmail. Efter komplettering gäller exakt samma krav på alla blad.
CREATE FUNCTION gridex_certificate_trust.require_registration_inventory_v1(
 p_actor_id uuid,p_receiver text,p_route_id uuid,p_address text,p_allow_missing boolean
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE c record; checked_at timestamptz;
BEGIN
 IF (p_actor_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$' AND p_route_id IS NOT NULL
    AND p_address=lower(btrim(p_address)) AND p_address<>'' AND p_allow_missing IS NOT NULL)
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_actor_scope_required'; END IF;
 LOCK TABLE public.platform_actor_certificates IN SHARE MODE NOWAIT;
 checked_at:=clock_timestamp();
 FOR c IN SELECT actor_id,ediel_id,metadata FROM public.platform_actor_certificates
   WHERE (actor_id=p_actor_id OR ediel_id=p_receiver)
     AND environment='production' AND purpose='encryption'
     AND (valid_from IS NULL OR valid_from<=checked_at) AND (valid_to IS NULL OR valid_to>checked_at)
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

-- Endast den betrodda servern får lämna resultatet av en ny PKIX-körning.
-- Ett null-underlag kan bara läsa kvittot för exakt samma tidigare körning.
CREATE FUNCTION public.ediel_register_recipient_candidates_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 receipt gridex_certificate_trust.registry_recipient_registrations%ROWTYPE;
 candidate jsonb:=p_verified->'candidate'; trusted jsonb:=p_verified->'expected';
 lists jsonb:=p_verified->'lists'; capture jsonb:=candidate->'snapshot'; scope jsonb:=capture->'scope';
 binding jsonb:=capture->'binding'; checked_at timestamptz; expires timestamptz;
 result jsonb; reg uuid; n integer;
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
    PERFORM gridex_certificate_trust.require_registration_inventory_v1(
      (binding->>'actorId')::uuid,p_receiver,p_route_id,scope->>'address',false);
    reg:=gen_random_uuid();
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
REVOKE ALL ON FUNCTION public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb) TO service_role;
COMMIT;
