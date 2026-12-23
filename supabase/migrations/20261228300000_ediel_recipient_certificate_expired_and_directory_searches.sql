-- r4456 TR.12, TR.15.
-- 1) Klartextregeln räknar bara mottagarcertifikat som inte har gått ut. Okänt slutdatum räknas som
--    att certifikat finns. Ett certifikat som rutten pekar ut hindrar klartext så länge det inte är
--    ett utgånget mottagarcertifikat för samma mottagare. Saknas certifikat helt krävs dessutom ett
--    färskt svar från katalogen att inget finns. Alla andra villkor är oförändrade.
-- 2) Klartextlarmet får en orsak: missing (inget certifikat) eller expired (bara utgångna). Det sparas en gång
--    per orsak och sändningsförsök, och databasen kräver larmet för just det försök som pågår.
-- 3) Logg över sökningar i certifikatkatalogen. Databasen släpper fram högst en sökning per adress
--    och timme för hela plattformen. Övriga får det publika svaret ur loggen.
-- Funktioner ersätts bara från exakt känd förbild. Sparade rader ändras inte.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

DO $pin$
DECLARE target record;
BEGIN
 FOR target IN SELECT * FROM (VALUES
  ('gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid,public.ediel_messages)','f9bd45154f376e7a8ca9ea2254d7ab9d80bbd890e406c172db95baa42f9e6b16'),
  ('gridex_certificate_trust.plaintext_alarm_record_v1(uuid,text,uuid,text)','f383d8ca90efb67c6f0544a101e07558829820f068b2bb5b95f048623cc76a4b'),
  ('gridex_certificate_trust.admin_overview_v1(uuid,uuid)','acd4b15fff1574557a129f97000eac6fab17be9c01753b6df1af8fea05ee9146')) v(name,sha) LOOP
  IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target.name::regprocedure) IS DISTINCT FROM target.sha
  THEN RAISE EXCEPTION 'ediel_recipient_certificate_expired_prerequisite_changed:%',target.name USING ERRCODE='55000'; END IF;
 END LOOP;
END $pin$;

-- En spärr som har setts i spärrlistan minns bolaget. Efter slutdatum prövas spärrlistan inte längre, och
-- certifikatet skulle annars räknas som bara utgånget. Raden på certifikatet ändras inte: den kan vara delad.
CREATE TABLE gridex_certificate_trust.recipient_revocations (
 company_id uuid NOT NULL REFERENCES public.companies(id),
 fingerprint_sha256 text NOT NULL CHECK(fingerprint_sha256 ~ '^[0-9a-f]{64}$'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(company_id,fingerprint_sha256)
);
ALTER TABLE gridex_certificate_trust.recipient_revocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.recipient_revocations FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_certificate_trust.recipient_revocations FROM PUBLIC,anon,authenticated,service_role;

-- Fingeravtrycket räknas ur certifikatet självt. Går det inte att läsa används det sparade.
CREATE FUNCTION gridex_certificate_trust.certificate_fingerprint_v1(x public.ediel_certificates) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF x.public_certificate_pem LIKE '%-----BEGIN CERTIFICATE-----%' THEN
  RETURN encode(sha256(decode(regexp_replace(split_part(split_part(x.public_certificate_pem,'-----BEGIN CERTIFICATE-----',2),'-----END',1),'\s','','g'),'base64')),'hex');
 END IF;
 RETURN lower(replace(coalesce(x.fingerprint_sha256,x.certificate_fingerprint),':',''));
EXCEPTION WHEN data_exception THEN RETURN lower(replace(coalesce(x.fingerprint_sha256,x.certificate_fingerprint),':',''));
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.certificate_fingerprint_v1(public.ediel_certificates) FROM PUBLIC,anon,authenticated,service_role;

-- Certifikatets serienummer som det står i en spärrlista (DER, med tagg och längd).
CREATE FUNCTION gridex_certificate_trust.certificate_serial_v1(p_pem text) RETURNS bytea
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE b bytea; h integer[]; pos integer:=0;
BEGIN
 b:=decode(split_part(split_part(p_pem,'-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64');
 IF length(b) IS NULL OR length(b)<16 THEN RETURN NULL; END IF;
 h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2];                                        -- Certificate
 h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2];                                        -- tbsCertificate
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1]=160 THEN pos:=pos+h[2]+h[3]; h:=gridex_certificate_trust.der_header_v1(b,pos); END IF;          -- version
 IF h[1] IS DISTINCT FROM 2 THEN RETURN NULL; END IF;
 RETURN substring(b from pos+1 for h[2]+h[3]);
