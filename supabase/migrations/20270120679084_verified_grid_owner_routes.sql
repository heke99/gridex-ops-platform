-- En verifierad nätägare ger en egen sändningsväg i varje behörigt bolag.
-- Installationen ändrar inga bolag, intyg, registerrader, sändtillstånd eller köer.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- No bilateral S/MIME profile is configured for a production network.
-- A contrary transport setting must be reviewed before materialisation.
CREATE FUNCTION gridex_registry_import.grid_owner_utilts_tls_v1(p_metadata jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_metadata IS NOT NULL AND jsonb_typeof(p_metadata) IS DISTINCT FROM 'object' THEN false
  ELSE NOT EXISTS(SELECT FROM jsonb_each(coalesce(p_metadata,'{}'::jsonb)) e(k,v)
   WHERE CASE lower(replace(k,'_',''))
     WHEN 'tlsrequired' THEN v<>'true'::jsonb
     WHEN 'bilateralsmimeexception' THEN v<>'false'::jsonb
     WHEN 'allownonprodatsmime' THEN v<>'false'::jsonb
     WHEN 'encryptionmode' THEN v<>'"none"'::jsonb
     WHEN 'signingmode' THEN v<>'"none"'::jsonb
     WHEN 'transportsecuritymode' THEN v<>'"unencrypted"'::jsonb
     WHEN 'certificaterequired' THEN v<>'false'::jsonb
     WHEN 'requirescertificate' THEN v<>'false'::jsonb
     WHEN 'receivercertificateid' THEN v<>'null'::jsonb
     WHEN 'certificateid' THEN v<>'null'::jsonb
     ELSE false END)
 END
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.grid_owner_utilts_tls_v1(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Knyt förberedelsen till den aktuella juridiska aktören. Ett ombud måste
-- dessutom ha en verifierad, giltig transportidentitet för just mandatet.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_sender_v1(
 p_company_id uuid, p_role text, p_legal text, p_unb text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE legal record; agent record; observed timestamptz:=clock_timestamp(); today date:=(observed AT TIME ZONE 'Europe/Stockholm')::date;
BEGIN
 SELECT i.actor_id,i.identifier_value INTO STRICT legal FROM public.tenant_actor_identifiers i
  WHERE i.company_id=p_company_id AND i.environment='production' AND i.identifier_type='EdielId'
   AND i.valid_from<=observed AND (i.valid_to IS NULL OR observed<i.valid_to);
 IF legal.identifier_value IS DISTINCT FROM p_legal OR NOT EXISTS(SELECT FROM public.tenant_actor_roles r
  WHERE r.company_id=p_company_id AND r.actor_id=legal.actor_id AND r.environment='production'
   AND gridex_ediel_readiness.new_business_role_v1(r.role_code)=p_role
   AND r.valid_from<=observed AND (r.valid_to IS NULL OR observed<r.valid_to))
 THEN RETURN NULL; END IF;
 BEGIN
 SELECT r.id,r.counterparty_actor_id,r.mandate_roles,i.identifier_value,i.is_verified INTO STRICT agent
  FROM public.tenant_counterparty_relations r LEFT JOIN public.platform_actor_identifiers i
   ON i.actor_id=r.counterparty_actor_id AND i.identifier_type='EdielId'
    AND (i.valid_from IS NULL OR i.valid_from<=today) AND (i.valid_to IS NULL OR i.valid_to>=today)
  WHERE r.company_id=p_company_id AND r.environment='production' AND r.relation_type='ediel_transport_agent'
   AND r.is_enabled AND r.valid_from<=observed AND (r.valid_to IS NULL OR observed<r.valid_to);
 EXCEPTION WHEN no_data_found THEN
  IF p_unb IS DISTINCT FROM p_legal THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('legal',legal.actor_id,'transport',legal.actor_id);
 END;
 IF agent.is_verified IS NOT TRUE OR agent.identifier_value IS DISTINCT FROM p_unb
  OR agent.counterparty_actor_id=legal.actor_id OR p_unb=p_legal
  OR NOT EXISTS(SELECT FROM unnest(agent.mandate_roles) m WHERE gridex_ediel_readiness.new_business_role_v1(m)=p_role)
 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('legal',legal.actor_id,'transport',agent.counterparty_actor_id,'mandate',agent.id);
EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_sender_v1(uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Äldre omräkningar räknade hela gruppen, inklusive den egna raden.
-- Vid högre räknare ska det styrkas av dagens antal med exakt en global
-- rad och i övrigt enskilda lokala rader. Bara aggregatet används.
CREATE FUNCTION gridex_registry_import.verified_grid_owner_group_v1(p_owner public.grid_owners)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT coalesce(
  (p_owner).duplicate_count=0 OR (
   (p_owner).duplicate_group_key='ediel:'||lower(btrim((p_owner).ediel_id))
   AND ((p_owner).duplicate_count=1 OR ((p_owner).duplicate_count>1 AND EXISTS(
    SELECT FROM public.grid_owners d WHERE lower(btrim(d.ediel_id))=lower(btrim((p_owner).ediel_id))
    HAVING count(*)=(p_owner).duplicate_count AND count(*) FILTER(WHERE d.company_id IS NULL)=1
     AND count(DISTINCT d.company_id)=count(*)-1
   )))
  ),false)
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.verified_grid_owner_group_v1(public.grid_owners) FROM PUBLIC,anon,authenticated,service_role;

-- Gemensamt organisationsnummer kan avse olika nät. Skilj dem bara
-- när båda identiteterna och deras skilda namn kan beläggas i samma
-- aktuella elregister. Ett annat id på en bolagsrad räcker aldrig.
CREATE FUNCTION gridex_registry_import.distinct_grid_owner_identities_v1(
 p_actor uuid,p_ediel text,p_org text,p_other public.grid_owners
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN (
   (p_other).platform_market_actor_id<>p_actor AND (p_other).ediel_id<>p_ediel AND p_org ~ '^[0-9]{10}$'
   AND (p_other).country='SE' AND (p_other).actor_registry_status='verified'
   AND NOT (p_other).manual_review_required AND (p_other).manual_review_reason IS NULL
   AND NOT EXISTS(SELECT FROM unnest(ARRAY[(p_other).org_number,(p_other).organization_number]) n
     WHERE nullif(btrim(n),'') IS NOT NULL AND translate(n,' -','')<>p_org)
 ) IS TRUE THEN (
   SELECT count(*)=2 AND count(DISTINCT m.source_sha256)=1 AND count(DISTINCT public.gridex_grid_owner_name_key(a.name))=2
   FROM (VALUES(p_actor,p_ediel),((p_other).platform_market_actor_id,(p_other).ediel_id)) x(actor,legal)
   JOIN public.platform_market_actors a ON a.id=x.actor AND a.status='active' AND a.match_status='verified'
     AND a.country_code='SE' AND NOT a.not_seen_in_latest_import AND translate(a.org_number,' -','')=p_org
   JOIN public.platform_actor_identifiers i ON i.actor_id=a.id AND i.identifier_type='EdielId'
     AND i.identifier_value=x.legal AND i.is_verified AND x.legal ~ '^[0-9]{5}$'
     AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date)
   JOIN gridex_registry_import.market_current m ON m.actor_id=a.id AND m.market='EL'
   JOIN gridex_registry_import.market_records b ON b.actor_id=a.id AND b.market=m.market AND b.source_sha256=m.source_sha256
   JOIN gridex_registry_import.batches source ON source.source_sha256=m.source_sha256 AND source.source_kind='companies_xml'
   WHERE b.record->>'countryCode'=a.country_code AND b.record->>'edielId'=x.legal AND b.record->'roles' ? 'grid_owner'
     AND translate(b.record->>'orgNumber',' -','')=p_org
     AND nullif(public.gridex_grid_owner_name_key(a.name),'')=public.gridex_grid_owner_name_key(b.record->>'name')
     AND (a.id=p_actor OR public.gridex_grid_owner_name_key(a.name)=public.gridex_grid_owner_name_key((p_other).name))
     AND NOT EXISTS(SELECT FROM public.platform_actor_identifiers k WHERE k.actor_id=a.id
       AND lower(k.identifier_type) IN ('edielid','ediel_id') AND k.id<>i.id)
     AND EXISTS(SELECT FROM public.platform_actor_routes r
       JOIN gridex_registry_import.route_market_current c ON c.route_id=r.id AND c.source_sha256=m.source_sha256
       JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
       WHERE r.actor_id=a.id AND r.environment='production' AND r.registry_market='EL' AND r.is_verified AND r.status='active'
         AND r.party_id=x.legal AND r.message_family IN ('PRODAT','UTILTS')
         AND z.actor_id=a.id AND z.market='EL' AND z.record_sha256=b.record_sha256
         AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r))
 ) ELSE false END
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.distinct_grid_owner_identities_v1(uuid,text,text,public.grid_owners) FROM PUBLIC,anon,authenticated,service_role;

-- Använd det aktuella beslutet för just familjen. Den globala raden ger
-- behörigheten. En lokal rad får begränsa vägen även efter en omräkning.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_binding_v1(
 p_company_id uuid,p_route_id uuid,p_owner_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT count(*) FILTER(WHERE g.company_id IS NULL)=1 AND count(*) FILTER(WHERE g.company_id IS NOT NULL)<=1
  AND coalesce(bool_or(g.id=p_owner_id),false)
  AND bool_and(g.company_id IS NULL OR g.id=p_owner_id)
  AND bool_and((
    g.is_active AND g.lifecycle_status='active' AND g.actor_registry_status='verified' AND NOT g.not_seen_in_latest_import
    AND NOT g.manual_review_required AND g.manual_review_reason IS NULL AND NOT g.excluded_from_electricity_scope
    AND g.platform_market_actor_id=a.id AND g.ediel_id=r.party_id AND g.country=a.country_code
    AND gridex_registry_import.verified_grid_owner_group_v1(g)
    AND NOT EXISTS(SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) n
     WHERE nullif(btrim(n),'') IS NOT NULL AND translate(n,' -','') IS DISTINCT FROM translate(a.org_number,' -',''))
    AND NOT EXISTS(SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=a.id OR x.grid_owner_id=g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS(SELECT FROM public.actor_registry_conflicts x WHERE (x.actor_id=a.id OR x.grid_owner_id=g.id)
      AND (x.company_id IS NULL OR x.company_id=p_company_id) AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND (NOT g.verification_metadata ? 'verified_registry_routes' OR
      (jsonb_typeof(g.verification_metadata->'verified_registry_routes')='array' AND g.verification_metadata->'verified_registry_routes' ? r.id::text))
    AND CASE r.message_family
     WHEN 'PRODAT' THEN (g.company_id IS NOT NULL OR (g.verified_for_customer_flow AND g.supplier_switch_ready AND g.prodat_ready_for_customer_flow))
      AND (nullif(btrim(g.communication_email),'') IS NULL OR lower(g.communication_email)=lower(r.communication_address))
      AND (nullif(btrim(g.default_prodat_subaddress),'') IS NULL OR g.default_prodat_subaddress=r.subaddress)
     WHEN 'UTILTS' THEN (g.company_id IS NOT NULL OR g.utilts_ready_for_metering_flow)
      AND nullif(r.subaddress,'') IS NULL AND nullif(btrim(g.default_utilts_subaddress),'') IS NULL
     ELSE false END
   ) IS TRUE)
 FROM public.platform_actor_routes r
 JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.country_code='SE' AND NOT a.not_seen_in_latest_import
 JOIN gridex_registry_import.route_market_current c ON c.route_id=r.id
 JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
 JOIN gridex_registry_import.batches basis ON basis.source_sha256=c.source_sha256
 JOIN gridex_registry_import.market_current m ON m.actor_id=a.id AND m.market='EL' AND m.source_sha256=c.source_sha256
 JOIN gridex_registry_import.market_records b ON b.actor_id=m.actor_id AND b.market=m.market
   AND b.source_sha256=m.source_sha256 AND b.record_sha256=z.record_sha256
 JOIN public.grid_owners g ON g.environment='production' AND (g.company_id IS NULL OR g.company_id=p_company_id)
   -- Även en äldre rad utan aktörs-id kan innehålla en lokal spärr.
   -- Ta med oklara träffar i samma prövning, aldrig som en ny behörighet.
   AND (g.platform_market_actor_id=a.id OR btrim(g.ediel_id)=r.party_id
     OR public.gridex_grid_owner_name_key(g.name)=public.gridex_grid_owner_name_key(a.name)
     OR (translate(a.org_number,' -','') IN (translate(g.org_number,' -',''),translate(g.organization_number,' -',''))
       AND NOT gridex_registry_import.distinct_grid_owner_identities_v1(a.id,r.party_id,translate(a.org_number,' -',''),g)))
 WHERE r.id=p_route_id AND z.actor_id=a.id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r)
  AND b.record->>'countryCode'=a.country_code AND b.record->>'edielId'=r.party_id AND b.record->'roles' ? 'grid_owner'
  -- EL och GAS har separata aktuella rader. En senare deklaration för
  -- samma identitet kan därför finnas utan att den äldre EL-raden
  -- ändrats. Pröva bara faktiska deklarationer inom importens rollurval.
  -- Avgränsa filerna innan deras poster läses, normalt finns ingen nyare.
  AND NOT EXISTS(
    WITH newer AS MATERIALIZED (
      SELECT n.records,public.gridex_grid_owner_name_key(a.name) AS name_key
      FROM gridex_registry_import.batches d JOIN gridex_registry_import.normalized_batches n USING(source_sha256)
      WHERE d.source_kind='companies_xml' AND d.created_at>=basis.created_at AND d.source_sha256<>basis.source_sha256
    )
    SELECT FROM newer d CROSS JOIN LATERAL jsonb_array_elements(d.records) item
    WHERE item->>'edielId'=r.party_id OR translate(item->>'orgNumber',' -','')=translate(a.org_number,' -','')
       OR public.gridex_grid_owner_name_key(item->>'name')=d.name_key)
  AND translate(b.record->>'orgNumber',' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
  AND (a.org_number IS NULL OR translate(a.org_number,' -','') ~ '^[0-9]{10}$')
  AND (r.metadata->>'market' IS NULL OR r.metadata->>'market'='EL')
  AND coalesce(r.metadata->>'sourceTargetConflict','false')='false'
  AND coalesce(r.metadata->>'representation_requires_mandate','false')='false'
  AND coalesce(r.metadata->>'blank_subaddress_requires_review','false')='false'
  AND (nullif(r.subaddress,'') IS NOT NULL OR r.metadata->>'subaddress_status'='not_required_confirmed')
  AND (SELECT count(*) FROM public.platform_actor_identifiers k WHERE k.actor_id=a.id AND lower(k.identifier_type) IN ('edielid','ediel_id'))=1
  AND NOT EXISTS(SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=a.id AND x.severity='blocking'
   AND x.status IN ('open','acknowledged'))
  AND CASE WHEN r.message_family='UTILTS' THEN gridex_registry_import.grid_owner_utilts_tls_v1(r.metadata)
   ELSE EXISTS(SELECT FROM public.platform_actor_certificates x WHERE x.actor_id=a.id AND (x.ediel_id=r.party_id OR x.ediel_id IS NULL)
    AND x.environment='production' AND x.purpose='encryption' AND x.status IN ('valid','expires_soon')
    AND nullif(btrim(x.raw_certificate_pem),'') IS NOT NULL AND nullif(btrim(x.fingerprint_sha256),'') IS NOT NULL
    AND (x.valid_from IS NULL OR x.valid_from<=clock_timestamp()) AND x.valid_to>clock_timestamp()) END
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_binding_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Vyn sammanräknar öppna aktörskonflikter i samtliga bolag. Ett
-- undantag kräver att hela antalet förklaras av andra bolag. Övriga
-- villkor från actor_readiness_status gäller fortfarande. För PRODAT
-- måste det vara det enda hindret, för UTILTS krävs ingen PRODAT-väg.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_family_v1(
 v public.actor_readiness_status,p_company_id uuid,p_family text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT (v.is_electricity_grid_owner_scope AND v.ediel_id IS NOT NULL AND CASE
   WHEN v.open_blocking_conflicts=0 THEN CASE p_family
    WHEN 'PRODAT' THEN v.can_start_supplier_switch
    WHEN 'UTILTS' THEN v.can_use_for_utilts END
   WHEN v.open_blocking_conflicts>0 AND v.open_blocking_conflicts=(
     SELECT count(*) FROM public.actor_registry_conflicts x WHERE x.actor_id=v.platform_market_actor_id
      AND x.status='open' AND x.severity='blocking' AND x.company_id IS NOT NULL AND x.company_id IS DISTINCT FROM p_company_id)
   THEN CASE p_family
    WHEN 'PRODAT' THEN v.blocking_reasons=ARRAY['open_blocking_conflicts']::text[] AND v.has_prodat_route AND v.has_valid_prodat_certificate
    WHEN 'UTILTS' THEN v.has_utilts_route AND v.has_safe_subaddress AND v.has_contact_path END
 END) IS TRUE
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_family_v1(public.actor_readiness_status,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Samma utgående katalog och roller som aktiveringen. För UTILTS
-- har flera avsändarroller gemensam kodlista. Jämför marknad och
-- processroll mot katalogens rollbundna PRODAT-referenser, samtidigt
-- som hela referensen måste vara tillåten för just meddelandekoden.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_applications_v1(p_role text,p_family text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH permitted AS (
  SELECT p->>'family' AS family,p->>'code' AS code,ref
  FROM (SELECT e.catalog FROM gridex_ediel_readiness.source_editions e ORDER BY e.recorded_at DESC,e.source_version LIMIT 1) edition
  CROSS JOIN LATERAL jsonb_array_elements(edition.catalog) p
  CROSS JOIN LATERAL jsonb_array_elements_text(p->'applicationReferences') x(ref)
  WHERE p->>'direction' IN ('outbound','both') AND p->'receiverRoles' ? 'grid_owner'
   AND p->'senderRoles' ?| CASE p_role WHEN 'supplier' THEN ARRAY['supplier'] WHEN 'esco' THEN ARRAY['esco','energy_service_company'] END
 ), by_code AS (
  SELECT a.code,jsonb_agg(DISTINCT a.ref) AS refs FROM permitted a WHERE a.family=p_family
   AND (a.family='PRODAT' OR (a.family='UTILTS' AND gridex_registry_import.utilts_request_application_v1(a.ref)
    AND EXISTS(SELECT FROM permitted b WHERE b.family='PRODAT'
      AND split_part(b.ref,'-',1)=split_part(a.ref,'-',1) AND split_part(b.ref,'-',2)=split_part(a.ref,'-',2))))
  GROUP BY a.code
 )
 SELECT coalesce(jsonb_object_agg(code,refs),'{}'::jsonb) FROM by_code
$$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_applications_v1(text,text) FROM PUBLIC,anon,authenticated,service_role;

-- Före drift får bara ett nytt, uttryckligt intyg förbereda en saknad väg.
-- Efter drift används bolagets eget godkännande. Roller, brevlåda, ombud och
-- koder kontrolleras på nytt vid skrivningen, även när två bolag har samma ombud.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_targets_v1(
 p_company_id uuid, p_actor_user_id uuid, p_capability_fingerprint text, p_route_id uuid, p_check_profile uuid DEFAULT NULL
) RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 company record; cap jsonb; options jsonb; identity_now jsonb; setting public.ediel_actor_settings%rowtype;
 responsible uuid; family text; role_key text; sender_sub text; v_mailbox text; identity_unb text; sender_proof jsonb; applications jsonb;
 live boolean:=p_actor_user_id IS NULL;
BEGIN
 IF NOT live AND (p_company_id IS NULL OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE)
 THEN RAISE EXCEPTION 'verified_route_approval_forbidden' USING ERRCODE='42501'; END IF;
 FOR company IN
  SELECT c.id,c.production_ediel_id,c.production_mailbox,c.ediel_shared_transport_mode,s.first_live_send_approved_by,s.approved_by,s.state_version
  FROM public.companies c LEFT JOIN public.ediel_production_state s ON s.company_id=c.id
  WHERE (p_company_id IS NULL OR c.id=p_company_id)
   AND c.status='active' AND c.is_active AND NOT c.is_paused AND c.lifecycle_status NOT IN ('suspended','closing','closed')
   AND c.suspended_at IS NULL AND c.archived_at IS NULL AND c.closed_at IS NULL
   AND CASE WHEN live THEN s.state='live' AND s.first_live_send_approved_at IS NOT NULL
     AND NOT EXISTS(SELECT FROM public.ediel_send_locks l WHERE l.company_id=c.id AND l.environment='production' AND l.locked)
    ELSE coalesce(s.state,'disabled') IN ('disabled','blocked','configuring','prepared')
     AND EXISTS(SELECT FROM gridex_ediel_readiness.production_attestations a
       WHERE a.company_id=c.id AND a.attested_by=p_actor_user_id AND a.ended_at IS NULL AND a.settled_at IS NULL
        AND a.identity @> '{"approvalFormVersion":2}') END
 LOOP
  responsible:=coalesce(p_actor_user_id,company.first_live_send_approved_by,company.approved_by);
  IF public.canonical_actor_is_platform_admin(responsible) IS NOT TRUE THEN CONTINUE; END IF;
  IF live AND NOT EXISTS(SELECT FROM public.canonical_tenant_operation_decision(company.id,'ediel.production.send') d WHERE d.allowed) THEN CONTINUE; END IF;
  options:=public.ediel_production_activation_options_v1(responsible,company.id,p_capability_fingerprint);
  IF live AND options->'ownChanges' IS DISTINCT FROM '[]'::jsonb THEN CONTINUE; END IF;
  FOR cap IN SELECT value FROM jsonb_array_elements(options->'capabilities') LOOP
   family:=cap->>'messageFamily'; role_key:=cap->>'actorRole';
   IF cap->'actorTestApproved' IS DISTINCT FROM 'true'::jsonb OR family NOT IN ('PRODAT','UTILTS') THEN CONTINUE; END IF;
   -- En redan godkänd avsändare kan få sin första väg för en ny familj.
   -- Ett nytt giltigt intyg för just familjen är då enda grunden. I ett
   -- bolag i drift kan intyget redan vara markerat som behandlat.
   IF NOT live OR cap->'ready' IS DISTINCT FROM 'true'::jsonb THEN
    IF (CASE WHEN p_check_profile IS NULL THEN cap->'missing' IS DISTINCT FROM '["production_route_missing"]'::jsonb
      ELSE cap->'ready' IS DISTINCT FROM 'true'::jsonb OR NOT cap->'routes' @> jsonb_build_array(jsonb_build_object('id',p_check_profile)) END)
     OR NOT EXISTS(
     SELECT FROM gridex_ediel_readiness.production_attestations a WHERE a.company_id=company.id
      AND a.actor_role=role_key AND a.message_family=family AND a.ended_at IS NULL
      AND cap->>'evidenceReference'='intyg:'||a.id::text AND gridex_ediel_readiness.actor_is_super_admin_v1(a.attested_by)
      AND (live OR (a.attested_by=p_actor_user_id AND a.settled_at IS NULL))
      AND a.identity @> '{"approvalFormVersion":2}' AND a.identity->>'legalEdielId'=company.production_ediel_id
      AND a.held_digest IS NOT DISTINCT FROM options->>'heldDigest') THEN CONTINUE;
    END IF;
   END IF;
   identity_now:=gridex_ediel_readiness.current_portal_identity_v1(company.id,role_key,family);
   IF identity_now->>'legalEdielId' IS DISTINCT FROM company.production_ediel_id
    OR jsonb_array_length(identity_now->'unbEdielIds') IS DISTINCT FROM 1
    OR jsonb_array_length(identity_now->'edielAddresses') IS DISTINCT FROM 1 THEN CONTINUE; END IF;
   identity_unb:=identity_now#>>'{unbEdielIds,0}';
   sender_proof:=gridex_ediel_readiness.verified_grid_owner_sender_v1(company.id,role_key,company.production_ediel_id,split_part(identity_unb,':',1));
   IF sender_proof IS NULL THEN CONTINUE; END IF;
   v_mailbox:=identity_now#>>'{edielAddresses,0}';
   IF (v_mailbox ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$') IS NOT TRUE
    OR (family='UTILTS' AND (company.ediel_shared_transport_mode IS NULL OR company.ediel_shared_transport_mode NOT IN ('shared_platform_mailbox','company_specific_mailbox')
       OR (company.ediel_shared_transport_mode='company_specific_mailbox' AND NOT EXISTS(
         SELECT FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
           AND m.company_id=company.id AND lower(btrim(m.email_address))=v_mailbox))))
    OR (SELECT count(*) FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
      AND lower(btrim(m.email_address))=v_mailbox AND (m.company_id=company.id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox)))<>1
   THEN CONTINUE; END IF;
   BEGIN
    SELECT a.* INTO STRICT setting FROM public.ediel_actor_settings a WHERE a.company_id=company.id AND a.environment='production'
     AND a.is_active AND (a.valid_from IS NULL OR a.valid_from<=current_date) AND (a.valid_to IS NULL OR a.valid_to>=current_date)
     AND gridex_ediel_readiness.new_business_role_v1(a.actor_role)=role_key;
   EXCEPTION WHEN no_data_found OR too_many_rows THEN CONTINUE;
   END;
   IF NOT EXISTS(SELECT FROM public.canonical_ediel_profile_identities i WHERE i.company_id=company.id
     AND i.environment='production' AND i.profile_id=setting.id AND gridex_ediel_readiness.new_business_role_v1(i.actor_role)=role_key)
    OR gridex_ediel_readiness.new_business_role_v1(coalesce(setting.role,setting.actor_role)) IS DISTINCT FROM role_key
    OR setting.actor_ediel_id IS DISTINCT FROM company.production_ediel_id OR coalesce(setting.ediel_id,setting.actor_ediel_id) IS DISTINCT FROM company.production_ediel_id
    OR (live AND setting.production_send_lock_enabled AND setting.first_production_send_approved IS NOT TRUE)
    OR coalesce(lower(nullif(btrim(setting.mailbox),'')),v_mailbox)<>v_mailbox
    OR (role_key='supplier' AND coalesce(lower(nullif(btrim(company.production_mailbox),'')),v_mailbox)<>v_mailbox)
   THEN CONTINUE; END IF;
   sender_sub:=CASE WHEN family='PRODAT' THEN nullif(split_part(identity_unb,':',2),'') END;

   applications:=gridex_ediel_readiness.verified_grid_owner_applications_v1(role_key,family);
   RETURN QUERY
   WITH eligible AS (
    SELECT r.*,gridex_registry_import.route_tuple_v1(r) AS wire,count(*) OVER (PARTITION BY r.actor_id,r.message_family) AS matches
    FROM public.platform_actor_routes r
    WHERE r.environment='production' AND r.message_family=family AND r.registry_market='EL' AND r.is_verified AND r.status='active'
     AND (r.valid_from IS NULL OR r.valid_from<=current_date) AND (r.valid_to IS NULL OR r.valid_to>=current_date)
     AND (r.application_reference IS NULL OR EXISTS(
      SELECT FROM jsonb_array_elements_text(cap->'codes') z(code) WHERE applications->z.code ? r.application_reference))
   )
   SELECT jsonb_build_object('company',company.id,'owner',g.id,'registry',r.id,'actor',r.actor_id,'sender',company.production_ediel_id,
     'senderProof',sender_proof,'attestation',CASE WHEN cap->>'basis'='attested' THEN cap->>'evidenceReference' END,
     'approver',responsible,'live',live,'stateVersion',company.state_version,'mailbox',v_mailbox,'setting',setting.id,'role',role_key,'family',family,
     'unb',identity_unb,'senderSubaddress',sender_sub,'receiver',r.interchange_party_id,'address',r.communication_address,'subaddress',nullif(r.subaddress,''),
     'application',r.application_reference,'code',coalesce(nullif(r.metadata->>'message_code',''),own.message_code),'codes',cap->'codes',
     -- Kontrollera att villkoren på just det mottagarcertifikat som valdes
     -- är oförändrade efter applikationens certifikatkontroll. Flera samtidiga
     -- certifikat är tillåtna. Inget certifikatmaterial lämnar databasen här.
     'receiverScopes',CASE WHEN family='UTILTS' THEN '{}'::jsonb ELSE (SELECT jsonb_object_agg(c.id::text,encode(sha256(convert_to(jsonb_build_array(
       c.owner_subaddress,c.message_type,c.message_family,c.encryption_status,c.metadata->'owner_subaddress',c.metadata->'ownerSubaddress',
       c.metadata->'messageType',c.metadata->'messageFamily',c.metadata->'businessCode',
       c.metadata->'message_type',c.metadata->'message_family',c.metadata->'business_code')::text,'UTF8')),'hex'))
       FROM public.ediel_certificates c WHERE c.environment='production' AND c.owner_ediel_id=r.party_id
        AND (c.company_id=company.id OR (c.company_id IS NULL AND c.scope='platform_shared'))
        AND c.usage='outbound_recipient' AND gridex_ediel_readiness.certificate_is_fetched_v1(c)) END,
     'materialized',own.id IS NOT NULL AND own.production_mode='disabled',
     'source',src.source_sha256,'prepared',own.id,'version',own.route_version)
    FROM eligible r
    JOIN public.platform_market_actors a ON a.id=r.actor_id AND a.status='active' AND a.match_status='verified'
    JOIN public.actor_readiness_status v ON v.platform_market_actor_id=r.actor_id AND v.ediel_id=r.party_id
      AND translate(v.org_number,' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
      AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,company.id,family)
    JOIN gridex_registry_import.route_market_current src ON src.route_id=r.id
    JOIN gridex_registry_import.route_market_sources evidence ON evidence.route_id=r.id AND evidence.source_sha256=src.source_sha256
      AND evidence.actor_id=r.actor_id AND evidence.market='EL' AND evidence.wire_tuple=r.wire
    -- En egen rad går före en plattformsrad. En avstängd egen rad är aldrig
    -- anledning att falla tillbaka på en annan. Andras egna rader syns inte.
    CROSS JOIN LATERAL (
     SELECT x.*,count(*) OVER (PARTITION BY x.company_id) AS n FROM public.grid_owners x
      WHERE x.environment='production' AND (x.company_id=company.id OR x.company_id IS NULL)
        AND (x.platform_market_actor_id=r.actor_id OR x.ediel_id=r.party_id)
      ORDER BY x.company_id NULLS LAST,x.id LIMIT 1
    ) g
    LEFT JOIN public.ediel_route_profiles own ON own.company_id=company.id AND own.environment='production'
     AND own.message_family=family AND own.metadata->>'platform_actor_route_id'=r.id::text
    WHERE (p_route_id IS NULL OR r.id=p_route_id) AND r.matches=1 AND r.auto_send_allowed
     AND g.n=1 AND gridex_ediel_readiness.verified_grid_owner_binding_v1(company.id,r.id,g.id)
     AND r.interchange_party_id=r.party_id AND r.party_id ~ '^[0-9]{5}$' AND r.party_id NOT IN ('91100','91109',company.production_ediel_id,split_part(identity_unb,':',1))
     AND lower(r.communication_type)='smtp' AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
     AND lower(r.communication_address)<>v_mailbox
     AND CASE WHEN family='UTILTS' THEN nullif(r.subaddress,'') IS NULL
       AND applications ? 'E73' AND cap->'codes' ? 'E73'
       AND coalesce(nullif(r.metadata->>'message_code',''),'E73')='E73'
       AND (own.id IS NULL OR own.message_code IS NOT DISTINCT FROM nullif(r.metadata->>'message_code',''))
       AND coalesce(r.metadata->>'blank_subaddress_requires_review','false')='false'
       AND setting.actor_role IN ('supplier','electricity_supplier','energy_service_company')
       AND coalesce(setting.role,setting.actor_role) IN ('supplier','electricity_supplier','energy_service_company')
       AND (r.application_reference IS NOT NULL OR NOT EXISTS(
        SELECT FROM public.ediel_actor_settings other WHERE other.company_id=company.id
         AND other.environment='production' AND other.is_active AND other.id<>setting.id
         AND (other.valid_from IS NULL OR other.valid_from<=current_date) AND (other.valid_to IS NULL OR other.valid_to>=current_date)
         AND other.actor_role IN ('supplier','electricity_supplier','energy_service_company')))
       AND (r.application_reference IS NULL OR (gridex_registry_import.utilts_request_application_v1(r.application_reference)
        AND (split_part(r.application_reference,'-',2)='DDQ' OR r.application_reference='23-DGI-E66-T')))
      ELSE nullif(r.subaddress,'') IS NULL OR (r.subaddress=btrim(r.subaddress) AND nullif(btrim(r.subaddress),'') IS NOT NULL) END
     AND cap->'codes' ? coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}')
     AND applications ? coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}')
     AND (r.application_reference IS NULL OR
       applications->coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}') ? r.application_reference)
     AND (p_check_profile IS NULL OR (family='UTILTS' AND own.application_reference IS NULL) OR
       applications->coalesce(nullif(r.metadata->>'message_code',''),own.message_code,cap#>>'{codes,0}') ? own.application_reference)
     AND EXISTS(SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id=r.actor_id AND i.identifier_type='EdielId'
       AND i.identifier_value=r.party_id AND i.is_verified AND (i.valid_from IS NULL OR i.valid_from<=current_date) AND (i.valid_to IS NULL OR i.valid_to>=current_date))
     AND ((own.id IS NULL AND p_check_profile IS NULL) OR ((live OR own.id=p_check_profile OR own.production_mode='disabled'
      -- Ett nytt intyg kan pröva samma väg igen. Kräv föregående kvitto på
      -- exakt den versionen och ett avslutat intyg för samma bolag och roll.
      OR (p_check_profile IS NULL AND EXISTS(
       SELECT FROM public.audit_logs al JOIN gridex_ediel_readiness.production_attestations prev
        ON prev.company_id=al.company_id AND 'intyg:'||prev.id::text=al.metadata#>>'{preparation,attestation}'
         AND prev.attested_by=al.actor_user_id AND prev.ended_at IS NOT NULL AND prev.settled_at IS NULL
         AND prev.actor_role=role_key AND prev.message_family=family AND prev.identity @> '{"approvalFormVersion":2}'
         AND prev.identity->>'legalEdielId'=company.production_ediel_id
       WHERE al.company_id=company.id AND al.entity_type='ediel_route_profile' AND al.entity_id=own.id::text
        AND al.action='verified_grid_owner_route_prepared' AND al.metadata->>'preparedVersion'=own.route_version::text
        AND al.metadata->'preparation'=coalesce(own.metadata->'verifiedGridOwnerProof',own.metadata-'preparedForApproval'))))
      AND own.is_enabled AND own.is_active AND NOT own.is_production_ready AND
      ((own.metadata->'preparedForApproval'='true' AND own.production_mode='shadow' AND own.actor_setting_id=setting.id)
      OR (own.production_mode='disabled' AND NOT own.metadata ? 'preparedForApproval' AND NOT own.metadata ? 'quarantineReason'
        AND own.metadata->>'sender_settings_id'=setting.id::text AND (own.actor_setting_id IS NULL OR own.actor_setting_id=setting.id)
        AND own.metadata->>'platform_market_actor_id'=r.actor_id::text AND own.receiver_ediel_id=r.interchange_party_id
        AND own.sender_ediel_id=company.production_ediel_id AND NOT own.allow_unencrypted_production
        AND CASE WHEN family='PRODAT' THEN own.encryption_mode='smime'
         ELSE own.encryption_mode='none' AND own.tls_required AND coalesce(own.signing_mode,'none')='none'
          AND own.transport_security_mode='unencrypted' AND own.certificate_required IS FALSE
          AND own.certificate_id IS NULL AND own.receiver_certificate_id IS NULL
          AND own.security_policy_status IN ('not_checked','approved')
          AND coalesce(own.metadata->>'actor_setting_id',setting.id::text)=setting.id::text
          AND gridex_registry_import.grid_owner_utilts_tls_v1(own.metadata) END
        AND (own.message_code IS NULL OR cap->'codes' ? own.message_code)
        AND EXISTS(SELECT FROM public.communication_routes cr JOIN public.company_market_party_routes mr
           ON mr.company_id=cr.company_id AND mr.communication_route_id=cr.id AND mr.active AND mr.route_profile_id=own.id
          WHERE cr.company_id=company.id AND cr.id=own.communication_route_id AND cr.is_active AND cr.target_email=r.communication_address
           AND cr.grid_owner_id=g.id AND cr.auth_config->>'platform_actor_route_id'=r.id::text
           AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
           AND mr.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
           AND mr.platform_actor_route_id=r.id AND mr.market_party_id=r.actor_id)))))
     AND NOT EXISTS(SELECT FROM public.ediel_route_profiles x WHERE x.company_id=company.id AND x.environment='production' AND x.message_family=family
       AND x.receiver_ediel_id=r.interchange_party_id AND x.id IS DISTINCT FROM own.id)
     AND NOT EXISTS(SELECT FROM public.communication_routes x WHERE x.company_id=company.id AND x.environment_type='production' AND x.route_scope<>'ediel_ack'
       AND x.id IS DISTINCT FROM own.communication_route_id AND (x.auth_config->>'platform_actor_route_id'=r.id::text
       OR (x.grid_owner_id=g.id AND (x.supported_payload_version=family OR x.supported_message_families ? family))))
     AND NOT EXISTS(SELECT FROM public.company_market_party_routes x WHERE x.company_id=company.id AND x.environment='production' AND x.message_family=family
       AND x.market_party_id=r.actor_id AND (x.route_profile_id IS DISTINCT FROM own.id OR NOT x.active));
  END LOOP;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Rotera även när ett certifikat saknas. Ett hinder i en väg får inte ta
-- hela nästa omgång eller hålla tillbaka ett annat bolag.
CREATE FUNCTION public.ediel_verified_grid_owner_routes_v1(
 p_company_id uuid,p_actor_user_id uuid,p_capability_fingerprint text,p_limit integer
) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH groups AS (
  SELECT x AS item, floor(extract(epoch FROM statement_timestamp())/600)::bigint slot,
    CASE WHEN x->'materialized'='true' THEN 2 WHEN x->>'prepared' IS NULL THEN 1 ELSE 0 END kind
  FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id,p_actor_user_id,p_capability_fingerprint,NULL) x
 ), ranked AS (
  -- Växla mellan nya, förberedda och tidigare skapade vägar. Även med
  -- gränsen ett turas grupperna om. Inom varje grupp flyttas början.
  SELECT item,kind,slot,mod(row_number() OVER (g ORDER BY item->>'registry')-1+slot/3,count(*) OVER g) AS place
   FROM groups WINDOW g AS (PARTITION BY item->>'company',kind)
 ), targets AS (
  SELECT item,row_number() OVER (PARTITION BY item->>'company' ORDER BY place,
   CASE WHEN p_actor_user_id IS NOT NULL AND kind=0 THEN -1 ELSE mod(kind+slot,3) END) turn FROM ranked
 ), ordered AS (SELECT item,count(*) OVER () AS total FROM targets
  ORDER BY turn,hashtextextended(item->>'company',floor(extract(epoch FROM statement_timestamp())/600)::bigint)
  LIMIT greatest(1,least(p_limit,100)))
 SELECT jsonb_build_object('targets',coalesce(jsonb_agg(item),'[]'::jsonb),'total',coalesce(max(total),0)) FROM ordered
$$;
REVOKE ALL ON FUNCTION public.ediel_verified_grid_owner_routes_v1(uuid,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_verified_grid_owner_routes_v1(uuid,uuid,text,integer) TO service_role;


-- Den ordinarie knappen för kvittenser prövar ett helt bolag. Här får endast en
-- saknad väg för just det nya paret skapas. En redan stängd väg förblir stängd.
-- Själva öppnandet prövas alltid av den vanliga kvittensfunktionen.
CREATE FUNCTION gridex_ediel_readiness.open_verified_grid_owner_reply_v1(
 p_company_id uuid, p_approver uuid, p_registry uuid, p_family text, p_smtp jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 t record; sender jsonb; channel_id uuid; profile_id uuid; version integer; v_route_name text;
 v_smtp_from text:=p_smtp->>'from'; smtp_host text:=p_smtp->>'host'; smtp_port integer:=(p_smtp->>'port')::integer;
BEGIN
 IF NOT pg_try_advisory_xact_lock(hashtextextended('ediel_reply_routes:'||p_company_id::text,0)) THEN RETURN false; END IF;
 SELECT * INTO t FROM gridex_ediel_technical_ack.reply_route_targets_v1(p_company_id) x
  WHERE x.reply_family=p_family AND x.registry_route_id=p_registry;
 IF NOT FOUND THEN RETURN false; END IF;
 IF t.state='open' THEN RETURN true; END IF;
 IF t.state<>'missing' OR EXISTS(SELECT FROM public.ediel_route_profiles x
  WHERE x.company_id=p_company_id AND x.environment='production' AND x.message_family='EDIEL_ACK'
   AND x.metadata->>'replyFamily'=p_family AND x.receiver_ediel_id=t.receiver
   AND nullif(coalesce(x.receiver_subaddress,x.receiver_sub_address),'') IS NOT DISTINCT FROM t.subaddress) THEN RETURN false; END IF;
 sender:=gridex_ediel_technical_ack.reply_sender_v1(p_company_id,p_family);
 IF sender ? 'problem' OR nullif(btrim(smtp_host),'') IS NULL OR (smtp_port BETWEEN 1 AND 65535) IS NOT TRUE
  OR NOT EXISTS(SELECT FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active AND lower(btrim(m.email_address))=lower(v_smtp_from)
   AND (m.company_id=p_company_id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))) THEN RETURN false; END IF;

 v_route_name:=concat_ws(' ','Kvittens',p_family,t.receiver,t.subaddress);
 INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,target_system,target_email,environment_type,
  counterparty_ediel_id,auth_config)
 VALUES(p_company_id,v_route_name,false,'ediel_ack','ediel_partner','production_ediel',t.address,'production',t.receiver,
  jsonb_build_object('platform_actor_route_id',p_registry,'replyFamily',p_family)) RETURNING id INTO channel_id;
 INSERT INTO public.ediel_route_profiles(company_id,communication_route_id,route_name,environment,environment_type,is_production_route,is_test_route,
  is_active,is_enabled,is_production_ready,production_mode,direction,message_standard,payload_format,message_family,application_reference,
  sender_ediel_id,sender_subaddress,sender_sub_address,receiver_ediel_id,receiver_subaddress,receiver_sub_address,receiver_name,receiver_email,
  mailbox,smtp_host,smtp_port,transport_type,encryption_mode,transport_security_mode,tls_required,default_test_flag,ack_mode,metadata)
 VALUES(p_company_id,channel_id,v_route_name,'production','production',true,false,true,false,false,'disabled','outbound','edifact','edifact','EDIEL_ACK',
  NULL,sender->>'sender',sender->>'subaddress',sender->>'subaddress',t.receiver,t.subaddress,t.subaddress,t.receiver_name,t.address,v_smtp_from,smtp_host,smtp_port,
  'smtp','none','unencrypted',true,0,'none',jsonb_build_object('platform_actor_route_id',p_registry,'replyFamily',p_family,'materialized_from','ediel_reply_routes'))
 RETURNING id,route_version INTO profile_id,version;
 RETURN public.ediel_release_reply_route_v1(p_approver,p_company_id,profile_id,version,v_smtp_from,smtp_host,smtp_port)->>'status'='opened';
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.open_verified_grid_owner_reply_v1(uuid,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Before opening a new, older or prepared UTILTS route, verify the saved
-- pair and actual sender using the same predicates as SMTP. During a
-- partial installation no UTILTS route can open without 79094–79097.
CREATE FUNCTION gridex_ediel_readiness.verified_grid_owner_meter_v1(
 p_company uuid,p_profile uuid,p_registry uuid,p_target jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF to_regprocedure('gridex_ediel_readiness.grid_owner_e73_sender_v1(uuid,text,text,text)') IS NULL
 THEN RETURN false; END IF;
 RETURN EXISTS(
  SELECT FROM public.ediel_route_profiles p JOIN public.communication_routes cr
   ON cr.company_id=p.company_id AND cr.id=p.communication_route_id
  WHERE p.id=p_profile AND p.company_id=p_company AND cr.route_group='grid_owner' AND cr.target_email=cr.endpoint
   AND cr.grid_owner_id::text=p_target->>'owner' AND p_target->>'family'='UTILTS'
   AND p.actor_setting_id::text=p_target->>'setting' AND p.application_reference IS NOT DISTINCT FROM p_target->>'application'
   AND p.actor_setting_id=gridex_ediel_readiness.legacy_utilts_setting_v1(p_company,p.application_reference)
   AND p.is_production_route IS NOT FALSE AND gridex_ediel_readiness.grid_owner_utilts_tls_v1(p,cr)
   AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
   AND gridex_ediel_readiness.legacy_utilts_pair_v1(p_company,cr.grid_owner_id,p_registry,(p_target->>'actor')::uuid,
     p.receiver_ediel_id,cr.id,p.id,true)
   AND EXISTS(SELECT FROM gridex_ediel_readiness.grid_owner_utilts_mailbox_v1(p_company,p.actor_setting_id) box
     WHERE box.mailbox=p.mailbox AND box.mailbox<>lower(cr.target_email)
      AND (p.mailbox_id IS NULL OR p.mailbox_id=box.mailbox_id))
   AND EXISTS(SELECT FROM jsonb_array_elements_text(
     gridex_ediel_readiness.verified_grid_owner_applications_v1(p_target->>'role','UTILTS')->'E73') actual(ref)
    WHERE (p.application_reference IS NULL OR p.application_reference=actual.ref)
     AND (split_part(actual.ref,'-',2)='DDQ' OR actual.ref='23-DGI-E66-T')
     AND gridex_ediel_readiness.new_business_role_v1(split_part(actual.ref,'-',2))=p_target->>'role'
     AND gridex_ediel_readiness.grid_owner_e73_sender_v1(p_company,p.sender_ediel_id,split_part(p_target->>'unb',':',1),actual.ref))
  FOR SHARE OF p,cr);
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.verified_grid_owner_meter_v1(uuid,uuid,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Hela vägen läggs till i en transaktion. Läs om underlaget efter
-- certifikatkontrollen. Om uppgifterna ändrades får nästa körning pröva på nytt.
CREATE FUNCTION public.ediel_open_verified_grid_owner_route_v1(
 p_company_id uuid, p_actor_user_id uuid, p_capability_fingerprint text, p_candidate jsonb,
 p_certificate_id uuid, p_certificate_fingerprint text, p_projection jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_live boolean:=p_actor_user_id IS NULL;
 v_registry uuid; v_actor uuid; v_owner uuid; v_setting uuid; v_profile uuid; v_channel uuid; v_mailbox_id uuid;
 v_receiver text:=p_candidate->>'receiver'; v_address text:=p_candidate->>'address'; v_sub text:=p_candidate->>'subaddress';
 v_sender text:=p_candidate->>'sender'; v_sender_sub text:=p_candidate->>'senderSubaddress'; v_mailbox text:=p_candidate->>'mailbox';
 v_family text:=p_candidate->>'family'; v_code text:=p_candidate->>'code';
 v_meter boolean:=v_family='UTILTS';
 v_scope text:=p_projection->>'scope'; v_ack text:=p_projection->>'ack'; v_app text:=p_projection->>'application';
 v_meta jsonb; v_source jsonb; v_previous jsonb; v_mapping uuid; v_version integer; v_related text; v_name text; v_owner_name text;
 held constant jsonb:='{"status":"held"}';
BEGIN
 IF NOT v_live AND (p_company_id IS NULL OR gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id) IS NOT TRUE)
 THEN RAISE EXCEPTION 'verified_route_approval_forbidden' USING ERRCODE='42501'; END IF;
 v_registry:=(p_candidate->>'registry')::uuid; v_actor:=(p_candidate->>'actor')::uuid;
 v_owner:=(p_candidate->>'owner')::uuid; v_setting:=(p_candidate->>'setting')::uuid; v_profile:=(p_candidate->>'prepared')::uuid;
 IF p_company_id IS NULL OR p_company_id::text IS DISTINCT FROM p_candidate->>'company' OR v_registry IS NULL
  OR NOT pg_try_advisory_xact_lock(hashtextextended(p_company_id::text||':ediel.production.first_live_send.approve',0)) THEN RETURN held; END IF;
 -- En ny generisk PRODAT-väg får en uttrycklig Z03-profil först
 -- när just den koden ingår i leverantörens godkännande. Källans
 -- kod lämnas orörd. Z01 har en annan kvittens och får inte låna den.
 IF v_profile IS NULL AND v_family='PRODAT' AND p_candidate->>'role'='supplier'
  AND v_code IS NULL AND p_candidate->'codes' ? 'Z03' THEN v_code:='Z03'; END IF;
 IF v_family='PRODAT' AND v_code='Z03' AND (v_scope='supplier_switch' AND v_ack='contrl_and_aperak') IS NOT TRUE
 THEN RETURN held; END IF;
 v_source:=gridex_registry_import.route_source_v1(v_registry);
 -- Lås även möjligheten att lägga till en ny spärr eller lokal dubblett
 -- mellan sista kontrollen och skrivningen, i registerimportens låsordning.
 LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
  public.platform_actor_import_issues IN SHARE MODE;
 IF (v_source->>'status'='source_qualified' AND v_source->>'market'='EL' AND v_source->>'sourceSha256'=p_candidate->>'source'
   AND v_source->'roles' ? 'grid_owner' AND v_source->>'legalEdielId'=v_receiver AND v_source->>'actorId'=v_actor::text
   AND (p_candidate->>'application' IS NULL OR v_app=p_candidate->>'application')
   AND v_ack IN ('default','contrl_only','contrl_and_aperak','none') AND CASE v_family
    WHEN 'PRODAT' THEN v_scope IN ('supplier_switch','metering_access','customer_masterdata')
     AND gridex_ediel_readiness.verified_grid_owner_applications_v1(p_candidate->>'role',v_family)
        ->coalesce(v_code,p_candidate#>>'{codes,0}') ? v_app
    WHEN 'UTILTS' THEN v_scope='meter_values' AND v_app IS NOT DISTINCT FROM p_candidate->>'application'
     AND coalesce(v_code,'E73')='E73' AND p_candidate->'codes' ? 'E73' END)
   IS NOT TRUE THEN RETURN held; END IF;

 PERFORM 1 FROM public.ediel_production_state WHERE company_id=p_company_id FOR UPDATE;
 PERFORM 1 FROM public.ediel_actor_settings WHERE company_id=p_company_id AND id=v_setting FOR SHARE;
 PERFORM 1 FROM gridex_ediel_readiness.production_attestations WHERE company_id=p_company_id AND ended_at IS NULL FOR SHARE;
 SELECT g.name INTO v_owner_name FROM public.grid_owners g WHERE g.id=v_owner AND (g.company_id=p_company_id OR g.company_id IS NULL) FOR SHARE;
 IF v_meter THEN
  -- A recipient certificate is a conflicting request for this family.
  IF lower(btrim(p_projection#>>'{smtp,from}')) IS DISTINCT FROM v_mailbox
    OR p_certificate_id IS NOT NULL OR p_certificate_fingerprint IS NOT NULL
    OR p_candidate->'receiverScopes' IS DISTINCT FROM '{}'::jsonb THEN RETURN held; END IF;
 ELSE
  PERFORM 1 FROM public.ediel_certificates c WHERE c.id=p_certificate_id
   AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',v_receiver))
   AND gridex_certificate_trust.certificate_fingerprint_v1(c)=lower(replace(p_certificate_fingerprint,':',''))
   AND gridex_ediel_readiness.certificate_is_fetched_v1(c)
   FOR SHARE;
  IF NOT FOUND THEN RETURN held; END IF;

  IF p_candidate->'receiverScopes'->>p_certificate_id::text IS NULL THEN RETURN held; END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(p_company_id,p_actor_user_id,p_capability_fingerprint,v_registry) x
   WHERE x=p_candidate) THEN RETURN held; END IF;

 SELECT m.id INTO STRICT v_mailbox_id FROM public.ediel_mailboxes m WHERE m.environment='production' AND m.is_active
   AND lower(btrim(m.email_address))=v_mailbox AND (m.company_id=p_company_id OR (m.company_id IS NULL AND m.is_shared_platform_mailbox))
   FOR SHARE;
 v_name:=coalesce(v_owner_name,v_receiver)||' '||v_family;
 v_meta:=jsonb_build_object('platform_actor_route_id',v_registry,'platform_market_actor_id',v_actor,'sender_settings_id',v_setting,
   'materialized_from','platform_actor_routes','environment','production','message_code',v_code,'sourceSha256',v_source->>'sourceSha256',
   'blank_subaddress_requires_review',false,'receiver_subaddress_status',CASE WHEN v_sub IS NULL THEN 'not_required_confirmed' ELSE 'known' END);
 IF NOT v_live OR p_candidate->>'prepared' IS NOT NULL THEN
  v_meta:=v_meta||jsonb_build_object('senderProof',p_candidate->'senderProof','attestation',p_candidate->'attestation',
    'receiverFingerprint',lower(replace(p_certificate_fingerprint,':','')),'owner',v_owner,'scope',v_scope,
    'receiverScope',p_candidate->'receiverScopes'->p_certificate_id::text);
 END IF;
 IF v_profile IS NULL THEN
  INSERT INTO public.communication_routes(company_id,route_name,is_active,route_scope,route_type,grid_owner_id,target_system,endpoint,
    target_email,auth_config,supported_payload_version,environment_type,market_party_role,counterparty_ediel_id,route_group,supported_message_families,supported_message_codes)
   VALUES(p_company_id,v_name,true,v_scope,'ediel_partner',v_owner,'production_ediel',v_address,v_address,v_meta,v_family,
    'production','grid_owner',v_receiver,'grid_owner',jsonb_build_array(v_family),CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_code) END)
   RETURNING id INTO v_channel;

  INSERT INTO public.ediel_route_profiles(company_id,actor_setting_id,communication_route_id,environment,environment_type,route_name,route_type,
   ack_mode,ack_policy,default_test_flag,sender_ediel_id,own_ediel_id,sender_sub_address,sender_subaddress,own_subaddress,receiver_ediel_id,counterparty_ediel_id,
   receiver_sub_address,receiver_subaddress,counterparty_subaddress,receiver_name,receiver_source,receiver_email,smtp_to,application_reference,message_family,message_code,
   mailbox_id,mailbox,encryption_mode,transport_type,transport_security_mode,tls_required,certificate_required,receiver_certificate_id,security_policy_status,is_active,is_enabled,
   is_test_route,is_production_route,production_mode,is_production_ready,metadata)
  VALUES(p_company_id,v_setting,v_channel,'production','production',v_name,'email',v_ack,v_ack,0,v_sender,v_sender,v_sender_sub,v_sender_sub,v_sender_sub,
   v_receiver,v_receiver,v_sub,v_sub,v_sub,v_owner_name,'fixed_counterparty',v_address,v_address,v_app,v_family,v_code,
   CASE WHEN NOT v_live THEN v_mailbox_id END,v_mailbox,CASE WHEN v_meter THEN 'none' ELSE 'smime' END,'smtp',
   CASE WHEN v_meter THEN 'unencrypted' ELSE 'required_encrypted' END,true,NOT v_meter,p_certificate_id,
   'approved',true,true,false,CASE WHEN NOT v_live THEN true END,
   CASE WHEN v_live THEN 'live' ELSE 'shadow' END,v_live,CASE WHEN v_live THEN v_meta ELSE v_meta||'{"preparedForApproval":true}' END)
  RETURNING id,route_version INTO v_profile,v_version;

  INSERT INTO public.company_market_party_routes(company_id,market_party_id,message_family,message_code,environment,platform_actor_route_id,
   communication_route_id,route_profile_id,active,metadata)
   VALUES(p_company_id,v_actor,v_family,v_code,'production',v_registry,v_channel,v_profile,true,v_meta) RETURNING id INTO v_mapping;
 ELSIF p_candidate->'materialized'='true' THEN
  -- Både TypeScript-koden och den äldre SQL-generatorn skapade aktiva
  -- profiler med production_mode='disabled'. Manuell avstängning använder
  -- is_enabled eller is_active. Bevara alla id:n och kundens egna uppgifter.
  SELECT r.id,m.id INTO v_channel,v_mapping FROM public.communication_routes r
   JOIN public.company_market_party_routes m ON m.communication_route_id=r.id AND m.company_id=r.company_id
   WHERE r.company_id=p_company_id AND r.is_active AND r.environment_type='production' AND r.grid_owner_id=v_owner
    AND r.route_type='ediel_partner' AND r.route_scope=v_scope AND r.target_system='production_ediel'
    AND r.target_email=v_address AND r.endpoint=v_address AND r.counterparty_ediel_id=v_receiver
    AND r.auth_config->>'platform_actor_route_id'=v_registry::text AND r.auth_config->>'platform_market_actor_id'=v_actor::text
    AND r.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
    AND m.route_profile_id=v_profile AND m.active AND m.market_party_id=v_actor AND m.platform_actor_route_id=v_registry
    AND m.message_family=v_family AND m.environment='production' AND m.message_code IS NOT DISTINCT FROM v_code
    AND m.metadata->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')
    AND m.metadata->>'sender_settings_id'=v_setting::text AND m.metadata->>'target_email'=v_address FOR SHARE;
  IF NOT FOUND THEN RETURN held; END IF;
  UPDATE public.ediel_route_profiles p SET production_mode=CASE WHEN v_live THEN 'live' ELSE 'shadow' END,is_production_ready=v_live,
    is_test_route=CASE WHEN v_live THEN p.is_test_route ELSE false END,is_production_route=CASE WHEN v_live THEN p.is_production_route ELSE true END,
    receiver_source=CASE WHEN v_live THEN p.receiver_source ELSE 'fixed_counterparty' END,
    mailbox_id=CASE WHEN v_live THEN p.mailbox_id ELSE v_mailbox_id END,
    mailbox=CASE WHEN v_live AND NOT v_meter THEN p.mailbox ELSE v_mailbox END,
    receiver_certificate_id=p_certificate_id,certificate_required=NOT v_meter,security_policy_status='approved',
    smtp_to=v_address,receiver_email=v_address,transport_security_mode=CASE WHEN v_meter THEN 'unencrypted' ELSE 'required_encrypted' END,
    actor_setting_id=v_setting,ack_mode=v_ack,ack_policy=v_ack,metadata=p.metadata||jsonb_build_object('sourceSha256',v_source->>'sourceSha256',
      'production_readiness_blockers','[]'::jsonb)
     ||CASE WHEN v_meter THEN '{}'::jsonb ELSE jsonb_build_object(
       'receiver_certificate_status','approved','receiver_certificate_problem',NULL,'receiver_certificate_id',p_certificate_id,
       'receiver_certificate_fingerprint',p_certificate_fingerprint) END
     ||CASE WHEN v_live THEN '{}'::jsonb ELSE jsonb_build_object('preparedForApproval',true,'verifiedGridOwnerProof',v_meta) END
   WHERE p.id=v_profile AND p.company_id=p_company_id AND p.communication_route_id=v_channel AND p.route_version::text=p_candidate->>'version'
    AND p.metadata->>'platform_actor_route_id'=v_registry::text AND p.metadata->>'platform_market_actor_id'=v_actor::text
    AND p.metadata->>'sender_settings_id'=v_setting::text AND (p.actor_setting_id IS NULL OR p.actor_setting_id=v_setting)
    AND p.environment='production' AND coalesce(p.environment_type::text,'production')='production' AND p.is_active AND p.is_enabled
    AND p.is_test_route IS NOT TRUE AND p.is_production_route IS NOT FALSE AND p.production_mode='disabled' AND NOT p.is_production_ready
    AND p.message_family=v_family AND p.message_code IS NOT DISTINCT FROM v_code AND p.application_reference IS NOT DISTINCT FROM v_app
    AND coalesce(p.business_code,v_code) IS NOT DISTINCT FROM v_code AND p.default_test_flag=0 AND p.message_standard='edifact'
    AND p.sender_ediel_id=v_sender AND p.own_ediel_id=v_sender AND p.sender_subaddress IS NOT DISTINCT FROM v_sender_sub
    AND p.sender_sub_address IS NOT DISTINCT FROM v_sender_sub AND (p.mailbox_id IS NULL OR p.mailbox_id=v_mailbox_id)
    AND coalesce(lower(btrim(p.mailbox)),v_mailbox)=v_mailbox AND p.transport_profile_id IS NULL AND p.certificate_id IS NULL
    AND p.receiver_ediel_id=v_receiver AND p.counterparty_ediel_id=v_receiver AND p.receiver_subaddress IS NOT DISTINCT FROM v_sub
    AND p.receiver_sub_address IS NOT DISTINCT FROM v_sub AND (p.receiver_certificate_id IS NULL OR p.receiver_certificate_id=p_certificate_id)
    AND coalesce(p.receiver_email,v_address)=v_address AND coalesce(p.smtp_to,v_address)=v_address
    AND p.ack_mode IN ('contrl_and_aperak',v_ack) AND p.tls_required AND p.transport_type='smtp'
    AND NOT p.allow_unencrypted_production AND coalesce(p.signing_mode,'none')='none'
    AND CASE WHEN v_meter THEN p.encryption_mode='none' AND p.transport_security_mode='unencrypted'
       AND p.certificate_required IS FALSE AND p.receiver_certificate_id IS NULL AND p.security_policy_status IN ('not_checked','approved')
       AND coalesce(p.metadata->>'actor_setting_id',v_setting::text)=v_setting::text
       AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
     ELSE p.encryption_mode='smime' AND coalesce(p.transport_security_mode,'required_encrypted') IN ('encrypted','required_encrypted') END
    AND (v_live OR p.receiver_source IS NULL OR p.receiver_source='fixed_counterparty')
    AND (p.valid_from IS NULL OR p.valid_from<=now()) AND (p.valid_to IS NULL OR p.valid_to>now())
   RETURNING route_version INTO v_version;
  IF NOT FOUND THEN RETURN held; END IF;
 ELSE
  -- Vår oförändrade förberedelse får öppnas först efter bolagets normala godkännande.
  -- En ny registerfil får förnya beviset om exakt samma väg fortfarande
  -- gäller. Bind den tidigare källan till samma aktör och hela överföringen.
  SELECT r.id,m.id,a.metadata->'preparation',(a.metadata->>'preparedVersion')::integer INTO v_channel,v_mapping,v_previous,v_version
   FROM public.communication_routes r
   JOIN public.company_market_party_routes m ON m.communication_route_id=r.id AND m.company_id=r.company_id
   JOIN public.audit_logs a ON a.company_id=p_company_id AND a.entity_type='ediel_route_profile'
    AND a.entity_id=v_profile::text AND a.action='verified_grid_owner_route_prepared'
    AND a.metadata->>'communicationRouteId'=r.id::text AND a.metadata->>'mappingId'=m.id::text
    AND a.metadata->>'preparedVersion'=p_candidate->>'version'
    AND a.metadata->>'relatedEvidence'=encode(sha256(convert_to(jsonb_build_array(r.auth_config,m.metadata)::text,'UTF8')),'hex')
   JOIN gridex_registry_import.route_market_sources prior ON prior.route_id=v_registry AND prior.actor_id=v_actor
    AND prior.market='EL' AND prior.source_sha256=a.metadata#>>'{preparation,sourceSha256}' AND prior.wire_tuple=v_source->'wire'
   WHERE r.company_id=p_company_id AND r.is_active AND r.environment_type='production' AND r.grid_owner_id=v_owner
    AND r.target_email=v_address AND r.endpoint=v_address AND r.route_scope=v_scope
    AND (a.metadata->'preparation')-ARRAY['sourceSha256','attestation']=v_meta-ARRAY['sourceSha256','attestation']
    AND ((v_live AND a.metadata#>>'{preparation,attestation}'=v_meta->>'attestation') OR EXISTS(
     SELECT FROM gridex_ediel_readiness.production_attestations prev
     JOIN gridex_ediel_readiness.production_attestations fresh ON fresh.company_id=prev.company_id
      AND fresh.message_family=prev.message_family AND fresh.actor_role=prev.actor_role AND fresh.ended_at IS NULL
      AND fresh.identity @> '{"approvalFormVersion":2}' AND fresh.identity->>'legalEdielId'=v_sender
      AND 'intyg:'||fresh.id::text=v_meta->>'attestation' AND gridex_ediel_readiness.actor_is_super_admin_v1(fresh.attested_by)
      AND (v_live OR (fresh.attested_by=p_actor_user_id AND fresh.settled_at IS NULL))
     WHERE prev.company_id=p_company_id AND 'intyg:'||prev.id::text=a.metadata#>>'{preparation,attestation}'
      AND prev.attested_by=a.actor_user_id AND prev.ended_at IS NOT NULL AND prev.settled_at IS NULL
      AND prev.actor_role=p_candidate->>'role' AND prev.message_family=v_family
      AND prev.identity @> '{"approvalFormVersion":2}' AND prev.identity->>'legalEdielId'=v_sender))

    AND m.route_profile_id=v_profile AND m.active AND m.market_party_id=v_actor AND m.platform_actor_route_id=v_registry
    AND r.route_type='ediel_partner' AND r.target_system='production_ediel' AND r.counterparty_ediel_id=v_receiver
    AND r.market_party_role='grid_owner' AND r.route_group='grid_owner' AND r.supported_payload_version=v_family
    AND r.supported_message_families=jsonb_build_array(v_family) AND r.supported_message_codes=CASE WHEN v_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(v_code) END
    AND m.message_family=v_family AND m.message_code IS NOT DISTINCT FROM v_code AND m.environment='production'
   FOR UPDATE OF r,m;
  IF NOT FOUND THEN RETURN held; END IF;
  UPDATE public.ediel_route_profiles p SET production_mode=CASE WHEN v_live THEN 'live' ELSE 'shadow' END,is_production_ready=v_live,
    metadata=CASE WHEN p.metadata ? 'verifiedGridOwnerProof' THEN
      CASE WHEN v_live THEN (p.metadata-'verifiedGridOwnerProof'-'preparedForApproval')||jsonb_build_object('sourceSha256',v_meta->'sourceSha256')
       ELSE jsonb_set(p.metadata,'{verifiedGridOwnerProof}',v_meta) END
     WHEN v_live THEN v_meta ELSE v_meta||'{"preparedForApproval":true}' END
   WHERE p.id=v_profile AND p.company_id=p_company_id AND p.communication_route_id=v_channel AND p.route_version=v_version
    AND p.actor_setting_id=v_setting AND p.environment='production' AND p.is_active AND p.is_enabled
    AND NOT p.is_test_route AND p.is_production_route AND p.production_mode='shadow' AND NOT p.is_production_ready
    AND p.message_family=v_family AND p.message_code IS NOT DISTINCT FROM v_code AND p.application_reference IS NOT DISTINCT FROM v_app
    AND p.sender_ediel_id=v_sender AND p.sender_subaddress IS NOT DISTINCT FROM v_sender_sub AND p.mailbox=v_mailbox AND p.mailbox_id=v_mailbox_id
    AND p.receiver_ediel_id=v_receiver AND p.receiver_subaddress IS NOT DISTINCT FROM v_sub
    AND p.receiver_certificate_id IS NOT DISTINCT FROM p_certificate_id AND p.certificate_id IS NULL
    AND p.receiver_email=v_address AND p.smtp_to=v_address AND p.ack_mode=v_ack AND p.tls_required AND NOT p.allow_unencrypted_production
    AND coalesce(p.signing_mode,'none')='none' AND p.security_policy_status='approved'
    AND CASE WHEN v_meter THEN p.encryption_mode='none' AND p.transport_security_mode='unencrypted'
      AND p.certificate_required IS FALSE AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
     ELSE p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted' AND p.certificate_required END
    AND p.metadata->'preparedForApproval'='true' AND coalesce(p.metadata->'verifiedGridOwnerProof',p.metadata-'preparedForApproval')=v_previous
   RETURNING route_version INTO v_version;
  IF NOT FOUND THEN RETURN held; END IF;
  IF v_previous<>v_meta THEN
   UPDATE public.communication_routes SET auth_config=CASE WHEN auth_config=v_previous THEN v_meta ELSE auth_config||jsonb_build_object('sourceSha256',v_meta->'sourceSha256') END WHERE id=v_channel AND company_id=p_company_id;
   UPDATE public.company_market_party_routes SET metadata=CASE WHEN metadata=v_previous THEN v_meta ELSE metadata||jsonb_build_object('sourceSha256',v_meta->'sourceSha256') END WHERE id=v_mapping AND company_id=p_company_id;
  END IF;
 END IF;
 IF v_meter THEN
  IF gridex_ediel_readiness.verified_grid_owner_meter_v1(p_company_id,v_profile,v_registry,p_candidate) IS NOT TRUE
  THEN RAISE EXCEPTION 'verified_route_state_changed' USING ERRCODE='GX084'; END IF;
 END IF;
 IF v_live AND gridex_ediel_readiness.open_verified_grid_owner_reply_v1(p_company_id,(p_candidate->>'approver')::uuid,
  v_registry,v_family,p_projection->'smtp') IS NOT TRUE THEN RAISE EXCEPTION 'verified_reply_route_held' USING ERRCODE='GX084'; END IF;
 IF gridex_registry_import.dispatch_source_v1(p_company_id,v_channel,v_profile,'production',v_family,v_app)->>'routeId' IS DISTINCT FROM v_registry::text
  OR (v_live AND NOT EXISTS(SELECT FROM public.ediel_production_state s
   WHERE s.company_id=p_company_id AND s.state='live' AND s.state_version::text=p_candidate->>'stateVersion' AND s.first_live_send_approved_at IS NOT NULL
    AND EXISTS(SELECT FROM public.canonical_tenant_operation_decision(p_company_id,'ediel.production.send') d WHERE d.allowed)))
 THEN RAISE EXCEPTION 'verified_route_state_changed'; END IF;
 IF NOT v_live THEN
  SELECT encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex') INTO STRICT v_related
  FROM public.communication_routes cr JOIN public.company_market_party_routes m ON m.communication_route_id=cr.id AND m.company_id=cr.company_id
  WHERE cr.id=v_channel AND cr.company_id=p_company_id AND m.id=v_mapping AND m.route_profile_id=v_profile FOR SHARE;
 END IF;
 INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
  VALUES(p_company_id,p_actor_user_id,'ediel_route_profile',v_profile,CASE WHEN v_live THEN 'verified_grid_owner_route_opened' ELSE 'verified_grid_owner_route_prepared' END,
    jsonb_build_object('platformActorRouteId',v_registry,'communicationRouteId',v_channel,'receiverCertificateId',p_certificate_id,'stateVersion',p_candidate->'stateVersion',
      'mappingId',v_mapping,'preparedVersion',v_version,'relatedEvidence',v_related,'preparation',CASE WHEN NOT v_live THEN v_meta END));
 RETURN jsonb_build_object('status',CASE WHEN v_live THEN 'opened' ELSE 'prepared' END,'companyId',p_company_id,'routeProfileId',v_profile);
-- Återställ även huvudvägen när den nya kvittensen inte godkänns.
EXCEPTION WHEN SQLSTATE 'GX084' THEN RETURN held;
END $$;
REVOKE ALL ON FUNCTION public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.ediel_open_verified_grid_owner_route_v1(uuid,uuid,text,jsonb,uuid,text,jsonb) TO service_role;

-- Samma lås som vid godkännandet av den första sändningen hålls redan här.
-- Pröva bara vägar skapade av den nya förberedelsen, fram till den första
-- öppningen. Äldre vägar och bolag utan förberedelser påverkas inte.
CREATE FUNCTION gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1(
 p_company_id uuid,p_actor_user_id uuid,p_capability_fingerprint text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pending record; v_source jsonb; target jsonb;
BEGIN
 FOR pending IN
  SELECT p.id,a.metadata->'preparation' AS proof,a.metadata->>'mappingId' AS mapping,(a.metadata->>'platformActorRouteId')::uuid AS registry,
   (a.metadata->>'preparedVersion')::integer AS version,a.metadata->>'relatedEvidence' AS related,
   (a.metadata->>'communicationRouteId')::uuid AS channel,(a.metadata->>'receiverCertificateId')::uuid AS certificate
  FROM public.ediel_route_profiles p JOIN public.audit_logs a
   ON a.company_id=p.company_id AND a.entity_id=p.id::text AND a.entity_type='ediel_route_profile'
    AND a.action='verified_grid_owner_route_prepared' AND a.metadata->'preparation' IS NOT NULL
  -- Ett kvitto hör bara till sitt intyg. Ett ersatt intyg får varken ge
  -- behörighet eller hindra ett nytt godkännande av en annan, giltig väg.
  JOIN gridex_ediel_readiness.production_attestations active ON active.company_id=p.company_id
   AND 'intyg:'||active.id::text=a.metadata#>>'{preparation,attestation}' AND active.ended_at IS NULL
  WHERE p.company_id=p_company_id AND p.environment='production' AND p.is_active AND p.is_enabled
   AND NOT EXISTS(SELECT FROM public.audit_logs o WHERE o.company_id=p_company_id AND o.entity_type='ediel_route_profile'
      AND o.entity_id=p.id::text AND o.action='verified_grid_owner_route_opened')
  ORDER BY p.id FOR SHARE OF p
 LOOP
  -- route_source_v1 låser bland annat behörigheter, mandat, identiteter och
  -- registerkällan till transaktionens slut. Pröva intyget först efter låsen.
  v_source:=gridex_registry_import.route_source_v1(pending.registry);
  -- Lås även möjligheten att lägga till en ny spärr eller lokal dubblett
  -- mellan sista kontrollen och skrivningen, i registerimportens låsordning.
  LOCK TABLE public.grid_owners,public.actor_registry_conflicts,public.grid_owner_verification_reviews,
   public.platform_actor_import_issues IN SHARE MODE;
  IF (v_source->>'status'='source_qualified' AND v_source->>'market'='EL' AND v_source->'roles' ? 'grid_owner') IS NOT TRUE
  THEN RAISE EXCEPTION 'verified_route_preparation_changed'; END IF;
  PERFORM 1 FROM gridex_ediel_readiness.production_attestations WHERE company_id=p_company_id AND ended_at IS NULL FOR SHARE;
  PERFORM 1 FROM public.ediel_route_profiles p
   JOIN public.communication_routes cr ON cr.company_id=p.company_id AND cr.id=p.communication_route_id AND cr.id=pending.channel
   JOIN public.company_market_party_routes m ON m.route_profile_id=p.id AND m.company_id=p.company_id
    AND m.communication_route_id=cr.id AND m.active AND m.environment='production' AND m.message_family=p.message_family
    AND m.market_party_id::text=v_source->>'actorId' AND m.platform_actor_route_id=pending.registry
    AND m.message_code IS NOT DISTINCT FROM p.message_code AND m.id::text=pending.mapping
   JOIN gridex_registry_import.route_market_sources prior ON prior.route_id=pending.registry AND prior.actor_id=m.market_party_id
    AND prior.market='EL' AND prior.source_sha256=pending.proof->>'sourceSha256' AND prior.wire_tuple=v_source->'wire'
   JOIN public.ediel_actor_settings st ON st.id=p.actor_setting_id AND st.company_id=p.company_id AND st.is_active AND st.environment='production'
   JOIN public.ediel_mailboxes mb ON mb.id=p.mailbox_id AND mb.is_active AND mb.environment='production'
    AND lower(btrim(mb.email_address))=p.mailbox AND (mb.company_id=p.company_id OR (mb.company_id IS NULL AND mb.is_shared_platform_mailbox))
   JOIN public.grid_owners g ON g.id=cr.grid_owner_id AND (g.company_id=p.company_id OR g.company_id IS NULL)
    AND g.platform_market_actor_id=m.market_party_id AND g.ediel_id=p.receiver_ediel_id
   WHERE p.id=pending.id AND p.company_id=p_company_id AND p.route_version=pending.version AND p.production_mode='shadow' AND NOT p.is_production_ready
    AND p.metadata->'preparedForApproval'='true' AND coalesce(p.metadata->'verifiedGridOwnerProof',p.metadata-'preparedForApproval')=pending.proof
    AND pending.related=encode(sha256(convert_to(jsonb_build_array(cr.auth_config,m.metadata)::text,'UTF8')),'hex')
    AND p.receiver_ediel_id=v_source->>'legalEdielId' AND p.receiver_email=cr.target_email AND p.smtp_to=cr.target_email
    AND cr.endpoint=cr.target_email AND cr.is_active AND cr.environment_type='production' AND cr.market_party_role='grid_owner'
    AND cr.target_email=v_source#>>'{wire,address}' AND cr.counterparty_ediel_id=p.receiver_ediel_id
    AND cr.route_type='ediel_partner' AND cr.target_system='production_ediel' AND cr.route_group='grid_owner'
    AND cr.route_scope=pending.proof->>'scope' AND cr.grid_owner_id::text=pending.proof->>'owner'
    AND cr.supported_payload_version=p.message_family AND cr.supported_message_families=jsonb_build_array(p.message_family)
    AND cr.supported_message_codes=CASE WHEN p.message_code IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(p.message_code) END
    AND p.tls_required AND coalesce(p.signing_mode,'none')='none' AND p.security_policy_status='approved'
    AND NOT p.allow_unencrypted_production AND NOT p.is_test_route AND p.is_production_route AND p.certificate_id IS NULL
    AND CASE p.message_family
     WHEN 'UTILTS' THEN p.encryption_mode='none' AND p.transport_security_mode='unencrypted' AND p.certificate_required IS FALSE
       AND p.receiver_certificate_id IS NULL AND pending.certificate IS NULL
       AND pending.proof->>'receiverFingerprint' IS NULL AND pending.proof->>'receiverScope' IS NULL
       AND gridex_registry_import.grid_owner_utilts_tls_v1(p.metadata)
     WHEN 'PRODAT' THEN p.encryption_mode='smime' AND p.transport_security_mode='required_encrypted'
       AND p.certificate_required AND p.receiver_certificate_id=pending.certificate
       AND EXISTS(SELECT FROM public.ediel_certificates c WHERE c.id=p.receiver_certificate_id
         AND c.id IN (SELECT * FROM gridex_certificate_trust.valid_recipient_certificates_v1(p_company_id,'production',p.receiver_ediel_id))
         AND gridex_certificate_trust.certificate_fingerprint_v1(c)=pending.proof->>'receiverFingerprint'
         AND gridex_ediel_readiness.certificate_is_fetched_v1(c) FOR SHARE OF c)
     ELSE false END
   FOR SHARE OF p,cr,m,st,mb,g;
  IF NOT FOUND THEN RAISE EXCEPTION 'verified_route_preparation_changed'; END IF;
  SELECT x INTO target FROM gridex_ediel_readiness.verified_grid_owner_targets_v1(
    p_company_id,p_actor_user_id,p_capability_fingerprint,pending.registry,pending.id) x WHERE x->>'prepared'=pending.id::text;
  IF NOT FOUND OR target->'senderProof' IS DISTINCT FROM pending.proof->'senderProof'
    OR target->'attestation' IS DISTINCT FROM pending.proof->'attestation'
    OR target->'owner' IS DISTINCT FROM pending.proof->'owner'
    OR (pending.certificate IS NOT NULL AND target->'receiverScopes'->pending.certificate::text IS DISTINCT FROM pending.proof->'receiverScope')
    OR (pending.certificate IS NULL AND (target->>'family' IS DISTINCT FROM 'UTILTS' OR target->'receiverScopes' IS DISTINCT FROM '{}'::jsonb))
    OR (pending.certificate IS NULL AND gridex_ediel_readiness.verified_grid_owner_meter_v1(
      p_company_id,pending.id,pending.registry,target) IS NOT TRUE)
    OR target->'setting' IS DISTINCT FROM pending.proof->'sender_settings_id'
    OR target->'actor' IS DISTINCT FROM pending.proof->'platform_market_actor_id'
  THEN RAISE EXCEPTION 'verified_route_preparation_changed'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- En äldre generator skapade även stängda profiler. Vid ett nytt
-- godkännande före drift behöver de prövas innan någon får använda dem
-- för provkörningen. Andra profiler, tidigare intyg och drift är oförändrade.
DO $install$
DECLARE current_def text := pg_get_functiondef('public.ediel_production_activation_options_v1(uuid,uuid,text)'::regprocedure);
 source_anchor text:='LEFT JOIN public.platform_actor_routes registry ON registry.id::text=r.metadata->>''platform_actor_route_id''';
 filter_anchor text:='AND cr.is_active AND coalesce(cr.environment_type::text,''production'')=''production'' AND upper(btrim(r.message_family))=item.family';
 order_anchor text:='ORDER BY r.route_name,r.id) INTO routes';
BEGIN
 IF cardinality(string_to_array(current_def,source_anchor))<>2 OR cardinality(string_to_array(current_def,filter_anchor))<>2
   OR cardinality(string_to_array(current_def,order_anchor))<>2 THEN RAISE EXCEPTION 'verified_grid_owner_options_unrecognized'; END IF;
 current_def:=replace(current_def,source_anchor,source_anchor||$options$
  LEFT JOIN LATERAL (
   SELECT true AS fresh, EXISTS(SELECT FROM public.audit_logs al WHERE al.company_id=p_company_id AND al.actor_user_id=p_actor_user_id AND a.attested_by=p_actor_user_id
     AND al.entity_type='ediel_route_profile' AND al.entity_id=r.id::text AND al.action='verified_grid_owner_route_prepared'
     AND al.metadata->>'preparedVersion'=r.route_version::text AND al.metadata#>>'{preparation,attestation}'=decision->>'evidenceReference'
     AND al.metadata->'preparation'=coalesce(r.metadata->'verifiedGridOwnerProof',r.metadata-'preparedForApproval')
     AND r.metadata->'preparedForApproval'='true' AND r.production_mode='shadow' AND NOT r.is_production_ready) AS prepared
   FROM gridex_ediel_readiness.production_attestations a
   WHERE a.company_id=p_company_id AND a.actor_role=item.role AND a.message_family=item.family
    AND a.identity @> '{"approvalFormVersion":2}' AND a.ended_at IS NULL AND a.settled_at IS NULL
    AND decision->>'evidenceReference'='intyg:'||a.id::text AND gridex_ediel_readiness.actor_is_super_admin_v1(p_actor_user_id)
    AND NOT EXISTS(SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))
  ) approval_route ON true$options$);
 current_def:=replace(current_def,filter_anchor,filter_anchor||$options$
   AND (approval_route.fresh AND r.production_mode='disabled' AND NOT r.is_production_ready AND r.metadata ? 'platform_actor_route_id'
      AND r.metadata ? 'sender_settings_id' AND cr.auth_config->>'materialized_from' IN ('gridex_materialize_company_operational_routes','platform_actor_routes')) IS NOT TRUE
   AND (r.metadata->'preparedForApproval'='true' AND approval_route.prepared IS NOT TRUE AND NOT EXISTS(
      SELECT FROM public.ediel_production_state st WHERE st.company_id=p_company_id AND st.state IN ('live','paused'))) IS NOT TRUE$options$);
 EXECUTE replace(current_def,order_anchor,$options$
   ||CASE WHEN approval_route.prepared THEN '{"preparedForApproval":true}'::jsonb ELSE '{}'::jsonb END
   ORDER BY approval_route.prepared DESC NULLS LAST,r.route_name,r.id) INTO routes$options$);
END $install$;

-- Behåll befintliga aktiveringsvillkor, signatur och rättigheter.
DO $install$
DECLARE current_def text := pg_get_functiondef('public.ediel_activate_company_production_v1(text,uuid,uuid,bigint,uuid,uuid,uuid,text,text)'::regprocedure);
 anchor text:='options:=public.ediel_production_activation_options_v1(p_actor_user_id,p_company_id,p_capability_fingerprint);';
BEGIN
 IF cardinality(string_to_array(current_def,anchor))<>2 THEN RAISE EXCEPTION 'verified_grid_owner_activation_unrecognized'; END IF;
 EXECUTE replace(current_def,anchor,
  'PERFORM gridex_ediel_readiness.guard_prepared_grid_owner_activation_v1(p_company_id,p_actor_user_id,p_capability_fingerprint);'||chr(10)||' '||anchor);
END $install$;

COMMIT;
