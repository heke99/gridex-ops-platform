-- Privat förslag. Inga registerändringar vid installation.
-- V3 ska visa legacyAutoHolds som separat lista. Den ordinarie aktörsbilden
-- ska fortfarande bara omfatta aktörer i det godkända EL-urvalet.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

-- Anropas under samma lås som 79256 när registerbilden har kontrollerats.
-- Inkludera även en äldre nätägare som helt saknas i det nya underlaget.
-- En part med endast leverantörsroll eller testmiljö lämnas som den är.
-- Även en aktiv äldre väg utan automatik skymmer den nya i O6.3.
-- Använd needs_review för en sådan väg, eftersom inactive och blocked
-- är manuella familjespärrar som inte får skapas eller tas bort här.
CREATE FUNCTION gridex_registry_import.legacy_auto_holds_v1()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE result jsonb;
BEGIN
 WITH candidates AS (
   SELECT r.id AS rid, i.eid, i.n, jsonb_build_object(
       'routeId',r.id,'actorId',r.actor_id,'edielId',i.eid,'family',r.message_family,
       'address',r.communication_address,'subaddress',r.subaddress,'reference',r.application_reference,
       'reason','legacy_market_unverified',
       'before',jsonb_build_object('status',r.status,'autoSend',r.auto_send_allowed,'verified',r.is_verified),
       'after',jsonb_build_object('status',CASE WHEN r.status='active' THEN 'needs_review' ELSE r.status END,
          'autoSend',false,'verified',CASE WHEN r.status='active' THEN false ELSE r.is_verified END),
       'roleSha256',encode(sha256(convert_to(roles.items::text,'UTF8')),'hex'),
       'rowSha256',encode(sha256(convert_to((to_jsonb(r)-ARRAY['updated_at','auto_send_allowed','status','is_verified'])::text,'UTF8')),'hex')
   ) AS item
   FROM public.platform_actor_routes r
   CROSS JOIN LATERAL (
     SELECT count(*) n,min(x.identifier_value) eid FROM public.platform_actor_identifiers x
       WHERE x.actor_id=r.actor_id AND lower(x.identifier_type) IN('edielid','ediel_id')
   ) i
   CROSS JOIN LATERAL (
     SELECT jsonb_agg(jsonb_build_array(x.actor_role,x.is_active,x.role_source,x.metadata->'market')
       ORDER BY x.actor_role,x.id) items FROM public.platform_actor_roles x WHERE x.actor_id=r.actor_id
   ) roles
   WHERE r.environment='production' AND r.registry_market IS NULL AND (r.auto_send_allowed OR r.status='active')
     AND upper(r.message_family) IN('PRODAT','UTILTS') AND gridex_registry_import.grid_owner_actor_v1(r.actor_id)
 )
 SELECT CASE WHEN count(*) FILTER(WHERE n<>1 OR (eid ~ '^[0-9]{5,6}$') IS NOT TRUE)>0
      THEN NULL ELSE coalesce(jsonb_agg(item ORDER BY rid),'[]'::jsonb) END INTO result FROM candidates;
 IF result IS NULL THEN RAISE EXCEPTION 'ediel_registry_legacy_identity_required'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.legacy_auto_holds_v1() FROM PUBLIC,anon,authenticated,service_role;

