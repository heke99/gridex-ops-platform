-- Tredje tillitskällan. Den används bara när både bolagets och plattformens
-- äldre utgåvor saknas. Den kräver samtidigt en gällande godkänd rot, ett
-- registreringskvitto för exakt väg och certifikat, superadministratörens
-- godkännande av just det underlaget, en hämtad spärrlista och att ingen
-- spärr eller återkallelse är känd. Kedja och lista verifieras fortfarande i
-- TypeScript vid varje sändning. Bolagens egna stopp prövas oförändrat.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.registered_recipient_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 approval_id uuid NOT NULL UNIQUE,
 route_id uuid NOT NULL, receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 registration_id uuid NOT NULL REFERENCES gridex_certificate_trust.registry_recipient_registrations(id),
 evidence_digest text NOT NULL CHECK(evidence_digest ~ '^[0-9a-f]{64}$'),
 -- Vägen och kvittots hela uppsättning, och ett avtryck av raden för varje godkänt certifikat.
 basis_sha256 text NOT NULL CHECK(basis_sha256 ~ '^[0-9a-f]{64}$'),
 leaf_proofs jsonb NOT NULL CHECK(jsonb_typeof(leaf_proofs)='object' AND leaf_proofs<>'{}'::jsonb),
 approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX registered_recipient_approvals_receiver
 ON gridex_certificate_trust.registered_recipient_approvals(receiver_ediel_id,approved_at DESC);
CREATE INDEX registered_recipient_approvals_registration
 ON gridex_certificate_trust.registered_recipient_approvals(registration_id);
CREATE INDEX registry_recipient_registrations_receiver
 ON gridex_certificate_trust.registry_recipient_registrations(receiver_ediel_id,route_id,recorded_at DESC);
ALTER TABLE gridex_certificate_trust.registered_recipient_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.registered_recipient_approvals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_certificate_trust.registered_recipient_approvals FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_approval BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_certificate_trust.registered_recipient_approvals
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();

