create role anon;
create role authenticated;
create role service_role;
create schema gridex_transport_exception;
create schema gridex_certificate_trust;
create schema gridex_ediel_transport;
create schema gridex_outbound_dispatch;
create table public.ediel_messages(id uuid,company_id uuid,direction text,environment text,message_family text,
 message_code text,communication_route_id uuid,route_profile_id uuid,grid_owner_id uuid,receiver_ediel_id text,unb_receiver_id text,
 parsed_unb_receiver_ediel_id text,resolved_receiver_ediel_id text,receiver_email text);
create table public.ediel_route_profiles(id uuid,company_id uuid,communication_route_id uuid,tls_required boolean,
 transport_security_mode text,receiver_ediel_id text,receiver_certificate_id uuid,certificate_id uuid,encryption_mode text,
 metadata jsonb,environment text,message_family text,is_enabled boolean,is_active boolean,is_production_ready boolean,
 production_mode text,direction text,signing_mode text,certificate_required boolean,smtp_to text,receiver_email text,
 valid_from timestamptz,valid_to timestamptz);
create table public.communication_routes(id uuid,company_id uuid,counterparty_ediel_id text,grid_owner_id uuid,
 market_party_role text,route_group text,is_active boolean,environment_type text,target_email text);
create table public.ediel_certificates(id uuid,status text,encryption_status text,metadata jsonb,company_id uuid,scope text,
 usage text,owner_ediel_id text,purpose text,environment text,valid_to timestamptz,certificate_valid_to timestamptz,
 public_certificate_pem text,fingerprint_sha256 text,certificate_fingerprint text);
create table public.ediel_outbox(id uuid,company_id uuid,ediel_message_id uuid,status text,current_send_attempt_id uuid,locked_at timestamptz);
create table gridex_transport_exception.operations(attempt_id uuid,company_id uuid,message_id uuid,actor_user_id uuid,
 environment text,approval_id uuid,binding jsonb);
create table gridex_certificate_trust.directory_searches(address text,result text,requested_at timestamptz,answered_by uuid);
create table gridex_certificate_trust.plaintext_no_certificate_alarms(id uuid default gen_random_uuid(),company_id uuid,
 environment text,message_id uuid,receiver_ediel_id text,message_family text,mandatory_tls boolean,reason text,send_attempt_id uuid,
 constraint plaintext_no_certificate_alarms_once_per_attempt unique nulls not distinct(company_id,message_id,receiver_ediel_id,reason,send_attempt_id));