EXCEPTION WHEN data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.certificate_serial_v1(text) FROM PUBLIC,anon,authenticated,service_role;

-- Säger bolagets sparade spärrlistor för mottagaren att certifikatet, eller en CA i utgåvan, är spärrat?
-- Svaret finns kvar även om spärren inte kunde sparas när den sågs: listorna ändras och raderas aldrig. Listan som
-- gällde vid slutdatum avgör, och nästa lista tas med för en spärr som kom sist. Går en lista eller certifikatet inte att läsa blir svaret ja.
CREATE FUNCTION gridex_certificate_trust.recipient_revocation_listed_v1(p_company_id uuid,x public.ediel_certificates) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_end timestamptz:=coalesce(greatest(x.valid_to,x.certificate_valid_to),'infinity'); v_leaf bytea:=gridex_certificate_trust.certificate_serial_v1(x.public_certificate_pem);
 a record; list text; block text; b bytea; h integer[]; serial bytea; serials bytea[]; lists text[];
BEGIN
 FOR a IN SELECT v.id,v.crls,v.intermediates FROM gridex_certificate_trust.authority_versions v
  WHERE v.company_id=p_company_id AND v.receiver_ediel_id=x.owner_ediel_id
   AND v.recipient_fingerprints ? gridex_certificate_trust.certificate_fingerprint_v1(x) LOOP
  IF v_leaf IS NULL THEN RETURN true; END IF;
  serials:=ARRAY[v_leaf]||ARRAY(SELECT gridex_certificate_trust.certificate_serial_v1(i) FROM jsonb_array_elements_text(a.intermediates) i);
  lists:=ARRAY(SELECT l.crl_pem FROM gridex_certificate_trust.crl_sources s CROSS JOIN LATERAL (
    (SELECT n.crl_pem FROM gridex_certificate_trust.crl_snapshots n WHERE n.source_id=s.id AND n.company_id=p_company_id AND n.this_update<=v_end ORDER BY n.this_update DESC,n.recorded_at DESC LIMIT 1)
    UNION ALL
    (SELECT n.crl_pem FROM gridex_certificate_trust.crl_snapshots n WHERE n.source_id=s.id AND n.company_id=p_company_id AND n.this_update>v_end ORDER BY n.this_update,n.recorded_at LIMIT 1)) l
   WHERE s.authority_version_id=a.id AND s.company_id=p_company_id);
  -- Utgåvans egen startlista läses alltid. Den kan ha varit den enda som gällde före slutdatum.
  lists:=lists||ARRAY(SELECT jsonb_array_elements_text(a.crls));
  FOREACH list IN ARRAY lists LOOP
   IF list NOT LIKE '%-----BEGIN X509 CRL-----%' THEN RETURN true; END IF;
   FOR block IN SELECT part FROM regexp_split_to_table(list,'-----BEGIN X509 CRL-----') WITH ORDINALITY p(part,n) WHERE n>1 LOOP
    b:=decode(split_part(block,'-----END',1),'base64');
    -- En tom eller avkortad lista är oläslig.
    IF length(b)<16 THEN RETURN true; END IF;
    h:=gridex_certificate_trust.der_header_v1(b,0);
    IF h[1] IS DISTINCT FROM 48 OR length(b)<>h[2]+h[3] THEN RETURN true; END IF;
    -- Efter serienumret i en spärrpost står alltid en tid (UTCTime eller GeneralizedTime).
    FOREACH serial IN ARRAY serials LOOP
     IF serial IS NOT NULL AND (position(serial||'\x17'::bytea IN b)>0 OR position(serial||'\x18'::bytea IN b)>0) THEN RETURN true; END IF;
    END LOOP;
   END LOOP;
  END LOOP;
 END LOOP;
 RETURN false;
