-- Urvalet av färdiga vägar tog mer än åtta sekunder för ett bolag med 170
-- nätägare. Två beräkningar gjordes om för varje väg: beredskapen för alla
-- aktörer och genomgången av bolagets alla sparade konfigurationsbilder.
-- Båda görs nu en gång per anrop. Villkor, svar och behörigheter är desamma.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL check_function_bodies=on;

DO $migration$
DECLARE fn oid; definition text; change record;
BEGIN
 FOR change IN SELECT * FROM (VALUES
  ('gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)','7b790a90069a932bb5ff1f2affa24d10',
   $a$
   )
   SELECT jsonb_build_object('company',company.id,'owner',g.id,'registry',r.id,$a$,
   $a$
   ), readiness AS MATERIALIZED (
    -- Vyn sammanställer hela aktörsregistret. Läs den en gång, inte en gång per väg.
    SELECT status.platform_market_actor_id AS actor_id,status.ediel_id,translate(status.org_number,' -','') AS org
    FROM public.actor_readiness_status status
    WHERE gridex_ediel_readiness.verified_grid_owner_family_v1(status,company.id,family)
   ), owners AS MATERIALIZED (
    SELECT x.id,x.company_id,x.platform_market_actor_id,x.ediel_id FROM public.grid_owners x
    WHERE x.environment='production' AND (x.company_id=company.id OR x.company_id IS NULL)
   )
   SELECT jsonb_build_object('company',company.id,'owner',g.id,'registry',r.id,$a$),
  ('gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)',NULL,
   $a$    JOIN public.actor_readiness_status v ON v.platform_market_actor_id=r.actor_id AND v.ediel_id=r.party_id
      AND translate(v.org_number,' -','') IS NOT DISTINCT FROM translate(a.org_number,' -','')
      AND gridex_ediel_readiness.verified_grid_owner_family_v1(v,company.id,family)$a$,
   $a$    JOIN readiness v ON v.actor_id=r.actor_id AND v.ediel_id=r.party_id
      AND v.org IS NOT DISTINCT FROM translate(a.org_number,' -','')$a$),
  ('gridex_ediel_readiness.verified_grid_owner_targets_v1(uuid,uuid,text,uuid,uuid)',NULL,
   $a$     SELECT x.*,count(*) OVER (PARTITION BY x.company_id) AS n FROM public.grid_owners x
      WHERE x.environment='production' AND (x.company_id=company.id OR x.company_id IS NULL)
        AND (x.platform_market_actor_id=r.actor_id OR x.ediel_id=r.party_id)$a$,
   $a$     SELECT x.*,count(*) OVER (PARTITION BY x.company_id) AS n FROM owners x
      WHERE (x.platform_market_actor_id=r.actor_id OR x.ediel_id=r.party_id)$a$),
  ('gridex_ediel_readiness.pending_own_changes_v1(uuid)','9d48a6fbacf9473346bb64c396f0e224',
   $a$   SELECT FROM jsonb_array_elements(latest->'routes') now_open(item)
   JOIN public.ediel_route_profiles r ON r.id::text=now_open.item->>'id' AND r.company_id=p_company_id AND r.environment='production'
   JOIN public.platform_actor_routes p ON p.id::text=r.metadata->>'platform_actor_route_id'
     OR EXISTS(SELECT FROM public.communication_routes cr WHERE cr.company_id=p_company_id AND cr.id=r.communication_route_id AND cr.auth_config->>'platform_actor_route_id'=p.id::text)
     OR EXISTS(SELECT FROM public.company_market_party_routes m WHERE m.company_id=p_company_id AND m.route_profile_id=r.id AND m.platform_actor_route_id=p.id)
   WHERE now_open.item->'is_active'='true' AND now_open.item->'is_enabled'='true' AND (p.is_verified AND p.status='active') IS NOT TRUE
    AND EXISTS(SELECT FROM (
      SELECT x.own_changes,(route.item->'is_active'='true' AND route.item->'is_enabled'='true') AS open,
       lag(route.item->'is_active'='true' AND route.item->'is_enabled'='true') OVER (ORDER BY x.snapshot_version) AS was_open
      FROM public.ediel_configuration_snapshots x CROSS JOIN LATERAL jsonb_array_elements(x.payload->'routes') route(item)
      WHERE x.company_id=p_company_id AND x.snapshot_version>=approved.snapshot_version AND x.payload ? 'active_rule_packs' AND route.item->>'id'=r.id::text
     ) history WHERE history.open AND NOT history.was_open AND 'routes'=ANY(history.own_changes)))$a$,
   $a$   -- Gå igenom bilderna en gång för alla vägar, inte en gång per väg.
   WITH reopened AS MATERIALIZED (
    SELECT DISTINCT history.id FROM (
      SELECT route.item->>'id' AS id,x.own_changes,(route.item->'is_active'='true' AND route.item->'is_enabled'='true') AS open,
       lag(route.item->'is_active'='true' AND route.item->'is_enabled'='true') OVER (PARTITION BY route.item->>'id' ORDER BY x.snapshot_version) AS was_open
      FROM public.ediel_configuration_snapshots x CROSS JOIN LATERAL jsonb_array_elements(x.payload->'routes') route(item)
      WHERE x.company_id=p_company_id AND x.snapshot_version>=approved.snapshot_version AND x.payload ? 'active_rule_packs'
     ) history WHERE history.open AND NOT history.was_open AND 'routes'=ANY(history.own_changes)
   ), open_routes AS MATERIALIZED (
    SELECT r.id,r.communication_route_id,r.metadata->>'platform_actor_route_id' AS registry_id
    FROM public.ediel_route_profiles r WHERE r.company_id=p_company_id AND r.environment='production'
     AND r.id::text IN (SELECT id FROM reopened)
     AND r.id::text IN (SELECT now_open.item->>'id' FROM jsonb_array_elements(latest->'routes') now_open(item)
      WHERE now_open.item->'is_active'='true' AND now_open.item->'is_enabled'='true')
   ), linked AS MATERIALIZED (
    SELECT registry_id AS id FROM open_routes
    UNION SELECT cr.auth_config->>'platform_actor_route_id' FROM open_routes r
     JOIN public.communication_routes cr ON cr.company_id=p_company_id AND cr.id=r.communication_route_id
    UNION SELECT m.platform_actor_route_id::text FROM open_routes r
     JOIN public.company_market_party_routes m ON m.company_id=p_company_id AND m.route_profile_id=r.id
   )
   SELECT FROM public.platform_actor_routes p
   WHERE (p.is_verified AND p.status='active') IS NOT TRUE AND p.id::text IN (SELECT id FROM linked))$a$)
 ) change(signature,body_hash,anchor,replacement) LOOP
  fn:=change.signature::regprocedure;
  IF change.body_hash IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) IS DISTINCT FROM change.body_hash THEN
   RAISE EXCEPTION 'fast_verified_routes_source_changed: %',change.signature;
  END IF;
  definition:=pg_get_functiondef(fn);
  IF (length(definition)-length(replace(definition,change.anchor,'')))/length(change.anchor)<>1 THEN
   RAISE EXCEPTION 'fast_verified_routes_source_unexpected: %',change.signature;
  END IF;
  EXECUTE replace(definition,change.anchor,change.replacement);
 END LOOP;
END $migration$;

COMMIT;
