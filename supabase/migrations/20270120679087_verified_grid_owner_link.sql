-- En manuell plattformsverifiering binder nätägaren till en enda global rad.
-- Ingen ändring av befintliga data vid installationen. Inga sändtillstånd ges.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';

-- Den äldre appen följde helverifiering med en separat skrivning i grid_owners
-- utan bolagsfilter. Stoppa just den vägen innan verifieringen ändrar något.
-- Övriga aktörer och anrop för en enskild väg använder samma kontroll som förr.
DO $migration$
DECLARE
 target constant regprocedure:='public.ediel_verify_registry_el_actor_v1(uuid,uuid,uuid)'::regprocedure;
 definition text:=pg_get_functiondef(target);
 anchor constant text:=' FOR r IN SELECT * FROM public.platform_actor_routes x WHERE x.actor_id=p_actor_id';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=target)
   IS DISTINCT FROM '4de38360aac39545bde79604fbe5cb346d8c916bd19a598c07a9171baf76af9d'
   OR length(definition)-length(replace(definition,anchor,''))<>length(anchor) THEN
  RAISE EXCEPTION 'ediel_registry_verify_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(definition,anchor,$guard$ IF p_route_id IS NULL AND EXISTS (SELECT FROM public.platform_actor_roles t
  WHERE t.actor_id=p_actor_id AND t.actor_role='grid_owner' AND t.is_active) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_atomic_action_required';
 END IF;
$guard$||anchor);
END $migration$;

