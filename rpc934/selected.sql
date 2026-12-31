
CREATE ROLE service_role; CREATE ROLE authenticated; CREATE ROLE anon;
CREATE SCHEMA auth; CREATE SCHEMA gridex_certificate_trust; CREATE SCHEMA gridex_ediel_readiness;
CREATE SCHEMA gridex_registry_import; CREATE SCHEMA gridex_correction_process;
CREATE TABLE gridex_correction_process.facts(id bigserial);
CREATE TABLE auth.users(id uuid,deleted_at timestamptz,banned_until timestamptz,raw_app_meta_data jsonb);
CREATE TABLE public.companies(id uuid primary key);
CREATE TABLE public.user_profiles(id uuid,user_status text);
CREATE TABLE public.admin_users(user_id uuid,role text,is_active boolean);
CREATE TABLE public.user_roles(user_id uuid,company_id uuid,role_id uuid,role text,is_active boolean,status text);
CREATE TABLE public.roles(id uuid,key text,name text);
CREATE TABLE gridex_certificate_trust.ca_root_decisions();
CREATE TABLE gridex_certificate_trust.ca_root_revocations();
CREATE TABLE gridex_certificate_trust.directory_searches();
CREATE TABLE gridex_registry_import.electricity_sources(plan_id uuid,file_time timestamptz,installed_by uuid,installed_at timestamptz);
CREATE TABLE gridex_registry_import.publication_plans(id uuid,publication jsonb,decision_id uuid);
CREATE TABLE gridex_registry_import.xml_file_decisions(id uuid,actor_user_id uuid,source_sha256 text,preview_id uuid);
CREATE TABLE gridex_registry_import.write_decisions(decision_id uuid,actor_user_id uuid,proposal_id uuid);
CREATE TABLE gridex_registry_import.write_previews(id uuid,preview_id uuid,effects jsonb);
CREATE TABLE public.platform_actor_send_readiness_v(actor_id uuid,ediel_id text,environment text,requires_certificate boolean,certificate_id uuid);
CREATE TABLE public.platform_actor_routes(id uuid,actor_id uuid,party_id text,interchange_party_id text,environment text,is_verified boolean,status text,registry_market text,message_family text,valid_from date,valid_to date,communication_address text,subaddress text,communication_type text);
CREATE TABLE public.platform_market_actors(id uuid,status text,match_status text);
CREATE TABLE public.grid_owners(id uuid,platform_market_actor_id uuid,ediel_id text,environment text,company_id uuid);
CREATE TABLE public.platform_actor_roles(actor_id uuid,actor_role text,is_active boolean);
CREATE TABLE public.platform_actor_identifiers(actor_id uuid,identifier_type text,identifier_value text,is_verified boolean,valid_from date,valid_to date);
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid) RETURNS boolean LANGUAGE sql AS $$select false$$;
CREATE TABLE public.platform_actor_readiness_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_type text DEFAULT 'manual'::text NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    checked_actor_count integer DEFAULT 0 NOT NULL,
    checked_route_count integer DEFAULT 0 NOT NULL,
    checked_certificate_count integer DEFAULT 0 NOT NULL,
    auto_enabled_count integer DEFAULT 0 NOT NULL,
    auto_disabled_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_actor_readiness_runs_run_type_check CHECK ((run_type = ANY (ARRAY['nightly_backfill'::text, 'certificate_refresh'::text, 'manual_actor_check'::text, 'xml_import_followup'::text, 'auto_send_apply'::text, 'manual'::text]))),
    CONSTRAINT platform_actor_readiness_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'completed_with_issues'::text, 'failed'::text, 'cancelled'::text])))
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
CREATE TABLE gridex_certificate_trust.registry_recipient_registrations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 receiver_ediel_id text NOT NULL CHECK(receiver_ediel_id ~ '^[0-9]{5}$'),
 actor_id uuid NOT NULL, company_id uuid NOT NULL, route_id uuid NOT NULL, plan_id uuid NOT NULL,
 registered_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_at timestamptz NOT NULL, evidence_sha256 text NOT NULL UNIQUE CHECK(evidence_sha256 ~ '^[0-9a-f]{64}$'),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 wire_sha256 text NOT NULL CHECK(wire_sha256 ~ '^[0-9a-f]{64}$'),
 search_id uuid NOT NULL, file_decision_id uuid NOT NULL,
 leaves jsonb NOT NULL CHECK(jsonb_typeof(leaves)='array' AND jsonb_array_length(leaves) BETWEEN 1 AND 16),
 lists jsonb NOT NULL CHECK(jsonb_typeof(lists)='array' AND jsonb_array_length(lists) BETWEEN 1 AND 2),
 binding_sha256 text NOT NULL CHECK(binding_sha256 ~ '^[0-9a-f]{64}$'),
 CHECK(isfinite(checked_at) AND checked_at<=recorded_at AND checked_at>recorded_at-interval '60 seconds')
);
CREATE FUNCTION public.gridex_normalize_platform_role(p_role text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'public', 'pg_temp'
    AS $$
  select case lower(trim(coalesce(p_role,'')))
    when 'super_admin' then 'super_admin'
    when 'superadmin' then 'super_admin'
    when 'platform_superadmin' then 'super_admin'
    when 'platformsuperadmin' then 'super_admin'
    when 'platform_admin' then 'platform_admin'
    when 'platformadmin' then 'platform_admin'
    else lower(trim(coalesce(p_role,'')))
  end
$$;
CREATE FUNCTION public.canonical_actor_is_platform_admin(p_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'auth', 'pg_temp'
    AS $$
  select p_user_id is not null
    and exists (
      select 1
      from auth.users u
      join public.user_profiles up on up.id=u.id
      where u.id=p_user_id
        and u.deleted_at is null
        and (u.banned_until is null or u.banned_until <= now())
        and up.user_status='active'
    )
    and (
      exists (
        select 1
        from public.admin_users au
        where au.user_id=p_user_id
          and coalesce(au.is_active,true)
          and public.gridex_normalize_platform_role(au.role)
            in ('super_admin','platform_admin')
      )
      or exists (
        select 1
        from public.user_roles ur
        left join public.roles r on r.id=ur.role_id
        where ur.user_id=p_user_id
          and ur.company_id is null
          and coalesce(ur.is_active,true)
          and coalesce(ur.status,'active')='active'
          and public.gridex_normalize_platform_role(coalesce(ur.role,r.key,r.name))
            in ('super_admin','platform_admin')
      )
    )
$$;
CREATE FUNCTION gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
 SELECT coalesce(public.canonical_actor_is_platform_admin(p_actor_user_id),false) AND (
  EXISTS(SELECT FROM public.admin_users au WHERE au.user_id=p_actor_user_id AND coalesce(au.is_active,true)
   AND public.gridex_normalize_platform_role(au.role)='super_admin')
  OR EXISTS(SELECT FROM public.user_roles ur LEFT JOIN public.roles r ON r.id=ur.role_id WHERE ur.user_id=p_actor_user_id AND ur.company_id IS NULL
   AND coalesce(ur.is_active,true) AND coalesce(ur.status,'active')='active'
   AND public.gridex_normalize_platform_role(coalesce(ur.role,r.key,r.name))='super_admin'))
$$;
CREATE FUNCTION gridex_certificate_trust.lock_ca_root_v1(p_actor uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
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
CREATE FUNCTION gridex_certificate_trust.platform_recipient_routes_v1(p_receiver text, p_company uuid) RETURNS TABLE(owner_id uuid, actor_id uuid, route_id uuid, family text, address text, subaddress text)
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog'
    AS $_$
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
$_$;
CREATE FUNCTION gridex_certificate_trust.project_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text
) RETURNS uuid[] LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE
 hit record; source_id uuid; confirmed jsonb; scope jsonb; changed uuid[];
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 LOCK TABLE public.platform_actor_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 LOCK TABLE gridex_certificate_trust.directory_searches IN SHARE MODE NOWAIT;
 SELECT x.* INTO STRICT hit FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 WHERE x.route_id=p_route_id AND x.family='PRODAT';
 SELECT s.id INTO STRICT source_id FROM gridex_certificate_trust.directory_searches s
 WHERE s.address=hit.address AND s.answered_by IS NULL
   AND s.requested_at=(SELECT max(t.requested_at) FROM gridex_certificate_trust.directory_searches t
                        WHERE t.address=hit.address AND t.answered_by IS NULL);
 confirmed:=public.ediel_registry_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,source_id);
 scope:=confirmed->'scope';
 IF (scope->>'actorId'=hit.actor_id::text AND scope->>'receiverEdielId'=p_receiver
     AND scope->>'address'=hit.address AND scope->>'ownerId'=hit.owner_id::text
     AND scope->>'routeId'=p_route_id::text AND scope->>'companyId'=p_company_id::text
     AND confirmed#>>'{answer,result}'='found'
     AND jsonb_array_length(confirmed#>'{answer,certificates}') BETWEEN 1 AND 16)
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_current_proof_required'; END IF;

 -- Samma offentliga DER i aktörens egen post och på exakt denna adress.
 -- Stoppad post, motstridigt id, annan registrerad adress eller annan
 -- tidigare väg går till granskning. Inget blad skapas eller återaktiveras.
 PERFORM gridex_certificate_trust.require_registration_inventory_v1(
    hit.actor_id,p_receiver,p_route_id,hit.address,true);
 WITH amended AS (
   UPDATE public.platform_actor_certificates c
   SET metadata=c.metadata||jsonb_build_object('lookupEmail',hit.address),updated_at=clock_timestamp()
   WHERE c.actor_id=hit.actor_id AND c.ediel_id=p_receiver AND c.environment='production'
     AND c.purpose='encryption' AND c.certificate_type='smime' AND c.source='expisoft_ldap'
     AND c.status IN ('valid','expires_soon') AND c.valid_from<=clock_timestamp() AND c.valid_to>clock_timestamp()
     AND jsonb_typeof(c.metadata)='object' AND NOT c.metadata ? 'lookupEmail'
     -- Ett blad kan ha börjat gälla sedan den låsta inventeringskontrollen.
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k
       WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_route_id))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
       WHERE c.metadata ? k AND c.metadata->k IS DISTINCT FROM to_jsonb(p_receiver))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
       WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) IS DISTINCT FROM 'string'
         OR lower(c.metadata->>k) IS DISTINCT FROM hit.address))
     AND NOT EXISTS (SELECT FROM unnest(ARRAY['crlStatus','crl_status']) k
       WHERE c.metadata ? k AND (jsonb_typeof(c.metadata->k) NOT IN ('string','null')
         OR lower(btrim(c.metadata->>k,E' \t\n\r\f')) IN ('revoked','invalid','suspended','inactive','validation_failed',
           'archived','deleted','mismatch','not_yet_valid')))
     AND gridex_certificate_trust.platform_public_pem_v1(c.raw_certificate_pem,false)
     AND (SELECT count(*) FROM jsonb_array_elements_text(confirmed#>'{answer,certificates}') der
          WHERE decode(der,'base64')=decode(split_part(split_part(c.raw_certificate_pem,
              '-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')
          AND lower(replace(c.fingerprint_sha256,':',''))=encode(sha256(decode(der,'base64')),'hex'))=1
   RETURNING c.id
 )
 SELECT coalesce(array_agg(id ORDER BY id),'{}'::uuid[]) INTO changed FROM amended;
 RETURN changed;
END $$;
CREATE FUNCTION public.ediel_register_recipient_candidates_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 receipt gridex_certificate_trust.registry_recipient_registrations%ROWTYPE;
 candidate jsonb:=p_verified->'candidate'; trusted jsonb:=p_verified->'expected';
 lists jsonb:=p_verified->'lists'; capture jsonb:=candidate->'snapshot'; scope jsonb:=capture->'scope';
 binding jsonb:=capture->'binding'; checked_at timestamptz; expires timestamptz;
 result jsonb; reg uuid; n integer;
 compared constant jsonb:='{"previewOnly":true,"sendAuthorized":false,"approved":false,"comparison":"matches"}';
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999')
     AND p_evidence_sha256 ~ '^[0-9a-f]{64}$') IS NOT TRUE
 THEN RAISE EXCEPTION 'ca_registration_scope_required'; END IF;
 SELECT * INTO receipt FROM gridex_certificate_trust.registry_recipient_registrations t
 WHERE t.evidence_sha256=p_evidence_sha256 AND t.company_id=p_company_id AND t.route_id=p_route_id
    AND t.receiver_ediel_id=p_receiver AND t.registered_by=p_actor_user_id;
 IF NOT FOUND THEN
    IF p_verified IS NULL THEN RETURN NULL; END IF;
    checked_at:=(p_verified->>'verifiedAt')::timestamptz;
    IF (current_setting('transaction_isolation')='read committed'
      AND jsonb_typeof(p_verified)='object' AND octet_length(p_verified::text)<=54525952
      AND p_verified-ARRAY['verifiedAt','candidate','expected','lists','evidenceSha256']='{}'::jsonb
      AND p_verified->>'evidenceSha256'=p_evidence_sha256
      AND isfinite(checked_at) AND checked_at BETWEEN clock_timestamp()-interval '60 seconds' AND clock_timestamp()
      AND jsonb_typeof(lists)='array' AND jsonb_array_length(lists) BETWEEN 1 AND 2
      AND scope->>'routeId'=p_route_id::text AND scope->>'companyId'=p_company_id::text
      AND scope->>'receiverEdielId'=p_receiver AND scope->>'environment'='production'
      AND scope->>'family'='PRODAT' AND jsonb_typeof(trusted)='object'
      AND jsonb_typeof(trusted->'leaves')='array'
      AND jsonb_array_length(trusted->'leaves') BETWEEN 1 AND 16
      AND (SELECT jsonb_agg(x-ARRAY['crlPem','crlSha256'] ORDER BY i)
             FROM jsonb_array_elements(lists) WITH ORDINALITY AS p(x,i))=capture->'roots')
    IS NOT TRUE THEN RAISE EXCEPTION 'ca_registration_evidence_invalid'; END IF;

    -- 79269 räknar om hela uppsättningen under lås och återställer sin
    -- tillfälliga projektion. Den verkliga transaktionen börjar inte skriva
    -- förrän 79268/62/60 har bekräftat det ursprungliga säkerhetsunderlaget.
    result:=public.ediel_registry_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
       'PRODAT',candidate,trusted);
    IF result IS DISTINCT FROM compared THEN RAISE EXCEPTION 'ca_registration_projection_changed'; END IF;
    LOCK TABLE public.ediel_certificates IN SHARE ROW EXCLUSIVE MODE NOWAIT;
    LOCK TABLE gridex_certificate_trust.authority_versions,gridex_certificate_trust.platform_recipient_proposals,
      gridex_certificate_trust.platform_recipient_decisions IN SHARE MODE NOWAIT;
    IF EXISTS(SELECT FROM gridex_certificate_trust.platform_recipient_editions e
       WHERE e.receiver_ediel_id=p_receiver AND e.valid_to>clock_timestamp())
      OR EXISTS(SELECT FROM gridex_certificate_trust.authority_versions t
       WHERE t.environment='production' AND t.receiver_ediel_id=p_receiver AND t.valid_to>clock_timestamp()
         AND t.recipient_fingerprints ?| ARRAY(SELECT jsonb_array_elements_text(candidate#>'{projection,fingerprints}')))
    THEN RAISE EXCEPTION 'ca_registration_existing_trust_review_required'; END IF;
    SELECT min(until_at) INTO expires FROM (
       SELECT gridex_certificate_trust.registration_list_end_v1(v,checked_at) AS until_at
       FROM jsonb_array_elements(lists) v
    ) x HAVING count(until_at)=jsonb_array_length(lists);
    IF expires IS NULL OR expires<=clock_timestamp()
    THEN RAISE EXCEPTION 'ca_registration_list_changed'; END IF;

    -- 79269:s innersta simulering har släppt sina lås vid återställning.
    -- Hämta därför om den exakta ögonblicksbilden innan vi sätter in något.
    IF public.ediel_registry_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
         'PRODAT',NULL,NULL) IS DISTINCT FROM candidate
    THEN RAISE EXCEPTION 'ca_registration_projection_changed'; END IF;
    PERFORM gridex_certificate_trust.require_registration_inventory_v1(
      (binding->>'actorId')::uuid,p_receiver,p_route_id,scope->>'address',false);
    reg:=gen_random_uuid();
    INSERT INTO public.ediel_certificates(
       id,company_id,scope,environment,usage,purpose,owner_ediel_id,owner_subaddress,
       certificate_type,message_family,message_type,source,certificate_fingerprint,fingerprint_sha256,
       public_certificate_pem,valid_from,valid_to,certificate_valid_from,certificate_valid_to,
       status,encryption_status,secret_reference,metadata,created_by,updated_by,last_validation_at,last_verified_at)
    SELECT item.id,NULL,'platform_shared','production','outbound_recipient','encryption',p_receiver,scope->>'subaddress',
       'smime','PRODAT','PRODAT','expisoft_ldap',upper(leaf->>'fingerprintSha256'),upper(leaf->>'fingerprintSha256'),
       item.raw_certificate_pem,item.valid_from,item.valid_to,item.valid_from,item.valid_to,
       'active','valid','public://ediel-certificates/'||(leaf->>'fingerprintSha256'),
       jsonb_build_object('lookupMail',scope->>'address','ownerEdielId',p_receiver,'edifactPartyId',p_receiver,
           'publicCertificateOnly',true,'crlStatus','checked','registrationId',reg),
       p_actor_user_id,p_actor_user_id,checked_at,checked_at
    FROM jsonb_array_elements(binding->'recipients') leaf
    JOIN public.platform_actor_certificates item ON item.id::text=leaf->>'id'
      AND item.actor_id::text=binding->>'actorId' AND item.ediel_id=p_receiver
      AND item.environment='production' AND item.purpose='encryption' AND item.source='expisoft_ldap'
      AND lower(replace(item.fingerprint_sha256,':',''))=leaf->>'fingerprintSha256'
      AND item.raw_certificate_pem=leaf->>'publicCertificatePem'
      AND item.valid_from<=clock_timestamp() AND item.valid_to>clock_timestamp();
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>jsonb_array_length(trusted->'leaves') OR n NOT BETWEEN 1 AND 16
       OR public.ediel_registry_recipient_comparison_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
         'PRODAT',capture,trusted) IS DISTINCT FROM compared
    THEN RAISE EXCEPTION 'ca_registration_after_image_invalid'; END IF;
    PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
    INSERT INTO gridex_certificate_trust.registry_recipient_registrations(
       id,receiver_ediel_id,actor_id,company_id,route_id,plan_id,registered_by,checked_at,evidence_sha256,
       source_sha256,wire_sha256,search_id,file_decision_id,leaves,lists,binding_sha256)
    VALUES(reg,p_receiver,(binding->>'actorId')::uuid,p_company_id,p_route_id,(scope->>'planId')::uuid,
       p_actor_user_id,checked_at,p_evidence_sha256,capture->>'sourceSha256',scope->>'routeSha256',
       (candidate#>>'{projection,searchId}')::uuid,(capture->>'fileDecisionId')::uuid,trusted->'leaves',
       (SELECT jsonb_agg(x-'crlPem' ORDER BY i) FROM jsonb_array_elements(lists) WITH ORDINALITY AS t(x,i)),
       encode(sha256(convert_to(jsonb_build_array('gridex/registered-candidates/v1',p_verified)::text,'UTF8')),'hex'))
    RETURNING * INTO STRICT receipt;
    -- Återanvändning ger ett nytt plattformskvitto men inga nya 60 minuter.
    -- Läs den ursprungliga söktiden efter alla införanden. Även vid delat
    -- offentligt svar måste det egna kvittot gälla rätt adress.
    IF NOT EXISTS (
       SELECT FROM gridex_certificate_trust.directory_searches r
       JOIN gridex_certificate_trust.directory_searches a ON a.id=coalesce(r.answered_by,r.id)
       WHERE r.id=receipt.search_id AND r.company_id IS NULL AND r.address=scope->>'address'
         AND a.address=r.address AND a.answered_by IS NULL AND a.result='found'
         AND a.requested_at>clock_timestamp()-interval '1 hour'
         AND a.completed_at BETWEEN a.requested_at AND checked_at
         AND ((r.answered_by IS NULL AND r.result='found')
            OR (a.company_id IS NOT NULL AND r.answered_by=a.id AND r.result='reused'
              AND r.requested_at BETWEEN a.requested_at AND checked_at
              AND r.completed_at BETWEEN r.requested_at AND checked_at AND r.certificates='[]'::jsonb))
         AND NOT EXISTS(SELECT FROM gridex_certificate_trust.directory_searches newer
            WHERE newer.address=a.address AND newer.answered_by IS NULL AND newer.id<>a.id
              AND newer.requested_at>=a.requested_at)
    ) THEN RAISE EXCEPTION 'ca_registration_original_search_expired'; END IF;
    IF expires<=clock_timestamp() OR checked_at<=clock_timestamp()-interval '60 seconds'
       OR EXISTS(SELECT FROM public.ediel_certificates c JOIN jsonb_array_elements(trusted->'leaves') v
                 ON c.id::text=v->>'id' WHERE least(c.valid_to,c.certificate_valid_to)<=clock_timestamp())
    THEN RAISE EXCEPTION 'ca_registration_evidence_expired'; END IF;
 END IF;
 -- Ett kvitto intygar bara en redan utförd registrering. Det utgör varken
 -- en aktuell giltighetskontroll, en godkänd sändväg eller en tillitsutgåva.
 RETURN jsonb_build_object('registrationId',receipt.id,'recordedAt',receipt.recorded_at,
    'count',jsonb_array_length(receipt.leaves),'evidenceSha256',receipt.evidence_sha256,
    'sendAuthorized',false,'approved',false);
END $$;
REVOKE ALL ON FUNCTION public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_register_recipient_candidates_v1(uuid,uuid,uuid,text,text,jsonb) TO service_role;
CREATE FUNCTION public.ediel_registry_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_existing uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 hit record; pinned_owner uuid; pinned_plan uuid; roots jsonb; answer jsonb; checked_at timestamptz;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_route_id IS NOT NULL AND p_receiver ~ '^[0-9]{5}$'
     AND p_receiver NOT IN ('91100','91109','91999','65999')) IS NOT TRUE THEN RETURN NULL; END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 SELECT x.owner_id,s.plan_id INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family='PRODAT'
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e);
 IF gridex_registry_import.published_route_hold_v1(p_company_id,p_route_id,hit.owner_id,hit.plan_id) IS NOT NULL
 THEN RETURN NULL; END IF;
 pinned_owner:=hit.owner_id;
 pinned_plan:=hit.plan_id;
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.ediel_certificates,public.ediel_parties IN SHARE MODE NOWAIT;
 SELECT x.*,s.plan_id,gridex_certificate_trust.ca_route_digest_v1(p_receiver,r) AS wire
 INTO STRICT hit
 FROM gridex_certificate_trust.platform_recipient_routes_v1(p_receiver,p_company_id) x
 JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
   AND a.ediel_id=p_receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
   AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
 JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
 JOIN public.companies c ON c.id=p_company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL
 CROSS JOIN gridex_registry_import.electricity_sources s
 WHERE x.route_id=p_route_id AND x.family='PRODAT'
   AND r.message_family='PRODAT' AND r.environment='production' AND r.registry_market='EL'
   AND r.party_id=p_receiver AND r.interchange_party_id=p_receiver AND r.status='active' AND r.is_verified
   AND x.address=lower(r.communication_address) AND nullif(r.subaddress,'') IS NOT DISTINCT FROM x.subaddress
   AND s.file_time=(SELECT max(e.file_time) FROM gridex_registry_import.electricity_sources e)
   AND x.owner_id=pinned_owner AND s.plan_id=pinned_plan FOR SHARE OF c NOWAIT;
 IF EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=p_receiver
       AND (c.company_id IS NULL OR c.company_id=p_company_id)
       AND c.environment='production' AND c.usage='outbound_recipient')
 THEN RETURN NULL; END IF;
 checked_at:=clock_timestamp();
 SELECT jsonb_agg(jsonb_build_object('decisionId',d.id,'version',d.version,'rootSha256',d.root_sha256) ORDER BY d.version)
 INTO roots FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations t WHERE t.decision_id=d.id)
 HAVING count(*) BETWEEN 1 AND 2 AND count(*)=count(DISTINCT d.version) AND count(*)=count(DISTINCT d.root_sha256)
   AND bool_and((d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)) IS TRUE);
 IF roots IS NULL THEN RETURN NULL; END IF;

 IF p_existing IS NULL THEN
    -- Bara den offentliga plattformssökningen. Inget klientvalt sökvillkor.
    answer:=gridex_certificate_trust.directory_search_claim_v1(hit.address,'missing',NULL);
 ELSE
    -- Kontrollera att sökningen fortfarande är den senaste för adressen.
    -- En annan frågeställares svar kräver alltid plattformens eget kvitto.
    SELECT gridex_certificate_trust.directory_search_answer_v1(a.id) INTO STRICT answer
    FROM gridex_certificate_trust.directory_searches a
    WHERE a.id=p_existing AND a.address=hit.address AND a.answered_by IS NULL
      AND a.requested_at>checked_at-interval '1 hour' AND a.completed_at BETWEEN a.requested_at AND checked_at
      AND a.result IN ('found','not_found')
      AND NOT EXISTS(SELECT FROM gridex_certificate_trust.directory_searches b
         WHERE b.address=hit.address AND b.answered_by IS NULL AND b.id<>a.id AND b.requested_at>=a.requested_at)
      AND (a.company_id IS NULL OR EXISTS(
         SELECT FROM gridex_certificate_trust.directory_searches r
         WHERE r.company_id IS NULL AND r.address=hit.address AND r.answered_by=a.id AND r.result='reused'
           AND r.requested_at BETWEEN a.requested_at AND checked_at
           AND r.completed_at BETWEEN r.requested_at AND checked_at AND r.certificates='[]'::jsonb));
 END IF;
 RETURN jsonb_build_object('answer',answer,'scope',jsonb_build_object(
   'companyId',p_company_id,'actorId',hit.actor_id,'ownerId',hit.owner_id,'receiverEdielId',p_receiver,
   'routeId',p_route_id,'planId',hit.plan_id,'wire',hit.wire,'roots',roots,
   'address',hit.address,'subaddress',hit.subaddress));
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available OR data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_lookup_v1(uuid,uuid,uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_lookup_v1(uuid,uuid,uuid,text,uuid) TO service_role;
CREATE FUNCTION public.ediel_registry_recipient_lookup_projection_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_family text,p_snapshot jsonb,p_expected jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE result jsonb; changed uuid[];
BEGIN
 IF p_family IS DISTINCT FROM 'PRODAT' THEN RETURN NULL; END IF;
 BEGIN
   changed:=gridex_certificate_trust.project_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver);
   IF p_snapshot IS NOT NULL AND (
      p_snapshot#>>'{projection,method}'='lookup-v1' AND p_snapshot#>'{projection,metadataRepairs}'=to_jsonb(changed))
      IS NOT TRUE THEN RAISE EXCEPTION 'directory_projection_scope_changed'; END IF;
   result:=public.ediel_registry_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,
      p_family,p_snapshot#-'{projection,method}'#-'{projection,metadataRepairs}',p_expected);
   IF p_snapshot IS NULL AND result IS NOT NULL THEN
     result:=jsonb_set(result,'{projection}',(result->'projection')||jsonb_build_object(
        'method','lookup-v1','metadataRepairs',changed));
   END IF;
   RAISE EXCEPTION 'directory_projection_complete' USING ERRCODE='GX272';
 EXCEPTION WHEN SQLSTATE 'GX272' THEN NULL;
 END;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_lookup_projection_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_lookup_projection_v1(uuid,uuid,uuid,text,text,jsonb,jsonb)
 TO service_role;
CREATE FUNCTION public.ediel_register_recipient_lookup_v1(
 p_actor_user_id uuid,p_company_id uuid,p_route_id uuid,p_receiver text,p_evidence_sha256 text,p_verified jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE receipt jsonb; changed uuid[]; audit_id uuid;
BEGIN
 -- Ett gammalt kvitto kan läsas igen men ger aldrig rätt att ändra metadata.
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,NULL);
 IF receipt IS NOT NULL OR p_verified IS NULL THEN RETURN receipt; END IF;
 changed:=gridex_certificate_trust.project_recipient_lookup_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver);
 IF (p_verified#>>'{candidate,projection,method}'='lookup-v1'
    AND p_verified#>'{candidate,projection,metadataRepairs}'=to_jsonb(changed)) IS NOT TRUE
 THEN RAISE EXCEPTION 'directory_registration_scope_changed'; END IF;
 receipt:=public.ediel_register_recipient_candidates_v1(p_actor_user_id,p_company_id,p_route_id,p_receiver,p_evidence_sha256,
    p_verified#-'{candidate,projection,method}'#-'{candidate,projection,metadataRepairs}');
 IF (receipt->>'evidenceSha256'=p_evidence_sha256 AND receipt->>'registrationId' IS NOT NULL
    AND NOT EXISTS(SELECT FROM unnest(changed) k WHERE NOT EXISTS(
      SELECT FROM gridex_certificate_trust.registry_recipient_registrations r
      CROSS JOIN LATERAL jsonb_array_elements(r.leaves) v
      WHERE r.id::text=receipt->>'registrationId' AND r.evidence_sha256=p_evidence_sha256
        AND r.registered_by=p_actor_user_id AND r.company_id=p_company_id AND r.route_id=p_route_id
        AND r.receiver_ediel_id=p_receiver AND v->>'id'=k::text)))
 IS NOT TRUE THEN RAISE EXCEPTION 'directory_registration_receipt_required'; END IF;
 IF cardinality(changed)>0 THEN
   INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata,
       actor_type,request_id,correlation_id,resource_type,resource_id)
   VALUES(NULL,p_actor_user_id,'platform_actor_certificates',receipt->>'registrationId',
       'registry_recipient_lookup_email_completed',
       jsonb_build_object('routeId',p_route_id,'receiverEdielId',p_receiver,'actorCertificateIds',changed,
          'registrationId',receipt->>'registrationId','evidenceSha256',p_evidence_sha256),
       'user',gen_random_uuid()::text,receipt->>'registrationId','platform_actor_certificates',receipt->>'registrationId')
   RETURNING id INTO STRICT audit_id;
 END IF;
 RETURN receipt;
END $$;
REVOKE ALL ON FUNCTION public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_register_recipient_lookup_v1(uuid,uuid,uuid,text,text,jsonb) TO service_role;
CREATE FUNCTION public.ediel_registry_recipient_preview_v1(
 p_actor_user_id uuid,p_company_id uuid,p_plan_id uuid,p_offset integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' SET lock_timeout='2s' AS $$
DECLARE
 started_at constant timestamptz:=clock_timestamp();
 installed record; route_item jsonb; receiver text; item jsonb; matches record; row_in record; state text;
 page_rows jsonb:='[]'; root_hash text; checked_at timestamptz; total integer;
 previous_address text; seen text[]; leaf_hash text; fresh timestamptz; existing boolean;
BEGIN
 PERFORM gridex_certificate_trust.lock_ca_root_v1(p_actor_user_id);
 IF (p_company_id IS NOT NULL AND p_offset BETWEEN 0 AND 4095 AND p_offset%8=0
     AND ((p_offset=0)=(p_plan_id IS NULL))) IS NOT TRUE THEN RETURN NULL; END IF;
 LOCK TABLE gridex_certificate_trust.ca_root_revocations IN SHARE MODE NOWAIT;
 -- Läs originalets ordning. Välj aldrig senaste publicering per mottagare.
 SELECT s.plan_id,p.publication,d.source_sha256,w.effects,prior.plan_id AS prior_plan,prior.source_sha256 AS prior_sha
 INTO STRICT installed FROM gridex_registry_import.electricity_sources s
 JOIN gridex_registry_import.publication_plans p ON p.id=s.plan_id
 JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id AND d.actor_user_id=s.installed_by
 JOIN gridex_registry_import.write_decisions a ON a.decision_id=d.id AND a.actor_user_id=d.actor_user_id
 JOIN gridex_registry_import.write_previews w ON w.id=a.proposal_id AND w.preview_id=d.preview_id
 LEFT JOIN LATERAL (
    SELECT old.plan_id,old_decision.source_sha256
    FROM gridex_registry_import.electricity_sources old
    LEFT JOIN gridex_registry_import.publication_plans preceding ON preceding.id=old.plan_id
    LEFT JOIN gridex_registry_import.xml_file_decisions old_decision ON old_decision.id=preceding.decision_id
    WHERE old.file_time<s.file_time ORDER BY old.file_time DESC LIMIT 1
 ) prior ON true
 WHERE s.file_time=(SELECT max(t.file_time) FROM gridex_registry_import.electricity_sources t)
   AND s.installed_at<=clock_timestamp() AND w.effects#>'{0,version}'='4'::jsonb
   AND (p_plan_id IS NULL OR p_plan_id=s.plan_id);
 PERFORM gridex_registry_import.validate_publication_plan_v1(installed.publication);
 SELECT count(*) INTO total FROM jsonb_array_elements(installed.publication->'routes') t WHERE t->>'family'='PRODAT';
 IF total<=p_offset OR total>4096 THEN RETURN NULL; END IF;

 FOR route_item IN SELECT t FROM jsonb_array_elements(installed.publication->'routes') WITH ORDINALITY AS r(t,n)
   WHERE t->>'family'='PRODAT' ORDER BY n LIMIT 8 OFFSET p_offset
 LOOP
   receiver:=route_item->>'edielId';
   item:=jsonb_build_object('state','held','reason','source',
     'receiverEdielId',CASE WHEN receiver ~ '^[0-9]{5}$' THEN receiver END);
   IF (route_item->>'status'='candidate' AND receiver ~ '^[0-9]{5}$'
      AND receiver NOT IN ('91100','91109','91999','65999')) IS TRUE THEN
     item:=item||jsonb_build_object('reason','route');
     BEGIN
       SELECT x.* INTO STRICT matches
       FROM gridex_certificate_trust.platform_recipient_routes_v1(receiver,p_company_id) x
       WHERE x.family='PRODAT';
       IF gridex_registry_import.published_route_hold_v1(p_company_id,matches.route_id,matches.owner_id,
          installed.plan_id) IS NULL THEN
         LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
           public.ediel_certificates,public.ediel_parties IN SHARE MODE NOWAIT;
         -- Efter publiceringslåset ska även aktör, roll, ägare och väg finnas
         -- på nytt för just det bolaget. En annan EL-väg är inte likvärdig.
         PERFORM FROM gridex_certificate_trust.platform_recipient_routes_v1(receiver,p_company_id) x
         JOIN public.platform_actor_routes r ON r.id=x.route_id AND r.actor_id=x.actor_id
         JOIN public.actor_electricity_scope_classification_v a ON a.platform_market_actor_id=x.actor_id
           AND a.ediel_id=receiver AND a.is_electricity_grid_owner_scope AND a.has_grid_owner_role
           AND NOT a.is_dummy_or_test_actor AND NOT a.is_gas_actor
         WHERE x.family='PRODAT' AND r.message_family='PRODAT' AND r.environment='production' AND r.registry_market='EL'
           AND r.party_id=receiver AND r.interchange_party_id=receiver AND r.status='active' AND r.is_verified
           AND x.address=lower(r.communication_address) AND nullif(r.subaddress,'') IS NOT DISTINCT FROM x.subaddress
           AND x.route_id=matches.route_id AND x.actor_id=matches.actor_id AND x.owner_id=matches.owner_id
           AND x.address=matches.address AND x.subaddress IS NOT DISTINCT FROM matches.subaddress
           AND gridex_certificate_trust.ca_route_digest_v1(receiver,r)=route_item->>'routeSha256'
         HAVING count(*)=1;
         IF NOT FOUND THEN RAISE no_data_found; END IF;
         -- Utan en tidigare publicering är den gamla adressen okänd.
         -- En äldre importerad väg ensam kan aldrig styrka jämförelsen.
         SELECT CASE WHEN count(*)=1 THEN nullif(btrim(min(t.old_address)),'') END INTO previous_address
         FROM gridex_registry_import.previous_electricity_stops t
         JOIN jsonb_array_elements(installed.effects#>'{0,previousElectricityHolds,stops}') h
           ON t.route_id::text=h->>'routeId' AND t.actor_id::text=h->>'actorId' AND t.old_address=h->>'address'
         WHERE t.incoming_sha256=installed.source_sha256 AND t.actor_id=matches.actor_id AND t.reason='changed_wire'
           AND installed.prior_plan=t.prior_plan AND installed.prior_sha=t.previous_sha256
           AND t.prior_plan::text=installed.effects#>>'{0,previousElectricityHolds,priorPlanId}'
           AND t.previous_sha256=installed.effects#>>'{0,previousElectricityHolds,previousSha256}'
           AND t.incoming_sha256=installed.effects#>>'{0,previousElectricityHolds,newSha256}'
           AND h->>'family'='PRODAT' AND h->>'edielId'=receiver AND h->>'reason'=t.reason
           AND h->>'oldWireSha256'=t.old_wire AND h->>'candidateWireSha256'=route_item->>'routeSha256';
         SELECT EXISTS(SELECT FROM public.ediel_certificates c WHERE c.owner_ediel_id=receiver
            AND (c.company_id IS NULL OR c.company_id=p_company_id)
            AND c.environment='production' AND c.usage='outbound_recipient') INTO existing;
         seen:='{}'; state:='existing';
         IF NOT existing THEN
           BEGIN
             PERFORM gridex_certificate_trust.require_registration_inventory_v1(
               matches.actor_id,receiver,matches.route_id,matches.address,true);
             fresh:=clock_timestamp(); state:='absent';
             FOR row_in IN SELECT c.* FROM public.platform_actor_certificates c
                WHERE (c.actor_id=matches.actor_id OR c.ediel_id=receiver)
                  AND c.environment='production' AND c.purpose='encryption'
                  AND (c.valid_from IS NULL OR c.valid_from<=fresh) AND (c.valid_to IS NULL OR fresh<c.valid_to)
                ORDER BY c.id
             LOOP
               IF EXISTS (SELECT FROM unnest(ARRAY['routeId','route_id']) k WHERE row_in.metadata ? k AND
                   row_in.metadata->k IS DISTINCT FROM to_jsonb(matches.route_id))
               THEN RAISE EXCEPTION 'route_changed' USING ERRCODE='GX273'; END IF;
               IF (row_in.actor_id=matches.actor_id AND row_in.ediel_id=receiver AND row_in.certificate_type='smime'
                   AND row_in.source='expisoft_ldap' AND row_in.status IN ('valid','expires_soon')
                   AND isfinite(row_in.valid_from) AND isfinite(row_in.valid_to)
                   AND row_in.valid_from<=fresh AND row_in.valid_to>fresh
                   -- Ett blad kan ha börjat gälla sedan förkontrollen i 79270.
                   -- Pröva även dess spärrar i just den mängd som räknas här.
                   AND jsonb_typeof(row_in.metadata)='object'
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY[row_in.metadata->>'crlStatus',row_in.metadata->>'crl_status']) flag
                     WHERE lower(btrim(flag)) IN ('revoked','invalid','suspended','inactive','validation_failed',
                       'archived','deleted','mismatch','not_yet_valid'))
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY['ownerEdielId','owner_ediel_id']) k
                     WHERE row_in.metadata ? k AND row_in.metadata->k IS DISTINCT FROM to_jsonb(receiver))
                   AND NOT EXISTS (SELECT FROM unnest(ARRAY['lookupMail','lookupEmail']) k
                     WHERE row_in.metadata ? k AND lower(row_in.metadata->>k) IS DISTINCT FROM matches.address)
                   AND octet_length(row_in.raw_certificate_pem) BETWEEN 1 AND 1048576
                   AND gridex_certificate_trust.platform_public_pem_v1(row_in.raw_certificate_pem,false))
               IS NOT TRUE THEN RAISE EXCEPTION 'inventory_changed' USING ERRCODE='GX274'; END IF;
               leaf_hash:=encode(sha256(decode(split_part(split_part(row_in.raw_certificate_pem,
                  '-----BEGIN CERTIFICATE-----',2),'-----END',1),'base64')),'hex');
               IF leaf_hash IS DISTINCT FROM lower(replace(row_in.fingerprint_sha256,':',''))
                 OR cardinality(seen)>=16 OR leaf_hash=ANY(seen)
               THEN RAISE EXCEPTION 'inventory_changed' USING ERRCODE='GX274'; END IF;
               seen:=array_append(seen,leaf_hash);
               IF NOT row_in.metadata ? 'lookupEmail' THEN state:='refresh';
               ELSIF state='absent' THEN state:='candidate'; END IF;
             END LOOP;
           EXCEPTION WHEN SQLSTATE 'GX273' THEN state:='route_mismatch'; seen:='{}';
                     WHEN SQLSTATE 'GX274' OR data_exception THEN state:='inventory'; seen:='{}';
           END;
         END IF;
         item:=jsonb_build_object('state','selected','inventory',state,'leaves',cardinality(seen),
           'route',jsonb_build_object('companyId',p_company_id,'planId',installed.plan_id,
             'actorId',matches.actor_id,'ownerId',matches.owner_id,'routeId',matches.route_id,'receiverEdielId',receiver,
             'wire',route_item->>'routeSha256','address',matches.address,'subaddress',matches.subaddress,
             'market','EL','role','Netowner','family','PRODAT','environment','production','source','verified',
             'previousAddress',previous_address,'registration',CASE WHEN existing THEN 'present' ELSE 'absent' END));
       END IF;
     EXCEPTION WHEN no_data_found OR too_many_rows THEN NULL;
     END;
   END IF;
   page_rows:=page_rows||jsonb_build_array(item);
 END LOOP;
 -- Lös bolagets status under lås även när sidan bara innehåller stopp.
 LOCK TABLE gridex_registry_import.electricity_sources IN SHARE MODE NOWAIT;
 IF installed.plan_id IS DISTINCT FROM (SELECT plan_id FROM gridex_registry_import.electricity_sources
     ORDER BY file_time DESC LIMIT 1) THEN RETURN NULL; END IF;
 PERFORM FROM public.companies c WHERE c.id=p_company_id AND c.status='active' AND c.is_active AND NOT c.is_paused
   AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.archived_at IS NULL AND c.closed_at IS NULL AND c.suspended_at IS NULL FOR SHARE OF c NOWAIT;
 IF NOT FOUND THEN RETURN NULL; END IF;
 checked_at:=clock_timestamp();
 SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(d.id,d.version,d.root_sha256)
    ORDER BY d.version)::text,'UTF8')),'hex') INTO root_hash
 FROM gridex_certificate_trust.ca_root_decisions d
 WHERE d.environment='production' AND d.approved_at<=checked_at AND d.valid_from<=checked_at AND d.valid_to>checked_at
   AND NOT EXISTS(SELECT FROM gridex_certificate_trust.ca_root_revocations t WHERE t.decision_id=d.id)
 HAVING count(*) BETWEEN 1 AND 2 AND count(*)=count(DISTINCT d.version) AND count(*)=count(DISTINCT d.root_sha256)
   AND bool_and((d.version IN ('v2','v3') AND d.root_sha256=encode(sha256(d.root_der),'hex')
     AND gridex_certificate_trust.ca_root_fields_v1(d.root_der,d.valid_from,d.valid_to,d.version)) IS TRUE);
 RETURN jsonb_build_object('companyId',p_company_id,'planId',installed.plan_id,'rootsDigest',root_hash,
    'hasPriorPublication',installed.prior_plan IS NOT NULL,
    'startedAtMs',floor(extract(epoch from started_at)*1000)::bigint,
    'finishedAtMs',floor(extract(epoch from clock_timestamp())*1000)::bigint,
    'offset',p_offset,'total',total,'rows',page_rows);