-- Kontrollera detta igen EFTER import och nätägarprövning. Avbryt om någon
-- annan rad har fått en ny nätägarroll utan att spärren har redovisats.
CREATE FUNCTION gridex_registry_import.require_legacy_auto_holds_v1(p_displayed jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
BEGIN
 IF jsonb_typeof(p_displayed) IS DISTINCT FROM 'array'
    OR gridex_registry_import.legacy_auto_holds_v1() IS DISTINCT FROM '[]'::jsonb
    OR EXISTS(SELECT FROM jsonb_array_elements(p_displayed) item
       WHERE NOT EXISTS(SELECT FROM public.platform_actor_routes r WHERE r.id=(item->>'routeId')::uuid
          AND r.actor_id=(item->>'actorId')::uuid AND r.auto_send_allowed IS FALSE
          AND r.environment='production' AND r.registry_market IS NULL
          AND r.status=item#>>'{after,status}' AND to_jsonb(r.is_verified)=item#>'{after,verified}'
          AND encode(sha256(convert_to((to_jsonb(r)-ARRAY['updated_at','auto_send_allowed','status','is_verified'])::text,'UTF8')),'hex')
             =item->>'rowSha256'))
 THEN RAISE EXCEPTION 'ediel_registry_legacy_hold_lost'; END IF;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.require_legacy_auto_holds_v1(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- Inga användarvärden. Använd serverns beräkning i omprövningen och exakt
-- samma lista ur 79257:s separat bekräftade kvitto vid verklig tillämpning.
CREATE FUNCTION gridex_registry_import.apply_legacy_auto_holds_v1(p_displayed jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET timezone='UTC' AS $$
DECLARE affected integer; expected text; actual text;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN
   RAISE EXCEPTION 'ediel_registry_current_snapshot_required';
 END IF;
 LOCK TABLE public.platform_actor_roles, public.platform_actor_routes IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.platform_actor_identifiers IN SHARE MODE;
 IF p_displayed IS DISTINCT FROM gridex_registry_import.legacy_auto_holds_v1()
 THEN RAISE EXCEPTION 'ediel_registry_legacy_plan_changed'; END IF;
 -- Jämför hela vägtabellen. Enda undantaget är ändringstid för just de visade raderna.
 SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(
    CASE WHEN d.id IS NULL THEN to_jsonb(t)::text ELSE
      ((to_jsonb(t)-'updated_at')||jsonb_build_object('auto_send_allowed',false,
        'status',CASE WHEN t.status='active' THEN 'needs_review' ELSE t.status END,
        'is_verified',CASE WHEN t.status='active' THEN false ELSE t.is_verified END))::text END,'UTF8')),'hex'),
    '' ORDER BY t.id),''),'UTF8')),'hex') INTO expected
 FROM public.platform_actor_routes t
 LEFT JOIN (SELECT (e->>'routeId')::uuid id FROM jsonb_array_elements(p_displayed) e) d ON d.id=t.id;
 UPDATE public.platform_actor_routes r SET auto_send_allowed=false,
   status=CASE WHEN r.status='active' THEN 'needs_review' ELSE r.status END,
   is_verified=CASE WHEN r.status='active' THEN false ELSE r.is_verified END, updated_at=clock_timestamp()
 WHERE r.id IN(SELECT (item->>'routeId')::uuid FROM jsonb_array_elements(p_displayed) item)
   AND r.environment='production' AND r.registry_market IS NULL AND (r.auto_send_allowed OR r.status='active')
   AND upper(r.message_family) IN('PRODAT','UTILTS') AND gridex_registry_import.grid_owner_actor_v1(r.actor_id);
 GET DIAGNOSTICS affected=ROW_COUNT;
 SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(
    CASE WHEN d.id IS NULL THEN to_jsonb(t)::text ELSE (to_jsonb(t)-'updated_at')::text END,'UTF8')),'hex'),
    '' ORDER BY t.id),''),'UTF8')),'hex') INTO actual
 FROM public.platform_actor_routes t
 LEFT JOIN (SELECT (e->>'routeId')::uuid id FROM jsonb_array_elements(p_displayed) e) d ON d.id=t.id;
 IF affected<>jsonb_array_length(p_displayed) OR actual IS DISTINCT FROM expected
 THEN RAISE EXCEPTION 'ediel_registry_legacy_scope_changed'; END IF;
 PERFORM gridex_registry_import.require_legacy_auto_holds_v1(p_displayed);
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.apply_legacy_auto_holds_v1(jsonb)
 FROM PUBLIC,anon,authenticated,service_role;