EXCEPTION WHEN data_exception THEN RETURN true;
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.recipient_revocation_listed_v1(uuid,public.ediel_certificates) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION gridex_certificate_trust.recipient_revocation_known_v1(p_company_id uuid,x public.ediel_certificates) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM gridex_certificate_trust.recipient_revocations r WHERE r.company_id=p_company_id
  AND r.fingerprint_sha256=gridex_certificate_trust.certificate_fingerprint_v1(x)) THEN true
  ELSE gridex_certificate_trust.recipient_revocation_listed_v1(p_company_id,x) END
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.recipient_revocation_known_v1(uuid,public.ediel_certificates) FROM PUBLIC,anon,authenticated,service_role;

-- Bolagets och plattformens delade mottagarcertifikat för en mottagare. ended är sant först när
-- radens senaste kända slutdatum har passerat. En rad som är spärrad eller avstängd räknas aldrig som
-- utgången, för den ska hålla sändningen. Samma urval som recipientCertificatePresent i koden.
CREATE FUNCTION gridex_certificate_trust.recipient_certificates_v1(p_company_id uuid,p_receiver_ediel_id text) RETURNS TABLE(certificate_id uuid,ended boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT x.id,CASE WHEN coalesce(greatest(x.valid_to,x.certificate_valid_to)<=now(),false)
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[x.status,x.encryption_status,x.metadata->>'crlStatus',x.metadata->>'crl_status']) s
   WHERE lower(btrim(s)) IN ('revoked','suspended','inactive','invalid','pending_identifier'))
  THEN NOT gridex_certificate_trust.recipient_revocation_known_v1(p_company_id,x) ELSE false END FROM public.ediel_certificates x
 WHERE (x.company_id=p_company_id OR (x.company_id IS NULL AND x.scope='platform_shared'))
  AND x.usage='outbound_recipient' AND x.owner_ediel_id=p_receiver_ediel_id
  AND x.purpose IN ('encryption','both') AND x.status NOT IN ('archived','deleted')
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.recipient_certificates_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Äldre larmrader saknar orsak och försök och visas utan dem.
ALTER TABLE gridex_certificate_trust.plaintext_no_certificate_alarms
 ADD COLUMN reason text CHECK(reason IN ('missing','expired')),
 ADD COLUMN send_attempt_id uuid,
 DROP CONSTRAINT plaintext_no_certificate_alarms_company_id_message_id_key,
 ADD CONSTRAINT plaintext_no_certificate_alarms_once_per_attempt UNIQUE NULLS NOT DISTINCT(company_id,message_id,receiver_ediel_id,reason,send_attempt_id);

