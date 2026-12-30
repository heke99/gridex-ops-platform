-- Privat historik över jämförelse mot en oberoende källa. Inga publika RPC:er,
-- inga mottagarutgåvor och ingen ändring i dagens tillits- eller sändningskedja.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.ca_root_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 environment text NOT NULL CHECK(environment IN ('production','test')),
 version text NOT NULL CHECK(version IN ('v2','v3')),
 root_der bytea NOT NULL CHECK(octet_length(root_der) BETWEEN 1 AND 65536),
 root_sha256 text NOT NULL CHECK(root_sha256=encode(sha256(root_der),'hex')),
 source_reference text NOT NULL,
 valid_from timestamptz NOT NULL,
 valid_to timestamptz NOT NULL,
 verified_by uuid NOT NULL,
 verified_at timestamptz NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(isfinite(valid_from) AND isfinite(valid_to) AND valid_from<=verified_at AND verified_at<=approved_at AND approved_at<valid_to),
 UNIQUE(environment,root_sha256)
);
CREATE TABLE gridex_certificate_trust.ca_root_revocations (
 decision_id uuid PRIMARY KEY REFERENCES gridex_certificate_trust.ca_root_decisions(id),
 verified_by uuid NOT NULL,
 reason text NOT NULL,
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $guards$
DECLARE tbl regclass;
BEGIN
 IF EXISTS(SELECT FROM pg_publication_tables WHERE schemaname='gridex_certificate_trust'
           AND tablename IN ('ca_root_decisions','ca_root_revocations')) THEN
  RAISE EXCEPTION 'ca_root_private_storage_required';
 END IF;
 FOREACH tbl IN ARRAY ARRAY['gridex_certificate_trust.ca_root_decisions'::regclass,
                            'gridex_certificate_trust.ca_root_revocations'::regclass] LOOP
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC,anon,authenticated,service_role',tbl);
  EXECUTE format('CREATE TRIGGER ca_root_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %s
    FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1()',tbl);
 END LOOP;
END $guards$;

-- En beslutsfattare per åtgärd. Serialisera byte och återkallelse, även vid samtidiga handläggare.
CREATE FUNCTION gridex_certificate_trust.lock_ca_root_v1(p_actor uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
    OR current_setting('transaction_isolation')<>'read committed' OR p_actor IS NULL THEN
  RAISE EXCEPTION 'ca_root_super_admin_required' USING ERRCODE='42501';
 END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_decisions IN SHARE ROW EXCLUSIVE MODE;
 PERFORM FROM public.admin_users WHERE user_id=p_actor FOR SHARE;
 PERFORM FROM public.user_roles WHERE user_id=p_actor AND company_id IS NULL FOR SHARE;
 PERFORM FROM public.roles WHERE id IN (SELECT role_id FROM public.user_roles WHERE user_id=p_actor AND company_id IS NULL) FOR SHARE;
 PERFORM FROM auth.users WHERE id=p_actor AND deleted_at IS NULL
  AND (banned_until IS NULL OR banned_until<=clock_timestamp())
  AND coalesce(raw_app_meta_data->>'system_account','false')='false' FOR SHARE;
 IF NOT FOUND OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor) IS NOT TRUE THEN
  RAISE EXCEPTION 'ca_root_super_admin_required' USING ERRCODE='42501';
 END IF;
END $$;

CREATE FUNCTION gridex_certificate_trust.ca_root_receipt_v1(p_id uuid)
RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog SET timezone='UTC' AS $$
 SELECT jsonb_build_object('decisionId',d.id,'environment',d.environment,'version',d.version,'rootSha256',d.root_sha256,
  'sourceReference',d.source_reference,'verifiedBy',d.verified_by,'verifiedAt',d.verified_at,'approvedAt',d.approved_at,
  'validFrom',d.valid_from,'validTo',d.valid_to,'revokedAt',r.revoked_at,'revokedBy',r.verified_by,'revocationReason',r.reason)
 FROM gridex_certificate_trust.ca_root_decisions d
 LEFT JOIN gridex_certificate_trust.ca_root_revocations r ON r.decision_id=d.id WHERE d.id=p_id
$$;

-- Bind namn, utgåva och båda tiderna i serverns projektion till just dessa DER-byte.
-- Signatur, CA-egenskaper och nyckelanvändning prövas av serverns X.509-kontroll.
CREATE FUNCTION gridex_certificate_trust.ca_root_fields_v1(b bytea,starts timestamptz,ends timestamptz,ver text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE pos integer:=0; h int[]; tag integer; issuer bytea; stop_at integer; stamp timestamptz; expected text;
 names text[]:=ARRAY['SE',CASE ver WHEN 'v2' THEN 'Steria AB' ELSE 'Expisoft AB' END,'EDIEL CA '||ver];
 attrs text[]:=ARRAY['550406','55040a','550403']; -- X.520 countryName, organizationName, commonName
BEGIN
 -- Certificate och TBSCertificate, därefter version, serienummer, signaturalgoritm och utfärdare.
 FOR i IN 1..2 LOOP
  h:=gridex_certificate_trust.der_header_v1(b,pos);
  IF h[1] IS DISTINCT FROM 48 THEN RETURN false; END IF;
  pos:=pos+h[2];
 END LOOP;
 FOREACH tag IN ARRAY ARRAY[160,2,48,48] LOOP
  h:=gridex_certificate_trust.der_header_v1(b,pos);
  IF h[1] IS DISTINCT FROM tag THEN RETURN false; END IF;
  issuer:=substring(b FROM pos+1 FOR h[2]+h[3]);
  pos:=pos+h[2]+h[3];
 END LOOP;
 -- Avgränsa till de två publicerade namnen med exakt tre enkla RDN, PrintableString eller UTF8String.
 stop_at:=pos; pos:=pos-length(issuer)+h[2];
 FOR i IN 1..3 LOOP
  FOREACH tag IN ARRAY ARRAY[49,48,6] LOOP
   h:=gridex_certificate_trust.der_header_v1(b,pos);
   IF h[1] IS DISTINCT FROM tag OR h[2]<>2
      OR h[3]<>(CASE tag WHEN 49 THEN 9+length(names[i]) WHEN 48 THEN 7+length(names[i]) ELSE 3 END)
   THEN RETURN false; END IF;
   pos:=pos+h[2];
  END LOOP;
  IF substring(b FROM pos+1 FOR 3)<>decode(attrs[i],'hex') THEN RETURN false; END IF;
  pos:=pos+3;
  h:=gridex_certificate_trust.der_header_v1(b,pos);
  IF (h[1] IN (12,19) AND h[2]=2 AND h[3]=length(names[i])
      AND substring(b FROM pos+3 FOR h[3])=convert_to(names[i],'UTF8')) IS NOT TRUE THEN RETURN false; END IF;
  pos:=pos+h[2]+h[3];
 END LOOP;
 IF pos<>stop_at THEN RETURN false; END IF;
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1] IS DISTINCT FROM 48 THEN RETURN false; END IF;
 pos:=pos+h[2]; stop_at:=pos+h[3];
 FOREACH stamp IN ARRAY ARRAY[starts,ends] LOOP
  h:=gridex_certificate_trust.der_header_v1(b,pos);
  IF extract(year FROM stamp) BETWEEN 1950 AND 2049 THEN
   tag:=23; expected:=to_char(stamp,'YYMMDDHH24MISS"Z"');
  ELSE
   tag:=24; expected:=to_char(stamp,'YYYYMMDDHH24MISS"Z"');
  END IF;
  IF h[1] IS DISTINCT FROM tag OR substring(b FROM pos+h[2]+1 FOR h[3]) IS DISTINCT FROM convert_to(expected,'UTF8')
  THEN RETURN false; END IF;
  pos:=pos+h[2]+h[3];
 END LOOP;
 RETURN pos=stop_at AND substring(b FROM pos+1 FOR length(issuer))=issuer;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;

-- Endast för en framtida intern anropare. p_candidates ska vara serverns nyhämtade,
-- signaturkontrollerade utgåva för vald version. Inga kandidatfält från formuläret.
CREATE FUNCTION gridex_certificate_trust.record_ca_root_v1(
 p_actor uuid,p_environment text,p_version text,p_verified_sha256 text,p_source_reference text,
 p_verified_at timestamptz,p_independent boolean,p_candidates jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE c jsonb; b bytea; pem text; expected text; starts timestamptz; ends timestamptz;
 d gridex_certificate_trust.ca_root_decisions%ROWTYPE;
 keys constant text[]:=ARRAY['version','sha256','certificatePem','rootDerBase64','subject','issuer','validFrom','validTo'];
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor);
 IF (p_environment IN ('test','production') AND p_version IN ('v2','v3') AND p_verified_sha256 ~ '^[0-9a-f]{64}$'
     AND p_independent AND isfinite(p_verified_at) AND p_verified_at<=clock_timestamp()
     AND length(p_source_reference) BETWEEN 1 AND 500 AND p_source_reference ~ '\S'
     AND p_source_reference !~* '([[:cntrl:]]|ldaps?:|sodir01[.]expisoft[.]se|-----BEGIN)'
     -- En ren kontrollsumma är aldrig en hänvisning, oavsett avskiljare eller SHA-256-prefix.
     AND p_source_reference ~ '[[:alnum:]]'
     AND regexp_replace(p_source_reference,'[[:space:][:punct:]]','','g') !~* '^(sha256)?[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ca_root_independent_evidence_required'; END IF;
 IF jsonb_typeof(p_candidates) IS DISTINCT FROM 'array' OR octet_length(p_candidates::text)>262144
 THEN RAISE EXCEPTION 'ca_root_candidate_required'; END IF;
 IF jsonb_array_length(p_candidates)<>1 THEN RAISE EXCEPTION 'ca_root_candidate_required'; END IF;
 c:=p_candidates->0;
 expected:='C=SE'||chr(10)||'O='||CASE p_version WHEN 'v2' THEN 'Steria AB' ELSE 'Expisoft AB' END||chr(10)||'CN=EDIEL CA '||p_version;
 IF (jsonb_typeof(c)='object' AND c-keys='{}' AND c ?& keys
     AND NOT EXISTS(SELECT FROM unnest(keys) k WHERE jsonb_typeof(c->k)<>'string')
     AND c->>'version'=p_version AND c->>'sha256'=p_verified_sha256
     AND c->>'subject'=expected AND c->>'issuer'=expected
     AND c->>'validFrom' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$'
     AND c->>'validTo' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ca_root_candidate_invalid'; END IF;
 BEGIN
  starts:=(c->>'validFrom')::timestamptz; ends:=(c->>'validTo')::timestamptz;
  b:=decode(c->>'rootDerBase64','base64'); pem:=c->>'certificatePem';
  IF (starts<=p_verified_at AND ends>clock_timestamp() AND octet_length(b) BETWEEN 1 AND 65536
      AND replace(encode(b,'base64'),E'\n','')=c->>'rootDerBase64' AND encode(sha256(b),'hex')=p_verified_sha256
      AND gridex_certificate_trust.platform_public_pem_v1(pem,false)
      AND decode(split_part(split_part(pem,'-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')=b
      AND gridex_certificate_trust.ca_root_fields_v1(b,starts,ends,p_version)) IS NOT TRUE
  THEN RAISE EXCEPTION 'ca_root_candidate_invalid'; END IF;
 EXCEPTION WHEN data_exception THEN RAISE EXCEPTION 'ca_root_candidate_invalid';
 END;
 SELECT * INTO d FROM gridex_certificate_trust.ca_root_decisions WHERE environment=p_environment AND root_sha256=p_verified_sha256;
 IF FOUND THEN
  IF d.root_der<>b OR d.version<>p_version OR d.source_reference<>p_source_reference
     OR d.verified_by<>p_actor OR d.verified_at<>p_verified_at
     OR EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations WHERE decision_id=d.id)
  THEN RAISE EXCEPTION 'ca_root_decision_conflict'; END IF;
 ELSE
  IF EXISTS(SELECT FROM gridex_certificate_trust.ca_root_decisions x
     WHERE x.environment=p_environment AND x.version=p_version AND x.valid_to>clock_timestamp()
     AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations WHERE decision_id=x.id))
  THEN RAISE EXCEPTION 'ca_root_decision_conflict'; END IF;
  INSERT INTO gridex_certificate_trust.ca_root_decisions(environment,version,root_der,root_sha256,
     source_reference,valid_from,valid_to,verified_by,verified_at)
  VALUES(p_environment,p_version,b,p_verified_sha256,p_source_reference,starts,ends,p_actor,p_verified_at)
  RETURNING * INTO d;
 END IF;
 RETURN gridex_certificate_trust.ca_root_receipt_v1(d.id);
END $$;

CREATE FUNCTION gridex_certificate_trust.revoke_ca_root_v1(
 p_actor uuid,p_environment text,p_version text,p_decision_id uuid,p_root_sha256 text,p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor);
 IF (length(p_reason) BETWEEN 1 AND 500 AND p_reason ~ '\S' AND p_reason !~* '([[:cntrl:]]|-----BEGIN)') IS NOT TRUE
    OR NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_decisions WHERE id=p_decision_id
      AND environment=p_environment AND version=p_version AND root_sha256=p_root_sha256 AND approved_at<=clock_timestamp())
 THEN RAISE EXCEPTION 'ca_root_revocation_invalid'; END IF;
 INSERT INTO gridex_certificate_trust.ca_root_revocations(decision_id,verified_by,reason)
 VALUES(p_decision_id,p_actor,p_reason) ON CONFLICT(decision_id) DO NOTHING;
 IF NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations
    WHERE decision_id=p_decision_id AND verified_by=p_actor AND reason=p_reason)
 THEN RAISE EXCEPTION 'ca_root_revocation_conflict'; END IF;
 RETURN gridex_certificate_trust.ca_root_receipt_v1(p_decision_id);
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.lock_ca_root_v1(uuid),
 gridex_certificate_trust.ca_root_receipt_v1(uuid),
 gridex_certificate_trust.ca_root_fields_v1(bytea,timestamptz,timestamptz,text),
 gridex_certificate_trust.record_ca_root_v1(uuid,text,text,text,text,timestamptz,boolean,jsonb),
 gridex_certificate_trust.revoke_ca_root_v1(uuid,text,text,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