-- 79087 fortsätter gälla. Efter installation av en godkänd källa får
-- nattjobbet inte öppna nätägarvägar. En redan separat tillåten EL-rad
-- måste fortfarande ha rätt källa, roll, marknad, familj och adress.
-- Föreskrivna svar och mottagning går inte genom denna funktion.
CREATE FUNCTION gridex_registry_import.nightly_auto_hold_v1(p_route uuid)
RETURNS text LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE r public.platform_actor_routes%ROWTYPE; pid uuid; src text;
BEGIN
 SELECT * INTO STRICT r FROM public.platform_actor_routes WHERE id=p_route;
 IF r.environment<>'production' OR upper(r.message_family) NOT IN('PRODAT','UTILTS')
    OR NOT gridex_registry_import.grid_owner_actor_v1(r.actor_id) THEN RETURN NULL; END IF;
 SELECT s.plan_id INTO pid FROM gridex_registry_import.electricity_sources s ORDER BY s.file_time DESC LIMIT 1;
 IF pid IS NULL THEN RETURN NULL; END IF;
 IF r.registry_market IS DISTINCT FROM 'EL' THEN RETURN 'legacy_market_unverified'; END IF;
 IF r.auto_send_allowed IS NOT TRUE THEN RETURN 'electricity_send_approval_required'; END IF;
 SELECT d.source_sha256 INTO src FROM gridex_registry_import.publication_plans p
   JOIN gridex_registry_import.xml_file_decisions d ON d.id=p.decision_id WHERE p.id=pid;
 IF src IS NULL OR r.status IS DISTINCT FROM 'active' OR r.is_verified IS NOT TRUE
    OR r.party_id IS NULL OR r.interchange_party_id IS DISTINCT FROM r.party_id
    OR NOT EXISTS(SELECT FROM public.platform_actor_roles x WHERE x.actor_id=r.actor_id
        AND x.actor_role='grid_owner' AND x.is_active)
    OR NOT EXISTS(SELECT FROM gridex_registry_import.route_market_current c
         JOIN gridex_registry_import.route_market_sources z USING(route_id,source_sha256)
         JOIN gridex_registry_import.market_current m ON m.actor_id=z.actor_id AND m.market=z.market
           AND m.source_sha256=z.source_sha256
         WHERE c.route_id=r.id AND z.actor_id=r.actor_id AND z.market='EL' AND c.source_sha256=src
           AND z.wire_tuple=gridex_registry_import.route_tuple_v1(r))
    OR gridex_registry_import.electricity_source_hold_v1(pid,r.party_id,'grid_owner',r.message_family,
          gridex_certificate_trust.ca_route_digest_v1(r.party_id,r)) IS NOT NULL
 THEN RETURN 'electricity_source_unverified'; END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION gridex_registry_import.nightly_auto_hold_v1(uuid)
 FROM PUBLIC,anon,authenticated,service_role;

-- Kontrollera den exakta befintliga kroppen efter 79087. Samma extra spärr
-- för aktivering, återkallelse och journal. Behåll de gamla skälen.
DO $nightly$
DECLARE
 sending constant regprocedure:='public.gridex_apply_actor_auto_send_readiness(uuid)'::regprocedure;
 definition text;
BEGIN
 IF (SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=sending)
   IS DISTINCT FROM 'a101ed0563d423c661b2d94f3c21a0d7dd34c3554c8c62285bb5406b0e94e841'
 THEN RAISE EXCEPTION 'ediel_registry_nightly_prerequisite_changed' USING ERRCODE='55000'; END IF;
 definition:=pg_get_functiondef(sending);
 definition:=replace(definition,'begin' || chr(10) || '  if p_existing_run_id is null then',$locked$begin
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'ediel_registry_current_snapshot_required';
  end if;
  lock table public.platform_actor_roles,public.platform_actor_routes in share row exclusive mode;
  if p_existing_run_id is null then$locked$);
 definition:=replace(definition,'from public.platform_actor_send_readiness_v v',
    'from public.platform_actor_send_readiness_v v cross join lateral '
    ||'(select gridex_registry_import.nightly_auto_hold_v1(v.route_id) as reason offset 0) as registry_hold');
 definition:=replace(definition,'v.readiness_status',
    '(case when registry_hold.reason is not null then ''needs_review'' else v.readiness_status end)');
 definition:=replace(definition,'v.blocking_reasons',
    '(case when registry_hold.reason is not null then array_append(v.blocking_reasons,registry_hold.reason) else v.blocking_reasons end)');
 IF strpos(definition,'ediel_registry_current_snapshot_required')=0
    OR regexp_count(definition,'nightly_auto_hold_v1')<>3 OR regexp_count(definition,'registry_hold.reason is not null')<>14
 THEN RAISE EXCEPTION 'ediel_registry_nightly_patch_incomplete'; END IF;
 EXECUTE definition;
END $nightly$;
COMMIT;