CREATE FUNCTION gridex_certificate_trust.plaintext_reason_v1(p_company_id uuid,p_receiver_ediel_id text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM gridex_certificate_trust.recipient_certificates_v1(p_company_id,p_receiver_ediel_id)) THEN 'expired' ELSE 'missing' END
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.plaintext_reason_v1(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Utkorgens pågående försök. NULL när meddelandet sänds utan utkorgen.
CREATE FUNCTION gridex_certificate_trust.current_send_attempt_v1(p_company_id uuid,p_message_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT o.current_send_attempt_id FROM public.ediel_outbox o
  WHERE o.company_id=p_company_id AND o.ediel_message_id=p_message_id AND o.status='sending' ORDER BY o.locked_at DESC NULLS LAST,o.id LIMIT 1
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.current_send_attempt_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.plaintext_alarm_record_v1(p_company_id uuid,p_environment text,p_message_id uuid,p_receiver_ediel_id text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result uuid; v_reason text:=gridex_certificate_trust.plaintext_reason_v1(p_company_id,p_receiver_ediel_id);
 v_attempt uuid:=gridex_certificate_trust.current_send_attempt_v1(p_company_id,p_message_id);
BEGIN
 IF p_company_id IS NULL OR p_message_id IS NULL THEN RAISE EXCEPTION 'ediel_plaintext_alarm_scope_required'; END IF;
 INSERT INTO gridex_certificate_trust.plaintext_no_certificate_alarms(company_id,environment,message_id,receiver_ediel_id,message_family,mandatory_tls,reason,send_attempt_id)
 VALUES(p_company_id,p_environment,p_message_id,p_receiver_ediel_id,'PRODAT',true,v_reason,v_attempt)
 ON CONFLICT ON CONSTRAINT plaintext_no_certificate_alarms_once_per_attempt DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN SELECT id INTO result FROM gridex_certificate_trust.plaintext_no_certificate_alarms WHERE company_id=p_company_id AND message_id=p_message_id
  AND receiver_ediel_id=p_receiver_ediel_id AND reason=v_reason AND send_attempt_id IS NOT DISTINCT FROM v_attempt; END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION gridex_certificate_trust.admin_overview_v1(p_actor uuid,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT gridex_certificate_trust.actor_authorized_v2(p_actor,p_company_id) THEN RAISE EXCEPTION 'ediel_certificate_trust_config_actor_not_authorized' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
  'proposals',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'environment',p.environment,'receiverEdielId',p.receiver_ediel_id,'registerVersion',p.register_version,
     'proposedBy',p.proposed_by,'proposedAt',p.proposed_at,'validFrom',p.scope->>'validFrom','validTo',p.scope->>'validTo') ORDER BY p.proposed_at DESC),'[]'::jsonb)
   FROM gridex_certificate_trust.publication_proposals p WHERE p.company_id=p_company_id AND p.status='proposed'),
  'crlAlarms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',a.id,'code',a.code,'failedAt',a.failed_at,'url',s.url,'previousNextUpdate',a.previous_next_update) ORDER BY a.failed_at DESC),'[]'::jsonb)
   FROM (SELECT * FROM gridex_certificate_trust.crl_fetch_alarms WHERE company_id=p_company_id ORDER BY failed_at DESC LIMIT 200) a JOIN gridex_certificate_trust.crl_sources s ON s.id=a.source_id),
  'plaintextAlarms',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'messageId',x.message_id,'environment',x.environment,'receiverEdielId',x.receiver_ediel_id,'createdAt',x.created_at,'reason',x.reason) ORDER BY x.created_at DESC),'[]'::jsonb)
   FROM (SELECT * FROM gridex_certificate_trust.plaintext_no_certificate_alarms WHERE company_id=p_company_id ORDER BY created_at DESC LIMIT 200) x));
END $$;

-- En rad per begärd sökning. answered_by är satt när svaret togs från en tidigare sökning på samma
-- adress. certificates är katalogens publika certifikat (DER i base64), aldrig nyckelmaterial.
CREATE TABLE gridex_certificate_trust.directory_searches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 address text NOT NULL CHECK(address=lower(btrim(address)) AND position('@' IN address)>1 AND length(address)<=320),
 reason text NOT NULL CHECK(reason IN ('missing','expired','expires_soon','revoked','manual')),
 company_id uuid REFERENCES public.companies(id),
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 answered_by uuid REFERENCES gridex_certificate_trust.directory_searches(id),
 result text NOT NULL CHECK(result IN ('pending','found','not_found','failed','reused')),
 completed_at timestamptz,
 certificates jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(certificates)='array'),
 CHECK((result='reused')=(answered_by IS NOT NULL)),
 CHECK((result='pending')=(completed_at IS NULL)),
 CHECK((result='found')=(jsonb_array_length(certificates)>0))
);
CREATE INDEX directory_searches_address_time ON gridex_certificate_trust.directory_searches(address,requested_at DESC) WHERE answered_by IS NULL;
ALTER TABLE gridex_certificate_trust.directory_searches ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.directory_searches FORCE ROW LEVEL SECURITY;
REVOKE ALL ON gridex_certificate_trust.directory_searches FROM PUBLIC,anon,authenticated,service_role;

