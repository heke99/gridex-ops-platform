-- Private forward candidate, no recipient or business data writes.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='2s';
SET LOCAL check_function_bodies=on;
DO $check$ BEGIN IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='99cb020da0dfb527d2df1fb4390a7643dc981d71eff361eea762aa8341f8e1f3'
     AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
     AND NOT has_function_privilege('authenticated',p.oid,'execute')
     AND NOT has_function_privilege('anon',p.oid,'execute')
     AND NOT has_function_privilege('service_role',p.oid,'execute')
   FROM pg_proc p WHERE oid=to_regprocedure('gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid,public.ediel_messages)')) IS NOT TRUE OR
 (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='cfdb3a841a6da01cbc4535567336ab30dbcfd4e4e3ea1cafb5699e693170b73d'
     AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
     AND NOT has_function_privilege('authenticated',p.oid,'execute')
     AND NOT has_function_privilege('anon',p.oid,'execute')
     AND NOT has_function_privilege('service_role',p.oid,'execute')
   FROM pg_proc p WHERE oid=to_regprocedure('gridex_transport_exception.stage_v1(jsonb,jsonb)')) IS NOT TRUE THEN RAISE EXCEPTION 'transport_exception_unreviewed_definition_or_acl'; END IF; END $check$;
-- Only verifies that the observed dates and fingerprint come from the
-- same dated bytes. Does not verify trust, sign, register or authorize.
CREATE FUNCTION gridex_transport_exception.directory_inventory_ended_v1(x public.platform_actor_certificates)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 b bytea; pos integer:=0; h int[]; stamp timestamptz; tag integer; ends_at integer; expected text; payload text;
BEGIN
 IF (isfinite(x.valid_from) AND isfinite(x.valid_to) AND x.valid_from<x.valid_to AND x.valid_to<=statement_timestamp()
     AND x.valid_from=date_trunc('second',x.valid_from) AND x.valid_to=date_trunc('second',x.valid_to)
     AND x.certificate_type='smime' AND x.status IN ('valid','expires_soon','expired')
     AND x.fingerprint_sha256 ~ '^([0-9a-fA-F]{64}|([0-9a-fA-F]{2}:){31}[0-9a-fA-F]{2})$'
     AND octet_length(x.raw_certificate_pem) BETWEEN 64 AND 1048576) IS NOT TRUE THEN RETURN false; END IF;
 payload:=substring(btrim(x.raw_certificate_pem,E' \r\n\t') FROM
   '^-----BEGIN CERTIFICATE-----([A-Za-z0-9+/=[:space:]]+)-----END CERTIFICATE-----$');
 IF payload IS NULL THEN RETURN false; END IF;
 b:=decode(payload,'base64');
 IF encode(sha256(b),'hex') IS DISTINCT FROM lower(replace(x.fingerprint_sha256,':','')) THEN RETURN false; END IF;
 -- Use the same DER reader and UTC comparison as ca_root_fields_v1.
 FOR i IN 1..2 LOOP
  h:=gridex_certificate_trust.der_header_v1(b,pos);
  IF h[1] IS DISTINCT FROM 48 OR (i=1 AND h[2]+h[3]<>length(b)) THEN RETURN false; END IF;
  pos:=pos+h[2];
 END LOOP;
 FOREACH tag IN ARRAY ARRAY[160,2,48,48] LOOP
  h:=gridex_certificate_trust.der_header_v1(b,pos);
  IF h[1] IS DISTINCT FROM tag THEN RETURN false; END IF;
  pos:=pos+h[2]+h[3];
 END LOOP;
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1] IS DISTINCT FROM 48 THEN RETURN false; END IF;
 pos:=pos+h[2]; ends_at:=pos+h[3];
 FOREACH stamp IN ARRAY ARRAY[x.valid_from,x.valid_to] LOOP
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
 RETURN pos=ends_at;
EXCEPTION WHEN data_exception THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION gridex_transport_exception.directory_inventory_ended_v1(public.platform_actor_certificates)
 FROM PUBLIC,anon,authenticated,service_role;
DO $acl$
BEGIN
 IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid='gridex_transport_exception.directory_inventory_ended_v1(public.platform_actor_certificates)'::regprocedure
    AND a.grantee<>p.proowner) OR
    NOT has_function_privilege(
      (SELECT proowner FROM pg_proc WHERE oid='gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid,public.ediel_messages)'::regprocedure),
      'gridex_transport_exception.directory_inventory_ended_v1(public.platform_actor_certificates)','execute')
 THEN RAISE EXCEPTION 'transport_exception_inventory_acl_required'; END IF;