-- Underlaget som det är nu. Uppsättningen kommer från kvittot. Ett certifikat i
-- kvittot som har gått ut faller bort, och de andra används vidare. Ett certifikat
-- som har tillkommit används inte och stoppar inte de godkända. Det kräver en ny
-- kontroll och ett nytt godkännande. En spärr, ett borttaget eller ett ändrat
-- certifikat som inte har gått ut stoppar. Avtrycket omfattar inte spärrlistan.
CREATE FUNCTION gridex_certificate_trust.registered_recipient_state_v1(p_route_id uuid,p_registration uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 r public.platform_actor_routes%ROWTYPE; hit record; own record;
 receipt gridex_certificate_trust.registry_recipient_registrations%ROWTYPE;
 kept jsonb; fps jsonb; ids jsonb; leaf_end timestamptz; lost boolean; proofs jsonb; basis text;
 binding jsonb; route_row jsonb; wire text; anchors jsonb; lists jsonb; root_end timestamptz; n integer; started boolean;
BEGIN
 SELECT * INTO r FROM public.platform_actor_routes x WHERE x.id=p_route_id AND x.message_family='PRODAT';
 IF NOT FOUND THEN RETURN '{"status":"held","reason":"route_changed"}'; END IF;
 SELECT x.* INTO hit FROM gridex_certificate_trust.platform_recipient_routes_v1(r.party_id,NULL) x
 WHERE x.route_id=p_route_id AND x.family='PRODAT';
 IF NOT FOUND THEN RETURN '{"status":"held","reason":"route_changed"}'; END IF;
 wire:=gridex_certificate_trust.ca_route_digest_v1(r.party_id,r);

 -- Alla gemensamma certifikat för mottagaren räknas. En spärrad rad som inte
 -- har gått ut stoppar. Den får inte döljas av ett annat certifikat.
 SELECT coalesce(bool_or(c.starts<=clock_timestamp() AND c.ends>clock_timestamp() AND EXISTS(
     SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) s
     WHERE lower(btrim(s)) IN ('revoked','suspended','inactive','invalid','pending_identifier','validation_failed','mismatch'))),false) blocked,
   count(*) FILTER (WHERE c.ends<=clock_timestamp()) ended, count(*) FILTER (WHERE c.usable) usable
 INTO own FROM (
  SELECT e.status,e.encryption_status,e.metadata,t.starts,t.ends,
   e.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
    AND t.starts<=clock_timestamp() AND t.ends>clock_timestamp() usable
  FROM public.ediel_certificates e
  CROSS JOIN LATERAL (SELECT greatest(e.valid_from,e.certificate_valid_from) starts,least(e.valid_to,e.certificate_valid_to) ends) t
  WHERE e.company_id IS NULL AND e.scope='platform_shared' AND e.environment='production'
   AND e.owner_ediel_id=r.party_id AND e.usage='outbound_recipient' AND e.purpose IN ('encryption','both')
   AND e.status NOT IN ('archived','deleted')) c;
 IF own.blocked THEN RETURN '{"status":"held","reason":"certificate_revoked"}'; END IF;
 IF own.usable=0 THEN RETURN jsonb_build_object('status','held','reason',
   CASE WHEN own.ended>0 THEN 'certificate_expired' ELSE 'certificate_missing' END); END IF;

 SELECT * INTO receipt FROM gridex_certificate_trust.registry_recipient_registrations q
 WHERE q.route_id=p_route_id AND q.receiver_ediel_id=r.party_id AND q.actor_id=hit.actor_id
  AND (p_registration IS NULL OR q.id=p_registration)
 ORDER BY q.recorded_at DESC,q.id LIMIT 1;
 IF NOT FOUND THEN RETURN '{"status":"held","reason":"registration_missing"}'; END IF;
 IF receipt.wire_sha256 IS DISTINCT FROM wire THEN RETURN '{"status":"held","reason":"route_changed"}'; END IF;

 SELECT coalesce(bool_or((c.id IS NOT NULL AND (c.ends<=clock_timestamp() OR c.usable)) IS NOT TRUE),true),
   jsonb_agg(v ORDER BY (v->>'id')::uuid) FILTER (WHERE c.usable),jsonb_agg(c.fp ORDER BY c.id) FILTER (WHERE c.usable),
   jsonb_agg(c.id ORDER BY c.id) FILTER (WHERE c.usable),min(c.ends) FILTER (WHERE c.usable)
 INTO lost,kept,fps,ids,leaf_end FROM jsonb_array_elements(receipt.leaves) v
 LEFT JOIN LATERAL (SELECT e.id,t.ends,f.fp,(e.status IN ('valid','active','renewal_available','expiring','expires_soon','critical')
    AND e.scope='platform_shared' AND e.environment='production' AND e.usage='outbound_recipient' AND e.purpose IN ('encryption','both')
    AND t.starts<=clock_timestamp() AND t.ends>clock_timestamp()) IS TRUE usable
  FROM public.ediel_certificates e
  CROSS JOIN LATERAL (SELECT greatest(e.valid_from,e.certificate_valid_from) starts,least(e.valid_to,e.certificate_valid_to) ends) t
  CROSS JOIN LATERAL (SELECT gridex_certificate_trust.certificate_fingerprint_v1(e) fp) f
  WHERE e.id=(v->>'id')::uuid AND e.company_id IS NULL AND e.owner_ediel_id=r.party_id AND f.fp=v->>'fingerprintSha256') c ON true;
 IF lost OR kept IS NULL THEN RETURN '{"status":"held","reason":"registration_missing"}'; END IF;

 SELECT count(*),jsonb_agg(gridex_certificate_trust.root_pem_v1(d.root_der) ORDER BY d.version),min(d.valid_to),
   jsonb_agg(l.crl_pem ORDER BY d.version),
   bool_and((l.this_update<=clock_timestamp()) IS TRUE)
 INTO n,anchors,root_end,lists,started FROM gridex_certificate_trust.current_issuers_v1() d
 LEFT JOIN LATERAL gridex_certificate_trust.issuer_list_v1(d.id) l ON true
 WHERE EXISTS(SELECT FROM jsonb_array_elements(kept) v WHERE v->>'decisionId'=d.id::text
   AND v->>'version'=d.version AND v->>'rootSha256'=d.root_sha256);
 IF n=0 OR n<>(SELECT count(DISTINCT v->>'decisionId') FROM jsonb_array_elements(kept) v)
 THEN RETURN '{"status":"held","reason":"issuer_not_approved"}'; END IF;
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE ids ? c.id::text
   AND gridex_certificate_trust.recipient_revocation_known_v1(NULL,c) IS NOT FALSE)
 THEN RETURN '{"status":"held","reason":"certificate_revoked"}'; END IF;
 -- SV.03: en lista som har gått ut är den föregående listan och används vidare, med larm.
 -- Samma villkor som crlTransportDecision, som prövar listan igen vid varje sändning.
 IF started IS NOT TRUE THEN RETURN '{"status":"held","reason":"crl_missing"}'; END IF;

 binding:=gridex_certificate_trust.registered_binding_v1(r.party_id,fps,true);
 SELECT v INTO route_row FROM jsonb_array_elements(binding->'routes') v WHERE v->>'registryId'=p_route_id::text;
 IF (binding->>'actorId'=hit.actor_id::text AND binding->>'ownerId'=hit.owner_id::text AND route_row->>'address'=hit.address
   AND binding->'recipientCertificateIds'=ids
   AND EXISTS(SELECT FROM jsonb_array_elements(binding->'recipients') v WHERE v->'registryIds' ? p_route_id::text)) IS NOT TRUE
 THEN RETURN '{"status":"held","reason":"route_changed"}'; END IF;
 basis:=encode(sha256(convert_to(jsonb_build_array('gridex/registered-recipient/v1',p_route_id,wire,hit.owner_id,hit.actor_id,route_row,
   receipt.id,receipt.evidence_sha256,receipt.leaves)::text,'UTF8')),'hex');
 SELECT jsonb_object_agg(v->>'id',encode(sha256(convert_to((v-ARRAY['registryIds','addresses'])::text,'UTF8')),'hex'))
 INTO proofs FROM jsonb_array_elements(binding->'recipients') v;
 RETURN jsonb_build_object('status','ready','receiverEdielId',r.party_id,'ownerId',hit.owner_id,
  'registration',jsonb_build_object('id',receipt.id,'evidenceSha256',receipt.evidence_sha256,'sourceSha256',receipt.source_sha256),
  'certificateIds',ids,'fingerprints',fps,'anchors',anchors,'crls',lists,'validTo',least(leaf_end,root_end),
  'route',jsonb_build_object('family','PRODAT','address',route_row->>'address','subaddress',route_row->'subaddress',
    'recipientCertificateIds',(SELECT jsonb_agg(v->'id' ORDER BY k)
      FROM jsonb_array_elements(binding->'recipients') WITH ORDINALITY x(v,k) WHERE v->'registryIds' ? p_route_id::text)),
  'businessCodes',(SELECT jsonb_object_agg(v->>'id',v->'businessCode') FROM jsonb_array_elements(binding->'recipients') v),
  'complete',own.usable=jsonb_array_length(ids),'basis',basis,'proofs',proofs,'digest',encode(sha256(convert_to(jsonb_build_array(basis,proofs)::text,'UTF8')),'hex'));
