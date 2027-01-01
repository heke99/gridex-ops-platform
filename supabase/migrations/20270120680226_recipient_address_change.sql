-- En nätägare med sparade certifikat har fått en ny, bekräftad adress. De
-- gamla certifikaten hör till den gamla adressen, så kontrollen fastnade och
-- den nattliga sökningen hoppade över nätägaren. En superadministratör kan nu
-- byta den sparade uppsättningen mot exakt det som katalogen nyss har svarat
-- för den nya adressen. Certifikat som inte ingår i svaret arkiveras.
-- Bytet är ingen kontroll och inget godkännande. Efteråt krävs samma kontroll,
-- ett nytt kvitto och ett nytt godkännande. Den gamla vägen öppnas aldrig.
-- Spärrade, oklara och bolagsägda rader går fortfarande till granskning.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

CREATE TABLE gridex_certificate_trust.recipient_address_changes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 actor_id uuid NOT NULL, route_id uuid NOT NULL, search_id uuid NOT NULL, to_address text NOT NULL,
 evidence_sha256 text NOT NULL UNIQUE CHECK(evidence_sha256 ~ '^[0-9a-f]{64}$'),
 -- Varje rad: id, fingeravtryck, det gamla värdet och vad som gjordes: retired, kept, restored eller added.
 certificates jsonb NOT NULL CHECK(jsonb_typeof(certificates)='array' AND jsonb_array_length(certificates) BETWEEN 1 AND 48),
 changed_by uuid NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX recipient_address_changes_receiver ON gridex_certificate_trust.recipient_address_changes(receiver_ediel_id,changed_at DESC);
ALTER TABLE gridex_certificate_trust.recipient_address_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE gridex_certificate_trust.recipient_address_changes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE gridex_certificate_trust.recipient_address_changes FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER immutable_change BEFORE UPDATE OR DELETE OR TRUNCATE ON gridex_certificate_trust.recipient_address_changes
 FOR EACH STATEMENT EXECUTE FUNCTION gridex_certificate_trust.immutable_v1();

INSERT INTO public.platform_table_classification(table_name,kind,rationale,null_company_meaning,classified_by)
 VALUES('gridex_certificate_trust.recipient_address_changes','platform_shared','Historik över verifierade adressbyten för gemensamma nätägarvägar. Enbart plattformens interna kontroll.',NULL,'migration:20270120680226');