create table gridex_certificate_trust.recipient_revocations(company_id uuid,fingerprint_sha256 text);
create table gridex_certificate_trust.authority_versions(id uuid,company_id uuid,receiver_ediel_id text,crls jsonb,intermediates jsonb,recipient_fingerprints jsonb);
create table gridex_certificate_trust.platform_recipient_proposals(id uuid,receiver_ediel_id text,valid_from timestamptz,materials jsonb);
create table gridex_certificate_trust.platform_recipient_decisions(proposal_id uuid,decision text);
create table gridex_certificate_trust.platform_crl_sources(id uuid,proposal_id uuid);
create table gridex_certificate_trust.platform_crl_snapshots(source_id uuid,issuer bytea,crl_pem text,this_update timestamptz,recorded_at timestamptz);
create table public.platform_actor_routes(id uuid,actor_id uuid,environment text,party_id text,interchange_party_id text);
CREATE TABLE public.platform_actor_identifiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    identifier_type text NOT NULL,
    identifier_value text NOT NULL,
    id_code_qualifier text,
    id_code_responsible text,
    source text DEFAULT 'companies_xml'::text NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    valid_from date,
    valid_to date,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE public.platform_actor_certificates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid,
    ediel_id text,
    environment text DEFAULT 'production'::text NOT NULL,
    certificate_type text DEFAULT 'smime'::text NOT NULL,
    purpose text DEFAULT 'encryption'::text NOT NULL,
    subject text,
    issuer text,
    serial_number text,
    fingerprint_sha256 text,
    valid_from timestamp with time zone,
    valid_to timestamp with time zone,
    status text DEFAULT 'unknown'::text NOT NULL,
    source text DEFAULT 'auto_readiness'::text NOT NULL,
    source_url text,
    raw_certificate_pem text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_checked_at timestamp with time zone,
    next_check_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_actor_certificates_certificate_type_check CHECK ((certificate_type = ANY (ARRAY['smime'::text, 'cms'::text, 'x509'::text, 'unknown'::text]))),
    CONSTRAINT platform_actor_certificates_environment_check CHECK ((environment = ANY (ARRAY['test'::text, 'production'::text]))),
    CONSTRAINT platform_actor_certificates_purpose_check CHECK ((purpose = ANY (ARRAY['encryption'::text, 'signing'::text, 'transport'::text, 'unknown'::text]))),
    CONSTRAINT platform_actor_certificates_status_check CHECK ((status = ANY (ARRAY['valid'::text, 'expires_soon'::text, 'expired'::text, 'missing'::text, 'mismatch'::text, 'invalid'::text, 'unknown'::text])))
);
CREATE TABLE gridex_ediel_transport.attempts (
    id uuid NOT NULL,
    message_id uuid NOT NULL,
    company_id uuid NOT NULL,
    environment text NOT NULL,
    actor_user_id uuid NOT NULL,
    owner jsonb NOT NULL,
    binding jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    entered_at timestamp with time zone,
    observed_at timestamp with time zone,
    classification text,
    provider_result jsonb,
    CONSTRAINT attempts_check CHECK (((observed_at IS NULL) = (classification IS NULL))),
    CONSTRAINT attempts_classification_check CHECK (((classification IS NULL) OR (classification = ANY (ARRAY['accepted'::text, 'partial'::text, 'all_rejected'::text, 'explicit_negative'::text, 'pre_connect_negative'::text, 'unknown'::text])))),
    CONSTRAINT attempts_environment_check CHECK ((environment = ANY (ARRAY['test'::text, 'production'::text])))
);
CREATE TABLE gridex_outbound_dispatch.attempts (
    id uuid NOT NULL,
    message_id uuid NOT NULL,
    company_id uuid NOT NULL,
    environment text NOT NULL,
    actor_user_id uuid NOT NULL,
    owner jsonb NOT NULL,
    binding jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    created_xid xid8 DEFAULT pg_current_xact_id() NOT NULL,
    CONSTRAINT attempts_binding_check CHECK ((octet_length((binding)::text) <= 6291456))
);
CREATE FUNCTION gridex_certificate_trust.der_header_v1(b bytea, pos integer) RETURNS integer[]
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE l integer; n integer;
BEGIN
 l:=get_byte(b,pos+1);
 IF l<128 THEN RETURN ARRAY[get_byte(b,pos),2,l]; END IF;
 n:=l-128; IF n<1 OR n>3 THEN RETURN NULL; END IF;
 l:=0; FOR i IN 1..n LOOP l:=l*256+get_byte(b,pos+1+i); END LOOP;
 RETURN ARRAY[get_byte(b,pos),2+n,l];
END $$;
CREATE FUNCTION gridex_certificate_trust.certificate_serial_v1(p_pem text) RETURNS bytea
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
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
CREATE FUNCTION gridex_certificate_trust.certificate_fingerprint_v1(x public.ediel_certificates) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 IF x.public_certificate_pem LIKE '%-----BEGIN CERTIFICATE-----%' THEN
  RETURN encode(sha256(decode(regexp_replace(split_part(split_part(x.public_certificate_pem,'-----BEGIN CERTIFICATE-----',2),'-----END',1),'\s','','g'),'base64')),'hex');
 END IF;
 RETURN lower(replace(coalesce(x.fingerprint_sha256,x.certificate_fingerprint),':',''));