END $$;

-- Underlaget inför godkännandet. Då ska båda utfärdarnas listor vara hämtade och gälla.
CREATE FUNCTION gridex_certificate_trust.registered_recipient_evidence_v1(p_route_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE s jsonb:=gridex_certificate_trust.registered_recipient_state_v1(p_route_id,NULL);
BEGIN
 IF s->>'status' IS DISTINCT FROM 'ready' THEN RETURN s; END IF;
 -- Ett nytt godkännande ska omfatta alla certifikat som gäller. Ett tillkommet kräver en ny kontroll.
 IF s->'complete' IS DISTINCT FROM 'true'::jsonb THEN RETURN '{"status":"held","reason":"registration_missing"}'; END IF;
 IF gridex_certificate_trust.issuer_lists_ready_v1() IS NOT TRUE THEN RETURN '{"status":"held","reason":"crl_missing"}'; END IF;
 RETURN jsonb_build_object('status','ready','evidence',jsonb_build_array(jsonb_build_object(
   'registrationId',s#>'{registration,id}','evidenceSha256',s#>'{registration,evidenceSha256}',
   'certificateIds',s->'certificateIds','fingerprints',s->'fingerprints')),'digest',s->'digest','validTo',s->'validTo');
END $$;

-- Anropas när vägen godkänns, i samma transaktion. Avviker underlaget från det
-- som visades avbryts hela godkännandet.
CREATE FUNCTION gridex_certificate_trust.approve_registered_recipient_v1(
 p_actor uuid,p_approval_id uuid,p_route_id uuid,p_evidence_digest text
) RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE s jsonb; full_state jsonb; result uuid; receiver text; receipt uuid;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor);
 IF p_approval_id IS NULL OR p_route_id IS NULL OR (p_evidence_digest ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'registered_recipient_scope_required'; END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_revocations,public.ediel_certificates,
  gridex_certificate_trust.registry_recipient_registrations IN SHARE MODE NOWAIT;
 PERFORM FROM public.platform_actor_routes WHERE id=p_route_id FOR SHARE;
 s:=gridex_certificate_trust.registered_recipient_evidence_v1(p_route_id);
 IF s->>'status' IS DISTINCT FROM 'ready' OR s->>'digest' IS DISTINCT FROM p_evidence_digest
 THEN RAISE EXCEPTION 'registered_recipient_evidence_changed'; END IF;
 receipt:=(s#>>'{evidence,0,registrationId}')::uuid;
 full_state:=gridex_certificate_trust.registered_recipient_state_v1(p_route_id,receipt);
 IF full_state->>'digest' IS DISTINCT FROM p_evidence_digest THEN RAISE EXCEPTION 'registered_recipient_evidence_changed'; END IF;
 SELECT r.receiver_ediel_id INTO STRICT receiver
 FROM gridex_certificate_trust.registry_recipient_registrations r WHERE r.id=receipt;
 INSERT INTO gridex_certificate_trust.registered_recipient_approvals(
   approval_id,route_id,receiver_ediel_id,registration_id,evidence_digest,basis_sha256,leaf_proofs,approved_by)
 VALUES(p_approval_id,p_route_id,receiver,receipt,p_evidence_digest,full_state->>'basis',full_state->'proofs',p_actor) RETURNING id INTO result;
 RETURN result;
END $$;

CREATE FUNCTION gridex_certificate_trust.registered_read_v1(p_company uuid,p_receiver text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE a gridex_certificate_trust.registered_recipient_approvals%ROWTYPE; s jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM public.companies c WHERE c.id=p_company AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed') AND c.archived_at IS NULL
   AND c.closed_at IS NULL AND c.suspended_at IS NULL) THEN RETURN NULL; END IF;
 SELECT * INTO a FROM gridex_certificate_trust.registered_recipient_approvals x WHERE x.receiver_ediel_id=p_receiver
 ORDER BY x.approved_at DESC,x.id LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Det godkända kvittot gäller även när ett nyare kvitto finns men inte är godkänt.
 s:=gridex_certificate_trust.registered_recipient_state_v1(a.route_id,a.registration_id);
 IF (s->>'status'='ready' AND s->>'basis'=a.basis_sha256 AND a.leaf_proofs @> (s->'proofs') AND s#>>'{registration,id}'=a.registration_id::text
   AND s->>'receiverEdielId'=p_receiver
   AND gridex_ediel_readiness.verified_grid_owner_binding_v1(p_company,a.route_id,(s->>'ownerId')::uuid)) IS NOT TRUE
 THEN RETURN NULL; END IF;
 -- Bolagets egna stopp och bolagets egna kända återkallelser gäller alltid.
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company AND c.environment='production'
   AND c.owner_ediel_id=p_receiver AND c.usage='outbound_recipient'
   AND (EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status]) q
      WHERE lower(btrim(q)) IN ('suspended','inactive','invalid','pending_identifier','validation_failed'))
    OR (s->'fingerprints' ? gridex_certificate_trust.certificate_fingerprint_v1(c)
      AND EXISTS(SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) q
       WHERE lower(btrim(q))='revoked'))))
  OR EXISTS(SELECT FROM public.ediel_certificates c WHERE s->'certificateIds' ? c.id::text
    AND gridex_certificate_trust.recipient_revocation_known_v1(p_company,c) IS NOT FALSE)
 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('registrationId',a.registration_id,'companyId',p_company,'platformShared',true,'environment','production',
  'receiverEdielId',p_receiver,'registerVersion',s#>'{registration,evidenceSha256}',
  'originalReference','registry_recipient_registration:'||a.registration_id,'originalSha256',s#>'{registration,sourceSha256}',
  'authorizationReference','registered_recipient_approval:'||a.id,'validFrom',a.approved_at,'validTo',s->'validTo',
  'recipientFingerprints',s->'fingerprints','recipientCertificateIds',s->'certificateIds','recipientRoutes',jsonb_build_array(s->'route'),
  'revokedRecipientFingerprints','[]'::jsonb,'recipientBusinessCodes',s->'businessCodes',
  'anchors',s->'anchors','intermediates','[]'::jsonb,'crls',s->'crls');
