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

-- Underlaget som det är nu. Avtrycket omfattar vägen, ägaren, varje certifikat,
-- kvittot och rotbesluten, men inte spärrlistan, som byts löpande.
CREATE FUNCTION gridex_certificate_trust.registered_recipient_state_v1(p_route_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 r public.platform_actor_routes%ROWTYPE; hit record; own record;
 receipt gridex_certificate_trust.registry_recipient_registrations%ROWTYPE;
 binding jsonb; route_row jsonb; wire text; roots jsonb; anchors jsonb; lists jsonb; root_end timestamptz; n integer; started boolean;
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
   count(*) FILTER (WHERE c.ends<=clock_timestamp()) ended, count(*) FILTER (WHERE c.usable) usable,
   jsonb_agg(jsonb_build_object('id',c.id,'fingerprintSha256',c.fp) ORDER BY c.id) FILTER (WHERE c.usable) leaves,
   jsonb_agg(c.fp ORDER BY c.id) FILTER (WHERE c.usable) fps,
   jsonb_agg(c.id ORDER BY c.id) FILTER (WHERE c.usable) ids,
   min(c.ends) FILTER (WHERE c.usable) leaf_end
 INTO own FROM (
  SELECT e.id,e.status,e.encryption_status,e.metadata,gridex_certificate_trust.certificate_fingerprint_v1(e) fp,t.starts,t.ends,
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
 ORDER BY q.recorded_at DESC,q.id LIMIT 1;
 IF NOT FOUND THEN RETURN '{"status":"held","reason":"registration_missing"}'; END IF;
 IF receipt.wire_sha256 IS DISTINCT FROM wire THEN RETURN '{"status":"held","reason":"route_changed"}'; END IF;
 -- Ett tillkommet eller borttaget certifikat kräver en ny kontroll av hela uppsättningen.
 IF (SELECT jsonb_agg(jsonb_build_object('id',v->'id','fingerprintSha256',v->'fingerprintSha256') ORDER BY (v->>'id')::uuid)
     FROM jsonb_array_elements(receipt.leaves) v) IS DISTINCT FROM own.leaves
 THEN RETURN '{"status":"held","reason":"registration_missing"}'; END IF;

 SELECT count(*),jsonb_agg(jsonb_build_array(d.id,d.version,d.root_sha256) ORDER BY d.version),
   jsonb_agg(gridex_certificate_trust.root_pem_v1(d.root_der) ORDER BY d.version),min(d.valid_to),
   jsonb_agg(l.crl_pem ORDER BY d.version),
   bool_and((l.this_update<=clock_timestamp()) IS TRUE)
 INTO n,roots,anchors,root_end,lists,started FROM gridex_certificate_trust.current_issuers_v1() d
 LEFT JOIN LATERAL gridex_certificate_trust.issuer_list_v1(d.id) l ON true
 WHERE EXISTS(SELECT FROM jsonb_array_elements(receipt.leaves) v WHERE v->>'decisionId'=d.id::text
   AND v->>'version'=d.version AND v->>'rootSha256'=d.root_sha256);
 IF n=0 OR n<>(SELECT count(DISTINCT v->>'decisionId') FROM jsonb_array_elements(receipt.leaves) v)
 THEN RETURN '{"status":"held","reason":"issuer_not_approved"}'; END IF;
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE own.ids ? c.id::text
   AND gridex_certificate_trust.recipient_revocation_known_v1(NULL,c) IS NOT FALSE)
 THEN RETURN '{"status":"held","reason":"certificate_revoked"}'; END IF;
 -- SV.03: en lista som har gått ut är den föregående listan och används vidare, med larm.
 -- Samma villkor som crlTransportDecision, som prövar listan igen vid varje sändning.
 IF started IS NOT TRUE THEN RETURN '{"status":"held","reason":"crl_missing"}'; END IF;

 binding:=gridex_certificate_trust.platform_recipient_binding_v1(r.party_id,own.fps,true);
 SELECT v INTO route_row FROM jsonb_array_elements(binding->'routes') v WHERE v->>'registryId'=p_route_id::text;
 IF (binding->>'actorId'=hit.actor_id::text AND binding->>'ownerId'=hit.owner_id::text AND route_row->>'address'=hit.address
   AND binding->'recipientCertificateIds'=own.ids
   AND EXISTS(SELECT FROM jsonb_array_elements(binding->'recipients') v WHERE v->'registryIds' ? p_route_id::text)) IS NOT TRUE
 THEN RETURN '{"status":"held","reason":"route_changed"}'; END IF;
 RETURN jsonb_build_object('status','ready','receiverEdielId',r.party_id,'ownerId',hit.owner_id,
  'registration',jsonb_build_object('id',receipt.id,'evidenceSha256',receipt.evidence_sha256,'sourceSha256',receipt.source_sha256),
  'certificateIds',own.ids,'fingerprints',own.fps,'anchors',anchors,'crls',lists,'validTo',least(own.leaf_end,root_end),
  'route',jsonb_build_object('family','PRODAT','address',route_row->>'address','subaddress',route_row->'subaddress',
    'recipientCertificateIds',(SELECT jsonb_agg(v->'id' ORDER BY k)
      FROM jsonb_array_elements(binding->'recipients') WITH ORDINALITY x(v,k) WHERE v->'registryIds' ? p_route_id::text)),
  'businessCodes',(SELECT jsonb_object_agg(v->>'id',v->'businessCode') FROM jsonb_array_elements(binding->'recipients') v),
  'digest',encode(sha256(convert_to(jsonb_build_array('gridex/registered-recipient/v1',p_route_id,wire,hit.owner_id,hit.actor_id,route_row,
    (SELECT jsonb_agg(v-ARRAY['registryIds','addresses'] ORDER BY k)
      FROM jsonb_array_elements(binding->'recipients') WITH ORDINALITY x(v,k)),
    receipt.id,receipt.evidence_sha256,roots)::text,'UTF8')),'hex'));
END $$;

-- Underlaget inför godkännandet. Då ska båda utfärdarnas listor vara hämtade och gälla.
CREATE FUNCTION gridex_certificate_trust.registered_recipient_evidence_v1(p_route_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE s jsonb:=gridex_certificate_trust.registered_recipient_state_v1(p_route_id);
BEGIN
 IF s->>'status' IS DISTINCT FROM 'ready' THEN RETURN s; END IF;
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
DECLARE s jsonb; result uuid; receiver text; receipt uuid;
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
 SELECT r.receiver_ediel_id INTO STRICT receiver
 FROM gridex_certificate_trust.registry_recipient_registrations r WHERE r.id=receipt;
 INSERT INTO gridex_certificate_trust.registered_recipient_approvals(
   approval_id,route_id,receiver_ediel_id,registration_id,evidence_digest,approved_by)
 VALUES(p_approval_id,p_route_id,receiver,receipt,p_evidence_digest,p_actor) RETURNING id INTO result;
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
 s:=gridex_certificate_trust.registered_recipient_state_v1(a.route_id);
 IF (s->>'status'='ready' AND s->>'digest'=a.evidence_digest AND s#>>'{registration,id}'=a.registration_id::text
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

-- Oförändrad kopia av den gällande läsningen med den tredje källan tillagd.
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

REVOKE ALL ON FUNCTION gridex_certificate_trust.registered_recipient_state_v1(uuid),
 gridex_certificate_trust.registered_recipient_evidence_v1(uuid),
 gridex_certificate_trust.approve_registered_recipient_v1(uuid,uuid,uuid,text),
 gridex_certificate_trust.registered_read_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