EXCEPTION WHEN data_exception THEN RETURN lower(replace(coalesce(x.fingerprint_sha256,x.certificate_fingerprint),':',''));
END $$;
CREATE FUNCTION gridex_certificate_trust.crl_issuer_v1(p_pem text) RETURNS bytea
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog'
    AS $$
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
CREATE FUNCTION gridex_certificate_trust.platform_crls_v1(p_id uuid, p_crls jsonb) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $$
 WITH newest AS (
   SELECT DISTINCT ON (x.issuer) x.issuer,x.crl_pem FROM gridex_certificate_trust.platform_crl_sources s
   JOIN gridex_certificate_trust.platform_crl_snapshots x ON x.source_id=s.id
   WHERE s.proposal_id=p_id ORDER BY x.issuer,x.this_update DESC,x.recorded_at DESC)
 SELECT jsonb_agg(coalesce(n.crl_pem,c.pem) ORDER BY c.seq) FROM jsonb_array_elements_text(p_crls) WITH ORDINALITY c(pem,seq)
 LEFT JOIN newest n ON n.issuer=gridex_certificate_trust.crl_issuer_v1(c.pem)
$$;
CREATE FUNCTION gridex_certificate_trust.recipient_revocation_listed_v1(p_company_id uuid, x public.ediel_certificates) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE v_end timestamptz:=coalesce(greatest(x.valid_to,x.certificate_valid_to),'infinity'); v_leaf bytea:=gridex_certificate_trust.certificate_serial_v1(x.public_certificate_pem);
 a record; list text; block text; b bytea; h integer[]; serial bytea; serials bytea[]; lists text[];
BEGIN
 FOR a IN SELECT v.id,v.crls,v.intermediates FROM gridex_certificate_trust.authority_versions v
  WHERE v.company_id=p_company_id AND v.receiver_ediel_id=x.owner_ediel_id
   AND v.recipient_fingerprints ? gridex_certificate_trust.certificate_fingerprint_v1(x)
  UNION ALL
  SELECT NULL::uuid,(e.materials->'crls')||gridex_certificate_trust.platform_crls_v1(e.id,e.materials->'crls'),e.materials->'intermediates'
  FROM gridex_certificate_trust.platform_recipient_proposals e
  JOIN gridex_certificate_trust.platform_recipient_decisions d ON d.proposal_id=e.id AND d.decision='approve'
  WHERE x.company_id IS NULL AND x.scope='platform_shared' AND x.usage='outbound_recipient' AND x.environment='production'
   AND e.receiver_ediel_id=x.owner_ediel_id AND e.valid_from<=now()
   AND e.materials->'recipientFingerprints' ? gridex_certificate_trust.certificate_fingerprint_v1(x) LOOP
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
CREATE FUNCTION gridex_certificate_trust.recipient_revocation_known_v1(p_company_id uuid, x public.ediel_certificates) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM gridex_certificate_trust.recipient_revocations r WHERE r.company_id=p_company_id
  AND r.fingerprint_sha256=gridex_certificate_trust.certificate_fingerprint_v1(x)) THEN true
  ELSE gridex_certificate_trust.recipient_revocation_listed_v1(p_company_id,x) END
$$;
CREATE FUNCTION gridex_certificate_trust.recipient_certificates_v1(p_company_id uuid, p_receiver_ediel_id text) RETURNS TABLE(certificate_id uuid, ended boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT x.id,CASE WHEN coalesce(greatest(x.valid_to,x.certificate_valid_to)<=now(),false)
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[x.status,x.encryption_status,x.metadata->>'crlStatus',x.metadata->>'crl_status']) s
   WHERE lower(btrim(s)) IN ('revoked','suspended','inactive','invalid','pending_identifier'))
  THEN NOT gridex_certificate_trust.recipient_revocation_known_v1(p_company_id,x) ELSE false END FROM public.ediel_certificates x
 WHERE (x.company_id=p_company_id OR (x.company_id IS NULL AND x.scope='platform_shared'))
  AND x.usage='outbound_recipient' AND x.owner_ediel_id=p_receiver_ediel_id
  AND x.purpose IN ('encryption','both') AND x.status NOT IN ('archived','deleted')
$$;
CREATE FUNCTION gridex_certificate_trust.current_send_attempt_v1(p_company_id uuid, p_message_id uuid) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT o.current_send_attempt_id FROM public.ediel_outbox o
  WHERE o.company_id=p_company_id AND o.ediel_message_id=p_message_id AND o.status='sending' ORDER BY o.locked_at DESC NULLS LAST,o.id LIMIT 1
