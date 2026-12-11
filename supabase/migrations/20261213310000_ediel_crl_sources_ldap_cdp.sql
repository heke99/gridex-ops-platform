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
