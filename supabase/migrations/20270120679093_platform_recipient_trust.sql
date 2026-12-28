-- Ett gemensamt beslut om nätägarens publika mottagarcertifikat.
-- Separata original, beslut och spärrlistor. Ingen befintlig utgåva
-- byter ägare och ingen bolagsinställning eller sändningsväg ändras.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.platform_recipient_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receiver_ediel_id text NOT NULL CHECK (receiver_ediel_id ~ '^[0-9]{5}$'),
 register_version text NOT NULL,
 valid_from timestamptz NOT NULL,
 valid_to timestamptz NOT NULL CHECK (isfinite(valid_from) AND isfinite(valid_to) AND valid_to>valid_from),
 scope jsonb NOT NULL CHECK (scope @> '{"platformShared":true,"environment":"production"}' AND NOT scope ? 'companyId'),
 original_register bytea NOT NULL CHECK (octet_length(original_register) BETWEEN 1 AND 16777216),
 original_sha256 text GENERATED ALWAYS AS (encode(sha256(original_register),'hex')) STORED,
 materials jsonb NOT NULL,
 binding jsonb NOT NULL,
 proposed_by uuid NOT NULL,
 proposed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_recipient_by_owner ON gridex_certificate_trust.platform_recipient_proposals(receiver_ediel_id,valid_to);
CREATE TABLE gridex_certificate_trust.platform_recipient_decisions (
 proposal_id uuid PRIMARY KEY REFERENCES gridex_certificate_trust.platform_recipient_proposals(id),
 replaces_edition_id uuid UNIQUE REFERENCES gridex_certificate_trust.platform_recipient_decisions(proposal_id)
  CHECK (replaces_edition_id IS NULL OR (proposal_id<>replaces_edition_id AND decision='approve')),
 decision text NOT NULL CHECK (decision IN ('approve','reject')),
 review_sha256 text NOT NULL CHECK (review_sha256 ~ '^[a-f0-9]{64}$'),
 decided_by uuid NOT NULL,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE gridex_certificate_trust.platform_crl_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 proposal_id uuid NOT NULL REFERENCES gridex_certificate_trust.platform_recipient_decisions(proposal_id),
 url text NOT NULL CHECK (gridex_certificate_trust.crl_url_valid_v1(url)),
 UNIQUE(proposal_id,url)
);
CREATE TABLE gridex_certificate_trust.platform_crl_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES gridex_certificate_trust.platform_crl_sources(id),
 crl_pem text NOT NULL,
 crl_sha256 text NOT NULL,
 issuer bytea NOT NULL,
 this_update timestamptz NOT NULL,
 next_update timestamptz NOT NULL CHECK (next_update>this_update),
 fetched_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(source_id,crl_sha256)
);
CREATE INDEX platform_crl_snapshots_recent ON gridex_certificate_trust.platform_crl_snapshots(source_id,this_update DESC,recorded_at DESC);
CREATE TABLE gridex_certificate_trust.platform_crl_fetch_alarms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source_id uuid NOT NULL REFERENCES gridex_certificate_trust.platform_crl_sources(id),
 code text NOT NULL CHECK (code ~ '^crl_[a-z_]{1,60}$'),
 failed_at timestamptz NOT NULL,
 previous_snapshot_id uuid REFERENCES gridex_certificate_trust.platform_crl_snapshots(id),
 previous_next_update timestamptz,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX platform_crl_failures_recent ON gridex_certificate_trust.platform_crl_fetch_alarms(source_id,failed_at DESC);
DO $guards$
DECLARE tbl regclass;
BEGIN
 FOREACH tbl IN ARRAY ARRAY[
  'gridex_certificate_trust.platform_recipient_proposals'::regclass,
  'gridex_certificate_trust.platform_recipient_decisions'::regclass,
  'gridex_certificate_trust.platform_crl_sources'::regclass,
  'gridex_certificate_trust.platform_crl_snapshots'::regclass,
  'gridex_certificate_trust.platform_crl_fetch_alarms'::regclass
 ] LOOP
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC,anon,authenticated,service_role',tbl);
  EXECUTE format('CREATE TRIGGER platform_recipient_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %s
    FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1()',tbl);
 END LOOP;
END $guards$;

CREATE VIEW gridex_certificate_trust.platform_recipient_editions WITH (security_invoker=true) AS
 SELECT p.*,d.decided_by,d.decided_at
 FROM gridex_certificate_trust.platform_recipient_proposals p
 JOIN gridex_certificate_trust.platform_recipient_decisions d ON d.proposal_id=p.id
 WHERE d.decision='approve' AND d.decided_by<>p.proposed_by
  AND NOT EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_decisions n WHERE n.replaces_edition_id=p.id);
REVOKE ALL ON gridex_certificate_trust.platform_recipient_editions FROM PUBLIC,anon,authenticated,service_role;