-- Sant bara för en arkiverad rad som det senaste bytet själv har arkiverat och som inte har någon annan spärr.
CREATE FUNCTION gridex_certificate_trust.address_change_retired_v1(c public.ediel_certificates)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT (c.status='archived' AND c.company_id IS NULL AND c.scope='platform_shared'
  AND NOT EXISTS(SELECT FROM unnest(ARRAY[c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) q
   WHERE lower(btrim(q,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed','archived','deleted',
    'mismatch','pending_identifier'))
  AND (SELECT v->>'action' FROM gridex_certificate_trust.recipient_address_changes h CROSS JOIN LATERAL jsonb_array_elements(h.certificates) v
   WHERE h.receiver_ediel_id=c.owner_ediel_id AND v->>'id'=c.id::text ORDER BY h.changed_at DESC,h.id LIMIT 1)='retired') IS TRUE
$$;

DO $$
BEGIN
 IF (SELECT md5(prosrc) FROM pg_catalog.pg_proc WHERE oid='gridex_certificate_trust.existing_recipient_v1(text,uuid)'::pg_catalog.regprocedure)
   NOT IN ('d4a7e400558c3b7d950189b21d48c194','ada916a152641483f686fb5a0ad9e916') THEN RAISE EXCEPTION 'existing_recipient_v1_predecessor_required'; END IF;
END $$;
-- Kopia av 680222. Bara undantaget för rader som ett adressbyte har arkiverat är tillagt.
CREATE OR REPLACE FUNCTION gridex_certificate_trust.existing_recipient_v1(p_receiver text,p_company uuid)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT CASE WHEN coalesce(bool_or(NOT x.ended AND NOT x.current),false) THEN 'review'
  WHEN coalesce(bool_or(x.current),false) THEN 'current' ELSE 'none' END
 FROM (SELECT s.clean AND t.ends<=clock_timestamp() ended,
   (s.clean AND t.starts<=clock_timestamp() AND t.ends>clock_timestamp() AND NOT c.needs_verification
    AND c.purpose IN ('encryption','both')
    AND c.status IN ('valid','active','renewal_available','expiring','expires_soon','critical')) IS TRUE current
  FROM public.ediel_certificates c
  CROSS JOIN LATERAL (SELECT greatest(c.valid_from,c.certificate_valid_from) starts,least(c.valid_to,c.certificate_valid_to) ends) t
  CROSS JOIN LATERAL (SELECT c.company_id IS NULL AND c.scope='platform_shared' AND NOT EXISTS(
    SELECT FROM unnest(ARRAY[c.status,c.encryption_status,c.metadata->>'crlStatus',c.metadata->>'crl_status']) q
    WHERE lower(btrim(q,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed','archived','deleted',
      'mismatch','pending_identifier')) clean) s
  WHERE c.owner_ediel_id=p_receiver AND (c.company_id IS NULL OR c.company_id=p_company)
   AND c.environment='production' AND c.usage='outbound_recipient'
   AND NOT gridex_certificate_trust.address_change_retired_v1(c)) x
$$;

-- Certifikatets egna tider ur originalet. Servern jämför dem igen vid kontrollen.
CREATE FUNCTION gridex_certificate_trust.certificate_period_v1(b bytea)
RETURNS tstzrange LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE pos integer:=0; h int[]; stamp text; found_at timestamptz[]:='{}';
BEGIN
 FOR i IN 1..2 LOOP h:=gridex_certificate_trust.der_header_v1(b,pos); IF h[1] IS DISTINCT FROM 48 THEN RETURN NULL; END IF; pos:=pos+h[2]; END LOOP;
 h:=gridex_certificate_trust.der_header_v1(b,pos);
 IF h[1]=160 THEN pos:=pos+h[2]+h[3]; END IF;
 -- Serienummer, algoritm och utfärdare.
 FOR i IN 1..3 LOOP h:=gridex_certificate_trust.der_header_v1(b,pos); pos:=pos+h[2]+h[3]; END LOOP;
 h:=gridex_certificate_trust.der_header_v1(b,pos); IF h[1] IS DISTINCT FROM 48 THEN RETURN NULL; END IF; pos:=pos+h[2];
 FOR i IN 1..2 LOOP
  h:=gridex_certificate_trust.der_header_v1(b,pos); stamp:=convert_from(substring(b from pos+h[2]+1 for h[3]),'UTF8'); pos:=pos+h[2]+h[3];
  IF h[1]=23 THEN stamp:=CASE WHEN left(stamp,2)>='50' THEN '19' ELSE '20' END||stamp; ELSIF h[1] IS DISTINCT FROM 24 THEN RETURN NULL; END IF;
  IF (stamp ~ '^\d{14}Z$') IS NOT TRUE THEN RETURN NULL; END IF;
  found_at:=found_at||make_timestamptz(left(stamp,4)::int,substr(stamp,5,2)::int,substr(stamp,7,2)::int,substr(stamp,9,2)::int,
   substr(stamp,11,2)::int,substr(stamp,13,2)::int,'UTC');
 END LOOP;
 RETURN tstzrange(found_at[1],found_at[2],'[)');
EXCEPTION WHEN data_exception OR array_subscript_error THEN RETURN NULL;
END $$;

-- Underlaget för ett byte, eller NULL när något villkor inte är uppfyllt.
CREATE FUNCTION gridex_certificate_trust.recipient_address_change_state_v1(p_company uuid,p_receiver text)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE hit record; plan uuid; prior text; own record;
BEGIN
 SELECT x.* INTO hit FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company) x WHERE x.family='PRODAT';
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT s.plan_id INTO plan FROM gridex_registry_import.electricity_sources s ORDER BY s.file_time DESC LIMIT 1;
 IF gridex_registry_import.published_route_hold_v1(p_company,hit.route_id,hit.owner_id,plan) IS NOT NULL THEN RETURN NULL; END IF;
 PERFORM gridex_certificate_trust.require_existing_inventory_v1(hit.actor_id,p_receiver);
 prior:=gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company);
 IF prior='current' THEN
  -- Varje gällande certifikat ska höra till en annan adress. Den gamla adressformen rättas redan av kontrollen.
  SELECT jsonb_agg(jsonb_build_array(c.id,gridex_certificate_trust.certificate_fingerprint_v1(c),c.status,c.metadata->'lookupMail') ORDER BY c.id) seen,
   bool_and((jsonb_typeof(c.metadata->'lookupMail')='string' AND btrim(c.metadata->>'lookupMail')<>''
     AND lower(btrim(c.metadata->>'lookupMail'))<>hit.address) IS TRUE)
    AND bool_or(gridex_certificate_trust.existing_address_v1(c,hit.actor_id,hit.address)='held') other
  INTO own FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) c;
 ELSIF prior='none' THEN
  -- Bara aktörens egen post finns, och den hör till en annan adress.
  SELECT jsonb_agg(jsonb_build_array(c.id,lower(replace(c.fingerprint_sha256,':','')),c.status,m.mail) ORDER BY c.id) seen,
   bool_and((m.mail<>hit.address) IS TRUE) other
  INTO own FROM public.platform_actor_certificates c
  CROSS JOIN LATERAL (SELECT lower(nullif(btrim(coalesce(c.metadata->>'lookupEmail',c.metadata->>'lookupMail')),'')) mail) m
  WHERE c.actor_id=hit.actor_id AND c.ediel_id=p_receiver AND c.environment='production' AND c.purpose='encryption'
   AND c.status IN ('valid','expires_soon') AND c.valid_from<=clock_timestamp() AND c.valid_to>clock_timestamp();
 ELSE RETURN NULL;
 END IF;
 IF own.other IS NOT TRUE THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('actorId',hit.actor_id,'routeId',hit.route_id,'address',hit.address,'subaddress',hit.subaddress,'key',encode(sha256(convert_to(
  jsonb_build_array('gridex/recipient-address-change/v1',p_receiver,hit.actor_id,hit.owner_id,hit.route_id,hit.address,hit.subaddress,plan,prior,own.seen,
   (SELECT count(*) FROM gridex_certificate_trust.recipient_address_changes h WHERE h.receiver_ediel_id=p_receiver))::text,'UTF8')),'hex'));
