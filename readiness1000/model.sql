-- OFFLINE model after fast1000/owner1001.sql on the exact frozen schema only. No migration.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
BEGIN
 IF current_setting('listen_addresses')<>'' OR inet_server_addr() IS NOT NULL THEN RAISE EXCEPTION 'isolated_test_only'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure)
      IS DISTINCT FROM '40b3e490d75495c5feaee62dd5756871537ad2dd31628275d08a6b648a3c7d36' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.refresh_grid_owners_v1(uuid)'::regprocedure)
      IS DISTINCT FROM '4255eefdf86051dbfd4f7a50961acba047840c69ca35d3cab93b9c160169116d' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.refresh_grid_owners_v1(uuid)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_registry_import.lock_import_graph_v1()'::regprocedure)
      IS DISTINCT FROM 'f84e16df7d508349c1824f3c8c74acd29143fc1468081bc4013df85447187212' THEN RAISE EXCEPTION 'frozen_source_required gridex_registry_import.lock_import_graph_v1()'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_grid_owner_name_key(text)'::regprocedure)
      IS DISTINCT FROM 'b4597732d33dd066a4c6883db44b62948e56769c894a4ea9b2cf99c23c9118ef' THEN RAISE EXCEPTION 'frozen_source_required public.gridex_grid_owner_name_key(text)'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='public.gridex_audit_critical_row_change()'::regprocedure)
      IS DISTINCT FROM 'e774480f42c5a51e20e7cfcff6c5e63f9b3471caee214a1a5b0096f52cae9bf0' THEN RAISE EXCEPTION 'frozen_source_required public.gridex_audit_critical_row_change()'; END IF;
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='gridex_internal.actor_open_blocking_conflict_counts()'::regprocedure)
      IS DISTINCT FROM 'e4f8707f05a0c7634766475fa549f4caa36d53584b8f10ba2a8cfa042016202c' THEN RAISE EXCEPTION 'frozen_source_required gridex_internal.actor_open_blocking_conflict_counts()'; END IF;
 IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
          WHERE p.oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure AND acl.grantee<>p.proowner)
    OR (SELECT prosecdef FROM pg_proc WHERE oid='gridex_registry_import.batch_ediel_verify_registry_grid_owner_v1(uuid,uuid,jsonb)'::regprocedure) IS NOT FALSE
    THEN RAISE EXCEPTION 'private_comparison_only'; END IF;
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
 ready public.actor_readiness_status%rowtype; owner_name_key text; ready_refresh_count bigint;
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
    OR public.gridex_grid_owner_name_key(x.name)=owner_name_key);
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
COMMIT;