-- Exakt ett offentligt PEM-objekt. Utfärdare, adress, policy och signaturer
-- prövas även kryptografiskt på servern vid granskning och före sändning.
CREATE FUNCTION gridex_certificate_trust.platform_public_pem_v1(p_pem text,p_crl boolean)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE label text:=CASE WHEN p_crl THEN 'X509 CRL' ELSE 'CERTIFICATE' END; b bytea; h int[];
BEGIN
 IF p_pem IS NULL OR octet_length(p_pem) NOT BETWEEN 1 AND 5592406
  OR p_pem !~ ('^\s*-----BEGIN '||label||'-----\s+[a-zA-Z0-9+/=\s]+-----END '||label||'-----\s*$')
 THEN RETURN false; END IF;
 b:=decode(split_part(split_part(p_pem,'-----BEGIN '||label||'-----',2),'-----END',1),'base64');
 h:=gridex_certificate_trust.der_header_v1(b,0);
 RETURN coalesce(h[1]=48 AND length(b)=h[2]+h[3] AND CASE WHEN p_crl
   THEN gridex_certificate_trust.crl_issuer_v1(p_pem) IS NOT NULL
   ELSE gridex_certificate_trust.certificate_serial_v1(p_pem) IS NOT NULL END,false);
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_public_pem_v1(text,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Samma bindning till senaste verifierade EL-underlag som vid öppning
-- av vägen. En lokal begränsning påverkar enbart det berörda bolaget.
CREATE FUNCTION gridex_certificate_trust.platform_recipient_routes_v1(p_receiver text,p_company uuid)
RETURNS TABLE(owner_id uuid,actor_id uuid,route_id uuid,family text,address text,subaddress text)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH eligible AS (
  SELECT r.*,count(*) OVER (PARTITION BY r.message_family) AS matches
  FROM public.platform_actor_routes r
  WHERE r.party_id=p_receiver AND r.interchange_party_id=p_receiver AND r.environment='production'
    AND r.is_verified AND r.status='active' AND r.registry_market='EL' AND r.message_family IN ('PRODAT','UTILTS')
    AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date))
 SELECT g.id,a.id,r.id,r.message_family,lower(r.communication_address),nullif(r.subaddress,'')
 FROM eligible r
 JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.status='active' AND a.match_status='verified'
 JOIN public.grid_owners g ON g.platform_market_actor_id=a.id AND g.ediel_id=p_receiver AND g.environment='production' AND g.company_id IS NULL
 WHERE r.matches=1 AND p_receiver NOT IN ('91100','91109')
  AND lower(r.communication_type)='smtp' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
  AND EXISTS (SELECT FROM public.platform_actor_roles t WHERE t.actor_id=a.id AND t.actor_role='grid_owner' AND t.is_active)
  AND EXISTS (SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=a.id AND i.identifier_type='EdielId'
   AND i.identifier_value=p_receiver AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date)
   AND (i.valid_to IS NULL OR i.valid_to>=current_date))
  AND gridex_ediel_readiness.verified_grid_owner_binding_v1(p_company,r.id,g.id)
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_recipient_routes_v1(text,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Ett blad per fingeravtryck. Den granskade ordningen följer originalet,
-- oavsett tabellens ordning. Ett nytt giltigt blad kräver en ny granskning.
CREATE FUNCTION gridex_certificate_trust.platform_recipient_binding_v1(p_receiver text,p_fingerprints jsonb,p_read boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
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
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id IS NULL AND c.scope='platform_shared'
    AND c.owner_ediel_id=p_receiver AND c.environment='production' AND c.usage='outbound_recipient' AND c.purpose IN ('encryption','both')
    AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical','not_yet_valid')
    AND greatest(c.valid_from,c.certificate_valid_from)<=now() AND least(c.valid_to,c.certificate_valid_to)>now()
    AND NOT ids ? c.id::text) THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('ownerId',owner,'actorId',actor,'recipients',recipients,'recipientCertificateIds',ids,'routes',routes);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_recipient_binding_v1(text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Bind hämtningskvittot till tiderna i den autentiserade CRL-filen.
-- Den ordinarie hämtaren verifierar signatur, CA och CDP före lagring.
CREATE FUNCTION gridex_certificate_trust.platform_crl_start_v1(p_pem text)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE b bytea; pos integer:=0; h int[]; stamp text;
BEGIN
 b:=decode(split_part(split_part(p_pem,'-----BEGIN X509 CRL-----',2),'-----END',1),'base64');
 h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2];
 h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2];
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1]=2 THEN pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos); END IF;
 pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos);
 pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos);
 stamp:=convert_from(substring(b from pos+h[2]+1 for h[3]),'UTF8');
 IF h[1]=23 THEN stamp:=CASE WHEN left(stamp,2)>='50' THEN '19' ELSE '20' END||stamp;
 ELSIF h[1] IS DISTINCT FROM 24 THEN RETURN NULL; END IF;
 IF stamp !~ '^\d{14}Z$' THEN RETURN NULL; END IF;
 RETURN make_timestamptz(left(stamp,4)::int,substr(stamp,5,2)::int,substr(stamp,7,2)::int,substr(stamp,9,2)::int,
   substr(stamp,11,2)::int,substr(stamp,13,2)::int,'UTC');
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_crl_start_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Tidpunkterna och originalet ingår i kontrollsumman genom den frysta
-- inlämningen. Tidsstämpeln lagras som ett helt antal mikrosekunder.
CREATE FUNCTION gridex_certificate_trust.platform_review_hash_v1(p gridex_certificate_trust.platform_recipient_proposals)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(p.id,p.proposed_by,extract(epoch FROM p.proposed_at)*1000000,
  p.scope,p.materials,p.original_sha256,p.binding)::text,'UTF8')),'hex')
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_review_hash_v1(gridex_certificate_trust.platform_recipient_proposals) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.platform_proposal_summary_v1(p gridex_certificate_trust.platform_recipient_proposals)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',p.id,'environment','production','receiverEdielId',p.receiver_ediel_id,
  'registerVersion',p.register_version,'proposedBy',p.proposed_by,'proposedAt',p.proposed_at,
  'validFrom',p.valid_from,'validTo',p.valid_to,'originalSha256',p.original_sha256,
  'recipientFingerprints',p.materials->'recipientFingerprints','recipientCertificateIds',p.binding->'recipientCertificateIds')
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_proposal_summary_v1(gridex_certificate_trust.platform_recipient_proposals) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.platform_propose_v1(p_actor uuid,p_scope jsonb,p_original_register bytea,p_materials jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 receiver text:=p_scope->>'receiverEdielId'; start_at timestamptz; end_at timestamptz; k text; result uuid; binding jsonb;
 scope_keys constant text[]:=ARRAY['environment','receiverEdielId','registerVersion','originalReference','legalAuthorityReference',
    'processAuthorityReference','ownerRegisterReference','validFrom','validTo'];
 material_keys constant text[]:=ARRAY['anchors','intermediates','crls','recipientFingerprints','crlDistributionPoints'];
BEGIN
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501';
 END IF;
 IF (p_scope @> '{"environment":"production","platformShared":true}' AND p_scope-'platformShared'-'replacesEditionId'-scope_keys='{}'
  AND p_scope ?& scope_keys AND receiver ~ '^[0-9]{5}$' AND length(p_scope->>'registerVersion')<=200
  AND octet_length(p_original_register) BETWEEN 1 AND 16777216 AND position('PRIVATE KEY-----'::bytea IN p_original_register)=0
  AND jsonb_typeof(p_materials)='object' AND p_materials-material_keys='{}' AND p_materials ?& material_keys
  AND octet_length(p_materials::text)<=50331648) IS NOT TRUE
  OR EXISTS(SELECT FROM unnest(scope_keys) key WHERE jsonb_typeof(p_scope->key)<>'string'
    OR length(btrim(p_scope->>key)) NOT BETWEEN 1 AND 2048 OR p_scope->>key !~ '\S'
    OR p_scope->>key ~* '[[:cntrl:]]|-----BEGIN|-----END|private[ _-]?key|env:|://[^/[:space:]]*@|(^|[^a-z])(password|passwd|secret|pin|token|key|api_key|access_token)\s*[:=]|[?&][^#[:space:]]*=')
 THEN RAISE EXCEPTION 'ediel_certificate_trust_public_originals_invalid'; END IF;
 IF p_scope->>'validFrom' !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$'
  OR p_scope->>'validTo' !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$' THEN
  RAISE EXCEPTION 'ediel_certificate_trust_authority_interval_invalid';
 END IF;
 start_at:=(p_scope->>'validFrom')::timestamptz; end_at:=(p_scope->>'validTo')::timestamptz;
 IF NOT (isfinite(start_at) AND isfinite(end_at) AND end_at>greatest(start_at,clock_timestamp())) THEN
  RAISE EXCEPTION 'ediel_certificate_trust_authority_interval_invalid';
 END IF;
 IF p_scope ? 'replacesEditionId' AND (
    jsonb_typeof(p_scope->'replacesEditionId')='string' AND start_at<=clock_timestamp()
    AND EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
     WHERE e.id::text=p_scope->>'replacesEditionId' AND e.receiver_ediel_id=receiver AND e.register_version<>p_scope->>'registerVersion'
       AND e.valid_from<=clock_timestamp() AND e.valid_to>clock_timestamp())) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_platform_recipient_replacement_not_current'; END IF;
 FOREACH k IN ARRAY material_keys LOOP
  IF jsonb_typeof(p_materials->k) IS DISTINCT FROM 'array' OR jsonb_array_length(p_materials->k)>16
   OR (k<>'intermediates' AND jsonb_array_length(p_materials->k)=0)
   OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(p_materials->k))<>jsonb_array_length(p_materials->k)
   OR EXISTS(SELECT FROM jsonb_array_elements(p_materials->k) x WHERE jsonb_typeof(x)<>'string' OR
     CASE WHEN k='recipientFingerprints' THEN x#>>'{}' !~ '^[a-f0-9]{64}$'
      WHEN k='crlDistributionPoints' THEN length(x#>>'{}')>2048 OR NOT gridex_certificate_trust.crl_url_valid_v1(x#>>'{}')
       OR (x#>>'{}' LIKE 'https://%' AND x#>>'{}' ~ '[[:space:]#?]')
      ELSE length(x#>>'{}')>1048576 OR NOT gridex_certificate_trust.platform_public_pem_v1(x#>>'{}',k='crls') END)
  THEN RAISE EXCEPTION 'ediel_certificate_trust_public_originals_invalid'; END IF;
 END LOOP;
 IF EXISTS(SELECT FROM jsonb_array_elements_text(p_materials->'crls') x
    CROSS JOIN LATERAL gridex_certificate_trust.crl_head_v1(x) h
    WHERE (h.issuer IS NOT NULL AND h.next_update>gridex_certificate_trust.platform_crl_start_v1(x)
      AND gridex_certificate_trust.platform_crl_start_v1(x)<=clock_timestamp()) IS NOT TRUE)
   OR (SELECT count(DISTINCT gridex_certificate_trust.crl_issuer_v1(x)) FROM jsonb_array_elements_text(p_materials->'crls') x)
      <>jsonb_array_length(p_materials->'crls')
 THEN RAISE EXCEPTION 'ediel_certificate_trust_public_originals_invalid'; END IF;
 binding:=gridex_certificate_trust.platform_recipient_binding_v1(receiver,p_materials->'recipientFingerprints',false);
 IF binding IS NULL THEN RAISE EXCEPTION 'ediel_platform_recipient_unverified'; END IF;
 INSERT INTO gridex_certificate_trust.platform_recipient_proposals(receiver_ediel_id,register_version,valid_from,valid_to,
  scope,original_register,materials,binding,proposed_by)
 VALUES(receiver,p_scope->>'registerVersion',start_at,end_at,p_scope,p_original_register,p_materials,binding,p_actor)
 RETURNING id INTO result;
 RETURN result;
END $$;

CREATE FUNCTION gridex_certificate_trust.platform_review_v1(p_actor uuid,p_proposal uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p gridex_certificate_trust.platform_recipient_proposals%rowtype;
BEGIN
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501';
 END IF;
 SELECT * INTO STRICT p FROM gridex_certificate_trust.platform_recipient_proposals WHERE id=p_proposal;
 RETURN gridex_certificate_trust.platform_proposal_summary_v1(p)||jsonb_build_object(
   'scope',p.scope,'materials',p.materials,'originalSize',octet_length(p.original_register),
   'recipients',(SELECT jsonb_agg(r.item-ARRAY['registryIds','family','kind','subaddress','rowProof'] ORDER BY r.n)
    FROM jsonb_array_elements(p.binding->'recipients') WITH ORDINALITY r(item,n)),
   'reviewSha256',gridex_certificate_trust.platform_review_hash_v1(p));
END $$;

CREATE FUNCTION gridex_certificate_trust.platform_decide_v1(p_actor uuid,p_proposal uuid,p_decision text,p_review_sha256 text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p gridex_certificate_trust.platform_recipient_proposals%rowtype;
BEGIN
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501';
 END IF;
 SELECT * INTO STRICT p FROM gridex_certificate_trust.platform_recipient_proposals WHERE id=p_proposal FOR UPDATE;
 IF p_actor=p.proposed_by THEN RAISE EXCEPTION 'ediel_certificate_trust_four_eyes_required' USING ERRCODE='42501'; END IF;
 IF p_review_sha256 IS DISTINCT FROM gridex_certificate_trust.platform_review_hash_v1(p)
  OR (p_decision IN ('approve','reject')) IS NOT TRUE
  OR EXISTS (SELECT FROM gridex_certificate_trust.platform_recipient_decisions d WHERE d.proposal_id=p.id) THEN
  RAISE EXCEPTION 'ediel_certificate_trust_proposal_not_open';
 END IF;
 IF p_decision='approve' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('platform_recipient|production|'||p.receiver_ediel_id,0));
  -- Ett ersättningsbeslut är omedelbart, riktat och oåterkalleligt.
  -- Den äldre utgåvan ligger kvar i journalen för tidigare spärrbesked.
  IF p.scope ? 'replacesEditionId' AND NOT EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
    WHERE e.id::text=p.scope->>'replacesEditionId' AND e.receiver_ediel_id=p.receiver_ediel_id
     AND p.valid_from<=clock_timestamp() AND e.valid_from<=clock_timestamp() AND e.valid_to>clock_timestamp())
  THEN RAISE EXCEPTION 'ediel_platform_recipient_replacement_not_current'; END IF;
  IF EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
    WHERE e.receiver_ediel_id=p.receiver_ediel_id AND e.id::text IS DISTINCT FROM p.scope->>'replacesEditionId'
      AND tstzrange(e.valid_from,e.valid_to)&&tstzrange(p.valid_from,p.valid_to))
   OR EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_proposals q
    JOIN gridex_certificate_trust.platform_recipient_decisions d ON d.proposal_id=q.id AND d.decision='approve'
    WHERE q.receiver_ediel_id=p.receiver_ediel_id AND q.register_version=p.register_version)
  THEN RAISE EXCEPTION 'ediel_certificate_trust_authority_versions_overlap'; END IF;
  PERFORM 1 FROM public.ediel_certificates c WHERE c.company_id IS NULL AND c.scope='platform_shared'
    AND c.environment='production' AND c.owner_ediel_id=p.receiver_ediel_id AND c.usage='outbound_recipient' ORDER BY c.id FOR SHARE;
  IF p.valid_to<=clock_timestamp()
   OR gridex_certificate_trust.platform_recipient_binding_v1(p.receiver_ediel_id,p.materials->'recipientFingerprints',false) IS DISTINCT FROM p.binding
  THEN RAISE EXCEPTION 'ediel_platform_recipient_unverified'; END IF;
 END IF;
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE
  OR (p_decision='approve' AND gridex_ediel_readiness.actor_is_super_admin_v1(p.proposed_by) IS NOT TRUE)
 THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 INSERT INTO gridex_certificate_trust.platform_recipient_decisions(proposal_id,decision,review_sha256,decided_by,replaces_edition_id)
 VALUES(p.id,p_decision,p_review_sha256,p_actor,CASE WHEN p_decision='approve' THEN (p.scope->>'replacesEditionId')::uuid END);
 IF p_decision='approve' THEN
  INSERT INTO gridex_certificate_trust.platform_crl_sources(proposal_id,url)
   SELECT p.id,url FROM jsonb_array_elements_text(p.materials->'crlDistributionPoints') url;
 END IF;
 RETURN p.id;
END $$;

CREATE FUNCTION gridex_certificate_trust.platform_overview_v1(p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501';
 END IF;
 RETURN jsonb_build_object(
  'proposals',(SELECT coalesce(jsonb_agg(gridex_certificate_trust.platform_proposal_summary_v1(p) ORDER BY p.proposed_at DESC),'[]')
    FROM gridex_certificate_trust.platform_recipient_proposals p
    WHERE NOT EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_decisions d WHERE d.proposal_id=p.id)),
  'editions',(SELECT coalesce(jsonb_agg(gridex_certificate_trust.platform_proposal_summary_v1(p)
     ||jsonb_build_object('decidedBy',d.decided_by,'decidedAt',d.decided_at) ORDER BY d.decided_at DESC),'[]')
    FROM gridex_certificate_trust.platform_recipient_proposals p
    JOIN gridex_certificate_trust.platform_recipient_decisions d ON d.proposal_id=p.id AND d.decision='approve'
    WHERE p.valid_to>now() AND NOT EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_decisions n
      WHERE n.replaces_edition_id=p.id)),
  'crlAlarms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'environment','production','receiverEdielId',p.receiver_ediel_id,
    'code',a.code,'failedAt',a.failed_at,'url',s.url,'previousNextUpdate',a.previous_next_update) ORDER BY a.failed_at DESC),'[]')
   FROM (SELECT * FROM gridex_certificate_trust.platform_crl_fetch_alarms ORDER BY failed_at DESC LIMIT 200) a
   JOIN gridex_certificate_trust.platform_crl_sources s ON s.id=a.source_id
   JOIN gridex_certificate_trust.platform_recipient_proposals p ON p.id=s.proposal_id));