-- Saknas certifikat helt krävs att katalogens senaste svar för adressen är att inget certifikat finns.
-- Koden söker om svaret är äldre än en timme. Den andra timmen är marginal fram till sändningen.
CREATE FUNCTION gridex_certificate_trust.directory_has_no_certificate_v1(p_address text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT s.result='not_found' AND s.requested_at>clock_timestamp()-interval '2 hours'
  FROM gridex_certificate_trust.directory_searches s
  WHERE s.address=lower(btrim(p_address)) AND s.answered_by IS NULL
   AND (s.result<>'pending' OR s.requested_at<clock_timestamp()-interval '5 minutes')
  ORDER BY s.requested_at DESC LIMIT 1),false)
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.directory_has_no_certificate_v1(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(c uuid, m public.ediel_messages) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT coalesce(
  c IS NOT NULL AND m.id IS NOT NULL AND m.company_id = c
  AND m.direction = 'outbound' AND m.environment = 'production'
  AND upper(btrim(m.message_family, E' \t\r\n\x0B\f')) = 'PRODAT'
  AND m.communication_route_id IS NOT NULL
  AND EXISTS (SELECT FROM public.ediel_route_profiles p WHERE p.company_id = c AND p.communication_route_id = m.communication_route_id)
  AND NOT EXISTS (
   SELECT FROM public.ediel_route_profiles p
    WHERE p.company_id = c AND p.communication_route_id = m.communication_route_id
      AND (p.tls_required IS NOT TRUE
        OR lower(coalesce(btrim(p.transport_security_mode, E' \t\r\n\x0B\f'), '')) = 'needs_verification'
        OR nullif(btrim(coalesce(p.receiver_ediel_id, m.receiver_ediel_id)), '') IS NULL
        OR EXISTS (SELECT FROM unnest(ARRAY[p.receiver_certificate_id, p.certificate_id]) r(id)
             WHERE r.id IS NOT NULL AND NOT EXISTS (
               SELECT FROM gridex_certificate_trust.recipient_certificates_v1(c, coalesce(p.receiver_ediel_id, m.receiver_ediel_id)) x
                WHERE x.certificate_id = r.id AND x.ended))
        OR EXISTS (SELECT FROM gridex_certificate_trust.recipient_certificates_v1(c, coalesce(p.receiver_ediel_id, m.receiver_ediel_id)) x
             WHERE NOT x.ended)
        OR (NOT EXISTS (SELECT FROM gridex_certificate_trust.recipient_certificates_v1(c, coalesce(p.receiver_ediel_id, m.receiver_ediel_id)))
             AND NOT gridex_certificate_trust.directory_has_no_certificate_v1(m.receiver_email))
        OR NOT EXISTS (SELECT FROM gridex_certificate_trust.plaintext_no_certificate_alarms a
             WHERE a.company_id = c AND a.message_id = m.id AND a.environment = 'production'
               AND a.receiver_ediel_id = coalesce(p.receiver_ediel_id, m.receiver_ediel_id)
               AND a.message_family = 'PRODAT' AND a.mandatory_tls
               AND a.reason = gridex_certificate_trust.plaintext_reason_v1(c, coalesce(p.receiver_ediel_id, m.receiver_ediel_id))
               AND a.send_attempt_id IS NOT DISTINCT FROM gridex_certificate_trust.current_send_attempt_v1(c, m.id)))
  ), false)
$$;
REVOKE ALL ON FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid, public.ediel_messages) FROM PUBLIC, anon, authenticated, service_role;