-- Samma kontroll används vid senare omräkning och direkt efter godkännande.
-- Endast en teknisk markering som omräkningen själv gjorde får omprövas.
CREATE FUNCTION gridex_registry_import.refresh_grid_owners_v1(p_actor_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path TO pg_catalog AS $$
DECLARE n integer;
BEGIN
 WITH scoped AS (
  SELECT g.id, r.*,
   (g.manual_review_required OR g.manual_review_reason IS NOT NULL) AND NOT coalesce(
     g.manual_review_required AND g.manual_review_reason='missing_prodat_route'
     AND g.verification_metadata ? 'o6_4_role_aware_readiness_at'
     AND g.verification_metadata @> '{"manual_review_required":true,"manual_review_reason":"missing_prodat_route"}',false) AS manual_hold,
   (g.is_active AND g.lifecycle_status='active' AND NOT g.excluded_from_electricity_scope
    AND g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope')
    AND r.is_electricity_grid_owner_scope AND r.ediel_id=g.ediel_id AND a.status='active' AND NOT a.not_seen_in_latest_import
    AND NOT g.not_seen_in_latest_import AND g.duplicate_count=0
    AND EXISTS (SELECT FROM public.platform_actor_identifiers k
      WHERE k.actor_id=a.id AND k.identifier_type='EdielId' AND k.identifier_value=g.ediel_id AND k.is_verified
       AND (k.valid_from IS NULL OR k.valid_from<=current_date) AND (k.valid_to IS NULL OR k.valid_to>=current_date))
    AND EXISTS (SELECT FROM public.platform_actor_certificates c
      WHERE c.actor_id=a.id AND (c.ediel_id=g.ediel_id OR c.ediel_id IS NULL) AND c.environment='production'
       AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
       AND (c.valid_from IS NULL OR c.valid_from<=now()) AND c.valid_to>now())
    AND NOT EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=a.id OR x.grid_owner_id=g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) v
     WHERE nullif(btrim(v),'') IS NOT NULL AND translate(v,' -','') IS DISTINCT FROM translate(a.org_number,' -',''))) AS eligible,
   paths.prodat,paths.utilts
  FROM public.grid_owners g JOIN public.actor_readiness_status r ON r.platform_market_actor_id=g.platform_market_actor_id
  JOIN public.platform_market_actors a ON a.id=r.platform_market_actor_id
  CROSS JOIN LATERAL (
   SELECT count(*) FILTER(WHERE t.message_family='PRODAT'
           AND (g.communication_email IS NULL OR lower(g.communication_email)=lower(t.communication_address))
           AND (g.default_prodat_subaddress IS NULL OR g.default_prodat_subaddress=t.subaddress))=1 AS prodat,
          count(*) FILTER(WHERE t.message_family='UTILTS' AND t.subaddress IS NULL AND g.default_utilts_subaddress IS NULL)=1 AS utilts
   FROM public.platform_actor_routes t
   WHERE t.actor_id=a.id AND t.status='active' AND t.is_verified AND t.environment='production'
    AND t.party_id=g.ediel_id AND t.interchange_party_id=g.ediel_id
    AND (t.valid_from IS NULL OR t.valid_from<=current_date) AND (t.valid_to IS NULL OR t.valid_to>=current_date)
    AND (nullif(btrim(t.subaddress),'') IS NOT NULL OR t.metadata->>'subaddress_status'='not_required_confirmed')
    AND (NOT g.verification_metadata ? 'verified_registry_routes' OR g.verification_metadata->'verified_registry_routes' ? t.id::text)
    AND ((t.registry_market IS NULL AND NOT g.verification_metadata ? 'verified_registry_routes')
      OR (t.registry_market='EL' AND EXISTS (
       SELECT FROM gridex_registry_import.route_market_current c
        JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
        JOIN gridex_registry_import.market_current m USING(actor_id,market,source_sha256)
       WHERE c.route_id=t.id AND z.actor_id=a.id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(t))))
  ) paths
  WHERE g.company_id IS NULL AND g.environment='production' AND (p_actor_id IS NULL OR a.id=p_actor_id)
  ORDER BY g.id FOR UPDATE OF g
 ), checked AS (
  SELECT s.*,coalesce(eligible AND NOT manual_hold AND prodat AND can_start_supplier_switch,false) AS switch_ok,
   coalesce(eligible AND NOT manual_hold AND utilts AND can_use_for_utilts AND has_valid_utilts_certificate,false) AS meter_ok
  FROM scoped s
 )
 UPDATE public.grid_owners g SET
  verified_for_customer_flow=r.switch_ok, supplier_switch_ready=r.switch_ok, prodat_ready_for_customer_flow=r.switch_ok,
  utilts_ready_for_metering_flow=r.meter_ok,
  excluded_from_electricity_scope=g.excluded_from_electricity_scope OR r.electricity_scope_status='excluded_from_electricity_scope',
  electricity_scope_status=r.electricity_scope_status,
  manual_review_required=CASE WHEN r.manual_hold THEN g.manual_review_required ELSE r.manual_review_required AND NOT r.meter_ok END,
  manual_review_reason=CASE WHEN r.manual_hold THEN g.manual_review_reason WHEN NOT r.meter_ok THEN r.manual_review_reason END,
  actor_registry_status=CASE
    WHEN g.actor_registry_status IN ('blocked','excluded_from_electricity_scope') THEN g.actor_registry_status
    WHEN r.switch_ok OR r.meter_ok THEN 'verified'
    WHEN r.electricity_scope_status='excluded_from_electricity_scope' THEN 'excluded_from_electricity_scope'
    ELSE 'under_review' END,
  verification_status=CASE
    WHEN g.excluded_from_electricity_scope OR r.electricity_scope_status='excluded_from_electricity_scope' THEN 'excluded_from_electricity_scope'
    WHEN r.switch_ok THEN 'verified'
    WHEN 'open_blocking_conflicts'=ANY(r.blocking_reasons) THEN 'unresolved_duplicate'
    WHEN 'missing_prodat_route'=ANY(r.blocking_reasons) THEN 'needs_route'
    WHEN 'missing_or_invalid_certificate'=ANY(r.blocking_reasons) THEN 'needs_certificate'
    WHEN 'unsafe_or_missing_subaddress'=ANY(r.blocking_reasons) THEN 'needs_subaddress'
    WHEN 'missing_contact_path'=ANY(r.blocking_reasons) THEN 'needs_contact'
    WHEN 'missing_ediel_id'=ANY(r.blocking_reasons) THEN 'needs_ediel_id'
    ELSE 'unknown' END,
  verification_reasons=coalesce(r.blocking_reasons,'{}'), verification_checked_at=now(),
  verified_at=CASE WHEN r.switch_ok THEN coalesce(g.verified_at,now()) ELSE g.verified_at END,
  verification_metadata=CASE WHEN r.manual_hold THEN g.verification_metadata ELSE g.verification_metadata || jsonb_build_object(
    'o6_4_role_aware_readiness_at',now(),'electricity_scope_status',r.electricity_scope_status,'primary_role_group',r.primary_role_group,
    'manual_review_required',r.manual_review_required AND NOT r.meter_ok,
    'manual_review_reason',CASE WHEN NOT r.meter_ok THEN r.manual_review_reason END) END,
  updated_at=now()
 FROM checked r WHERE r.id=g.id AND g.company_id IS NULL AND g.environment='production';
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.refresh_grid_owners_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Behåll befintliga leverantörskontroller utanför nätägarens verifiering.
DO $migration$
DECLARE
 recalc constant regprocedure:='public.gridex_recalculate_actor_readiness(uuid)'::regprocedure;
 blanks constant regprocedure:='public.gridex_confirm_safe_blank_route_subaddresses(text,uuid,boolean)'::regprocedure;
 definition text:=pg_get_functiondef(recalc);
 first_pos integer:=strpos(definition,'  update public.grid_owners g');
 last_pos integer:=strpos(definition,'  get diagnostics v_grid_updated = row_count;');
 anchor constant text:='  where g.platform_market_actor_id = c.actor_id';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=recalc)
    IS DISTINCT FROM '91504fb3d75f0442e8d7e14f219bfe3ff228b3d4a45f828cead32e48832b5795'
   OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=blanks)
    IS DISTINCT FROM 'c30dbe4db6932f849f571e8b0f1353e82b5f7c3bc21603ae3c2fc9e41f5f97f0'
   OR first_pos=0 OR last_pos<=first_pos THEN
  RAISE EXCEPTION 'ediel_registry_readiness_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE overlay(definition placing '  v_grid_updated:=gridex_registry_import.refresh_grid_owners_v1(p_platform_market_actor_id);'
  from first_pos for last_pos-first_pos+length('  get diagnostics v_grid_updated = row_count;'));
 definition:=pg_get_functiondef(blanks);
 IF length(definition)-length(replace(definition,anchor,''))<>2*length(anchor) THEN
  RAISE EXCEPTION 'ediel_registry_blank_route_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 EXECUTE replace(definition,anchor,anchor||$scope$
    and g.company_id is null and g.environment='production' and g.is_active and g.lifecycle_status='active'
    and not g.excluded_from_electricity_scope and not g.manual_review_required and g.manual_review_reason is null$scope$);