END $$;

CREATE FUNCTION public.gridex_ediel_platform_recipient_trust_propose_v1(p_actor_user_id uuid,p_scope jsonb,p_original_register bytea,p_materials jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.platform_propose_v1(p_actor_user_id,p_scope,p_original_register,p_materials);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_platform_recipient_trust_propose_v1(uuid,jsonb,bytea,jsonb), gridex_certificate_trust.platform_propose_v1(uuid,jsonb,bytea,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_platform_recipient_trust_propose_v1(uuid,jsonb,bytea,jsonb), gridex_certificate_trust.platform_propose_v1(uuid,jsonb,bytea,jsonb) TO service_role;

CREATE FUNCTION public.gridex_ediel_platform_recipient_trust_review_v1(p_actor_user_id uuid,p_proposal_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.platform_review_v1(p_actor_user_id,p_proposal_id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_platform_recipient_trust_review_v1(uuid,uuid), gridex_certificate_trust.platform_review_v1(uuid,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_platform_recipient_trust_review_v1(uuid,uuid), gridex_certificate_trust.platform_review_v1(uuid,uuid) TO service_role;

CREATE FUNCTION public.gridex_ediel_platform_recipient_trust_overview_v1(p_actor_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.platform_overview_v1(p_actor_user_id);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_platform_recipient_trust_overview_v1(uuid), gridex_certificate_trust.platform_overview_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_platform_recipient_trust_overview_v1(uuid), gridex_certificate_trust.platform_overview_v1(uuid) TO service_role;

CREATE FUNCTION public.gridex_ediel_platform_recipient_trust_decide_v1(p_actor_user_id uuid,p_proposal_id uuid,p_decision text,p_review_sha256 text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.platform_decide_v1(p_actor_user_id,p_proposal_id,p_decision,p_review_sha256);
END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_platform_recipient_trust_decide_v1(uuid,uuid,text,text), gridex_certificate_trust.platform_decide_v1(uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_platform_recipient_trust_decide_v1(uuid,uuid,text,text), gridex_certificate_trust.platform_decide_v1(uuid,uuid,text,text) TO service_role;

-- Utgåvans startlista per utfärdare ersätts bara av en nyare lista
-- från en källa som godkändes i samma utgåva.
CREATE FUNCTION gridex_certificate_trust.platform_crls_v1(p_id uuid,p_crls jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 WITH newest AS (
   SELECT DISTINCT ON (x.issuer) x.issuer,x.crl_pem FROM gridex_certificate_trust.platform_crl_sources s
   JOIN gridex_certificate_trust.platform_crl_snapshots x ON x.source_id=s.id
   WHERE s.proposal_id=p_id ORDER BY x.issuer,x.this_update DESC,x.recorded_at DESC)
 SELECT jsonb_agg(coalesce(n.crl_pem,c.pem) ORDER BY c.seq) FROM jsonb_array_elements_text(p_crls) WITH ORDINALITY c(pem,seq)
 LEFT JOIN newest n ON n.issuer=gridex_certificate_trust.crl_issuer_v1(c.pem)
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_crls_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.platform_read_v1(p_company uuid,p_environment text,p_receiver text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE e gridex_certificate_trust.platform_recipient_editions%rowtype;
 routes jsonb; blocked jsonb; current_binding jsonb;
BEGIN
 IF p_environment IS DISTINCT FROM 'production' OR NOT EXISTS(
  SELECT FROM public.companies c WHERE c.id=p_company AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed') AND c.archived_at IS NULL
   AND c.closed_at IS NULL AND c.suspended_at IS NULL) THEN RETURN NULL; END IF;
 SELECT * INTO STRICT e FROM gridex_certificate_trust.platform_recipient_editions
  WHERE receiver_ediel_id=p_receiver AND valid_from<=now() AND now()<valid_to;
 current_binding:=gridex_certificate_trust.platform_recipient_binding_v1(p_receiver,e.materials->'recipientFingerprints',true);
 IF current_binding IS DISTINCT FROM e.binding THEN RETURN NULL; END IF;
 SELECT jsonb_agg(jsonb_build_object('family',r->>'family','address',r->>'address','subaddress',r->'subaddress',
    'recipientCertificateIds',ids.list) ORDER BY r->>'family')
 INTO routes FROM jsonb_array_elements(e.binding->'routes') r
 CROSS JOIN LATERAL (
  SELECT jsonb_agg(x.item->'id' ORDER BY x.n) AS list FROM jsonb_array_elements(e.binding->'recipients') WITH ORDINALITY x(item,n)
   WHERE x.item->'registryIds' ? (r->>'registryId')) ids
 WHERE ids.list IS NOT NULL AND gridex_ediel_readiness.verified_grid_owner_binding_v1(
   p_company,(r->>'registryId')::uuid,(e.binding->>'ownerId')::uuid);
 IF routes IS NULL THEN RETURN NULL; END IF;
 -- Ett aktivt lokalt stopp får aldrig bli en plattformsbehörighet.
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.company_id=p_company AND c.environment='production'
  AND c.owner_ediel_id=p_receiver AND c.usage='outbound_recipient'
  AND EXISTS (SELECT FROM unnest(ARRAY[c.status,c.encryption_status]) s
    WHERE lower(btrim(s)) IN ('suspended','inactive','invalid','pending_identifier','validation_failed')))
 THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(x.fp ORDER BY x.n),'[]') INTO blocked
 FROM jsonb_array_elements_text(e.materials->'recipientFingerprints') WITH ORDINALITY x(fp,n)
 JOIN public.ediel_certificates c ON c.id=(e.binding->'recipientCertificateIds'->>((x.n-1)::int))::uuid
 WHERE gridex_certificate_trust.recipient_revocation_known_v1(p_company,c)
   OR EXISTS(SELECT FROM public.ediel_certificates y
      WHERE (y.id=c.id OR (y.company_id=p_company AND y.environment='production' AND y.owner_ediel_id=p_receiver
        AND y.usage='outbound_recipient' AND gridex_certificate_trust.certificate_fingerprint_v1(y)=x.fp))
       AND EXISTS(SELECT FROM unnest(ARRAY[y.status,y.encryption_status,y.metadata->>'crlStatus',y.metadata->>'crl_status']) status
        WHERE lower(btrim(status))='revoked'));
 RETURN jsonb_build_object('registrationId',e.id,'companyId',p_company,'platformShared',true,'environment','production',
  'receiverEdielId',e.receiver_ediel_id,'registerVersion',e.register_version,'originalReference',e.scope->>'originalReference',
  'originalSha256',e.original_sha256,'authorizationReference',concat_ws('|',e.scope->>'legalAuthorityReference',
    e.scope->>'processAuthorityReference',e.scope->>'ownerRegisterReference'),
  'validFrom',e.valid_from,'validTo',e.valid_to,'recipientFingerprints',e.materials->'recipientFingerprints',
  'recipientCertificateIds',e.binding->'recipientCertificateIds','recipientRoutes',routes,'revokedRecipientFingerprints',blocked,
  'recipientBusinessCodes',(SELECT jsonb_object_agg(c->>'id',c->'businessCode') FROM jsonb_array_elements(e.binding->'recipients') c),
  'anchors',e.materials->'anchors','intermediates',e.materials->'intermediates',
  'crls',gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls'));
EXCEPTION WHEN no_data_found THEN RETURN NULL;
 WHEN too_many_rows THEN RAISE EXCEPTION 'ediel_certificate_trust_authority_versions_overlap';
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_read_v1(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Endast när ett bolag helt saknar en giltig egen utgåva prövas den
-- särskilda plattformsutgåvan. Fel på en egen utgåva behåller sitt stopp.
DO $authority$
DECLARE target constant regprocedure:='gridex_certificate_trust.read_v1(uuid,text,text)'::regprocedure;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '2e415e8a041cbb33090e51168d6e8e9621e13c74590e7a2be1fea04bd3565233'
 THEN RAISE EXCEPTION 'platform_recipient_read_prerequisite_changed' USING ERRCODE='55000'; END IF;
 EXECUTE replace(pg_get_functiondef(target),'IF count_versions=0 THEN RETURN NULL;',
  'IF count_versions=0 THEN RETURN gridex_certificate_trust.platform_read_v1(p_company_id,p_environment,p_receiver_ediel_id);');
END $authority$;


CREATE FUNCTION gridex_certificate_trust.platform_sources_v1()
RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('sourceId',s.id,'url',s.url,
  'caPems',(p.materials->'anchors')||(p.materials->'intermediates'),
  'nextUpdate',latest.next_update,'lastFailureAt',failure.failed_at) ORDER BY s.id),'[]')
 FROM gridex_certificate_trust.platform_crl_sources s
 JOIN gridex_certificate_trust.platform_recipient_editions p ON p.id=s.proposal_id
 LEFT JOIN LATERAL (SELECT x.id,x.next_update FROM gridex_certificate_trust.platform_crl_snapshots x
   WHERE x.source_id=s.id ORDER BY x.this_update DESC,x.recorded_at DESC LIMIT 1) latest ON true
 LEFT JOIN LATERAL (SELECT f.failed_at FROM gridex_certificate_trust.platform_crl_fetch_alarms f
   WHERE f.source_id=s.id AND f.previous_snapshot_id IS NOT DISTINCT FROM latest.id ORDER BY f.failed_at DESC LIMIT 1) failure ON true
 WHERE p.valid_to>now()
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_sources_v1() FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.platform_snapshot_v1(p_source_id uuid,p_crl_pem text,p_crl_sha256 text,
 p_this_update timestamptz,p_next_update timestamptz,p_fetched_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE edition uuid; ca bytea; result uuid; previous text; first_update timestamptz;
BEGIN
 SELECT proposal_id INTO STRICT edition FROM gridex_certificate_trust.platform_crl_sources WHERE id=p_source_id FOR NO KEY UPDATE;
 -- Flera källor kan bära samma utfärdares lista. Jämför inom utgåvan.
 PERFORM 1 FROM gridex_certificate_trust.platform_recipient_decisions WHERE proposal_id=edition FOR NO KEY UPDATE;
 IF encode(sha256(convert_to(p_crl_pem,'UTF8')),'hex') IS DISTINCT FROM p_crl_sha256 THEN
   RAISE EXCEPTION 'ediel_crl_snapshot_hash_mismatch';
 END IF;
 IF (octet_length(p_crl_pem)<=1048576 AND gridex_certificate_trust.platform_public_pem_v1(p_crl_pem,true)
    AND gridex_certificate_trust.platform_crl_start_v1(p_crl_pem)=p_this_update
    AND (gridex_certificate_trust.crl_head_v1(p_crl_pem)).next_update=p_next_update
    AND p_this_update<=p_fetched_at AND p_fetched_at<p_next_update AND p_this_update<=clock_timestamp()) IS NOT TRUE
 THEN RAISE EXCEPTION 'ediel_crl_snapshot_invalid'; END IF;
 ca:=gridex_certificate_trust.crl_issuer_v1(p_crl_pem);
 SELECT x.pem INTO STRICT previous FROM gridex_certificate_trust.platform_recipient_editions e
 CROSS JOIN LATERAL jsonb_array_elements_text(gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls')) x(pem)
 WHERE e.id=edition AND gridex_certificate_trust.crl_issuer_v1(x.pem)=ca;
 first_update:=gridex_certificate_trust.platform_crl_start_v1(previous);
 IF first_update IS NULL OR p_this_update<first_update THEN
  RAISE EXCEPTION 'ediel_crl_snapshot_older_than_current';
 END IF;
 IF p_this_update=first_update AND regexp_replace(p_crl_pem,'\s','','g')<>regexp_replace(previous,'\s','','g')
 THEN RAISE EXCEPTION 'ediel_crl_snapshot_ambiguous'; END IF;
 INSERT INTO gridex_certificate_trust.platform_crl_snapshots(source_id,crl_pem,crl_sha256,issuer,this_update,next_update,fetched_at)
 VALUES(p_source_id,p_crl_pem,p_crl_sha256,ca,p_this_update,p_next_update,p_fetched_at)
 ON CONFLICT(source_id,crl_sha256) DO NOTHING RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_snapshot_v1(uuid,text,text,timestamptz,timestamptz,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.platform_fetch_failure_v1(p_source_id uuid,p_code text,p_failed_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE prev gridex_certificate_trust.platform_crl_snapshots%rowtype; result uuid;
BEGIN
 PERFORM 1 FROM gridex_certificate_trust.platform_crl_sources WHERE id=p_source_id FOR NO KEY UPDATE;
 SELECT * INTO prev FROM gridex_certificate_trust.platform_crl_snapshots WHERE source_id=p_source_id
  ORDER BY this_update DESC,recorded_at DESC LIMIT 1;
 IF p_code ~ '^crl_[a-z_]{1,60}$' AND p_failed_at IS NOT NULL THEN
  SELECT f.id INTO result FROM gridex_certificate_trust.platform_crl_fetch_alarms f WHERE f.source_id=p_source_id
   AND f.previous_snapshot_id IS NOT DISTINCT FROM prev.id AND f.failed_at>p_failed_at-interval '1 hour'
   ORDER BY f.failed_at DESC LIMIT 1;
  IF FOUND THEN RETURN result; END IF;
 END IF;
 INSERT INTO gridex_certificate_trust.platform_crl_fetch_alarms(source_id,code,failed_at,previous_snapshot_id,previous_next_update)
 VALUES(p_source_id,p_code,p_failed_at,prev.id,prev.next_update) RETURNING id INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.platform_fetch_failure_v1(uuid,text,timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Behåll befintliga RPC-signaturer och deras behörighetskontroller.
-- Varje utgåva har egna källor även om nätadressen är densamma.
-- Kontrollera alla funktionskroppar innan vi lägger till den separata vägen.
DO $crl$
DECLARE
 sources constant regprocedure:='gridex_certificate_trust.crl_sources_v1()'::regprocedure;
 save_snapshot constant regprocedure:='gridex_certificate_trust.crl_snapshot_record_v1(uuid,text,text,timestamptz,timestamptz,timestamptz)'::regprocedure;
 save_failure constant regprocedure:='gridex_certificate_trust.crl_fetch_failure_record_v1(uuid,text,timestamptz)'::regprocedure;
 alarms constant regprocedure:='gridex_certificate_trust.crl_alarms_v1()'::regprocedure;
 listed constant regprocedure:='gridex_certificate_trust.recipient_revocation_listed_v1(uuid,public.ediel_certificates)'::regprocedure;
 definition text;
BEGIN
 IF EXISTS (SELECT FROM (VALUES
  (sources,'de6682e5465c39de1f4505e02d9c1dfec9b782aa385c99df7ced38981900e59e'),
  (save_snapshot,'1c14a2c30750a1d0890d8b5543becf4173d01d2beb5b9a367607d93b3702c761'),
  (save_failure,'33b8337fec23f5ef06dda3e141e9a60ec8b8acdfed1497d1474d6190f2d600d1'),
  (alarms,'693c39119319b1cba9c2b752b23b043b099a5436c8ada0b37693a5d93a8262f1'),
  (listed,'0dc2473a6f0db84359850c9f8f5cf8ec49dbfd38481bcccf4eace5191602f4b1')
 ) expected(proc,hash) LEFT JOIN pg_proc p ON p.oid=expected.proc
 WHERE encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') IS DISTINCT FROM expected.hash)
 THEN RAISE EXCEPTION 'platform_recipient_crl_prerequisite_changed' USING ERRCODE='55000'; END IF;

 EXECUTE replace(pg_get_functiondef(sources),'SELECT coalesce(jsonb_agg(',
  'SELECT gridex_certificate_trust.platform_sources_v1()||coalesce(jsonb_agg(');
 EXECUTE replace(pg_get_functiondef(save_snapshot),'BEGIN',$new$BEGIN
 IF EXISTS(SELECT FROM gridex_certificate_trust.platform_crl_sources WHERE id=p_source_id) THEN
  RETURN gridex_certificate_trust.platform_snapshot_v1(p_source_id,p_crl_pem,p_crl_sha256,p_this_update,p_next_update,p_fetched_at);
 END IF;$new$);
 EXECUTE replace(pg_get_functiondef(save_failure),'BEGIN',$new$BEGIN
 IF EXISTS(SELECT FROM gridex_certificate_trust.platform_crl_sources WHERE id=p_source_id) THEN
  RETURN gridex_certificate_trust.platform_fetch_failure_v1(p_source_id,p_code,p_failed_at);
 END IF;$new$);

 -- Samma larm för försenad lista vid samma utfärdare och miljö, aldrig en
 -- kopia med falsk bolagstillhörighet. Använd redan vald lista per CA.
 definition:=replace(pg_get_functiondef(alarms),'AND a.valid_to>now()),',$new$AND a.valid_to>now()
   UNION ALL SELECT e.id,NULL::uuid,'production',gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls')
    FROM gridex_certificate_trust.platform_recipient_editions e WHERE e.valid_from<=now() AND e.valid_to>now()),$new$);
 EXECUTE definition;

 -- Återanvänd samma kontroll av bladets och kedjans serienummer i SQL.
 -- NULL som versions-id ser till att inga bolagslistor kan läsas i tillägget.
 EXECUTE replace(pg_get_functiondef(listed),'gridex_certificate_trust.certificate_fingerprint_v1(x) LOOP',
  $new$gridex_certificate_trust.certificate_fingerprint_v1(x)
  UNION ALL
  SELECT NULL::uuid,(e.materials->'crls')||gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls'),e.materials->'intermediates'
  FROM gridex_certificate_trust.platform_recipient_proposals e
  JOIN gridex_certificate_trust.platform_recipient_decisions d ON d.proposal_id=e.id AND d.decision='approve'
  WHERE x.company_id IS NULL AND x.scope='platform_shared' AND x.usage='outbound_recipient' AND x.environment='production'
   AND e.receiver_ediel_id=x.owner_ediel_id AND e.valid_from<=now()
   AND e.materials->'recipientFingerprints' ? gridex_certificate_trust.certificate_fingerprint_v1(x) LOOP$new$);
END $crl$;

-- Sökresultat som påstår att certifikat saknas får inte gå förbi en
-- aktuell utgåva. Vid avbrott måste det vara just bolagets gällande
-- utgåva, med samtliga granskade källor och den senaste sparade listan.
DO $incident$
DECLARE target constant regprocedure:='gridex_transport_exception.case_v1(public.ediel_messages,jsonb)'::regprocedure;
 definition text;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '0fc4de856f09f12d66deae2233d6510bbf88999eaa8044647f361baeb708b125'
 THEN RAISE EXCEPTION 'platform_recipient_case_prerequisite_changed' USING ERRCODE='55000'; END IF;
 definition:=replace(pg_get_functiondef(target),$old$THEN RAISE EXCEPTION 'transport_exception_completed_no_certificate_search_required'$old$,
  $new$OR EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
     WHERE m.environment='production' AND e.receiver_ediel_id=m.receiver_ediel_id
      AND e.valid_from<=clock_timestamp() AND e.valid_to>clock_timestamp())
   THEN RAISE EXCEPTION 'transport_exception_completed_no_certificate_search_required'$new$);
 EXECUTE replace(definition,$old$IF NOT FOUND THEN RAISE EXCEPTION 'transport_exception_actual_previous_crl_owner_required'$old$,
  $new$IF NOT FOUND THEN
   SELECT r.data->'crls' INTO a.crls
   FROM gridex_certificate_trust.platform_recipient_editions e
   CROSS JOIN LATERAL gridex_certificate_trust.read_v1(m.company_id,m.environment,m.receiver_ediel_id) r(data)
   WHERE e.id::text=s#>>'{incident,certificateAuthorityId}'
    AND r.data->'platformShared'='true' AND r.data->>'registrationId'=e.id::text
    AND jsonb_array_length(cdps)=jsonb_array_length(e.materials->'crlDistributionPoints')
    AND NOT EXISTS(SELECT FROM jsonb_array_elements(cdps) c WHERE NOT (e.materials->'crlDistributionPoints' ? (c->>'cdp')));
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'transport_exception_actual_previous_crl_owner_required'$new$);
END $incident$;

COMMIT;