EXCEPTION WHEN SQLSTATE 'GX274' OR data_exception OR too_many_rows THEN RETURN NULL;
END $$;

CREATE FUNCTION public.ediel_recipient_address_changes_v1(p_actor_user_id uuid,p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE item record; state jsonb; result jsonb:='[]';
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF p_company_id IS NULL THEN RETURN NULL; END IF;
 FOR item IN SELECT DISTINCT r.party_id receiver FROM public.platform_actor_routes r
   WHERE r.environment='production' AND r.message_family='PRODAT' AND r.registry_market='EL' AND r.status='active' AND r.is_verified
    AND (EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=r.party_id AND c.company_id IS NULL AND c.environment='production'
       AND c.usage='outbound_recipient' AND lower(btrim(c.metadata->>'lookupMail')) NOT IN (lower(r.communication_address),r.party_id||'@ediel.se'))
     OR EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=r.actor_id AND c.ediel_id=r.party_id AND c.environment='production'
       AND lower(btrim(coalesce(c.metadata->>'lookupEmail',c.metadata->>'lookupMail')))<>lower(r.communication_address)))
   ORDER BY 1
 LOOP
  state:=gridex_certificate_trust.recipient_address_change_state_v1(p_company_id,item.receiver);
  IF state IS NOT NULL THEN result:=result||jsonb_build_object('receiverEdielId',item.receiver,'routeId',state->'routeId','key',state->'key'); END IF;
 END LOOP;
 RETURN result;
END $$;

