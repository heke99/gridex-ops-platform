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
  SELECT g.id, r.electricity_scope_status, r.primary_role_group, r.manual_review_required, r.manual_review_reason,
   CASE WHEN conflicts.blocked THEN array_append(array_remove(r.blocking_reasons,'open_blocking_conflicts'),'open_blocking_conflicts')
        ELSE array_remove(r.blocking_reasons,'open_blocking_conflicts') END AS blocking_reasons,
   gridex_ediel_readiness.verified_grid_owner_family_v1(r,NULL,'PRODAT') AS can_switch,
   gridex_ediel_readiness.verified_grid_owner_family_v1(r,NULL,'UTILTS') AS can_meter,
   (g.manual_review_required OR g.manual_review_reason IS NOT NULL) AND NOT coalesce(
     g.manual_review_required AND g.manual_review_reason='missing_prodat_route'
     AND g.verification_metadata ? 'o6_4_role_aware_readiness_at'
     AND g.verification_metadata @> '{"manual_review_required":true,"manual_review_reason":"missing_prodat_route"}',false) AS manual_hold,
   (g.is_active AND g.lifecycle_status='active' AND NOT g.excluded_from_electricity_scope
    AND g.actor_registry_status NOT IN ('blocked','excluded_from_electricity_scope')
    AND r.is_electricity_grid_owner_scope AND r.ediel_id=g.ediel_id AND a.status='active' AND NOT a.not_seen_in_latest_import
    AND NOT g.not_seen_in_latest_import AND a.match_status='verified'
    AND a.country_code='SE' AND g.country=a.country_code
    AND translate(r.org_number,' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
    AND (a.org_number IS NULL OR translate(a.org_number,' -','') ~ '^[0-9]{10}$')
    -- Dubblettvyn räknar även lokala rader. Pröva gruppens storlek
    -- separat från dagens globala träffar på aktör eller Ediel-id.
    AND gridex_registry_import.verified_grid_owner_group_v1(g)
    AND NOT EXISTS (SELECT FROM public.grid_owners x
      WHERE x.company_id IS NULL AND x.environment='production' AND x.id<>g.id
       AND (x.platform_market_actor_id=a.id OR lower(btrim(x.ediel_id))=lower(btrim(g.ediel_id))))
    AND (SELECT count(*) FROM public.platform_actor_identifiers k
      WHERE k.actor_id=a.id AND lower(k.identifier_type) IN ('edielid','ediel_id'))=1
    AND EXISTS (SELECT FROM public.platform_actor_identifiers k
      WHERE k.actor_id=a.id AND k.identifier_type='EdielId' AND k.identifier_value=g.ediel_id AND k.is_verified
       AND (k.valid_from IS NULL OR k.valid_from<=current_date) AND (k.valid_to IS NULL OR k.valid_to>=current_date))

    AND NOT conflicts.blocked
    AND NOT EXISTS (SELECT FROM public.grid_owner_verification_reviews x WHERE (x.platform_market_actor_id=a.id OR x.grid_owner_id=g.id)
      AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM public.platform_actor_import_issues x WHERE x.actor_id=a.id AND x.severity='blocking' AND x.status IN ('open','acknowledged'))
    AND NOT EXISTS (SELECT FROM unnest(ARRAY[g.org_number,g.organization_number]) v
     WHERE nullif(btrim(v),'') IS NOT NULL AND translate(v,' -','') IS DISTINCT FROM translate(a.org_number,' -',''))) AS eligible,
   paths.prodat,paths.utilts,
    EXISTS (SELECT FROM public.platform_actor_certificates c
      WHERE c.actor_id=a.id AND (c.ediel_id=g.ediel_id OR c.ediel_id IS NULL) AND c.environment='production'
       AND c.purpose='encryption' AND c.status IN ('valid','expires_soon') AND nullif(btrim(c.raw_certificate_pem),'') IS NOT NULL
       AND nullif(btrim(c.fingerprint_sha256),'') IS NOT NULL
       AND (c.valid_from IS NULL OR c.valid_from<=now()) AND c.valid_to>now()) AS prodat_certificate
  FROM public.grid_owners g JOIN public.actor_readiness_status r ON r.platform_market_actor_id=g.platform_market_actor_id
  JOIN public.platform_market_actors a ON a.id=r.platform_market_actor_id
  CROSS JOIN LATERAL (
   SELECT EXISTS (SELECT FROM public.actor_registry_conflicts x
      WHERE x.company_id IS NULL AND (x.actor_id=a.id OR x.grid_owner_id=g.id)
       AND x.severity='blocking' AND x.status IN ('open','acknowledged')) AS blocked
  ) conflicts
  CROSS JOIN LATERAL (
   SELECT count(*) FILTER(WHERE t.message_family='PRODAT'
           AND (nullif(btrim(g.communication_email),'') IS NULL OR lower(g.communication_email)=lower(t.communication_address))
           AND (nullif(btrim(g.default_prodat_subaddress),'') IS NULL OR g.default_prodat_subaddress=t.subaddress))=1 AS prodat,
          count(*) FILTER(WHERE t.message_family='UTILTS' AND nullif(btrim(t.subaddress),'') IS NULL
           AND gridex_registry_import.grid_owner_utilts_tls_v1(t.metadata)
           AND nullif(btrim(g.default_utilts_subaddress),'') IS NULL)=1 AS utilts
   FROM public.platform_actor_routes t
   WHERE t.actor_id=a.id AND t.status='active' AND t.is_verified AND t.environment='production'
    AND t.party_id=g.ediel_id AND t.interchange_party_id=g.ediel_id
    AND (t.valid_from IS NULL OR t.valid_from<=current_date) AND (t.valid_to IS NULL OR t.valid_to>=current_date)
    AND (nullif(btrim(t.subaddress),'') IS NOT NULL OR t.metadata->>'subaddress_status'='not_required_confirmed')
    AND (t.metadata->>'market' IS NULL OR t.metadata->>'market'='EL')
    AND coalesce(t.metadata->>'sourceTargetConflict','false')='false'
    AND coalesce(t.metadata->>'representation_requires_mandate','false')='false'
    AND coalesce(t.metadata->>'blank_subaddress_requires_review','false')='false'
    AND (NOT g.verification_metadata ? 'verified_registry_routes' OR
      (jsonb_typeof(g.verification_metadata->'verified_registry_routes')='array'
       AND g.verification_metadata->'verified_registry_routes' ? t.id::text))
    AND ((t.registry_market IS NULL AND NOT g.verification_metadata ? 'verified_registry_routes')
      OR (t.registry_market='EL' AND EXISTS (
       SELECT FROM gridex_registry_import.route_market_current c
        JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
        JOIN gridex_registry_import.market_current m USING(actor_id,market,source_sha256)
        JOIN gridex_registry_import.market_records b ON b.actor_id=m.actor_id AND b.market=m.market
          AND b.source_sha256=m.source_sha256 AND b.record_sha256=z.record_sha256
       WHERE c.route_id=t.id AND z.actor_id=a.id AND z.market='EL' AND z.wire_tuple=gridex_registry_import.route_tuple_v1(t)
        AND b.record->>'countryCode'=a.country_code AND b.record->>'edielId'=t.party_id AND b.record->'roles' ? 'grid_owner'
        AND translate(b.record->>'orgNumber',' -','') IS NOT DISTINCT FROM translate(a.org_number,' -',''))))
  ) paths
  WHERE g.company_id IS NULL AND g.environment='production' AND (p_actor_id IS NULL OR a.id=p_actor_id)
  ORDER BY g.id FOR UPDATE OF g
 ), checked AS (
  SELECT s.*,coalesce(eligible AND NOT manual_hold AND prodat AND can_switch AND prodat_certificate,false) AS switch_ok,
   coalesce(eligible AND NOT manual_hold AND utilts AND can_meter,false) AS meter_ok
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

-- En registrerad nätägarroll får inte själv bli bevis på att aktören,
-- dess id eller en ny väg har verifierats. Även en pausad roll ska behålla
-- sitt tidigare beslut när andra roller hos samma aktör kontrolleras.
CREATE FUNCTION gridex_registry_import.grid_owner_actor_v1(p_actor_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO pg_catalog AS $$
 SELECT EXISTS (SELECT FROM public.platform_actor_roles r WHERE r.actor_id=p_actor_id
   AND lower(r.actor_role) IN ('grid_owner','network_owner','netowner','dso','distribution_system_operator',
     'nätägare','elnatsforetag','elnätsföretag'))
$$;
REVOKE ALL ON FUNCTION gridex_registry_import.grid_owner_actor_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Behåll nattjobbets övriga registerarbete, certifikatkontroll och logg.
-- Kontrollera de förväntade funktionskropparna före varje ändring.
DO $nightly$
DECLARE
 actors constant regprocedure:='public.gridex_actor_readiness_backfill(text)'::regprocedure;
 sending constant regprocedure:='public.gridex_apply_actor_auto_send_readiness(uuid)'::regprocedure;
 definition text;
 held constant text:='(v.match_status IS DISTINCT FROM ''verified'' AND gridex_registry_import.grid_owner_actor_v1(v.actor_id))';
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=actors)
    IS DISTINCT FROM '43160a9df445a69d3d593a4e222534085732ac262baeabd93025f9f2ea5bb107'
   OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=sending)
    IS DISTINCT FROM 'e9b8b5141327ffbb9dafdf6cd2c022c1640a3cb73c02a83cd70474c528cbcd12' THEN
  RAISE EXCEPTION 'ediel_registry_nightly_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 definition:=pg_get_functiondef(actors);
 definition:=replace(definition,'where i.identifier_type in',
  'where not gridex_registry_import.grid_owner_actor_v1(i.actor_id) and i.identifier_type in');
 definition:=replace(definition,'where a.status in',
  'where not gridex_registry_import.grid_owner_actor_v1(a.id) and a.status in');
 definition:=replace(definition,'where i.actor_id = r.actor_id',
  'where not gridex_registry_import.grid_owner_actor_v1(r.actor_id) and i.actor_id = r.actor_id');
 EXECUTE definition;

 -- Samma kontroll gäller för att aktivera, återkalla och logga vägen,
 -- också när just sändkontrollen körs utan föregående registerarbete.
 definition:=pg_get_functiondef(sending);
 definition:=replace(definition,'v.readiness_status',
  '(case when '||held||' then ''needs_review'' else v.readiness_status end)');
 definition:=replace(definition,'v.blocking_reasons',
  '(case when '||held||' then array_append(v.blocking_reasons,v.match_status) else v.blocking_reasons end)');
 EXECUTE definition;
