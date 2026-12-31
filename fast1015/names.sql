-- Offline comparison only in the isolated PG17 fixture.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
DECLARE x text;
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF (SELECT count(*) FROM pg_attribute a WHERE a.attrelid IN ('public.platform_market_actors'::regclass,'public.grid_owners'::regclass)
    AND a.attname='name' AND NOT a.attisdropped AND a.atttypid='text'::regtype
    AND a.attcollation='pg_catalog."default"'::regcollation)<>2
   OR NOT EXISTS(SELECT FROM pg_proc WHERE oid='public.gridex_grid_owner_name_key(text)'::regprocedure
    AND provolatile='i' AND encode(sha256(convert_to(prosrc,'UTF8')),'hex')='b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef')
 THEN RAISE EXCEPTION 'name_function_or_columns_changed'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure)
      IS DISTINCT FROM '15a70973856d401908bb9854413f8a11081387ec592c38fb7cb6d95b596990c3' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)'::regprocedure)
      IS DISTINCT FROM '13224bf70711ac7dd2c2b3bfdffa5c49d9dca5ce84790bbcb7b201b13a0bcff9' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'::regprocedure)
      IS DISTINCT FROM 'ec2072262f589df22f1d3cb3a7d0429a9ce8176a50d79ad06637ef94477e9dfe' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'::regprocedure)
      IS DISTINCT FROM '1a0e5401ebe8ffb1f313b02cd7fe95fbbfe8d038f5de7e7d54167011d79a2502' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'; END IF;
 FOREACH x IN ARRAY ARRAY['gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)','gridex_registry_import.reviewed_owners_with_history_v1(uuid,uuid,boolean,text)','gridex_registry_import.verify_owner_outcomes_v1(uuid,uuid,text,jsonb)','gridex_registry_import.retired_el_route_v1(public.platform_actor_routes)'] LOOP
  IF EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=x::regprocedure AND a.grantee<>p.proowner)
   OR (SELECT prosecdef FROM pg_proc WHERE oid=x::regprocedure) IS NOT FALSE
  THEN RAISE EXCEPTION 'private_scope_required'; END IF;
 END LOOP;