-- Bara en pågående sökning får ett svar, en gång. Allt annat är oföränderligt.
CREATE FUNCTION gridex_certificate_trust.directory_search_guard_v1() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.result='pending' AND NEW.result IN ('found','not_found','failed')
  AND (to_jsonb(NEW)-ARRAY['result','completed_at','certificates'])=(to_jsonb(OLD)-ARRAY['result','completed_at','certificates']) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'ediel_directory_search_immutable' USING ERRCODE='55000';
END $$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.directory_search_guard_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER directory_searches_guard BEFORE UPDATE OR DELETE ON gridex_certificate_trust.directory_searches
 FOR EACH ROW EXECUTE FUNCTION gridex_certificate_trust.directory_search_guard_v1();

-- Svaret utan uppgift om vilket bolag som sökte. En sökning som inte har svarat inom fem minuter är avbruten.
CREATE FUNCTION gridex_certificate_trust.directory_search_answer_v1(p_search_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('searchId',s.id,'searchedAt',s.requested_at,'certificates',s.certificates,
  'result',CASE WHEN s.result='pending' AND s.requested_at<clock_timestamp()-interval '5 minutes' THEN 'failed' ELSE s.result END)
 FROM gridex_certificate_trust.directory_searches s WHERE s.id=p_search_id AND s.answered_by IS NULL
$$;

CREATE FUNCTION gridex_certificate_trust.directory_search_claim_v1(p_address text,p_reason text,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_address text:=lower(btrim(p_address)); v_source uuid; v_id uuid;
BEGIN
 IF v_address IS NULL THEN RAISE EXCEPTION 'ediel_directory_search_address_required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('gridex.directory_search:'||v_address,0));
 SELECT s.id INTO v_source FROM gridex_certificate_trust.directory_searches s
  WHERE s.address=v_address AND s.answered_by IS NULL AND s.requested_at>clock_timestamp()-interval '1 hour'
  ORDER BY s.requested_at DESC LIMIT 1;
 IF v_source IS NULL THEN
  INSERT INTO gridex_certificate_trust.directory_searches(address,reason,company_id,result) VALUES(v_address,p_reason,p_company_id,'pending') RETURNING id INTO v_id;
  RETURN jsonb_build_object('search',true,'searchId',v_id);
 END IF;
 INSERT INTO gridex_certificate_trust.directory_searches(address,reason,company_id,result,answered_by,completed_at)
  VALUES(v_address,p_reason,p_company_id,'reused',v_source,clock_timestamp());
 RETURN gridex_certificate_trust.directory_search_answer_v1(v_source)||jsonb_build_object('search',false);
END $$;

CREATE FUNCTION gridex_certificate_trust.directory_search_complete_v1(p_search_id uuid,p_result text,p_certificates jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_result IS NULL OR p_result NOT IN ('found','not_found','failed') THEN RAISE EXCEPTION 'ediel_directory_search_result_invalid'; END IF;
 UPDATE gridex_certificate_trust.directory_searches SET result=p_result,certificates=coalesce(p_certificates,'[]'::jsonb),completed_at=clock_timestamp()
  WHERE id=p_search_id AND result='pending';
 IF NOT FOUND THEN RAISE EXCEPTION 'ediel_directory_search_not_pending' USING ERRCODE='55000'; END IF;
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.directory_search_answer_v1(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION gridex_certificate_trust.directory_search_claim_v1(text,text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION gridex_certificate_trust.directory_search_complete_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.directory_search_answer_v1(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.directory_search_claim_v1(text,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.directory_search_complete_v1(uuid,text,jsonb) TO service_role;

CREATE FUNCTION gridex_certificate_trust.recipient_revocations_record_v1(p_company_id uuid,p_fingerprints jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 INSERT INTO gridex_certificate_trust.recipient_revocations(company_id,fingerprint_sha256)
 SELECT DISTINCT p_company_id,f FROM jsonb_array_elements_text(p_fingerprints) f ON CONFLICT DO NOTHING
$$;
CREATE FUNCTION gridex_certificate_trust.recipient_revocation_remembered_v1(p_company_id uuid,p_receiver_ediel_id text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM gridex_certificate_trust.recipient_certificates_v1(p_company_id,p_receiver_ediel_id) c
  JOIN public.ediel_certificates x ON x.id=c.certificate_id WHERE gridex_certificate_trust.recipient_revocation_known_v1(p_company_id,x))
$$;
REVOKE ALL ON FUNCTION gridex_certificate_trust.recipient_revocations_record_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION gridex_certificate_trust.recipient_revocation_remembered_v1(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.recipient_revocations_record_v1(uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION gridex_certificate_trust.recipient_revocation_remembered_v1(uuid,text) TO service_role;
CREATE FUNCTION public.gridex_ediel_recipient_revocations_record_v1(p_company_id uuid,p_fingerprints jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 PERFORM gridex_certificate_trust.recipient_revocations_record_v1(p_company_id,p_fingerprints); END $$;
CREATE FUNCTION public.gridex_ediel_recipient_revocation_remembered_v1(p_company_id uuid,p_receiver_ediel_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.recipient_revocation_remembered_v1(p_company_id,p_receiver_ediel_id); END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_recipient_revocations_record_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_recipient_revocation_remembered_v1(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_recipient_revocations_record_v1(uuid,jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_recipient_revocation_remembered_v1(uuid,text) TO service_role;

-- Plattformens delade mottagarcertifikat, en gång per bolag som har en rutt till mottagaren i samma miljö.
-- Dagjobbet prövar dem mot varje bolags spärrlista, så att en spärr minns före slutdatum.
CREATE FUNCTION public.gridex_ediel_shared_recipient_certificates_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('company_id',c.company_id,'owner_ediel_id',c.owner_ediel_id,'valid_to',c.valid_to,'environment',c.environment,'status',c.status)),'[]')
  FROM (SELECT DISTINCT p.company_id,x.owner_ediel_id,x.valid_to,x.environment,x.status
   FROM public.ediel_certificates x JOIN public.ediel_route_profiles p ON p.receiver_ediel_id=x.owner_ediel_id AND p.environment=x.environment
   WHERE x.company_id IS NULL AND x.scope='platform_shared' AND x.usage='outbound_recipient' AND x.purpose IN ('encryption','both')
    AND p.company_id IS NOT NULL) c); END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_shared_recipient_certificates_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_shared_recipient_certificates_v1() TO service_role;

CREATE FUNCTION public.gridex_ediel_directory_search_claim_v1(p_address text,p_reason text,p_company_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.directory_search_claim_v1(p_address,p_reason,p_company_id); END $$;
CREATE FUNCTION public.gridex_ediel_directory_search_answer_v1(p_search_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 RETURN gridex_certificate_trust.directory_search_answer_v1(p_search_id); END $$;
CREATE FUNCTION public.gridex_ediel_directory_search_complete_v1(p_search_id uuid,p_result text,p_certificates jsonb) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN IF current_user<>'service_role' THEN RAISE EXCEPTION 'ediel_certificate_trust_service_required' USING ERRCODE='42501'; END IF;
 PERFORM gridex_certificate_trust.directory_search_complete_v1(p_search_id,p_result,p_certificates); END $$;
REVOKE ALL ON FUNCTION public.gridex_ediel_directory_search_claim_v1(text,text,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_directory_search_answer_v1(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.gridex_ediel_directory_search_complete_v1(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_directory_search_claim_v1(text,text,uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_directory_search_answer_v1(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.gridex_ediel_directory_search_complete_v1(uuid,text,jsonb) TO service_role;
COMMIT;