END $migration$;

CREATE FUNCTION public.ediel_verify_registry_grid_owner_v1(p_actor_user_id uuid,p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog SET lock_timeout TO '5s' AS $$
DECLARE
 a public.platform_market_actors%rowtype;
 r public.platform_actor_routes%rowtype;
 g public.grid_owners%rowtype;
 ready public.actor_readiness_status%rowtype;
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
 actor_source:=gridex_registry_import.current_el_actor_source_v1(a.id);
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

 SELECT array_agg(x.id) INTO owners FROM public.grid_owners x
  WHERE x.company_id IS NULL AND x.environment='production' AND
   (x.platform_market_actor_id=a.id OR x.ediel_id=legal OR org IN (translate(x.org_number,' -',''),translate(x.organization_number,' -',''))
    OR public.gridex_grid_owner_name_key(x.name)=public.gridex_grid_owner_name_key(a.name));
 IF cardinality(owners)>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_ambiguous'; END IF;
 IF cardinality(owners)=1 THEN
  SELECT * INTO STRICT g FROM public.grid_owners WHERE id=owners[1] FOR UPDATE;
  IF g.ediel_id IS DISTINCT FROM legal OR (g.platform_market_actor_id IS NOT NULL AND g.platform_market_actor_id<>a.id)
    OR g.country<>a.country_code OR NOT g.is_active OR g.lifecycle_status<>'active' OR g.excluded_from_electricity_scope
    OR g.not_seen_in_latest_import OR g.duplicate_count>0 OR g.actor_registry_status IN ('blocked','excluded_from_electricity_scope')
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

 IF EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=a.id OR x.grid_owner_id=g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
   OR EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged')) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_manual_review';
 END IF;

 -- Använd bara de aktuella produktionsvägar som originalet själv deklarerar.
 -- Gas, test och inaktuella eller manuellt stängda vägar verifieras aldrig här.
 FOR r IN SELECT * FROM public.platform_actor_routes t
   WHERE t.actor_id=a.id AND t.environment='production' AND t.registry_market='EL' AND t.message_family IN ('PRODAT','UTILTS')
   ORDER BY t.id FOR UPDATE LOOP
  q:=gridex_registry_import.require_el_route_v1(r.id);
  IF r.message_family=ANY(declared) THEN RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict'; END IF;
  declared:=array_append(declared,r.message_family);
  IF r.message_family='PRODAT' THEN prodat_email:=r.communication_address; prodat_sub:=r.subaddress; END IF;
  IF r.status IN ('blocked','inactive') THEN CONTINUE; END IF;
  IF (q->>'sourceSha256'=actor_source->>'sourceSha256' AND q->>'sourceRecordSha256'=actor_source->>'sourceRecordSha256'
     AND r.party_id=legal AND r.interchange_party_id=legal AND lower(r.communication_type)='smtp'
     AND r.communication_address ~ '^[^[:space:]@<>;,]+@[^[:space:]@<>;,]+\.[^[:space:]@<>;,]+$'
     AND ((r.status='active' AND r.is_verified) OR (r.status='needs_review' AND NOT r.is_verified AND r.source='xml_import'))
     AND (NOT r.auto_send_allowed OR (r.is_verified AND a.match_status='verified'))
     AND NOT r.metadata @> '{"sourceTargetConflict":true}'
     AND (r.message_family<>'UTILTS' OR (r.subaddress IS NULL AND
       (r.application_reference IS NULL OR gridex_registry_import.utilts_request_application_v1(r.application_reference))))) IS NOT TRUE
    THEN RAISE EXCEPTION 'ediel_registry_grid_owner_route_conflict';
  END IF;
  IF r.auto_send_allowed THEN retained:=array_append(retained,r.id); END IF;
  routes:=array_append(routes,r.id); families:=array_append(families,r.message_family);
 END LOOP;
 IF cardinality(routes)=0 OR cardinality(declared)<>(SELECT count(*) FROM jsonb_array_elements(rec->'routes') d
    WHERE d->>'environment'='production' AND d->>'messageFamily' IN ('PRODAT','UTILTS'))
   OR (g.communication_email IS NOT NULL AND lower(g.communication_email) IS DISTINCT FROM lower(prodat_email))
   OR (g.default_prodat_subaddress IS NOT NULL AND g.default_prodat_subaddress IS DISTINCT FROM prodat_sub)
   OR g.default_utilts_subaddress IS NOT NULL THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_contact_conflict';
 END IF;

 -- Den ordinarie verifieringen arbetar per väg. Alla ändringar återställs om
 -- exempelvis certifikat, adress eller klartecken för någon familj saknas.
 -- En redan godkänd väg ska inte få sitt tidigare sändtillstånd återkallat.
 PERFORM public.ediel_verify_registry_el_actor_v1(p_actor_user_id,a.id,id)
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
    AND ready.open_blocking_conflicts=0
    AND (NOT 'PRODAT'=ANY(families) OR ready.can_start_supplier_switch)
    AND (NOT 'UTILTS'=ANY(families) OR (ready.can_use_for_utilts AND ready.has_valid_utilts_certificate))) IS NOT TRUE
   OR NOT EXISTS (SELECT FROM public.platform_actor_certificates c
     WHERE c.actor_id=a.id AND (c.ediel_id=legal OR c.ediel_id IS NULL) AND c.environment='production'
      AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
      AND (c.valid_from IS NULL OR c.valid_from<=clock_timestamp()) AND c.valid_to>clock_timestamp()) THEN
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
 IF gridex_registry_import.refresh_grid_owners_v1(a.id)<>1 THEN RAISE EXCEPTION 'ediel_registry_grid_owner_binding_conflict'; END IF;
 IF NOT EXISTS (SELECT FROM public.grid_owners x WHERE x.id=g.id AND NOT x.manual_review_required
    AND (NOT 'PRODAT'=ANY(families) OR x.supplier_switch_ready) AND (NOT 'UTILTS'=ANY(families) OR x.utilts_ready_for_metering_flow)) THEN
  RAISE EXCEPTION 'ediel_registry_grid_owner_not_ready';
 END IF;
 RETURN jsonb_build_object('actorId',a.id,'gridOwnerId',g.id,'routeIds',routes,'market','EL','autoSendAllowed',false,'retainedRouteIds',retained);
END $$;

REVOKE ALL ON FUNCTION public.ediel_verify_registry_grid_owner_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ediel_verify_registry_grid_owner_v1(uuid,uuid) TO service_role;
COMMIT;