END $acl$;
CREATE OR REPLACE FUNCTION gridex_transport_exception.prodat_plaintext_without_certificate_v1(c uuid, m public.ediel_messages) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT coalesce(
  c IS NOT NULL AND m.id IS NOT NULL AND m.company_id = c
  AND m.direction = 'outbound' AND m.environment = 'production'
  AND upper(btrim(m.message_family, E' \t\r\n\x0B\f')) = 'PRODAT'
  AND m.communication_route_id IS NOT NULL
  -- An actor refresh is not a recipient approval. Only negative evidence
  -- is used here. A lookup by address can never release either identity.
  AND NOT EXISTS (
   WITH ids AS (
     SELECT DISTINCT btrim(t.eid,E' \t\r\n\x0B\f') AS eid
       FROM (
         SELECT unnest(ARRAY[m.receiver_ediel_id,m.unb_receiver_id,m.parsed_unb_receiver_ediel_id,
                             m.resolved_receiver_ediel_id]) AS eid
         UNION ALL SELECT p.receiver_ediel_id FROM public.ediel_route_profiles p
          WHERE p.company_id=c AND p.communication_route_id=m.communication_route_id
         UNION ALL SELECT cr.counterparty_ediel_id FROM public.communication_routes cr
          WHERE cr.company_id=c AND cr.id=m.communication_route_id
       ) t WHERE nullif(btrim(t.eid,E' \t\r\n\x0B\f'),'') IS NOT NULL
   )
   SELECT FROM public.platform_actor_certificates x
   CROSS JOIN LATERAL (
     SELECT x.metadata#>>'{route,ediel_id}' AS route_eid,
       x.metadata#>>'{cacheDiagnostics,edifactPartyId}' AS cached_eid,
       x.metadata#>>'{route,actor_id}' AS original_actor
   ) d
   WHERE x.environment='production' AND x.purpose='encryption'
    AND (x.metadata->>'source'='directory_cache_sync' OR x.source='directory_cache_sync'
         OR (x.metadata ? 'route' AND x.metadata ? 'cacheDiagnostics'))
    AND (
      EXISTS (SELECT FROM unnest(ARRAY[x.ediel_id,d.route_eid,d.cached_eid,
               x.metadata->>'ownerEdielId',x.metadata->>'owner_ediel_id']) t(eid)
              JOIN ids ON ids.eid=btrim(t.eid,E' \t\r\n\x0B\f'))
      OR EXISTS (
        SELECT FROM public.platform_actor_identifiers i JOIN ids ON ids.eid=btrim(i.identifier_value,E' \t\r\n\x0B\f')
        WHERE (i.actor_id=x.actor_id OR i.actor_id::text=lower(d.original_actor))
          AND lower(btrim(i.identifier_type)) IN ('edielid','ediel_id','ediel'))
    )
    -- The only harmless match is an unambiguously ended row with the
    -- same verified party throughout. NULL never counts as agreement.
    AND (
      gridex_transport_exception.directory_inventory_ended_v1(x)
      AND jsonb_typeof(x.metadata)='object' AND x.actor_id IS NOT NULL
      AND x.ediel_id ~ '^[0-9]{5}$'
      AND CASE WHEN x.metadata ?| ARRAY['route','cacheDiagnostics'] THEN
           x.metadata#>'{route,actor_id}'=to_jsonb(x.actor_id::text)
           AND x.metadata#>'{route,ediel_id}'=to_jsonb(x.ediel_id)
           AND x.metadata#>'{cacheDiagnostics,edifactPartyId}'=to_jsonb(x.ediel_id)
         ELSE x.metadata->'ownerEdielId'=to_jsonb(x.ediel_id)
           AND x.metadata ? 'routeId' END
      -- SQL NULL means the key is absent. JSON null is an explicit
      -- fallback without a proven route. It must not lift this hold.
      AND NOT EXISTS (
        SELECT FROM unnest(ARRAY[x.metadata->'routeId',x.metadata->'route_id',x.metadata#>'{route,route_id}']) t(rid)
        WHERE t.rid IS NOT NULL AND NOT EXISTS (
          SELECT FROM public.platform_actor_routes r WHERE to_jsonb(r.id)=t.rid AND r.actor_id=x.actor_id
            AND r.environment=x.environment AND r.party_id=x.ediel_id AND r.interchange_party_id=x.ediel_id))
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
        WHERE x.metadata ? k AND x.metadata->k IS DISTINCT FROM to_jsonb(x.ediel_id))
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
        WHERE x.metadata ? k AND x.metadata->k<>'null'::jsonb
          AND (jsonb_typeof(x.metadata->k)<>'string'
            OR lower(btrim(x.metadata->>k,E' \t\n\r\x0B\f')) NOT IN ('valid','good','expired')))
      -- Date columns use the inclusive Swedish calendar day, independent
      -- of the caller's zone. Never narrow the blocking lookup above.
      AND (SELECT count(*)=1 AND bool_and(i.identifier_value=x.ediel_id AND i.is_verified IS TRUE
               AND (i.valid_from IS NULL OR i.valid_from BETWEEN DATE '0001-01-01'
                    AND (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date)
               AND (i.valid_to IS NULL OR i.valid_to BETWEEN
                    (statement_timestamp() AT TIME ZONE 'Europe/Stockholm')::date AND DATE '9999-12-31'))
           FROM public.platform_actor_identifiers i WHERE i.actor_id=x.actor_id
             AND lower(btrim(i.identifier_type)) IN ('edielid','ediel_id','ediel'))
      AND NOT EXISTS (SELECT FROM public.platform_actor_identifiers i
             WHERE btrim(i.identifier_value,E' \t\r\n\x0B\f')=x.ediel_id AND i.actor_id<>x.actor_id
               AND lower(btrim(i.identifier_type)) IN ('edielid','ediel_id','ediel'))
    ) IS NOT TRUE
  )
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
CREATE OR REPLACE FUNCTION gridex_transport_exception.stage_v1(i jsonb, r jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE action text:=i->>'action';c uuid:=(i->>'companyId')::uuid;mid uuid:=(i->>'messageId')::uuid;actor uuid:=(i->>'actorUserId')::uuid;
 attempt uuid:=(i->>'attemptId')::uuid;b jsonb:=i#>'{binding,transportException}';a jsonb;o gridex_transport_exception.operations%rowtype;m public.ediel_messages%rowtype;limit_attempts integer;event_kind text;
 saved_binding jsonb;
BEGIN
 IF action='enter' AND r->>'proceed'='true' THEN
  SELECT u.* INTO m FROM public.ediel_messages u WHERE u.id=mid AND u.company_id=c
   AND u.direction='outbound' AND u.environment='production'
    AND upper(btrim(u.message_family,E' \t\r\n\x0B\f'))='PRODAT' FOR SHARE;
  IF FOUND THEN
   -- The caller of enter does not carry the original binding. Use the
   -- persisted attempt, scoped to the lane chosen by the trusted wrapper.
   IF r->>'scoped'='true' THEN
    SELECT t.binding INTO STRICT saved_binding FROM gridex_outbound_dispatch.attempts t
     WHERE t.id=attempt AND t.company_id=c AND t.message_id=mid
       AND t.actor_user_id=actor AND t.environment=m.environment;
   ELSE
    SELECT t.binding INTO STRICT saved_binding FROM gridex_ediel_transport.attempts t
     WHERE t.id=attempt AND t.company_id=c AND t.message_id=mid
       AND t.actor_user_id=actor AND t.environment=m.environment;
   END IF;
   IF saved_binding->>'mimeMode' IS DISTINCT FROM 'ediel-smime-enveloped'
      AND (saved_binding->'transportException' IS NULL OR saved_binding->'transportException'='null'::jsonb) THEN
    IF current_setting('transaction_isolation')<>'read committed' THEN
      RAISE EXCEPTION 'transport_exception_current_snapshot_required';
    END IF;
    LOCK TABLE public.platform_actor_routes,public.platform_actor_certificates,public.platform_actor_identifiers IN SHARE MODE NOWAIT;
    IF gridex_transport_exception.prodat_plaintext_without_certificate_v1(c,m) IS NOT TRUE THEN
     RAISE EXCEPTION 'transport_exception_actual_approved_plaintext_source_required';
    END IF;
   END IF;
  END IF;
 END IF;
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
      AND upper(btrim(m.message_family,E' \t\r\n\x0B\f'))='PRODAT'
      AND i#>>'{binding,mimeMode}' IS DISTINCT FROM 'ediel-smime-enveloped' THEN
    IF current_setting('transaction_isolation')<>'read committed' THEN
      RAISE EXCEPTION 'transport_exception_current_snapshot_required';
    END IF;
    LOCK TABLE public.platform_actor_routes,public.platform_actor_certificates,public.platform_actor_identifiers IN SHARE MODE NOWAIT;
   END IF;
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
DO $check$ BEGIN IF (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='e934b4caac018da9cbdddc80caf5006616e001dfa21eac7779d47e44d22058fe'
     AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
     AND NOT has_function_privilege('authenticated',p.oid,'execute')
     AND NOT has_function_privilege('anon',p.oid,'execute')
     AND NOT has_function_privilege('service_role',p.oid,'execute')
   FROM pg_proc p WHERE oid=to_regprocedure('gridex_transport_exception.prodat_plaintext_without_certificate_v1(uuid,public.ediel_messages)')) IS NOT TRUE OR
 (SELECT encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='a8e06bd44787aa2b9889890b3eab5095b592f2093fc0369808ca77b659c42883'
     AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
     AND NOT has_function_privilege('authenticated',p.oid,'execute')
     AND NOT has_function_privilege('anon',p.oid,'execute')
     AND NOT has_function_privilege('service_role',p.oid,'execute')
   FROM pg_proc p WHERE oid=to_regprocedure('gridex_transport_exception.stage_v1(jsonb,jsonb)')) IS NOT TRUE THEN RAISE EXCEPTION 'transport_exception_unreviewed_definition_or_acl'; END IF; END $check$;
COMMIT;
