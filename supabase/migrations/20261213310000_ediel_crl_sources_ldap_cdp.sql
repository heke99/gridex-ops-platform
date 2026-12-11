-- EDIEL CA v2/v3 publicerar CDP endast som LDAP (Svenska kraftnät, Ediel-anvisning bilaga A.3.4 s. 47:
-- sodir01.expisoft.se:389; matris 00_kuvert_och_transport.md §10.5; MOTSAGELSER M-10). Framåtmigrering:
-- 20261208810000 lämnas orörd. En gemensam validering används av CHECK på crl_sources.url och av
-- propose_v2: antingen https://värd/... (oförändrat) eller exakt LDAP-CDP för en godkänd Ediel-CA:
--   ldap://<värd>:389/cn=EDIEL CA v2,o=Steria AB,c=SE?certificateRevocationList;binary?
--   ldap://<värd>:389/cn=EDIEL CA v3,o=Expisoft AB,c=SE?certificateRevocationList;binary?
-- Värden avgränsas i appen av EDIEL_CRL_ALLOWED_HOSTS. Bolag, miljö och fyra ögon är oförändrade.
CREATE FUNCTION gridex_certificate_trust.crl_url_valid_v1(p_url text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT p_url IS NOT NULL AND length(p_url)<=2048 AND (
  p_url ~ '^https://[^/@:]+(/[^\s]*)?$'
  OR p_url ~ '^ldap://[A-Za-z0-9.-]+:389/(cn=EDIEL CA v2,o=Steria AB,c=SE|cn=EDIEL CA v3,o=Expisoft AB,c=SE)\?certificateRevocationList;binary\?$')
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_url_valid_v1(text) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;

ALTER TABLE gridex_certificate_trust.crl_sources DROP CONSTRAINT crl_sources_url_check;
ALTER TABLE gridex_certificate_trust.crl_sources ADD CONSTRAINT crl_sources_url_check CHECK (gridex_certificate_trust.crl_url_valid_v1(url));

-- propose_v2: endast CDP-valideringen byts. Den publicerade kroppen pinnas.
DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_certificate_trust.propose_v2(uuid,jsonb,bytea,jsonb)'::regprocedure)
  IS DISTINCT FROM '8fc8a1ba0b50ff957f57e5552a766a5c34b0a1a2e1eb2548e152f7935adb0b53'
 THEN RAISE EXCEPTION 'ediel_crl_ldap_propose_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $pin$;
CREATE OR REPLACE FUNCTION gridex_certificate_trust.propose_v2(p_actor uuid,p_scope jsonb,p_original_register bytea,p_materials jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE company uuid; result uuid;
BEGIN
 company:=(p_scope->>'companyId')::uuid;
 IF NOT gridex_certificate_trust.actor_authorized_v2(p_actor,company) THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 IF p_scope->>'environment' NOT IN ('test','production') OR nullif(btrim(p_scope->>'receiverEdielId'),'') IS NULL OR nullif(btrim(p_scope->>'registerVersion'),'') IS NULL
  OR (p_scope->>'validTo')::timestamptz<=(p_scope->>'validFrom')::timestamptz
  OR jsonb_typeof(p_materials->'anchors') IS DISTINCT FROM 'array' OR jsonb_typeof(p_materials->'intermediates') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_materials->'crls') IS DISTINCT FROM 'array' OR jsonb_typeof(p_materials->'recipientFingerprints') IS DISTINCT FROM 'array'
  OR jsonb_typeof(p_materials->'crlDistributionPoints') IS DISTINCT FROM 'array' OR jsonb_array_length(p_materials->'crlDistributionPoints') NOT BETWEEN 1 AND 16
  OR EXISTS(SELECT FROM jsonb_array_elements(p_materials->'crlDistributionPoints') u WHERE jsonb_typeof(u)<>'string' OR NOT gridex_certificate_trust.crl_url_valid_v1(u#>>'{}') OR length(u#>>'{}')>2048)
  OR octet_length(p_materials::text)>50331648
 THEN RAISE EXCEPTION 'ediel_certificate_trust_public_originals_invalid'; END IF;
 INSERT INTO gridex_certificate_trust.publication_proposals(company_id,environment,receiver_ediel_id,register_version,scope,original_register,materials,proposed_by)
 VALUES(company,p_scope->>'environment',p_scope->>'receiverEdielId',p_scope->>'registerVersion',p_scope,p_original_register,p_materials,p_actor) RETURNING id INTO result;
 RETURN result;
END $$;

-- read_v1-regression från 20261208810000: den första sparade ögonblicksbilden ersatte hela utgåvans
-- uppsättning start-CRL:er, så en CA utan ny lista (V3 när bara V2 lyckats) tappade sin start-CRL.
-- CRL-utfärdaren (Name-DER ur tbsCertList) avgör vilken start-CRL en ögonblicksbild ersätter.
CREATE FUNCTION gridex_certificate_trust.der_header_v1(b bytea,pos integer) RETURNS integer[]
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE l integer; n integer;
BEGIN
 l:=get_byte(b,pos+1);
 IF l<128 THEN RETURN ARRAY[get_byte(b,pos),2,l]; END IF;
 n:=l-128; IF n<1 OR n>3 THEN RETURN NULL; END IF;
 l:=0; FOR i IN 1..n LOOP l:=l*256+get_byte(b,pos+1+i); END LOOP;
 RETURN ARRAY[get_byte(b,pos),2+n,l];
END $$;
CREATE FUNCTION gridex_certificate_trust.crl_issuer_v1(p_pem text) RETURNS bytea
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE b bytea; h integer[]; pos integer:=0;
BEGIN
 b:=decode(regexp_replace(p_pem,'-----[A-Z0-9 ]+-----|\s','','g'),'base64');
 h:=gridex_certificate_trust.der_header_v1(b,pos); IF h[1]<>48 THEN RETURN NULL; END IF; pos:=pos+h[2];   -- CertificateList
 h:=gridex_certificate_trust.der_header_v1(b,pos); IF h[1]<>48 THEN RETURN NULL; END IF; pos:=pos+h[2];   -- tbsCertList
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1]=2 THEN pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos); END IF;            -- version
 IF h[1]<>48 THEN RETURN NULL; END IF; pos:=pos+h[2]+h[3];                                               -- signature
 h:=gridex_certificate_trust.der_header_v1(b,pos); IF h[1]<>48 OR pos+h[2]+h[3]>length(b) THEN RETURN NULL; END IF;
 RETURN substring(b from pos+1 for h[2]+h[3]);                                                            -- issuer
EXCEPTION WHEN others THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.der_header_v1(bytea,integer) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;
REVOKE ALL ON FUNCTION gridex_certificate_trust.crl_issuer_v1(text) FROM PUBLIC,anon,authenticated,service_role,gridex_ediel_certificate_authority_owner;

DO $pin$ BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_certificate_trust.read_v1(uuid,text,text)'::regprocedure)
  IS DISTINCT FROM 'b6b6f3abb97305e3fd119b3f710376fad6c7b87cbb738df1e425ffe4fb2dc4c1'
 THEN RAISE EXCEPTION 'ediel_crl_read_v1_prerequisite_changed' USING ERRCODE='55000'; END IF;
END $pin$;
-- Läsning: per CA senaste verifierade ögonblicksbild, annars utgåvans verifierade start-CRL.
CREATE OR REPLACE FUNCTION gridex_certificate_trust.read_v1(p_company_id uuid,p_environment text,p_receiver_ediel_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a gridex_certificate_trust.authority_versions%rowtype; count_versions integer; merged_crls jsonb;
BEGIN
 IF p_company_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('test','production') OR nullif(btrim(p_receiver_ediel_id),'') IS NULL THEN RAISE EXCEPTION 'ediel_certificate_trust_scope_required'; END IF;
 SELECT count(*) INTO count_versions FROM gridex_certificate_trust.authority_versions WHERE company_id=p_company_id AND environment=p_environment
  AND receiver_ediel_id=p_receiver_ediel_id AND valid_from<=now() AND valid_to>now();
 IF count_versions=0 THEN RETURN NULL; END IF;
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
END $$;