END $guard$;
CREATE OR REPLACE FUNCTION gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(p_actor_user_id uuid, p_actor_id uuid, p_scope jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    SET lock_timeout TO '5s'
    AS $_$
DECLARE
 a public.platform_market_actors%rowtype;
 r public.platform_actor_routes%rowtype;
 g public.grid_owners%rowtype;
 ready public.actor_readiness_status%rowtype; owner_name_key text; local_name_keys jsonb; ready_refresh_count bigint;
 actor_source jsonb; rec jsonb; q jsonb; legal text; org text;
 owners uuid[]; routes uuid[]:='{}'; retained uuid[]:='{}'; families text[]:='{}'; declared text[]:='{}';
 prodat_email text; prodat_sub text;
 -- Det finns ännu ingen separat orsakskod för den första importgranskningen.
 -- Kräv därför hela den ursprungliga orsaken, aldrig ett prefix eller delord.
 initial_reason constant text:='Skapad från ediel.se-aktörslistan (Netowner). Route, kontakt och certifikat kräver verifiering innan kundflöde.';
BEGIN
 IF current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role' THEN
  RAISE EXCEPTION 'ediel_registry_service_required' USING ERRCODE='42501';
 END IF;
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 IF p_actor_user_id IS NULL OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 -- Lås även frånvarande kopplingar och kontrollera eventuella konflikter
 -- på samma bild av registret som används vid verifiering och skrivning.
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.actor_registry_conflicts,public.grid_owner_verification_reviews,public.platform_actor_import_issues IN SHARE MODE;

 SELECT * INTO a FROM public.platform_market_actors WHERE id=p_actor_id FOR UPDATE;
 IF a.id IS NULL OR a.status<>'active' OR a.not_seen_in_latest_import OR a.country_code<>'SE'
   OR NOT EXISTS (SELECT FROM public.platform_actor_roles t WHERE t.actor_id=a.id AND t.actor_role='grid_owner' AND t.is_active) THEN
  RAISE EXCEPTION 'ediel_registry_active_grid_owner_required';
 END IF;
 local_name_keys:=p_scope->'raw_name_keys';
 p_scope:=p_scope-'raw_name_keys';
 actor_source:=gridex_registry_import.batch_current_el_actor_source_v1(a.id,p_scope);
 legal:=actor_source->>'legalEdielId';
 SELECT m.record INTO rec FROM gridex_registry_import.market_records m
  JOIN gridex_registry_import.batches b ON b.source_sha256=m.source_sha256 AND b.source_kind='companies_xml'
  WHERE m.actor_id=a.id AND m.market='EL' AND m.source_sha256=actor_source->>'sourceSha256'
   AND m.record_sha256=actor_source->>'sourceRecordSha256'
   AND position(convert_to(nullif(m.record#>>'{raw,sourceFragment}',''),'UTF8') IN b.source_bytes)>0;
 org:=translate(a.org_number,' -','');
 IF (actor_source->>'status'='source_qualified' AND legal ~ '^[0-9]{5}$' AND legal NOT IN ('91100','91109')
    AND rec->>'countryCode'=a.country_code AND rec->'roles' ? 'grid_owner' AND rec->>'edielId'=legal
    AND rec->>'orgNumber'=a.org_number AND org ~ '^[0-9]{10}$'
    AND translate(rec#>>'{raw,declaredOrgNumber}',' -','')=org AND rec#>>'{raw,originalMarket}'='EL'
    AND rec#>'{raw,registryDiagnostics}'='[]'::jsonb) IS NOT TRUE
   OR (SELECT count(*) FROM public.platform_actor_identifiers k WHERE k.actor_id=a.id AND lower(k.identifier_type) IN ('edielid','ediel_id'))<>1
   OR NOT EXISTS (SELECT FROM public.platform_actor_identifiers k
     WHERE k.actor_id=a.id AND k.identifier_type='EdielId' AND k.identifier_value=legal AND k.is_verified) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_identity_required';
 END IF;

 owner_name_key:=public.gridex_grid_owner_name_key(a.name);
 SELECT array_agg(x.id) INTO owners FROM public.grid_owners x
  WHERE x.company_id IS NULL AND x.environment='production' AND
   (x.platform_market_actor_id=a.id OR lower(btrim(x.ediel_id))=legal OR org IN (translate(x.org_number,' -',''),translate(x.organization_number,' -',''))
    OR coalesce(local_name_keys->>x.name,public.gridex_grid_owner_name_key(x.name))=owner_name_key);
 IF cardinality(owners)>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_ambiguous'; END IF;
 IF cardinality(owners)=1 THEN
  SELECT * INTO STRICT g FROM public.grid_owners WHERE id=owners[1] FOR UPDATE;
  IF g.ediel_id IS DISTINCT FROM legal OR (g.platform_market_actor_id IS NOT NULL AND g.platform_market_actor_id<>a.id)
    OR g.country<>a.country_code OR NOT g.is_active OR g.lifecycle_status<>'active' OR g.excluded_from_electricity_scope
    OR g.not_seen_in_latest_import OR g.actor_registry_status IN ('blocked','excluded_from_electricity_scope')
    OR gridex_registry_import.verified_grid_owner_group_v1(g) IS NOT TRUE
    OR EXISTS (SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) n
      WHERE nullif(btrim(n),'') IS NOT NULL AND translate(n,' -','')<>org) THEN
   RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict';
  END IF;
  IF (g.manual_review_required OR g.manual_review_reason IS NOT NULL)
    AND NOT coalesce(g.platform_market_actor_id=a.id AND g.manual_review_required AND g.manual_review_reason='missing_prodat_route'
      AND g.verification_metadata ? 'o6_4_role_aware_readiness_at'
      AND g.verification_metadata @> '{"manual_review_required":true,"manual_review_reason":"missing_prodat_route"}',false) AND
    (g.manual_review_required AND g.manual_review_reason=initial_reason AND g.source='ediel_registry_import'
     AND g.platform_market_actor_id IS NULL AND NOT g.verified_for_customer_flow AND g.actor_registry_status='under_review'
     AND g.owner_code=legal AND translate(g.org_number,' -','')=org AND translate(g.organization_number,' -','')=org) IS NOT TRUE THEN
   RAISE EXCEPTION 'ediel_registry_grid_owner_manual_review';
  END IF;
 END IF;

 IF EXISTS (SELECT FROM public.actor_registry_conflicts x
      WHERE x.company_id IS NULL AND (x.actor_id=a.id OR x.grid_owner_id=g.id)
       AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   OR EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=a.id OR x.grid_owner_id=g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   OR EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged')) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_manual_review';
 END IF;

 -- Använd bara de aktuella produktionsvägar som originalet själv deklarerar.
 -- Gas, test och inaktuella eller manuellt stängda vägar verifieras aldrig här.
 FOR r IN SELECT * FROM public.platform_actor_routes t
   WHERE t.actor_id=a.id AND t.environment='production' AND t.registry_market='EL' AND t.message_family IN ('PRODAT','UTILTS')
     AND NOT gridex_registry_import.retired_el_route_v1(t)
   ORDER BY t.id FOR UPDATE LOOP
  q:=gridex_registry_import.batch_require_el_route_v1(r.id,p_scope);
  IF r.message_family=ANY(declared) THEN RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict'; END IF;
  declared:=array_append(declared,r.message_family);
  IF r.status IN ('blocked','inactive') THEN CONTINUE; END IF;
  IF r.message_family='PRODAT' THEN prodat_email:=r.communication_address; prodat_sub:=r.subaddress; END IF;
  IF (q->>'sourceSha256'=actor_source->>'sourceSha256' AND q->>'sourceRecordSha256'=actor_source->>'sourceRecordSha256'
     AND r.party_id=legal AND r.interchange_party_id=legal AND lower(r.communication_type)='smtp'
     AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
     AND ((r.status='active' AND r.is_verified) OR (r.status='needs_review' AND NOT r.is_verified AND r.source='xml_import'))
     AND (NOT r.auto_send_allowed OR (r.is_verified AND a.match_status='verified'))
     AND NOT r.metadata @> '{"sourceTargetConflict":true}'
     AND (r.message_family<>'UTILTS' OR (nullif(btrim(r.subaddress),'') IS NULL AND
       gridex_registry_import.grid_owner_utilts_tls_v1(r.metadata) AND
       (r.application_reference IS NULL OR gridex_registry_import.utilts_request_application_v1(r.application_reference))))) IS NOT TRUE
    THEN RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict';
  END IF;
  IF r.auto_send_allowed THEN retained:=array_append(retained,r.id); END IF;
  routes:=array_append(routes,r.id); families:=array_append(families,r.message_family);
 END LOOP;
 -- communication_email hör till PRODAT. En familj som inte verifieras
 -- här får varken ge behörighet eller skriva över den andras kontakt.
 IF cardinality(routes)=0 OR cardinality(declared)<>(SELECT count(*) FROM jsonb_array_elements(rec->'routes') d
    WHERE d->>'environment'='production' AND d->>'messageFamily' IN ('PRODAT','UTILTS'))
   OR ('PRODAT'=ANY(families) AND (
       (nullif(btrim(g.communication_email),'') IS NOT NULL AND lower(g.communication_email) IS DISTINCT FROM lower(prodat_email))
       OR (nullif(btrim(g.default_prodat_subaddress),'') IS NOT NULL AND g.default_prodat_subaddress IS DISTINCT FROM prodat_sub)))
   OR ('UTILTS'=ANY(families) AND nullif(btrim(g.default_utilts_subaddress),'') IS NOT NULL) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_contact_conflict';
 END IF;

 -- Den ordinarie verifieringen arbetar per väg. Alla ändringar återställs om
 -- exempelvis certifikat, adress eller klartecken för någon familj saknas.
 -- En redan godkänd väg ska inte få sitt tidigare sändtillstånd återkallat.
 PERFORM gridex_registry_import.batch_ediel_verify_registry_el_actor_v1(p_actor_user_id,a.id,id,p_scope)
  FROM unnest(routes) id WHERE NOT id=ANY(retained);
 -- O6.3 kontrollerar den just verifierade vägens unikhet, identiteter och
 -- adress. Bekräfta enbart dessa id. Kör ingen global omräkning här.
 UPDATE public.platform_actor_routes t SET metadata=t.metadata||jsonb_build_object(
   'subaddress_status','not_required_confirmed','subaddress_confirmation_source','unique_active_verified_production_route_without_subaddress',
   'subaddress_confirmation_policy','blank_allowed_only_for_unique_active_route','subaddress_confirmed_by','system',
   'subaddress_confirmed_at',now(),'subaddress_confirmation_batch','O6.3','subaddress_confirmation_trigger','manual_actor_check',
   'blank_subaddress_requires_review',false),updated_at=now()
 FROM public.gridex_o6_3_safe_blank_subaddress_candidates_v c
 WHERE c.actor_id=a.id AND c.route_id=t.id AND c.can_auto_confirm AND t.id=ANY(routes)
   AND t.metadata->>'subaddress_status' IS DISTINCT FROM 'not_required_confirmed';
 IF EXISTS (SELECT FROM public.platform_actor_routes t WHERE t.id=ANY(routes) AND nullif(btrim(t.subaddress),'') IS NULL
      AND t.metadata->>'subaddress_status' IS DISTINCT FROM 'not_required_confirmed') THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict';
 END IF;
 SELECT * INTO ready FROM public.actor_readiness_status WHERE platform_market_actor_id=a.id;
 IF (ready.ediel_id=legal AND translate(ready.org_number,' -','')=org AND ready.is_electricity_grid_owner_scope
    AND (NOT 'PRODAT'=ANY(families) OR gridex_ediel_readiness.verified_grid_owner_family_v1(ready,NULL,'PRODAT'))
    AND (NOT 'UTILTS'=ANY(families) OR gridex_ediel_readiness.verified_grid_owner_family_v1(ready,NULL,'UTILTS'))) IS NOT TRUE
   OR ('PRODAT'=ANY(families) AND NOT EXISTS (SELECT FROM public.platform_actor_certificates c
     WHERE c.actor_id=a.id AND (c.ediel_id=legal OR c.ediel_id IS NULL) AND c.environment='production'
      AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
      AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
      AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp())) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_not_ready';
 END IF;

 -- Ändra aldrig en bolagsrad, manuell kontakt eller rätt att sända. Enbart
 -- UTILTS ger ingen ny rätt att välja nätägaren för leverantörsbyte.
 IF g.id IS NULL THEN
  INSERT INTO public.grid_owners(company_id,environment,platform_market_actor_id,name,owner_code,ediel_id,org_number,organization_number,
    country,communication_email,default_prodat_subaddress,source,actor_registry_status,verified_for_customer_flow,created_by,updated_by,verification_metadata)
  VALUES (NULL,'production',a.id,a.name,legal,legal,a.org_number,a.org_number,a.country_code,prodat_email,prodat_sub,
    'ediel_registry_import','verified','PRODAT'=ANY(families),p_actor_user_id,p_actor_user_id,jsonb_build_object('verified_registry_routes',routes))
  RETURNING id INTO g.id;
 ELSE
  UPDATE public.grid_owners SET platform_market_actor_id=a.id,actor_registry_status='verified',
    verification_metadata=g.verification_metadata||jsonb_build_object('verified_registry_routes',routes),
    manual_review_required=false,manual_review_reason=NULL,updated_by=p_actor_user_id,updated_at=clock_timestamp()
   WHERE id=g.id AND company_id IS NULL AND environment='production' AND ediel_id=legal;
  IF NOT FOUND THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 END IF;
 -- Preserve the original materialization if latest certificate ordering could be ambiguous.
 IF ready.platform_market_actor_id IS DISTINCT FROM a.id OR a.id IS DISTINCT FROM p_actor_id OR EXISTS(
   SELECT FROM public.platform_actor_certificates rc WHERE rc.actor_id=p_actor_id
    AND rc.environment='production' AND rc.purpose='encryption'
    GROUP BY rc.valid_to HAVING count(*)>1
 ) THEN
 IF gridex_registry_import.refresh_grid_owners_v1(a.id)<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 ELSE
 WITH scoped AS (
  SELECT fresh_g.id, fresh_r.electricity_scope_status, fresh_r.primary_role_group, fresh_r.manual_review_required, fresh_r.manual_review_reason,
   CASE WHEN conflicts.blocked THEN array_append(array_remove(fresh_r.blocking_reasons,'open_blocking_conflicts'),'open_blocking_conflicts')
        ELSE array_remove(fresh_r.blocking_reasons,'open_blocking_conflicts') END AS blocking_reasons,
   gridex_ediel_readiness.verified_grid_owner_family_v1(fresh_r,NULL,'PRODAT') AS can_switch,
   gridex_ediel_readiness.verified_grid_owner_family_v1(fresh_r,NULL,'UTILTS') AS can_meter,
   (fresh_g.manual_review_required OR fresh_g.manual_review_reason IS NOT NULL) AND NOT coalesce(
     fresh_g.manual_review_required AND fresh_g.manual_review_reason='missing_prodat_route'
     AND fresh_g.verification_metadata ? 'o6_4_role_aware_readiness_at'
     AND fresh_g.verification_metadata @> '{"manual_review_required":true,"manual_review_reason":"missing_prodat_route"}',false) AS manual_hold,
   (fresh_g.is_active AND fresh_g.lifecycle_status='active' AND NOT fresh_g.excluded_from_electricity_scope
    AND fresh_g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope')
    AND fresh_r.is_electricity_grid_owner_scope AND fresh_r.ediel_id=fresh_g.ediel_id AND fresh_a.status='active' AND NOT fresh_a.not_seen_in_latest_import
    AND NOT fresh_g.not_seen_in_latest_import AND fresh_a.match_status='verified'
    AND fresh_a.country_code='SE' AND fresh_g.country=fresh_a.country_code
    AND translate(fresh_r.org_number,' -','') IS NOT DISTINCT FROM translate(fresh_a.org_number,' -','')
    AND (fresh_a.org_number IS NULL OR translate(fresh_a.org_number,' -','') ~ '^[0-9]{10}$')
    -- Dubblettvyn räknar även lokala rader. Pröva gruppens storlek
    -- separat från dagens globala träffar på aktör eller Ediel-id.
    AND gridex_registry_import.verified_grid_owner_group_v1(fresh_g)
    AND NOT EXISTS (SELECT FROM public.grid_owners x
      WHERE x.company_id IS NULL AND x.environment='production' AND x.id<>fresh_g.id
       AND (x.platform_market_actor_id=fresh_a.id OR lower(btrim(x.ediel_id))=lower(btrim(fresh_g.ediel_id))))
    AND (SELECT count(*) FROM public.platform_actor_identifiers k
      WHERE k.actor_id=fresh_a.id AND lower(k.identifier_type) IN ('edielid','ediel_id'))=1
    AND EXISTS (SELECT FROM public.platform_actor_identifiers k
      WHERE k.actor_id=fresh_a.id AND k.identifier_type='EdielId' AND k.identifier_value=fresh_g.ediel_id AND k.is_verified
       AND (k.valid_from IS NULL OR k.valid_from<=current_date) AND (k.valid_to IS NULL OR k.valid_to>=current_date))

    AND NOT conflicts.blocked
    AND NOT EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=fresh_a.id OR x.grid_owner_id=fresh_g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=fresh_a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM unnest(ARRAY[fresh_g.org_number,fresh_g.organization_number]) v
     WHERE nullif(btrim(v),'') IS NOT NULL AND translate(v,' -','') IS DISTINCT FROM translate(fresh_a.org_number,' -',''))) AS eligible,
   paths.prodat,paths.utilts,
    EXISTS (SELECT FROM public.platform_actor_certificates c
      WHERE c.actor_id=fresh_a.id AND (c.ediel_id=fresh_g.ediel_id OR c.ediel_id IS NULL) AND c.environment='production'
       AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
       AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
       AND (c.valid_from IS NULL OR c.valid_from<=now()) AND c.valid_to>now()) AS prodat_certificate
  FROM public.grid_owners fresh_g JOIN pg_catalog.unnest(ARRAY[ready]::public.actor_readiness_status[]) fresh_r ON fresh_r.platform_market_actor_id=fresh_g.platform_market_actor_id
  JOIN public.platform_market_actors fresh_a ON fresh_a.id=fresh_r.platform_market_actor_id
  CROSS JOIN LATERAL (
   SELECT EXISTS (SELECT FROM public.actor_registry_conflicts x
      WHERE x.company_id IS NULL AND (x.actor_id=fresh_a.id OR x.grid_owner_id=fresh_g.id)
       AND x.severity='blocking' AND x.status IN ('open','acknowledged')) AS blocked
  ) conflicts
  CROSS JOIN LATERAL (
   SELECT count(*) FILTER(WHERE t.message_family='PRODAT'
           AND (nullif(btrim(fresh_g.communication_email),'') IS NULL OR lower(fresh_g.communication_email)=lower(t.communication_address))
           AND (nullif(btrim(fresh_g.default_prodat_subaddress),'') IS NULL OR fresh_g.default_prodat_subaddress=t.subaddress))=1 AS prodat,
          count(*) FILTER(WHERE t.message_family='UTILTS' AND nullif(btrim(t.subaddress),'') IS NULL
           AND gridex_registry_import.grid_owner_utilts_tls_v1(t.metadata)
           AND nullif(btrim(fresh_g.default_utilts_subaddress),'') IS NULL)=1 AS utilts
   FROM public.platform_actor_routes t
   WHERE t.actor_id=fresh_a.id AND t.status='active' AND t.is_verified AND t.environment='production'
    AND t.party_id=fresh_g.ediel_id AND t.interchange_party_id=fresh_g.ediel_id
    AND (t.valid_from IS NULL OR t.valid_from<=current_date) AND (t.valid_to IS NULL OR t.valid_to>=current_date)
    AND (nullif(btrim(t.subaddress),'') IS NOT NULL OR t.metadata->>'subaddress_status'='not_required_confirmed')
    AND (t.metadata->>'market' IS NULL OR t.metadata->>'market'='EL')
    AND coalesce(t.metadata->>'sourceTargetConflict','false')='false'
    AND coalesce(t.metadata->>'representation_requires_mandate','false')='false'
    AND coalesce(t.metadata->>'blank_subaddress_requires_review','false')='false'
    AND (NOT fresh_g.verification_metadata ? 'verified_registry_routes' OR
      (jsonb_typeof(fresh_g.verification_metadata->'verified_registry_routes')='array'
       AND fresh_g.verification_metadata->'verified_registry_routes' ? t.id::text))
    AND ((t.registry_market IS NULL AND NOT fresh_g.verification_metadata ? 'verified_registry_routes')
      OR (t.registry_market='EL' AND EXISTS (
       SELECT FROM gridex_registry_import.route_market_current c
        JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
        JOIN gridex_registry_import.market_current m USING(actor_id,market,source_sha256)
        JOIN gridex_registry_import.market_records b ON b.actor_id=m.actor_id AND b.market=m.market
          AND b.source_sha256=m.source_sha256 AND b.record_sha256=z.record_sha256
       WHERE c.route_id=t.id AND z.actor_id=fresh_a.id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(t)
        AND b.record->>'countryCode'=fresh_a.country_code AND b.record->>'edielId'=t.party_id AND b.record->'roles' ? 'grid_owner'
        AND translate(b.record->>'orgNumber',' -','') IS NOT DISTINCT FROM translate(fresh_a.org_number,' -',''))))
  ) paths
  WHERE fresh_g.company_id IS NULL AND fresh_g.environment='production' AND (p_actor_id IS NULL OR fresh_a.id=p_actor_id)
  ORDER BY fresh_g.id FOR UPDATE OF fresh_g
 ), checked AS (
  SELECT s.*,coalesce(eligible AND NOT manual_hold AND prodat AND can_switch AND prodat_certificate,false) AS switch_ok,
   coalesce(eligible AND NOT manual_hold AND utilts AND can_meter,false) AS meter_ok
  FROM scoped s
 )
 UPDATE public.grid_owners fresh_g SET
  verified_for_customer_flow=fresh_r.switch_ok, supplier_switch_ready=fresh_r.switch_ok, prodat_ready_for_customer_flow=fresh_r.switch_ok,
  utilts_ready_for_metering_flow=fresh_r.meter_ok,
  excluded_from_electricity_scope=fresh_g.excluded_from_electricity_scope OR fresh_r.electricity_scope_status='excluded_from_electricity_scope',
  electricity_scope_status=fresh_r.electricity_scope_status,
  manual_review_required=CASE WHEN fresh_r.manual_hold THEN fresh_g.manual_review_required ELSE fresh_r.manual_review_required AND NOT fresh_r.meter_ok END,
  manual_review_reason=CASE WHEN fresh_r.manual_hold THEN fresh_g.manual_review_reason WHEN NOT fresh_r.meter_ok THEN fresh_r.manual_review_reason END,
  actor_registry_status=CASE
    WHEN fresh_g.actor_registry_status IN ('blocked','excluded_from_electricity_scope') THEN fresh_g.actor_registry_status
    WHEN fresh_r.switch_ok OR fresh_r.meter_ok THEN 'verified'
    WHEN fresh_r.electricity_scope_status='excluded_from_electricity_scope' THEN 'excluded_from_electricity_scope'
    ELSE 'under_review' END,
  verification_status=CASE
    WHEN fresh_g.excluded_from_electricity_scope OR fresh_r.electricity_scope_status='excluded_from_electricity_scope' THEN 'excluded_from_electricity_scope'
    WHEN fresh_r.switch_ok THEN 'verified'
    WHEN 'open_blocking_conflicts'=ANY(fresh_r.blocking_reasons) THEN 'unresolved_duplicate'
    WHEN 'missing_prodat_route'=ANY(fresh_r.blocking_reasons) THEN 'needs_route'
    WHEN 'missing_or_invalid_certificate'=ANY(fresh_r.blocking_reasons) THEN 'needs_certificate'
    WHEN 'unsafe_or_missing_subaddress'=ANY(fresh_r.blocking_reasons) THEN 'needs_subaddress'
    WHEN 'missing_contact_path'=ANY(fresh_r.blocking_reasons) THEN 'needs_contact'
    WHEN 'missing_ediel_id'=ANY(fresh_r.blocking_reasons) THEN 'needs_ediel_id'
    ELSE 'unknown' END,
  verification_reasons=coalesce(fresh_r.blocking_reasons,'{}'), verification_checked_at=now(),
  verified_at=CASE WHEN fresh_r.switch_ok THEN coalesce(fresh_g.verified_at,now()) ELSE fresh_g.verified_at END,
  verification_metadata=CASE WHEN fresh_r.manual_hold THEN fresh_g.verification_metadata ELSE fresh_g.verification_metadata || jsonb_build_object(
    'o6_4_role_aware_readiness_at',now(),'electricity_scope_status',fresh_r.electricity_scope_status,'primary_role_group',fresh_r.primary_role_group,
    'manual_review_required',fresh_r.manual_review_required AND NOT fresh_r.meter_ok,
    'manual_review_reason',CASE WHEN NOT fresh_r.meter_ok THEN fresh_r.manual_review_reason END) END,
  updated_at=now()
 FROM checked fresh_r WHERE fresh_r.id=fresh_g.id AND fresh_g.company_id IS NULL AND fresh_g.environment='production';
 GET DIAGNOSTICS ready_refresh_count=ROW_COUNT;
 IF ready_refresh_count<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 END IF;
 IF NOT EXISTS (SELECT FROM public.grid_owners x WHERE x.id=g.id AND NOT x.manual_review_required
    AND (NOT 'PRODAT'=ANY(families) OR x.supplier_switch_ready) AND (NOT 'UTILTS'=ANY(families) OR x.utilts_ready_for_metering_flow)) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_not_ready';
 END IF;
 RETURN jsonb_build_object('actorId',a.id,'gridOwnerId',g.id,'routeIds',routes,'market','EL','autoSendAllowed',false,'retainedRouteIds',retained);
END $_$;
CREATE OR REPLACE FUNCTION gridex_registry_import.reviewed_owners_with_history_v1(p_actor_user_id uuid, p_ui_run_id uuid, p_apply boolean, p_preview_digest text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY INVOKER
    SET search_path TO 'pg_catalog'
    SET "TimeZone" TO 'UTC'
    AS $_$
<<verified_batch_source>>
DECLARE
 declarations jsonb; local_stamp jsonb; local_buckets jsonb; local_name_keys jsonb;
 b gridex_registry_import.batches%ROWTYPE;
 records jsonb; candidate record; evidence text; outcome jsonb; reason text; summary jsonb;
 receipt uuid; created boolean; address text; sub text; families text[]; ready integer:=0;
 items jsonb:='[]'; preview text; complete boolean:=false;
BEGIN
 IF (current_setting('role',true) IS DISTINCT FROM 'service_role' AND session_user<>'service_role')
   OR public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_required' USING ERRCODE='42501';
 END IF;
 IF p_ui_run_id IS NULL OR p_apply IS NULL OR
   (p_apply AND (p_preview_digest ~ '^[0-9a-f]{64}$') IS NOT TRUE) OR
   (NOT p_apply AND p_preview_digest IS NOT NULL) THEN
  RAISE EXCEPTION 'ediel_registry_preview_required';
 END IF;

 -- Samma låsordning som ordinarie import och enskild nätägarverifiering.
 PERFORM gridex_registry_import.lock_import_graph_v1();
 LOCK TABLE public.platform_market_actors,public.platform_actor_roles,public.platform_actor_routes,
  public.platform_actor_certificates,gridex_registry_import.market_current,gridex_registry_import.route_market_current
  IN SHARE ROW EXCLUSIVE MODE;
 PERFORM pg_advisory_xact_lock(hashtextextended('ediel_registry_atomic_apply_v1',0));
 LOCK TABLE public.grid_owners IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.actor_registry_conflicts,public.grid_owner_verification_reviews,public.platform_actor_import_issues,
  public.actor_registry_import_runs,public.actor_registry_import_items,public.platform_actor_import_runs,
  gridex_registry_import.batches,gridex_registry_import.normalized_batches,gridex_registry_import.market_records,
  gridex_registry_import.route_market_sources,public.ediel_actor_settings,public.ediel_configuration_snapshots,
  public.ediel_agt_readiness,public.ediel_route_profiles IN SHARE MODE;
 IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
  RAISE EXCEPTION 'ediel_registry_platform_actor_revoked' USING ERRCODE='42501';
 END IF;

 SELECT x.* INTO b FROM gridex_registry_import.batches x
 JOIN public.actor_registry_import_runs f ON f.id=x.import_run_id AND f.source=x.source_kind AND f.company_id IS NULL
  AND f.source_hash=x.source_sha256 AND f.uploaded_by=x.actor_user_id AND f.error_count=0 AND f.finished_at IS NOT NULL
  AND f.metadata->>'normalizedSha256'=x.normalized_sha256 AND f.metadata->>'atomicApplyVersion'='1'
 JOIN public.platform_actor_import_runs u ON u.id=x.ui_run_id AND u.import_type=x.source_kind AND u.created_by=x.actor_user_id
  AND u.metadata->>'sourceSha256'=x.source_sha256 AND u.metadata->>'actorRegistryImportRunId'=f.id::text
  AND u.metadata->>'atomicApplyVersion'='1' AND coalesce(u.metadata->>'mode','apply')='apply' AND u.status=f.status AND u.status IN ('completed','completed_with_warnings')
  AND u.completed_at IS NOT NULL AND u.records_seen=f.total_records
 WHERE x.source_kind='companies_xml' AND x.ui_run_id=p_ui_run_id AND x.created_at<=clock_timestamp()
  AND x.result->>'errors'='0' AND x.result->>'uiRunId'=u.id::text AND x.result->>'importRunId'=f.id::text
  AND NOT EXISTS(SELECT FROM gridex_registry_import.batches other WHERE other.source_kind=x.source_kind
    AND other.source_sha256<>x.source_sha256 AND other.created_at>=x.created_at);
 SELECT n.records INTO records FROM gridex_registry_import.normalized_batches n WHERE n.source_sha256=b.source_sha256;
 IF b.source_sha256 IS NULL OR b.source_sha256 IS DISTINCT FROM encode(sha256(b.source_bytes),'hex')
   OR b.normalized_sha256 IS DISTINCT FROM encode(sha256(convert_to(records::text,'UTF8')),'hex')
   OR jsonb_array_length(records) IS DISTINCT FROM (SELECT count(*) FROM public.actor_registry_import_items i WHERE i.import_run_id=b.import_run_id)
   OR EXISTS(SELECT value FROM jsonb_array_elements(records) EXCEPT ALL
      SELECT i.normalized_payload FROM public.actor_registry_import_items i WHERE i.import_run_id=b.import_run_id AND i.company_id IS NULL) THEN
  RAISE EXCEPTION 'ediel_registry_import_changed';
 END IF;
 PERFORM gridex_registry_import.require_preview_admin_v1(p_actor_user_id);
 declarations:=gridex_registry_import.owner_xml_declarations_v1(b.source_bytes);
 -- The ordinary aggregate checks have succeeded. These exact locked
 -- versions belong to this invocation, never to the session or caller.
 SELECT jsonb_build_array(bx.source_sha256,bx.normalized_sha256,
             bx.tableoid::text,bx.ctid::text,bx.xmin::text,nx.tableoid::text,nx.ctid::text,nx.xmin::text)
   INTO STRICT local_stamp
   FROM gridex_registry_import.batches bx
   JOIN gridex_registry_import.normalized_batches nx USING(source_sha256)
   WHERE bx.source_sha256=b.source_sha256 AND bx.normalized_sha256=b.normalized_sha256
     AND bx.source_bytes=b.source_bytes
     AND convert_to(nx.records::text,'UTF8')=convert_to(verified_batch_source.records::text,'UTF8')
   FOR SHARE OF bx,nx;
 -- Keep the multiplicity of every record. Equal JSONB rows with a
 -- string EdielId necessarily occur under the very same string key.
 SELECT jsonb_object_agg(k,bucket) INTO local_buckets FROM (
   SELECT value->>'edielId' k,jsonb_agg(value) bucket
     FROM jsonb_array_elements(records)
    WHERE jsonb_typeof(value->'edielId')='string'
    GROUP BY value->>'edielId'
 ) per_party;

 -- Only raw name -> immutable key. No ownership, address, role,
 -- identifier or qualifying decision goes into the name lookup.
 SELECT jsonb_object_agg(raw_name,public.gridex_grid_owner_name_key(raw_name))
 INTO local_name_keys
 FROM (
   SELECT names.raw_name
   FROM (
     SELECT g.name AS raw_name FROM public.grid_owners g
       WHERE g.company_id IS NULL AND g.environment='production' AND octet_length(g.name)<=512
     UNION
     SELECT a.name FROM public.actor_registry_import_items i
       JOIN public.platform_market_actors a ON a.id=i.matched_actor_id
       WHERE i.import_run_id=b.import_run_id AND i.normalized_payload->>'market'='EL'
         AND i.normalized_payload->'roles' ? 'grid_owner' AND octet_length(a.name)<=512
   ) names ORDER BY names.raw_name LIMIT 2048
 ) name_inputs;
 evidence:=jsonb_build_array(p_actor_user_id,p_ui_run_id,b.source_sha256,b.normalized_sha256)::text;

 -- Förhandsvisningen kör samma beslutsfunktion som bekräftelsen. PostgreSQL
 -- återställer hela deltransaktionen men behåller de lokala resultatvariablerna.
 BEGIN
  FOR candidate IN
   WITH claim_counts AS MATERIALIZED (
    SELECT d.value->>'edielId' AS claim_party, count(*) AS n_claims
      FROM jsonb_array_elements(verified_batch_source.records) AS d(value)
     GROUP BY d.value->>'edielId'
   )
   SELECT i.normalized_payload rec,i.matched_actor_id actor,i.match_status,i.review_required,i.id item_id,
    i.normalized_payload->>'edielId' legal,i.normalized_payload->>'name' label,
    m.source_sha256 source_sha,current_market.source_sha256 current_sha,a.match_status actor_status,
    a.name actor_name,a.org_number org,a.status lifecycle,
    coalesce(cc.n_claims,0::bigint) claims
   FROM public.actor_registry_import_items i
   LEFT JOIN claim_counts cc ON cc.claim_party=i.normalized_payload->>'edielId'
   LEFT JOIN public.platform_market_actors a ON a.id=i.matched_actor_id
   LEFT JOIN gridex_registry_import.market_records m ON m.actor_id=i.matched_actor_id AND m.market='EL'
    AND m.record=i.normalized_payload AND m.source_sha256=b.source_sha256
   LEFT JOIN gridex_registry_import.market_current current_market ON current_market.actor_id=m.actor_id AND current_market.market='EL'
   WHERE i.import_run_id=b.import_run_id AND i.normalized_payload->>'market'='EL' AND i.normalized_payload->'roles' ? 'grid_owner'
   ORDER BY i.normalized_payload->>'edielId',i.id
  LOOP
   reason:=NULL; outcome:=NULL; families:='{}'; created:=false; address:=NULL; sub:=NULL;
   IF candidate.match_status='skipped' AND candidate.actor IS NULL AND candidate.review_required THEN
    reason:='identity';
   ELSIF candidate.source_sha IS DISTINCT FROM b.source_sha256 OR candidate.current_sha IS DISTINCT FROM b.source_sha256
     OR NOT b.result->'actors' @> jsonb_build_array(jsonb_build_object('actorId',candidate.actor,'importItemId',candidate.item_id))
     OR EXISTS(SELECT FROM public.platform_actor_routes p LEFT JOIN gridex_registry_import.route_market_current o ON o.route_id=p.id
       WHERE p.actor_id=candidate.actor AND b.result->'routeIds' ? p.id::text AND o.source_sha256 IS DISTINCT FROM b.source_sha256) THEN
    RAISE EXCEPTION 'ediel_registry_import_changed';
   ELSIF candidate.review_required OR candidate.actor_status='needs_review' OR candidate.lifecycle<>'active' THEN
    reason:='manual_review';
   ELSIF candidate.rec->>'countryCode' IS DISTINCT FROM 'SE' OR (candidate.legal ~ '^[0-9]{5}$') IS NOT TRUE
     OR candidate.rec->>'orgNumber' IS DISTINCT FROM candidate.org
     OR nullif(public.gridex_grid_owner_name_key(candidate.label),'') IS DISTINCT FROM public.gridex_grid_owner_name_key(candidate.actor_name)
     OR (translate(candidate.org,' -','') ~ '^[0-9]{10}$') IS NOT TRUE THEN
    reason:='identity';
   ELSIF gridex_unattributed_intake.own_party_v1(candidate.legal) THEN
    reason:='own_actor';
   ELSIF candidate.legal IN ('91100','91109') OR NOT EXISTS(SELECT FROM public.actor_electricity_scope_classification_v s
     WHERE s.platform_market_actor_id=candidate.actor AND s.is_electricity_grid_owner_scope AND NOT s.is_dummy_or_test_actor AND NOT s.is_gas_actor)
     OR EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active
       AND t.actor_role IN ('ediel_portal','test_counterparty','grid_owner_in_agt_context','system_supplier')) THEN
    reason:='scope';
   ELSIF candidate.claims<>1 OR candidate.rec->'roles'<>'["grid_owner"]'::jsonb
     -- Rollurvalet kan ha utelämnat roller som aldrig importerades.
     -- Kräv uttrycklig nätägarroll i originalet och endast denna i registret.
     OR NOT EXISTS(SELECT FROM jsonb_array_elements_text(candidate.rec#>'{raw,originalRoles}') role
       WHERE lower(regexp_replace(translate(role,'åäöÅÄÖ','aaoAAO'),'[[:space:]-]+','_','g'))
       IN ('grid_owner','network_owner','netowner','dso','distribution_system_operator','natagare','elnatsforetag'))
     OR EXISTS(SELECT FROM jsonb_array_elements_text(candidate.rec#>'{raw,originalRoles}') role
       WHERE lower(role) ~ '(test|dummy|system[ _-]?(supplier|leverant[oö]r)|agt|ediel[ _-]?portal)')
     OR (jsonb_array_length(candidate.rec#>'{raw,originalRoles}')>1 AND (
       (candidate.rec#>'{raw,importRoleScope,includedRoles}' ? 'grid_owner') IS NOT TRUE
       OR coalesce(jsonb_array_length(candidate.rec#>'{raw,importRoleScope,skippedRoles}'),0)=0
       OR (candidate.rec#>'{raw,importRoleScope,skippedRoles}' <@ '["edi_operator","other"]'::jsonb) IS NOT TRUE))
     OR (EXISTS(SELECT FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active AND t.actor_role<>'grid_owner')
       AND (candidate.actor_status='verified' AND candidate.claims=1
         AND EXISTS(SELECT FROM public.platform_actor_roles g WHERE g.actor_id=candidate.actor AND g.is_active
           AND g.actor_role='grid_owner' AND g.role_source='xml_import'
           AND g.metadata @> jsonb_build_object('market','EL','importRunId',b.import_run_id))
         AND NOT EXISTS(
           SELECT FROM public.platform_actor_roles h
           WHERE h.actor_id=candidate.actor AND h.is_active AND h.actor_role<>'grid_owner'
           AND gridex_registry_import.historical_identity_v1(candidate.rec,declarations->candidate.legal,
                h.created_at,h.updated_at,b.created_at) IS NOT TRUE)
         AND NOT EXISTS(SELECT FROM public.platform_actor_roles h
           WHERE h.actor_id=candidate.actor AND h.actor_role IN ('ESP','ASP') AND h.is_active
           AND NOT EXISTS(SELECT FROM public.platform_actor_import_runs x
             WHERE x.id::text=h.metadata->>'importRunId' AND x.id<>p_ui_run_id
             AND x.import_type='companies_xml' AND x.safe AND isfinite(x.started_at) AND x.started_at<=h.updated_at
             AND h.updated_at<b.created_at))
         AND gridex_registry_import.historical_owner_roles_v1(candidate.rec,
          (SELECT jsonb_agg(jsonb_build_object('actor_role',t.actor_role,'role_source',t.role_source,'metadata',t.metadata)
             ORDER BY t.id) FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor AND t.is_active
             AND t.actor_role<>'grid_owner'),declarations->candidate.legal->'roles',candidate.claims::integer)) IS NOT TRUE)
     OR EXISTS(SELECT FROM gridex_registry_import.market_current m WHERE m.actor_id=candidate.actor AND m.market<>'EL') THEN
    reason:='multiple_roles';
   ELSIF EXISTS(SELECT FROM public.platform_actor_routes r
     WHERE r.actor_id=candidate.actor AND r.environment='production' AND r.registry_market='EL'
      AND r.message_family='PRODAT' AND r.status NOT IN ('blocked','inactive')
     AND NOT gridex_registry_import.retired_el_route_v1(r))
     AND NOT EXISTS(SELECT FROM public.platform_actor_certificates c WHERE c.actor_id=candidate.actor
     AND (c.ediel_id IS NULL OR c.ediel_id=candidate.legal) AND c.purpose='encryption' AND c.environment='production'
     AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
     AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp()) THEN
    reason:='certificate';
   END IF;

   -- Bind varje beslut till läget innan det verkställs. En annan handläggare
   -- eller ändrat certifikat mellan visning och klick kräver en ny granskning.
   SELECT evidence||encode(sha256(convert_to(jsonb_build_array(candidate.item_id,candidate.actor,
     (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.platform_actor_roles t WHERE t.actor_id=candidate.actor),
     (SELECT to_jsonb(a) FROM public.platform_market_actors a WHERE a.id=candidate.actor),
     (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.id) FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
       AND (g.platform_market_actor_id=candidate.actor OR g.ediel_id=candidate.legal)),
     (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.platform_actor_routes t WHERE t.actor_id=candidate.actor),
     (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM public.platform_actor_certificates c WHERE c.actor_id=candidate.actor),
     (SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM public.platform_actor_identifiers k WHERE k.actor_id=candidate.actor)
   )::text,'UTF8')),'hex') INTO evidence;
   IF reason IS NULL THEN
    SELECT NOT EXISTS(SELECT FROM public.grid_owners g WHERE g.company_id IS NULL AND g.environment='production'
       AND (g.platform_market_actor_id=candidate.actor OR g.ediel_id=candidate.legal)) INTO created;
    BEGIN
     outcome:=gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(p_actor_user_id,candidate.actor,
         jsonb_build_object('raw_name_keys',local_name_keys,'stamp',local_stamp,'party',candidate.legal,'items',local_buckets->(candidate.legal)));
    EXCEPTION WHEN raise_exception THEN
     reason:=CASE SQLERRM
      WHEN 'ediel_registry_active_grid_owner_required' THEN 'scope'
      WHEN 'ediel_registry_grid_owner_identity_required' THEN 'identity'
      WHEN 'ediel_registry_grid_owner_ambiguous' THEN 'ambiguous'
      WHEN 'ediel_registry_grid_owner_binding_conflict' THEN 'binding'
      WHEN 'ediel_registry_grid_owner_manual_review' THEN 'manual_review'
      WHEN 'ediel_registry_grid_owner_route_conflict' THEN 'route'
      WHEN 'ediel_registry_current_el_route_source_required' THEN 'route'
      WHEN 'ediel_registry_grid_owner_contact_conflict' THEN 'contact'
      WHEN 'ediel_registry_grid_owner_not_ready' THEN 'readiness' END;
     IF reason IS NULL THEN RAISE; END IF;
    END;
    IF reason IS NULL THEN
     SELECT array_agg(r.message_family ORDER BY r.message_family) INTO families
       FROM public.platform_actor_routes r WHERE r.actor_id=candidate.actor AND r.registry_market='EL'
         AND r.is_verified AND r.status='active' AND outcome->'routeIds' ? r.id::text;
     IF outcome->>'actorId' IS DISTINCT FROM candidate.actor::text OR outcome->>'market' IS DISTINCT FROM 'EL'
       OR outcome->>'autoSendAllowed' IS DISTINCT FROM 'false' OR cardinality(families) IS NULL
       OR jsonb_array_length(outcome->'routeIds') IS DISTINCT FROM cardinality(families) THEN
      RAISE EXCEPTION 'ediel_registry_grid_owner_result_invalid';
     END IF;
     IF created THEN
      SELECT g.communication_email,g.default_prodat_subaddress INTO STRICT address,sub
       FROM public.grid_owners g WHERE g.id=(outcome->>'gridOwnerId')::uuid AND g.company_id IS NULL
       AND g.platform_market_actor_id=candidate.actor AND g.ediel_id=candidate.legal;
     END IF;
     ready:=ready+1;
    END IF;
   END IF;
   items:=items||jsonb_build_array(jsonb_build_object('edielId',candidate.legal,'name',candidate.label,'reason',reason,
     'families',families,'newOwner',created AND reason IS NULL,'prodatAddress',address,'prodatSubaddress',sub,
     'orgNumber',CASE WHEN created AND reason IS NULL THEN candidate.org END));
  END LOOP;
  complete:=true;
  IF NOT p_apply THEN RAISE EXCEPTION 'ediel_registry_preview_only' USING ERRCODE='GX089'; END IF;
 EXCEPTION WHEN SQLSTATE 'GX089' THEN
  IF p_apply OR NOT complete THEN RAISE; END IF;
 END;

 preview:=encode(sha256(convert_to(evidence||items::text,'UTF8')),'hex');
 summary:=jsonb_build_object('uiRunId',p_ui_run_id,'sourceSha256',b.source_sha256,'previewDigest',preview,
  'applied',p_apply,'eligible',ready,'blocked',jsonb_array_length(items)-ready,'items',items);
 IF p_apply THEN
  IF public.canonical_actor_is_platform_admin(p_actor_user_id) IS NOT TRUE THEN
   RAISE EXCEPTION 'ediel_registry_platform_actor_revoked' USING ERRCODE='42501';
  END IF;
  IF ready=0 OR preview IS DISTINCT FROM p_preview_digest OR EXISTS(
    SELECT FROM public.audit_logs l WHERE l.company_id IS NULL AND l.entity_type='platform_actor_import_run'
      AND l.entity_id=p_ui_run_id::text AND l.action='imported_grid_owners_verified' AND l.metadata->>'previewDigest'=preview) THEN
   RAISE EXCEPTION 'ediel_registry_preview_changed';
  END IF;
  INSERT INTO public.audit_logs(company_id,actor_user_id,entity_type,entity_id,action,metadata)
   VALUES(NULL,p_actor_user_id,'platform_actor_import_run',p_ui_run_id::text,'imported_grid_owners_verified',
     (summary-'items')||jsonb_build_object('decisions',(SELECT jsonb_agg(i-'prodatAddress'-'prodatSubaddress'-'orgNumber'-'name')
       FROM jsonb_array_elements(items) i))) RETURNING id INTO STRICT receipt;
 END IF;
 RETURN summary||jsonb_build_object('receiptId',receipt);
END $_$;
COMMIT;