EXCEPTION WHEN no_data_found OR too_many_rows OR lock_not_available OR data_exception THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_registry_recipient_preview_v1(uuid,uuid,uuid,integer) TO service_role;
create or replace function public.gridex_refresh_actor_certificate_statuses(p_run_type text default 'certificate_refresh')
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_run_id uuid;
  -- Same elapsed time as inventoryStatus, including across a DST change.
  v_at constant timestamptz := statement_timestamp();
  v_warning constant timestamptz := v_at + interval '1080 hours';
  v_checked int := 0;
  v_changed int := 0;
  v_missing int := 0;
begin
  insert into public.platform_actor_readiness_runs(run_type, status, metadata)
  values (coalesce(p_run_type, 'certificate_refresh'), 'running', jsonb_build_object('source', 'gridex_refresh_actor_certificate_statuses'))
  returning id into v_run_id;

  -- Check even the not-yet-due positive rows for an earlier boundary.
  -- Lock before computing the transition so a concurrent restriction wins.
  with evaluated as (
    select c.id, case
      when c.status not in ('valid','expires_soon') then c.status
      when (isfinite(c.valid_from) and isfinite(c.valid_to)
            and c.valid_from < c.valid_to and c.valid_from <= v_at) is not true
        or coalesce(c.fingerprint_sha256, '') !~ '^([0-9A-Fa-f]{64}|([0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2})$'
        or jsonb_typeof(c.metadata) is distinct from 'object'
        or exists (select from unnest(array[c.metadata->>'crlStatus', c.metadata->>'crl_status']) state
                   where lower(btrim(state)) in ('revoked','invalid','suspended','inactive','validation_failed',
                                                 'archived','deleted','mismatch','not_yet_valid'))
        then 'invalid'
      when c.valid_to <= v_at then 'expired'
      when c.valid_to <= v_warning then 'expires_soon'
      else c.status
    end as new_status
    from public.platform_actor_certificates c
    where c.status in ('valid','expires_soon') or c.next_check_at is null
       or c.next_check_at <= v_at or c.last_checked_at is null
    order by c.id for no key update
  ), changed as (
    -- Count every inspected row but write only a transition. A date sweep
    -- must not book a directory lookup or delay a pending one.
    update public.platform_actor_certificates c
    set status = e.new_status,
        updated_at = v_at,
        metadata = case when jsonb_typeof(c.metadata) = 'object'
          then c.metadata || jsonb_build_object('status_refreshed_at', v_at, 'status_refreshed_by', 'system')
          else c.metadata end
    from evaluated e
    where c.id = e.id and c.status is distinct from e.new_status
    returning c.id
  )
  select (select count(*) from evaluated), (select count(*) from changed) into v_checked, v_changed;

  insert into public.platform_actor_certificates(actor_id, ediel_id, environment, certificate_type, purpose, status, source, metadata, last_checked_at, next_check_at)
  select distinct v.actor_id, v.ediel_id, v.environment, 'unknown', 'encryption', 'missing', 'auto_readiness_missing_certificate',
         jsonb_build_object('reason', 'PRODAT production route requires receiver certificate before auto-send', 'created_by', 'gridex_refresh_actor_certificate_statuses'),
         now(), now() + interval '30 days'
  from public.platform_actor_send_readiness_v v
  where v.requires_certificate = true
    and v.certificate_id is null
    and not exists (
      select 1
      from public.platform_actor_certificates existing
      where existing.actor_id = v.actor_id
        and existing.environment = v.environment
        and existing.purpose = 'encryption'
        and existing.status in ('missing','unknown')
    );

  get diagnostics v_missing = row_count;

  update public.platform_actor_readiness_runs
  set status = 'completed', finished_at = now(), checked_certificate_count = v_checked + v_missing,
      metadata = metadata || jsonb_build_object('certificates_refreshed', v_checked,
        'certificate_status_changes', v_changed, 'missing_certificate_placeholders_created', v_missing)
  where id = v_run_id;

  return jsonb_build_object('ok', true, 'run_id', v_run_id, 'certificates_refreshed', v_checked, 'missing_certificate_placeholders_created', v_missing);
exception when others then
  if v_run_id is not null then
    update public.platform_actor_readiness_runs
    set status = 'failed', finished_at = now(), failed_count = 1, metadata = metadata || jsonb_build_object('error', sqlerrm)
    where id = v_run_id;
  end if;
  raise;
end;
$$;
revoke all on function public.gridex_refresh_actor_certificate_statuses(text) from public, anon, authenticated;
grant execute on function public.gridex_refresh_actor_certificate_statuses(text) to service_role;