$$;
CREATE FUNCTION gridex_certificate_trust.plaintext_reason_v1(p_company_id uuid, p_receiver_ediel_id text) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM gridex_certificate_trust.recipient_certificates_v1(p_company_id,p_receiver_ediel_id)) THEN 'expired' ELSE 'missing' END
$$;
CREATE FUNCTION gridex_certificate_trust.directory_has_no_certificate_v1(p_address text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT coalesce((SELECT s.result='not_found' AND s.requested_at>clock_timestamp()-interval '2 hours'
  FROM gridex_certificate_trust.directory_searches s
  WHERE s.address=lower(btrim(p_address)) AND s.answered_by IS NULL
   AND (s.result<>'pending' OR s.requested_at<clock_timestamp()-interval '5 minutes')
  ORDER BY s.requested_at DESC LIMIT 1),false)
$$;
CREATE FUNCTION gridex_certificate_trust.plaintext_alarm_record_v1(p_company_id uuid, p_environment text, p_message_id uuid, p_receiver_ediel_id text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
CREATE FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(c uuid, m public.ediel_messages) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
CREATE FUNCTION gridex_transport_exception.stage_v1(i jsonb, r jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE action text:=i->>'action';c uuid:=(i->>'companyId')::uuid;mid uuid:=(i->>'messageId')::uuid;actor uuid:=(i->>'actorUserId')::uuid;
 attempt uuid:=(i->>'attemptId')::uuid;b jsonb:=i#>'{binding,transportException}';a jsonb;o gridex_transport_exception.operations%rowtype;m public.ediel_messages%rowtype;limit_attempts integer;event_kind text;
BEGIN
 IF action='prepare' AND r->>'proceed'='true' THEN
  SELECT * INTO STRICT m FROM public.ediel_messages WHERE id=mid AND company_id=c FOR SHARE;
  IF m.direction='outbound' AND m.environment='production' THEN
   IF (m.message_family IN ('CONTRL','APERAK','UTILTS_ERR') OR (m.message_family='UTILTS' AND m.message_code='ERR'))
    AND (m.grid_owner_id IS NOT NULL OR EXISTS(
     SELECT FROM public.communication_routes cr WHERE cr.id=m.communication_route_id AND cr.company_id=c
      AND (cr.grid_owner_id IS NOT NULL OR cr.market_party_role='grid_owner' OR cr.route_group='grid_owner'))
     OR EXISTS(SELECT FROM public.ediel_route_profiles ep WHERE ep.company_id=c
      AND (ep.id=m.route_profile_id OR ep.communication_route_id=m.communication_route_id)
      AND (ep.message_family='EDIEL_ACK' OR ep.metadata->>'materialized_from'='ediel_reply_routes'))) THEN
    IF (b IS NOT NULL AND b<>'null'::jsonb) OR coalesce(i#>>'{binding,mimeMode}','') NOT IN
      ('ediel-singlepart-base64','ediel-singlepart-lines','ediel-singlepart-compact','ediel-multipart-validation-base64','nodemailer-attachment')
     THEN RAISE EXCEPTION 'ediel_ack_plaintext_verified_tls_route_required'; END IF;
    PERFORM 1 FROM public.ediel_route_profiles ep JOIN public.communication_routes cr
     ON cr.id=ep.communication_route_id AND cr.company_id=ep.company_id
     WHERE ep.company_id=c AND ep.id=m.route_profile_id AND cr.id=m.communication_route_id
      AND ep.environment='production' AND cr.environment_type='production' AND ep.is_enabled AND ep.is_active AND cr.is_active
      AND (cr.grid_owner_id IS NULL OR cr.grid_owner_id=m.grid_owner_id)
      AND ep.is_production_ready AND ep.production_mode='live'
      AND (ep.direction IS NULL OR ep.direction='outbound') AND ep.tls_required AND ep.encryption_mode='none'
      AND coalesce(ep.transport_security_mode,'unencrypted')='unencrypted' AND coalesce(ep.signing_mode,'none')='none'
      AND ep.certificate_required IS NOT TRUE AND ep.certificate_id IS NULL AND ep.receiver_certificate_id IS NULL
      AND ep.receiver_ediel_id=m.receiver_ediel_id AND cr.target_email=m.receiver_email
      AND (nullif(ep.smtp_to,'') IS NULL OR ep.smtp_to=m.receiver_email)
      AND (nullif(ep.receiver_email,'') IS NULL OR ep.receiver_email=m.receiver_email)
      AND (ep.valid_from IS NULL OR ep.valid_from<=clock_timestamp()) AND (ep.valid_to IS NULL OR ep.valid_to>clock_timestamp())
     FOR SHARE OF ep,cr;
    IF NOT FOUND THEN RAISE EXCEPTION 'ediel_ack_plaintext_verified_tls_route_required'; END IF;
    -- Apply the existing channel-wide TLS check to both persisted forms
    -- of an ERR receipt. Only the local copy changes, never the message.
    IF m.message_family='UTILTS' AND m.message_code='ERR' THEN m.message_family:='UTILTS_ERR'; END IF;
   ELSIF m.message_family='UTILTS' AND m.message_code IS DISTINCT FROM 'ERR'
    AND (m.grid_owner_id IS NOT NULL OR EXISTS(
      SELECT FROM public.communication_routes cr WHERE cr.id=m.communication_route_id AND cr.company_id=c
       AND (cr.grid_owner_id IS NOT NULL OR cr.market_party_role='grid_owner' OR cr.route_group='grid_owner'))) THEN
    IF (b IS NOT NULL AND b<>'null'::jsonb)
     OR gridex_ediel_readiness.grid_owner_e73_delivery_v1(m,i#>>'{binding,from}') IS NOT TRUE
     OR NOT EXISTS(SELECT FROM public.ediel_route_profiles p
       WHERE p.id=m.route_profile_id AND p.company_id=c AND p.communication_route_id=m.communication_route_id
         AND CASE p.encryption_mode
           WHEN 'none' THEN i#>>'{binding,mimeMode}'='ediel-singlepart-base64'
           WHEN 'smime' THEN i#>>'{binding,mimeMode}'='ediel-smime-enveloped'
             AND EXISTS(SELECT FROM public.ediel_certificates cert WHERE cert.id=p.receiver_certificate_id
               AND cert.id=p.certificate_id FOR SHARE)
           ELSE false END FOR SHARE)
     THEN RAISE EXCEPTION 'grid_owner_utilts_tls_required'; END IF;
    RETURN;
   END IF;
  END IF;
  IF b IS NULL OR b='null'::jsonb THEN
   IF m.direction='outbound' AND m.environment='production'
    AND i#>>'{binding,mimeMode}' IS DISTINCT FROM 'ediel-smime-enveloped'
    AND NOT gridex_transport_exception.prodat_plaintext_without_certificate_v1(c,m)
    AND NOT (upper(btrim(m.message_family,E' \t\r\n\x0B\f')) IN ('CONTRL','APERAK','UTILTS_ERR')
     AND EXISTS(SELECT FROM public.ediel_route_profiles p WHERE p.company_id=c AND p.communication_route_id=m.communication_route_id)
     AND NOT EXISTS(SELECT FROM public.ediel_route_profiles p WHERE p.company_id=c AND p.communication_route_id=m.communication_route_id
      AND (p.tls_required IS NOT TRUE OR lower(coalesce(nullif(btrim(p.transport_security_mode,E' \t\r\n\x0B\f'),''),btrim(p.encryption_mode,E' \t\r\n\x0B\f'),'')) NOT IN ('unencrypted','none','plain'))))
    THEN RAISE EXCEPTION 'transport_exception_actual_approved_plaintext_source_required';END IF;
   RETURN;
  END IF;
  a:=gridex_transport_exception.read_v1(c,mid,actor,(b->>'approvalId')::uuid);
  IF a->>'status' IS DISTINCT FROM 'authorized' OR b IS DISTINCT FROM (a-ARRAY['status','version','companyId','environment','messageId','actorUserId','routeId','senderEdielId','receiverEdielId','receiverEmail','validFrom','validTo'])
   OR ((a->>'case'='crl_refresh_failure') IS DISTINCT FROM (i#>>'{binding,mimeMode}'='ediel-smime-enveloped'))
   THEN RAISE EXCEPTION 'transport_exception_fresh_exact_attempt_binding_required';END IF;
  SELECT * INTO o FROM gridex_transport_exception.operations WHERE attempt_id=attempt FOR SHARE;
  IF FOUND THEN
   IF o.company_id IS DISTINCT FROM c OR o.message_id IS DISTINCT FROM mid OR o.actor_user_id IS DISTINCT FROM actor OR o.environment IS DISTINCT FROM m.environment OR o.binding IS DISTINCT FROM b
    THEN RAISE EXCEPTION 'transport_exception_attempt_scope_changed';END IF;RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended((a->>'approvalId')||'|transport_exception_budget',0));
  SELECT maximum_attempts INTO STRICT limit_attempts FROM gridex_transport_exception.approvals WHERE id=(a->>'approvalId')::uuid FOR SHARE;
  IF (SELECT count(*) FROM gridex_transport_exception.operations WHERE approval_id=(a->>'approvalId')::uuid)>=limit_attempts THEN RAISE EXCEPTION 'transport_exception_bounded_attempt_budget_exhausted';END IF;
  INSERT INTO gridex_transport_exception.operations VALUES(attempt,(a->>'approvalId')::uuid,c,mid,m.environment,actor,b,clock_timestamp());
  INSERT INTO gridex_transport_exception.events(attempt_id,company_id,message_id,kind,facts) VALUES(attempt,c,mid,'prepared',r);
  INSERT INTO gridex_transport_exception.alarms(attempt_id,company_id,message_id,responsible_user_id,facts)
   SELECT attempt,c,mid,approved_by,jsonb_build_object('case',a->>'case','sourceDigest',a->>'sourceDigest','approvalDigest',a->>'approvalDigest','tlsEvidenceDigest',a->>'tlsEvidenceDigest','mandatoryTls',true,'validTo',a->>'validTo','administratorAlarm',true)
   FROM gridex_transport_exception.approvals WHERE id=(a->>'approvalId')::uuid;
 ELSIF action IN('enter','observe','result','release') THEN
  SELECT * INTO o FROM gridex_transport_exception.operations WHERE attempt_id=attempt FOR SHARE;IF NOT FOUND THEN RETURN;END IF;
  IF o.company_id IS DISTINCT FROM c OR o.message_id IS DISTINCT FROM mid OR o.actor_user_id IS DISTINCT FROM actor OR o.environment IS DISTINCT FROM i->>'environment' THEN RAISE EXCEPTION 'transport_exception_attempt_scope_changed';END IF;
  IF action='enter' AND r->>'proceed'='true' THEN
   a:=gridex_transport_exception.read_v1(c,mid,actor,o.approval_id);
   IF a->>'status' IS DISTINCT FROM 'authorized' OR o.binding IS DISTINCT FROM (a-ARRAY['status','version','companyId','environment','messageId','actorUserId','routeId','senderEdielId','receiverEdielId','receiverEmail','validFrom','validTo']) THEN RAISE EXCEPTION 'transport_exception_fresh_entry_authority_required';END IF;event_kind:='entered';
  ELSIF action IN('observe','result') AND EXISTS(SELECT FROM gridex_transport_exception.events WHERE attempt_id=attempt AND kind='entered') THEN event_kind:='observed';
  ELSIF action='release' THEN event_kind:='released';ELSE RETURN;END IF;
  INSERT INTO gridex_transport_exception.events(attempt_id,company_id,message_id,kind,facts) VALUES(attempt,c,mid,event_kind,r) ON CONFLICT(attempt_id,kind) DO NOTHING;
 END IF;
END$$;
REVOKE ALL ON FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(c uuid, m public.ediel_messages) FROM PUBLIC;
REVOKE ALL ON FUNCTION gridex_transport_exception.stage_v1(i jsonb, r jsonb) FROM PUBLIC;