END $$;

-- Kopior av de gällande funktionerna. Läsningen har den tredje källan. Bindningen
-- godtar att ett annat certifikat har tillkommit, eftersom bara de godkända används.
-- Certifikatlarmen varnar innan det sista godkända certifikatet går ut.
-- Ersätt bara den version som ändringen utgår från. En annan version stoppar migreringen.
DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.read_v1(uuid,text,text)'::pg_catalog.regprocedure)
   NOT IN ('974b9f0a5567d6bb3088b36b5f3be629','1a8e07e82e0b39390b3ac71de8e36938') THEN RAISE EXCEPTION 'read_v1_predecessor_required'; END IF;
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.certificate_alarms_v1()'::pg_catalog.regprocedure)
   NOT IN ('98473f0e777df5ff94c09b721a053f15','ddaa1e3109802bc576c9553ea0fcd54d') THEN RAISE EXCEPTION 'certificate_alarms_v1_predecessor_required'; END IF;
END $$;

CREATE FUNCTION gridex_certificate_trust.registered_binding_v1(p_receiver text, p_fingerprints jsonb, p_read boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE routes jsonb; recipients jsonb:='[]'; ids jsonb:='[]'; addresses jsonb; touched jsonb;
 x public.ediel_certificates%rowtype; fp text; family text; kind text; code text; sub text; mail text; owner uuid; actor uuid;
BEGIN
 SELECT jsonb_agg(jsonb_build_object('registryId',r.route_id,'family',r.family,'address',r.address,'subaddress',r.subaddress)
          ORDER BY r.family),min(r.owner_id::text)::uuid,min(r.actor_id::text)::uuid
 INTO routes,owner,actor FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,NULL) r
 HAVING count(DISTINCT r.owner_id)=1 AND count(DISTINCT r.actor_id)=1;
 IF routes IS NULL THEN RETURN NULL; END IF;
 FOR fp IN SELECT jsonb_array_elements_text(p_fingerprints) LOOP
  SELECT c.* INTO STRICT x FROM public.ediel_certificates c
   WHERE c.company_id IS NULL AND c.scope='platform_shared' AND c.environment='production' AND c.owner_ediel_id=p_receiver
    AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
    AND c.status NOT IN ('archived','deleted') AND gridex_certificate_trust.certificate_fingerprint_v1(c)=fp;
  IF (gridex_ediel_readiness.certificate_is_fetched_v1(x) AND x.certificate_type='smime' AND NOT x.needs_verification
   AND (x.secret_reference='' OR x.secret_reference ~ '^public://[^[:space:]?&#]+$') AND x.p12_alias IS NULL
   AND (x.metadata->>'secretReference' IS NULL OR x.metadata->>'secretReference'=x.secret_reference)
   AND (x.owner_party_id IS NULL OR x.owner_party_id=actor OR EXISTS(
     SELECT FROM public.ediel_parties a WHERE a.id=x.owner_party_id AND a.ediel_id=p_receiver AND a.status='verified'))
   AND (nullif(btrim(x.metadata->>'edifactPartyId'),'') IS NULL OR x.metadata->>'edifactPartyId'=p_receiver
      OR x.metadata->>'edifactPartyId'=x.owner_party_id::text)
   AND coalesce(x.metadata->>'publicCertificateOnly','true')='true'
   AND coalesce(x.metadata->>'usage',x.usage)=x.usage AND coalesce(x.metadata->>'purpose',x.purpose)=x.purpose
   AND NOT EXISTS(SELECT FROM unnest(ARRAY[x.metadata->>'ownerEdielId',x.metadata->>'owner_ediel_id']) a
      WHERE nullif(btrim(a),'') IS NOT NULL AND btrim(a)<>p_receiver)
   AND NOT EXISTS(SELECT FROM jsonb_each_text(x.metadata) m WHERE
    (regexp_replace(lower(m.key),'_','','g') IN ('p12secretreference','privatekeysecretreference','p12passwordsecretreference',
      'p12secretref','privatekeysecretref','p12passwordsecretref','privatekey','p12password') AND nullif(btrim(m.value),'') IS NOT NULL)
    OR (regexp_replace(lower(m.key),'_','','g') IN ('isprivatematerialavailable','privatematerialstoredassecretreferenceonly',
     'hasprivatematerial') AND lower(btrim(m.value))<>'false'))
   AND gridex_certificate_trust.platform_public_pem_v1(x.public_certificate_pem,false)
   AND lower(replace(x.certificate_fingerprint,':',''))=fp
   AND (x.fingerprint_sha256 IS NULL OR lower(replace(x.fingerprint_sha256,':',''))=fp)
   AND (x.thumbprint_sha256 IS NULL OR lower(replace(x.thumbprint_sha256,':',''))=fp)
   AND x.status IN ('active','valid','renewal_available','expiring','expires_soon','critical','not_yet_valid','expired','revoked')
   AND NOT EXISTS (SELECT FROM unnest(ARRAY[x.encryption_status,x.metadata->>'crlStatus',x.metadata->>'crl_status']) status
    WHERE lower(btrim(status)) IN ('suspended','inactive','invalid','pending_identifier','archived','deleted','validation_failed'))
   AND (p_read OR (x.status NOT IN ('expired','revoked')
     AND greatest(x.valid_from,x.certificate_valid_from)<=now() AND least(x.valid_to,x.certificate_valid_to)>now()
     AND NOT EXISTS(SELECT FROM unnest(ARRAY[x.encryption_status,x.metadata->>'crlStatus',x.metadata->>'crl_status']) s
      WHERE lower(btrim(s))='revoked')))) IS NOT TRUE THEN RETURN NULL; END IF;
  family:=upper(coalesce(nullif(btrim(x.message_family),''),nullif(btrim(x.metadata->>'messageFamily'),''),nullif(btrim(x.metadata->>'message_family'),'')));
  kind:=upper(coalesce(nullif(btrim(x.message_type),''),nullif(btrim(x.metadata->>'messageType'),''),nullif(btrim(x.metadata->>'message_type'),'')));
  -- message_type kan också vara en upprepad familj. Ett specifikt värde
  -- och alla angivna affärskoder måste däremot avse samma meddelande.
  code:=coalesce(nullif(nullif(kind,'PRODAT'),'UTILTS'),
    nullif(nullif(upper(btrim(x.metadata->>'businessCode')),''),'*'),
    nullif(nullif(upper(btrim(x.metadata->>'business_code')),''),'*'));
  IF EXISTS(SELECT FROM jsonb_each(x.metadata) m
    WHERE m.key IN ('messageType','message_type','businessCode','business_code')
      AND jsonb_typeof(m.value) NOT IN ('string','null')) THEN RETURN NULL; END IF;
  sub:=upper(coalesce(nullif(btrim(x.owner_subaddress),''),nullif(btrim(x.metadata->>'owner_subaddress'),''),nullif(btrim(x.metadata->>'ownerSubaddress'),'')));
  IF EXISTS(SELECT FROM (VALUES
    (x.metadata->>'ownerSubaddress',sub),(x.metadata->>'owner_subaddress',sub),
    (x.metadata->>'messageFamily',family),(x.metadata->>'message_family',family),
    (x.metadata->>'messageType',kind),(x.metadata->>'message_type',kind),
    (nullif(btrim(x.metadata->>'businessCode'),'*'),code),(nullif(btrim(x.metadata->>'business_code'),'*'),code)) pair(value,expected)
    WHERE nullif(btrim(pair.value),'') IS NOT NULL AND upper(btrim(pair.value)) IS DISTINCT FROM pair.expected)
  THEN RETURN NULL; END IF;
  mail:=nullif(lower(btrim(x.metadata->>'lookupMail')),'');
  -- TR.11. PRODAT kan användas även för UTILTS till samma adress.
  -- lookupMail begränsar urvalet. Själva adressbeviset är certifikatet.
  SELECT jsonb_agg(DISTINCT r->>'address' ORDER BY r->>'address'), jsonb_agg(r->'registryId' ORDER BY r->>'family')
    INTO addresses,touched FROM jsonb_array_elements(routes) r
   WHERE (mail IS NULL OR mail=r->>'address') AND (
    ((family IS NULL OR family=r->>'family') AND (kind IS NULL OR kind=r->>'family' OR kind NOT IN ('UTILTS','PRODAT'))
      AND (sub IS NULL OR sub=upper(r->>'subaddress')))
    OR (code IS NULL AND r->>'family'='UTILTS' AND coalesce(family,kind)='PRODAT' AND coalesce(kind,'PRODAT')='PRODAT' AND (sub IS NULL OR sub='PRODAT')));
  IF addresses IS NULL THEN RETURN NULL; END IF;
  ids:=ids||jsonb_build_array(x.id);
  recipients:=recipients||jsonb_build_array(jsonb_build_object('id',x.id,'fingerprintSha256',fp,'publicCertificatePem',x.public_certificate_pem,
   'addresses',addresses,'registryIds',touched,'family',family,'kind',kind,'businessCode',code,'subaddress',sub,
   'rowProof',jsonb_build_array(x.owner_party_id,x.metadata->>'edifactPartyId',mail,x.metadata->>'businessCode',x.metadata->>'business_code',
      extract(epoch FROM x.valid_from),extract(epoch FROM x.valid_to),
      extract(epoch FROM x.certificate_valid_from),extract(epoch FROM x.certificate_valid_to))));
 END LOOP;
 RETURN jsonb_build_object('ownerId',owner,'actorId',actor,'recipients',recipients,'recipientCertificateIds',ids,'routes',routes);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.read_v1(p_company_id uuid, p_environment text, p_receiver_ediel_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE a gridex_certificate_trust.authority_versions%rowtype; count_versions integer; merged_crls jsonb;
BEGIN
 IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test','production') OR nullif(btrim(p_receiver_ediel_id),'') IS NULL THEN RAISE EXCEPTION 'ediel_certificate_trust_scope_required'; END IF;
 SELECT count(*) INTO count_versions FROM gridex_certificate_trust.authority_versions WHERE company_id=p_company_id AND environment=p_environment
  AND receiver_ediel_id=p_receiver_ediel_id AND valid_from<=now() AND valid_to>now();
 IF count_versions=0 THEN
  -- En äldre utgåva som finns avgör ensam, även när den säger nej.
  IF p_environment='production' AND NOT EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
    WHERE e.receiver_ediel_id=p_receiver_ediel_id AND e.valid_to>now())
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.authority_versions v WHERE v.company_id=p_company_id
    AND v.environment=p_environment AND v.receiver_ediel_id=p_receiver_ediel_id AND v.valid_to>now())
  THEN RETURN gridex_certificate_trust.registered_read_v1(p_company_id,p_receiver_ediel_id); END IF;
  RETURN gridex_certificate_trust.platform_read_v1(p_company_id,p_environment,p_receiver_ediel_id);
 END IF;
 IF count_versions<>1 THEN RAISE EXCEPTION 'ediel_certificate_trust_authority_versions_overlap'; END IF;
 SELECT * INTO STRICT a FROM gridex_certificate_trust.authority_versions WHERE company_id=p_company_id AND environment=p_environment AND receiver_ediel_id=p_receiver_ediel_id AND valid_from<=now() AND valid_to>now();
 -- Per CA (CRL-utfärdare): senaste verifierade ögonblicksbild, annars utgåvans verifierade start-CRL.
 WITH latest AS (
  SELECT DISTINCT ON (q.issuer) q.issuer,q.crl_pem FROM (
   SELECT gridex_certificate_trust.crl_issuer_v1(x.crl_pem) issuer,x.crl_pem,x.this_update,x.recorded_at FROM gridex_certificate_trust.crl_snapshots x
   JOIN gridex_certificate_trust.crl_sources s ON s.id=x.source_id WHERE s.authority_version_id=a.id AND x.company_id=a.company_id) q
  WHERE q.issuer IS NOT NULL ORDER BY q.issuer,q.this_update DESC,q.recorded_at DESC),
 start AS (SELECT e.c#>>'{}' pem,e.ord,gridex_certificate_trust.crl_issuer_v1(e.c#>>'{}') issuer FROM jsonb_array_elements(a.crls) WITH ORDINALITY e(c,ord))
 SELECT jsonb_agg(m.pem ORDER BY m.k1,m.k2) INTO merged_crls FROM (
  SELECT coalesce(l.crl_pem,st.pem) pem,0 k1,st.ord::text k2 FROM start st LEFT JOIN latest l ON l.issuer=st.issuer
  UNION ALL
  SELECT l.crl_pem,1,encode(l.issuer,'hex') FROM latest l WHERE NOT EXISTS(SELECT FROM start st WHERE st.issuer=l.issuer)) m;
 RETURN jsonb_build_object('registrationId',a.id,'companyId',a.company_id,'environment',a.environment,'receiverEdielId',a.receiver_ediel_id,
  'registerVersion',a.register_version,'originalReference',a.original_reference,'originalSha256',a.original_sha256,
  'authorizationReference',a.legal_authority_reference||'|'||a.process_authority_reference||'|'||a.owner_register_reference,
  'validFrom',a.valid_from,'validTo',a.valid_to,'recipientFingerprints',a.recipient_fingerprints,'anchors',a.anchors,'intermediates',a.intermediates,
  'crls',coalesce(merged_crls,a.crls));
END $function$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.certificate_alarms_v1()
 RETURNS TABLE(event_key text, kind text, company_id uuid, certificate_id uuid, environment text, occurred_at timestamp with time zone, due_at timestamp with time zone, link_path text, responsible uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 -- Egna certifikat i bruk. Ett certifikat som har ersatts larmar inte, varken när det nya är registrerat i ärendet eller när det
 -- finns ett annat eget med samma användning som gäller nu.
 SELECT 'certificate:'||c.id||':'||c.state,'certificate_'||c.state,c.company_id,c.id,c.environment,now(),c.valid_to,'/admin/ediel/certificate-trust/certificates#own',c.handler_user_id
 FROM (SELECT x.id,x.company_id,x.environment,e.valid_to,r.handler_user_id,
   CASE WHEN e.valid_to IS NULL THEN 'end_date_missing' WHEN e.valid_to<=now() THEN 'expired'
    WHEN r.status='ordered' AND e.valid_to<=now()+make_interval(days=>x.critical_days_before_expiry) THEN 'ordered_not_loaded' END state
  FROM public.ediel_certificates x
  CROSS JOIN LATERAL (SELECT coalesce(x.valid_to,x.certificate_valid_to) valid_to) e
  LEFT JOIN LATERAL (SELECT y.status,y.handler_user_id FROM public.ediel_certificate_renewal_cases y WHERE y.certificate_id=x.id ORDER BY y.opened_at DESC,y.id LIMIT 1) r ON true
  LEFT JOIN public.companies k ON k.id=x.company_id
  WHERE x.usage IN ('inbound_private','sender_signing') AND x.status IN ('active','renewal_available','expiring','critical','expired')
   AND coalesce(r.status,'open') IN ('open','ordered') AND coalesce(k.status,'active') NOT IN ('closed','archived','pending_deletion','deleted_test_only')
   AND NOT EXISTS(SELECT FROM public.ediel_certificates n WHERE n.id<>x.id AND (n.company_id IS NOT DISTINCT FROM x.company_id
     -- Ett bolag utan egen brevlåda använder det gemensamma certifikatet.
     OR n.company_id IS NULL AND n.scope='platform_shared' AND NOT EXISTS(SELECT FROM public.ediel_mailboxes b WHERE b.company_id=x.company_id
      AND b.environment=x.environment AND b.is_active AND btrim(b.email_address) ~ '^[^[:space:]@<>]+@[^[:space:]@<>]+$')) AND n.environment=x.environment
    AND n.usage=x.usage AND e.valid_to<=now() AND n.status IN ('active','renewal_available','expiring','critical')
    AND coalesce(n.valid_to,n.certificate_valid_to)>now() AND coalesce(n.valid_from,n.certificate_valid_from,now())<=now())) c
 WHERE c.state IS NOT NULL
 UNION ALL
 -- Meddelanden som inte sänds på grund av mottagarens certifikat. Ett larm per meddelande, köning och orsak. Ett meddelande som är sänt, avbrutet eller ersatt larmar inte.
 SELECT 'held:'||o.id||':'||extract(epoch FROM h.since)::bigint||':'||h.reason,'held_certificate_'||h.reason,o.company_id,NULL,o.environment,o.updated_at,NULL,'/admin/ediel/outbox',NULL
 FROM public.ediel_outbox o JOIN public.ediel_messages m ON m.id=o.ediel_message_id AND m.company_id=o.company_id
 CROSS JOIN LATERAL (SELECT greatest(o.created_at,coalesce(o.queued_at,o.created_at)) since,CASE
   -- Katalogen svarar inte: posten provas igen var femtonde minut och larmar när den har väntat i 30 minuter sedan den köades.
   WHEN o.last_error='receiver_certificate_directory_unavailable' THEN CASE WHEN o.status<>'queued' THEN 'directory_stopped'
     WHEN greatest(o.created_at,coalesce(o.queued_at,o.created_at))<=now()-interval '30 minutes' THEN 'directory' END
   WHEN o.status='queued' THEN NULL
   WHEN o.last_error ~ 'crl_missing_encrypted_send_stopped' THEN 'crl'
   WHEN o.last_error ~ 'receiver_certificate_status_revoked' THEN 'revoked'
   -- E-postserverns eget certifikat är ett annat fel. Alla andra texter om certifikat gäller mottagarens.
   WHEN o.last_error ~* '(certifikat|certificate|S/MIME-kryptering misslyckades|recipientInfo)' AND o.last_error !~* '(smtp-certifikat|smtp_certificate)' THEN 'unusable' END reason) h
 WHERE h.reason IS NOT NULL AND o.status IN ('queued','blocked','failed') AND o.sent_at IS NULL
  AND m.direction='outbound' AND upper(btrim(m.message_family)) IN ('PRODAT','UTILTS')
  AND m.status NOT IN ('sent','provider_accepted','delivered','acknowledged','cancelled')
  AND NOT EXISTS(SELECT FROM public.ediel_outbox n WHERE n.ediel_message_id=o.ediel_message_id AND n.id<>o.id AND (n.sent_at IS NOT NULL OR n.status IN ('sent','delivery_uncertain')))
  AND NOT EXISTS(SELECT FROM public.ediel_outbound_requeues q WHERE q.original_outbox_id=o.id)
  -- En Z08H som en senare har ersatt sänds aldrig. Då larmar bara ersättaren.
  AND NOT (m.message_code='Z08' AND public.ediel_supply_rescission_replaced_v1(o.company_id,m.id))
UNION ALL
 -- Nätägarens sista godkända certifikat går snart ut eller har gått ut. Ett nytt måste kontrolleras och godkännas innan dess.
 SELECT 'certificate-recipient:'||a.id||':'||l.id||':'||l.state,'certificate_recipient_'||l.state,NULL::uuid,l.id,'production',now(),l.ends,
  '/admin/ediel/certificate-trust/platform/recipients',NULL::uuid
 FROM (SELECT DISTINCT ON (x.receiver_ediel_id) x.id,x.registration_id FROM gridex_certificate_trust.registered_recipient_approvals x
  ORDER BY x.receiver_ediel_id,x.approved_at DESC,x.id) a
 JOIN gridex_certificate_trust.registry_recipient_registrations r ON r.id=a.registration_id
 CROSS JOIN LATERAL (SELECT c.id,e.ends,c.critical_days_before_expiry days,CASE WHEN e.ends<=now() THEN 'expired' ELSE 'expiring' END state
  FROM jsonb_array_elements(r.leaves) v JOIN public.ediel_certificates c ON c.id=(v->>'id')::uuid
  CROSS JOIN LATERAL (SELECT least(c.valid_to,c.certificate_valid_to) ends) e ORDER BY e.ends DESC,c.id LIMIT 1) l
 WHERE l.ends<=now()+make_interval(days=>l.days)
$function$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.registered_recipient_state_v1(uuid,uuid),
 gridex_certificate_trust.registered_binding_v1(text,jsonb,boolean),
 gridex_certificate_trust.registered_recipient_evidence_v1(uuid),
 gridex_certificate_trust.approve_registered_recipient_v1(uuid,uuid,uuid,text),
 gridex_certificate_trust.registered_read_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