CREATE FUNCTION public.ediel_recipient_address_change_v1(p_actor_user_id uuid,p_company_id uuid,p_receiver text,p_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' SET statement_timeout='60s' AS $$
DECLARE state jsonb; found_answer jsonb; source_id uuid; receipt uuid; item record; saved public.ediel_certificates%ROWTYPE;
 done jsonb:='[]'; wanted text[]:='{}'; new_id uuid; n integer; address text;
BEGIN
 -- Samma ordning som registerimporten: först det gemensamma låset, sedan tabellerna.
 PERFORM gridex_ediel_ack_replay.lock_current_graph_v2();
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$' AND p_key ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'recipient_address_change_scope_required'; END IF;
 -- Ett upprepat klick ger samma kvitto och ändrar inget.
 SELECT h.id INTO receipt FROM gridex_certificate_trust.recipient_address_changes h WHERE h.evidence_sha256=p_key AND h.receiver_ediel_id=p_receiver;
 IF FOUND THEN RETURN jsonb_build_object('receiptId',receipt,'receiverEdielId',p_receiver); END IF;
 LOCK TABLE public.platform_actor_certificates IN SHARE MODE NOWAIT;
 LOCK TABLE public.ediel_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE gridex_certificate_trust.directory_searches IN SHARE MODE NOWAIT;
 state:=gridex_certificate_trust.recipient_address_change_state_v1(p_company_id,p_receiver);
 IF state->>'key' IS DISTINCT FROM p_key THEN RAISE EXCEPTION 'recipient_address_change_changed'; END IF;
 address:=state->>'address';
 -- Bara plattformens senaste katalogsvar för den nya adressen, högst en timme gammalt.
 SELECT s.id INTO STRICT source_id FROM gridex_certificate_trust.directory_searches s
 WHERE s.address=state->>'address' AND s.answered_by IS NULL AND s.requested_at=(SELECT max(t.requested_at)
   FROM gridex_certificate_trust.directory_searches t WHERE t.address=state->>'address' AND t.answered_by IS NULL);
 found_answer:=public.ediel_registry_recipient_lookup_v1(p_actor_user_id,p_company_id,(state->>'routeId')::uuid,p_receiver,source_id);
 IF (found_answer#>>'{scope,routeId}'=state->>'routeId' AND found_answer#>>'{scope,actorId}'=state->>'actorId'
   AND found_answer#>>'{scope,address}'=address AND found_answer#>>'{answer,result}'='found'
   AND jsonb_array_length(found_answer#>'{answer,certificates}') BETWEEN 1 AND 16) IS NOT TRUE
 THEN RAISE EXCEPTION 'recipient_address_change_answer_required'; END IF;

 FOR item IN SELECT d.der,encode(sha256(d.der),'hex') fp,gridex_certificate_trust.certificate_period_v1(d.der) period
   FROM (SELECT decode(x,'base64') der FROM jsonb_array_elements_text(found_answer#>'{answer,certificates}') x) d ORDER BY 2
 LOOP
  IF (item.period @> clock_timestamp()) IS NOT TRUE OR item.fp=ANY(wanted) THEN RAISE EXCEPTION 'recipient_address_change_answer_required'; END IF;
  wanted:=wanted||item.fp;
  SELECT count(*) INTO n FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver AND c.company_id IS NULL AND c.environment='production'
   AND c.usage='outbound_recipient' AND gridex_certificate_trust.certificate_fingerprint_v1(c)=item.fp;
  IF n=0 THEN
   -- Sparas som ett certifikat som inte är kontrollerat. Det kan inte användas utan kontroll och godkännande.
   new_id:=gen_random_uuid();
   INSERT INTO public.ediel_certificates(id,company_id,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,
     certificate_type,message_family,message_type,source,certificate_fingerprint,fingerprint_sha256,public_certificate_pem,
     valid_from,valid_to,certificate_valid_from,certificate_valid_to,status,encryption_status,secret_reference,metadata,created_by,updated_by)
   VALUES(new_id,NULL,'platform_shared','production','outbound_recipient','encryption',p_receiver,state->>'subaddress',
     'smime','PRODAT','PRODAT','expisoft_ldap',upper(item.fp),upper(item.fp),gridex_certificate_trust.root_pem_v1(item.der),
     lower(item.period),upper(item.period),lower(item.period),upper(item.period),'active','valid','public://ediel-certificates/'||item.fp,
     jsonb_build_object('lookupMail',address,'ownerEdielId',p_receiver,'edifactPartyId',p_receiver,'publicCertificateOnly',true,'crlStatus','not_checked'),
     p_actor_user_id,p_actor_user_id);
   done:=done||jsonb_build_object('id',new_id,'fingerprintSha256',item.fp,'action','added');
  ELSE
   SELECT c.* INTO saved FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver AND c.company_id IS NULL AND c.environment='production'
    AND c.usage='outbound_recipient' AND gridex_certificate_trust.certificate_fingerprint_v1(c)=item.fp LIMIT 1;
   IF n<>1 OR (gridex_certificate_trust.address_change_retired_v1(saved)
     OR EXISTS(SELECT FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) x WHERE x.id=saved.id)) IS NOT TRUE
   THEN RAISE EXCEPTION 'recipient_address_change_review_required'; END IF;
   UPDATE public.ediel_certificates c SET status=CASE WHEN c.status='archived' THEN 'active' ELSE c.status END,updated_at=clock_timestamp(),
    updated_by=p_actor_user_id,metadata=c.metadata||jsonb_build_object('lookupMail',address,'previousLookupMail',c.metadata->'lookupMail')
   WHERE c.id=saved.id;
   done:=done||jsonb_build_object('id',saved.id,'fingerprintSha256',item.fp,'action',CASE WHEN saved.status='archived' THEN 'restored' ELSE 'kept' END,
    'fromStatus',saved.status,'fromAddress',saved.metadata->'lookupMail');
  END IF;
 END LOOP;
 WITH old AS (SELECT x.id,x.status,x.metadata->'lookupMail' mail,gridex_certificate_trust.certificate_fingerprint_v1(x) fp
   FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) x),
 retired AS (UPDATE public.ediel_certificates c SET status='archived',updated_at=clock_timestamp(),updated_by=p_actor_user_id
   FROM old WHERE c.id=old.id AND old.fp<>ALL(wanted) RETURNING c.id,old.fp,old.status,old.mail)
 SELECT done||coalesce(jsonb_agg(jsonb_build_object('id',r.id,'fingerprintSha256',r.fp,'action','retired','fromStatus',r.status,'fromAddress',r.mail)
   ORDER BY r.id),'[]') INTO done FROM retired r;

 INSERT INTO gridex_certificate_trust.recipient_address_changes(receiver_ediel_id,actor_id,route_id,search_id,to_address,evidence_sha256,certificates,changed_by)
 VALUES(p_receiver,(state->>'actorId')::uuid,(state->>'routeId')::uuid,source_id,address,p_key,done,p_actor_user_id) RETURNING id INTO receipt;
 -- Efter bytet ska uppsättningen vara exakt katalogens svar för den nya adressen.
 IF gridex_certificate_trust.existing_recipient_v1(p_receiver,p_company_id) IS DISTINCT FROM 'current'
  OR (SELECT array_agg(gridex_certificate_trust.certificate_fingerprint_v1(c) ORDER BY gridex_certificate_trust.certificate_fingerprint_v1(c))
    FROM gridex_certificate_trust.existing_leaves_v1(p_receiver) c WHERE lower(c.metadata->>'lookupMail')=address)
   IS DISTINCT FROM (SELECT array_agg(f ORDER BY f) FROM unnest(wanted) f)
  OR (SELECT count(*) FROM gridex_certificate_trust.existing_leaves_v1(p_receiver))<>cardinality(wanted)
 THEN RAISE EXCEPTION 'recipient_address_change_review_required'; END IF;
 -- Adresserna finns i kvittot. I loggen räcker vad som gjordes med varje certifikat.
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,actor_type,request_id,correlation_id,resource_type,resource_id)
 SELECT NULL,p_actor_user_id,'ediel_certificates',receipt::text,'recipient_address_changed',
  jsonb_build_object('receiverEdielId',p_receiver,'routeId',state->'routeId','searchId',source_id,'evidenceSha256',p_key,
   'certificates',jsonb_agg(v-'fromAddress' ORDER BY v->>'id')),
  'user',gen_random_uuid()::text,receipt::text,'ediel_certificates',receipt::text FROM jsonb_array_elements(done) v;
 RETURN jsonb_build_object('receiptId',receipt,'receiverEdielId',p_receiver);
END $$;

REVOKE ALL ON FUNCTION gridex_certificate_trust.address_change_retired_v1(public.ediel_certificates),
 gridex_certificate_trust.existing_recipient_v1(text,uuid),gridex_certificate_trust.certificate_period_v1(bytea),
 gridex_certificate_trust.recipient_address_change_state_v1(uuid,text),
 public.ediel_recipient_address_changes_v1(uuid,uuid),public.ediel_recipient_address_change_v1(uuid,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_recipient_address_changes_v1(uuid,uuid),
 public.ediel_recipient_address_change_v1(uuid,uuid,text,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