END $nightly$;

-- De äldre plattformsanropen får fortsätta att uppdatera registeruppgifter,
-- tekniska statusfält och granskningar. Endast den gemensamma kontrollen
-- får besluta om nätägaren kan användas. Bolagens egna rader lämnas orörda.
DO $completion$
DECLARE
 owners constant regprocedure:='public.gridex_backfill_grid_owner_verification(text)'::regprocedure;
 complete constant regprocedure:='public.gridex_complete_grid_owner_readiness(text)'::regprocedure;
 definition text;
 global_row constant text:='g.company_id is null and g.environment=''production''';
 refresh constant text:='  perform gridex_registry_import.refresh_grid_owners_v1(null);';
 -- Den äldre vyn räknar alla bolags egna rader och konflikter tillsammans.
 -- Pröva bara global dubblett och gemensam spärr för ett plattformsärende.
 unique_owner constant text:=$proof$
   gridex_registry_import.verified_grid_owner_group_v1(g)
   and nullif(btrim(g.ediel_id),'') is not null and g.platform_market_actor_id is not null
   and not exists (select from public.grid_owners d where d.company_id is null and d.environment='production'
     and d.id<>g.id and (d.platform_market_actor_id=g.platform_market_actor_id or lower(btrim(d.ediel_id))=lower(btrim(g.ediel_id))))
   and not exists (select from public.actor_registry_conflicts x where x.company_id is null
     and (x.actor_id=g.platform_market_actor_id or x.grid_owner_id=g.id) and x.severity='blocking'
     and x.status in ('open','acknowledged'))
 $proof$;
 -- Fyll aldrig ett manuellt mejlfält från Ediel. Hämta den tekniska
 -- adressen från en entydig produktionsväg för PRODAT, oavsett datumordning.
 address_query constant text:=$address$
    select 'production'::text as environment,min(r.communication_address) as communication_address
    from public.platform_actor_routes r
    where r.actor_id=a.id and r.environment='production' and r.message_family='PRODAT'
      and r.registry_market='EL' and lower(r.communication_type)='smtp'
      and r.party_id=ai.ediel_id and r.interchange_party_id=ai.ediel_id
      and nullif(btrim(r.communication_address),'') is not null
      and (r.valid_from is null or r.valid_from<=current_date) and (r.valid_to is null or r.valid_to>=current_date)
      and ((r.status='active' and r.is_verified) or (r.source='xml_import' and r.status='needs_review' and not r.is_verified))
      and coalesce(r.metadata->>'sourceTargetConflict','false')='false'
      and exists (select from gridex_registry_import.route_market_current c
        join gridex_registry_import.route_market_sources z using(route_id,source_sha256)
        join gridex_registry_import.market_current m using(actor_id,market,source_sha256)
        where c.route_id=r.id and z.actor_id=a.id and z.market='EL' and z.wire_tuple=gridex_registry_import.route_tuple_v1(r))
    having count(*)=1
 $address$;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=owners)
    IS DISTINCT FROM 'bdab06b4d457b5588ce8499a31e1be2638fa59e1dd998f4351f77b09d55bd50b'
   OR (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=complete)
    IS DISTINCT FROM '805dc22e4b18f614b5f46da31e3a6085f36bd29782cc33d2c416f8738356cd6d' THEN
  RAISE EXCEPTION 'ediel_registry_completion_prerequisite_changed' USING ERRCODE='55000';
 END IF;
 definition:=pg_get_functiondef(owners);
 definition:=replace(definition,$old$select communication_address
      from public.platform_actor_routes r
      where r.actor_id = a.id and nullif(btrim(coalesce(r.communication_address,'')), '') is not null
      order by case when r.environment = 'production' then 0 else 1 end, updated_at desc nulls last
      limit 1$old$,address_query);
 definition:=replace(definition,$old$select environment, communication_address
    from public.platform_actor_routes r
    where r.actor_id = a.id
    order by case when r.environment = 'production' then 0 else 1 end, updated_at desc nulls last
    limit 1$old$,address_query);
 definition:=replace(definition,'route.communication_address,'||chr(10)||'    route.communication_address,',
   'route.communication_address,'||chr(10)||'    null,');
 IF (length(definition)-length(replace(definition,address_query,'')))<>2*length(address_query) THEN
  RAISE EXCEPTION 'ediel_registry_backfill_address_changed' USING ERRCODE='55000';
 END IF;
 -- Privat namn, organisationsnummer eller id får varken ge eller hindra
 -- en plattformskoppling. Skydda även den väntande importgranskningen.
 definition:=replace(definition,'from public.grid_owners g where ',
  'from public.grid_owners g where '||global_row||' and ');
 definition:=replace(definition,'from public.grid_owners g'||chr(10)||'      where ',
  'from public.grid_owners g where '||global_row||' and ');
 definition:=replace(definition,'join public.grid_owners g on ',
  'join public.grid_owners g on '||global_row||' and ');
 definition:=replace(definition,'join public.grid_owners g'||chr(10)||'        on ',
  'join public.grid_owners g on '||global_row||' and ');
 definition:=replace(definition,'where uv.grid_owner_id = g.id'||chr(10),
  'where uv.grid_owner_id = g.id and not g.manual_review_required and g.manual_review_reason is null'||chr(10));
 definition:=replace(definition,'where uv.grid_owner_id = g.id',
  'where uv.grid_owner_id = g.id and '||global_row);
 definition:=replace(definition,$old$set verification_status = uv.verification_status,
      verification_reasons = uv.verification_reasons,
      certificate_status$old$,'set certificate_status');
 definition:=replace(definition,$old$      verified_for_customer_flow = uv.verified_for_customer_flow,
      actor_registry_status = uv.actor_registry_status,
      verified_at = case when uv.verified_for_customer_flow and g.verified_at is null then now() else g.verified_at end,
$old$,'');
 definition:=replace(definition,'  get diagnostics v_updated_grid_owners = row_count;',
  '  get diagnostics v_updated_grid_owners = row_count;'||chr(10)||refresh);
 -- Skapa inte ett gemensamt blockerande granskningsärende för en privat
 -- konflikt eller en saknad PRODAT-väg när enbart UTILTS är godkänd.
 definition:=replace(definition,$old$where uv.verification_status <> 'verified'$old$,
  $new$where uv.verification_status <> 'verified'
    and exists (select from public.grid_owners g where g.id=uv.grid_owner_id
      and g.company_id is null and g.environment='production' and not g.manual_review_required
      and not g.supplier_switch_ready and not g.utilts_ready_for_metering_flow
      and (uv.verification_status<>'unresolved_duplicate' or not ($new$||unique_owner||')))');
 EXECUTE definition;

 definition:=pg_get_functiondef(complete);
 definition:=replace(definition,'where g.platform_market_actor_id = c.actor_id',
  'where g.platform_market_actor_id = c.actor_id and '||global_row||
  ' and not g.manual_review_required and g.manual_review_reason is null and g.actor_registry_status=''verified''');
 definition:=replace(definition,$old$      prodat_ready_for_customer_flow = coalesce(v.can_use_for_prodat, false),
      utilts_ready_for_metering_flow = coalesce(v.can_use_for_utilts, false),
      supplier_switch_ready = coalesce(v.can_start_supplier_switch, false),
$old$,'');
 definition:=replace(definition,'where v.grid_owner_id = g.id;', 'where v.grid_owner_id = g.id and '||global_row||';');
 definition:=replace(definition,'where v.verification_status =',
  'where v.company_id is null and v.environment=''production'' and v.verification_status =');
 -- Bara tidigare maskinskapade granskningsärenden får stängas. Pröva
 -- beredskapen igen om någon teknisk orsak precis har försvunnit.
 definition:=replace(definition,'where r.grid_owner_id = v.grid_owner_id',
  'where r.grid_owner_id = v.grid_owner_id and v.company_id is null and v.environment=''production'' and r.metadata ? ''backfill_source''');
 definition:=replace(definition,$old$and r.issue_type <> v.verification_status
    and not (r.issue_type = any(v.verification_reasons))$old$,
  $new$and (case when r.issue_type='unresolved_duplicate' then
    exists (select from public.grid_owners g where g.id=v.grid_owner_id and g.company_id is null
      and g.environment='production' and g.platform_market_actor_id=r.platform_market_actor_id
      and not g.manual_review_required and g.manual_review_reason is null
      and r.metadata ?& array['verification_reasons','certificate_status','route_count','duplicate_count']
      and $new$||unique_owner||$new$)
    else r.issue_type <> v.verification_status and not (r.issue_type = any(v.verification_reasons)) end)$new$);
 definition:=replace(definition,'  get diagnostics v_reviews_resolved = row_count;',
  '  get diagnostics v_reviews_resolved = row_count;'||chr(10)||'  if v_reviews_resolved > 0 then '||refresh||' end if;');
 EXECUTE definition;
END $completion$;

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
   (x.platform_market_actor_id=a.id OR lower(btrim(x.ediel_id))=legal OR org IN (translate(x.org_number,' -',''),translate(x.organization_number,' -',''))
    OR public.gridex_grid_owner_name_key(x.name)=public.gridex_grid_owner_name_key(a.name));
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
   ORDER BY t.id FOR UPDATE LOOP
  q:=gridex_registry_import.require_el_route_v1(r.id);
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
