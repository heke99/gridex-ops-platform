-- Ägarbeslut 2026-12-29. En styrkt relation per bolag, miljö och period.
-- PB.03, NY.53 och NY.63 kräver fortfarande rätt aktör för varje område och riktning.
-- Inga leveranser, avtal, byten, meddelanden eller historiska underlag ändras här.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Endast den rikstäckande formen saknar nätområde och enskild nätägare.
-- Äldre underlag utan registration_id behåller samtliga tre kolumner.
ALTER TABLE gridex_brp_changes.registry_registrations
  ALTER COLUMN grid_area_code DROP NOT NULL,
  ALTER COLUMN dso_actor_id DROP NOT NULL,
  ALTER COLUMN dso_ediel_id DROP NOT NULL,
  DROP CONSTRAINT registry_registrations_direction_check,
  ADD CONSTRAINT registry_registrations_direction_check CHECK (
    (direction IN ('consumption','production') AND grid_area_code IS NOT NULL AND dso_actor_id IS NOT NULL AND dso_ediel_id IS NOT NULL)
    OR (direction = 'both' AND grid_area_code IS NULL AND dso_actor_id IS NULL AND dso_ediel_id IS NULL));
ALTER TABLE gridex_brp_changes.registry_grounds
  ALTER COLUMN grid_area_code DROP NOT NULL,
  ALTER COLUMN dso_actor_id DROP NOT NULL,
  ALTER COLUMN dso_ediel_id DROP NOT NULL,
  DROP CONSTRAINT registry_grounds_registration_direction,
  ADD CONSTRAINT registry_grounds_registration_direction CHECK (
    (registration_id IS NULL) = (direction IS NULL) AND (
      ((direction IS NULL OR direction IN ('consumption','production'))
        AND grid_area_code IS NOT NULL AND dso_actor_id IS NOT NULL AND dso_ediel_id IS NOT NULL)
      OR (direction IS NOT NULL AND direction = 'both' AND grid_area_code IS NULL AND dso_actor_id IS NULL AND dso_ediel_id IS NULL)));

-- Den godkända raden förblir oförändrad. Koppla den i minnet till exakt en
-- nätägare i det gemensamma områdesregistret. Nätägaren och balansansvarig
-- kontrolleras dessutom mot aktörsregistret vid varje användning.
CREATE FUNCTION gridex_brp_changes.national_ground_v1(
  g gridex_brp_changes.registry_grounds, grid text, at timestamptz)
RETURNS gridex_brp_changes.registry_grounds
LANGUAGE plpgsql STABLE SET search_path = pg_catalog AS $$
DECLARE
  day_at date := (at AT TIME ZONE 'Etc/GMT-1')::date;
  network public.platform_grid_owners%rowtype;
BEGIN
  IF g.direction IS DISTINCT FROM 'both' OR g.registration_id IS NULL OR g.grid_area_code IS NOT NULL
     OR g.dso_actor_id IS NOT NULL OR g.dso_ediel_id IS NOT NULL OR g.approved_at > statement_timestamp()
     OR nullif(btrim(grid),'') IS NULL OR at IS NULL OR NOT isfinite(at) OR at < g.valid_from OR at >= g.valid_to
     OR EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = g.id)
     OR g.registry_snapshot IS DISTINCT FROM gridex_brp_changes.registry_snapshot_v1(NULL,g.brp_actor_id)
     OR NOT EXISTS (SELECT FROM gridex_brp_changes.registry_registrations p
         JOIN gridex_brp_changes.registry_registration_reviews v ON v.registration_id = p.id AND v.company_id = p.company_id
         WHERE p.id = g.registration_id AND p.company_id = g.company_id AND p.environment = g.environment
           AND p.direction = 'both' AND p.brp_actor_id = g.brp_actor_id AND p.brp_ediel_id = g.brp_ediel_id
           AND p.valid_from = g.valid_from AND p.valid_to IS NOT DISTINCT FROM g.valid_to
           AND p.source_sha256 = g.source_sha256 AND v.decision = 'approved' AND v.reviewer_user_id = g.approved_by)
  THEN RETURN NULL; END IF;
  BEGIN
    SELECT o.* INTO STRICT network FROM public.platform_grid_areas a
      LEFT JOIN public.platform_grid_owners o ON o.id = a.grid_owner_id
      WHERE a.grid_area_code = grid AND a.is_active
        AND (a.valid_from IS NULL OR a.valid_from <= day_at) AND (a.valid_to IS NULL OR a.valid_to >= day_at);
  EXCEPTION WHEN no_data_found OR too_many_rows THEN RETURN NULL;
  END;
  IF network.is_active IS NOT TRUE OR network.market_actor_id IS NULL OR (network.ediel_id ~ '^[0-9]{5}$') IS NOT TRUE
     OR network.market_actor_id IS DISTINCT FROM gridex_brp_changes.registered_market_actor_v1(network.ediel_id,'grid_owner')
     OR (SELECT count(DISTINCT i.actor_id) FROM public.platform_actor_identifiers i
         WHERE lower(i.identifier_type) IN ('edielid','ediel_id') AND i.identifier_value = network.ediel_id AND i.is_verified
           AND (i.valid_from IS NULL OR i.valid_from <= day_at) AND (i.valid_to IS NULL OR i.valid_to >= day_at)) <> 1
     OR NOT EXISTS (SELECT FROM public.platform_actor_identifiers i WHERE i.actor_id = network.market_actor_id
         AND lower(i.identifier_type) IN ('edielid','ediel_id') AND i.identifier_value = network.ediel_id AND i.is_verified
         AND (i.valid_from IS NULL OR i.valid_from <= day_at) AND (i.valid_to IS NULL OR i.valid_to >= day_at))
  THEN RETURN NULL; END IF;
  g.grid_area_code := grid;
  g.dso_actor_id := network.market_actor_id;
  g.dso_ediel_id := network.ediel_id;
  g.registry_snapshot := gridex_brp_changes.registry_snapshot_v1(g.dso_actor_id,g.brp_actor_id);
  RETURN g;
END
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.national_ground_v1(gridex_brp_changes.registry_grounds,text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION gridex_brp_changes.registered_ground_v1(c uuid, env text, grid text, dir text, at timestamptz)
RETURNS gridex_brp_changes.registry_grounds
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  local_ground gridex_brp_changes.registry_grounds;
  national gridex_brp_changes.registry_grounds;
BEGIN
  IF c IS NULL OR env IS NULL OR nullif(btrim(grid),'') IS NULL OR dir IS NULL OR dir NOT IN ('consumption','production')
     OR at IS NULL OR NOT isfinite(at) THEN RETURN NULL; END IF;
  -- Som tidigare spärrar en återkallad uppgift äldre uppgifter. Ett avslutat
  -- undantag följs av riksuppgiften, aldrig av ett äldre lokalt undantag.
  SELECT x.* INTO local_ground FROM gridex_brp_changes.registry_grounds x
    WHERE x.company_id = c AND x.environment = env AND x.grid_area_code = grid AND x.direction = dir
      AND x.registration_id IS NOT NULL AND x.approved_at <= statement_timestamp() AND x.valid_from <= at
      AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = x.id)
    ORDER BY x.valid_from DESC LIMIT 1;
  IF EXISTS (SELECT FROM gridex_brp_changes.registry_grounds w
      JOIN gridex_brp_changes.revocations r ON r.target_kind = 'registry' AND r.target_id = w.id
      WHERE w.company_id = c AND w.environment = env AND w.grid_area_code = grid AND w.direction = dir AND w.registration_id IS NOT NULL
        AND w.valid_from <= at AND (local_ground.id IS NULL OR
          (w.valid_from >= local_ground.valid_from AND r.revoked_at >= local_ground.approved_at))
        AND (local_ground.id IS NOT NULL OR w.valid_to IS NULL OR at < w.valid_to))
  THEN RETURN NULL; END IF;
  IF local_ground.id IS NOT NULL AND (local_ground.valid_to IS NULL OR at < local_ground.valid_to) THEN RETURN local_ground; END IF;
  BEGIN
    SELECT x.* INTO STRICT national FROM gridex_brp_changes.registry_grounds x
      WHERE x.company_id = c AND x.environment = env AND x.direction = 'both'
        AND x.approved_at <= statement_timestamp() AND x.valid_from <= at AND (x.valid_to IS NULL OR at < x.valid_to)
        AND NOT EXISTS (SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind = 'registry' AND r.target_id = x.id);
  EXCEPTION WHEN no_data_found THEN RETURN local_ground;
    WHEN too_many_rows THEN RETURN NULL;
  END;
  IF EXISTS (SELECT FROM gridex_brp_changes.registry_registrations p
      WHERE p.company_id = c AND p.environment = env AND p.grid_area_code = grid AND p.direction = dir
        AND p.valid_from <= at AND (p.valid_to IS NULL OR at < p.valid_to)
        AND NOT EXISTS (SELECT FROM gridex_brp_changes.registry_registration_reviews v WHERE v.registration_id = p.id))
  THEN RETURN NULL; END IF;
  RETURN gridex_brp_changes.national_ground_v1(national,grid,at);
END
$$;

-- Byt endast de angivna villkoren i de befintliga funktionerna. Kräv varje
-- förväntat läge exakt en gång (två för antal och urval av samma uppgift).
-- Avbryt hela migreringen om den installerade föregångaren skiljer sig.
DO $apply$
DECLARE
  change record;
  definition text;
  replacement text;
  fn regprocedure;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('public.ediel_register_company_brp_v1(uuid,uuid,jsonb)'::regprocedure,
     $a$IF v_dso IS NULL THEN$a$,
     $b$IF v_dso IS NULL AND (p_registration ->> 'direction' = 'both'
     AND p_registration ->> 'gridAreaCode' IS NULL AND p_registration ->> 'dsoEdielId' IS NULL) IS NOT TRUE THEN$b$),
    ('public.ediel_register_company_brp_v1(uuid,uuid,jsonb)'::regprocedure,
     $a$r.grid_area_code = p_registration$a$,$b$r.grid_area_code IS NOT DISTINCT FROM p_registration$b$),
    ('public.ediel_register_company_brp_v1(uuid,uuid,jsonb)'::regprocedure,
     $a$r.dso_ediel_id = p_registration$a$,$b$r.dso_ediel_id IS NOT DISTINCT FROM p_registration$b$),
    ('public.ediel_review_company_brp_v1(uuid,uuid,uuid,text,text,text)'::regprocedure,
     $a$g.grid_area_code = v_row.grid_area_code AND g.direction = v_row.direction AND g.valid_from = v_row.valid_from$a$,
     $b$g.direction = v_row.direction AND (
          (g.grid_area_code = v_row.grid_area_code AND g.valid_from = v_row.valid_from)
          OR (v_row.direction = 'both' AND tstzrange(g.valid_from,g.valid_to,'[)') && tstzrange(v_row.valid_from,v_row.valid_to,'[)')))$b$),
    ('public.ediel_list_company_brp_v1(uuid,uuid)'::regprocedure,
     $a$JOIN public.platform_market_actors d ON d.id = r.dso_actor_id$a$,
     $b$LEFT JOIN public.platform_market_actors d ON d.id = r.dso_actor_id$b$),
    ('gridex_brp_changes.supply_network_v1(uuid,text,text,text)'::regprocedure,
     $a$FOR g IN SELECT x.* FROM gridex_brp_changes.registry_grounds x
      CROSS JOIN LATERAL gridex_brp_changes.registered_ground_v1(x.company_id, env, grid, x.direction, greatest(statement_timestamp(), x.valid_from)) decides
      WHERE x.company_id = c AND x.environment = env AND x.dso_ediel_id = network AND x.grid_area_code = grid AND x.registration_id IS NOT NULL$a$,
     $b$FOR g IN SELECT decides.* FROM gridex_brp_changes.registry_grounds x
      CROSS JOIN (VALUES ('consumption'),('production')) d(dir)
      CROSS JOIN LATERAL gridex_brp_changes.registered_ground_v1(x.company_id, env, grid, d.dir, greatest(statement_timestamp(), x.valid_from)) decides
      WHERE x.company_id = c AND x.environment = env AND x.direction IN (d.dir,'both')
        AND decides.dso_ediel_id = network AND decides.grid_area_code = grid AND x.registration_id IS NOT NULL$b$)
  ) AS changes(routine,original,modified) LOOP
    definition := pg_get_functiondef(change.routine);
    IF array_length(string_to_array(definition,change.original),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'company_brp_unexpected_predecessor %',change.routine;
    END IF;
    EXECUTE replace(definition,change.original,change.modified);
  END LOOP;

  -- Bevara skillnaden mellan låsande kontroll, skrivskyddad förhandsvisning
  -- och avstämning per leveransdygn. Ingenting söks på enbart Ediel-id.
  FOREACH fn IN ARRAY ARRAY[
      'gridex_brp_sources.registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)'::regprocedure,
      'gridex_production_settings.read_registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)'::regprocedure,
      'gridex_production_settings.delivery_registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)'::regprocedure]
  LOOP
    definition := pg_get_functiondef(fn);
    IF array_length(string_to_array(definition,'x.dso_ediel_id=network AND x.grid_area_code=grid'),1) IS DISTINCT FROM 3
       OR array_length(string_to_array(definition,' PERFORM a.id FROM public.platform_market_actors'),1) IS DISTINCT FROM 2
    THEN RAISE EXCEPTION 'company_brp_unexpected_predecessor %',fn; END IF;
    definition := replace(definition,'x.dso_ediel_id=network AND x.grid_area_code=grid',
      $b$((x.dso_ediel_id=network AND x.grid_area_code=grid) OR (x.id=ground AND x.direction='both'))$b$);
    replacement := $b$ IF g.direction='both' THEN
   IF network IS NULL THEN RETURN NULL; END IF;
   -- LOCK_AREA
   g := gridex_brp_changes.national_ground_v1(g,grid,at);
   IF g.id IS NULL OR g.dso_ediel_id IS DISTINCT FROM network THEN RETURN NULL; END IF;
 END IF;
 PERFORM a.id FROM public.platform_market_actors$b$;
    replacement := replace(replacement,'-- LOCK_AREA',
      CASE WHEN fn = 'gridex_production_settings.read_registry_basis_v1(uuid,text,text,text,text,timestamptz,uuid)'::regprocedure
        THEN '-- Läsning utan skrivlås.'
        ELSE 'PERFORM a.id FROM public.platform_grid_areas a JOIN public.platform_grid_owners o ON o.id=a.grid_owner_id
     WHERE a.grid_area_code=grid ORDER BY a.id,o.id FOR SHARE OF a,o;' END);
    EXECUTE replace(definition,' PERFORM a.id FROM public.platform_market_actors',replacement);
  END LOOP;

  FOREACH fn IN ARRAY ARRAY[
    'gridex_brp_changes.registered_brp_v1(uuid,text,text,text,text,timestamptz)'::regprocedure,
    'gridex_production_settings.read_registered_brp_v1(uuid,text,text,text,text,timestamptz)'::regprocedure]
  LOOP
    definition := pg_get_functiondef(fn);
    FOR change IN SELECT * FROM (VALUES
      ($a$p.grid_area_code = grid
      AND p.direction = dir$a$, $b$((p.grid_area_code = grid AND p.direction = dir) OR p.direction = 'both')$b$),
      ($a$w.grid_area_code = grid AND w.direction = dir$a$,$b$((w.grid_area_code = grid AND w.direction = dir) OR w.direction = 'both')$b$),
      ($a$WHEN bool_or(x.grid_area_code = grid AND x.direction = dir)$a$,
       $b$WHEN count(*) FILTER (WHERE x.direction = 'both' AND x.valid_from <= at AND (x.valid_to IS NULL OR at < x.valid_to)) > 1 THEN 'registered_brp_conflict'
    WHEN bool_or(x.direction = 'both' AND x.valid_from <= at AND (x.valid_to IS NULL OR at < x.valid_to)) THEN 'registered_brp_market_registry_changed'
    WHEN bool_or((x.grid_area_code = grid AND x.direction = dir) OR x.direction = 'both')$b$)
    ) AS changes(original,modified) LOOP
      IF array_length(string_to_array(definition,change.original),1) IS DISTINCT FROM 2 THEN
        RAISE EXCEPTION 'company_brp_unexpected_predecessor %',fn;
      END IF;
      definition := replace(definition,change.original,change.modified);
    END LOOP;
    EXECUTE definition;
  END LOOP;
END
$apply$;

-- Ett tidigare godkänt avtal eller svar får inte ersättas av en inställning.
-- När bolaget tagit den nya formen i bruk krävs att källorna stämmer överens.
CREATE FUNCTION gridex_brp_changes.match_national_source_v1(
  c uuid, env text, point uuid, ct uuid, period uuid, p_at timestamptz, source jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  mp public.metering_points;
  agreement public.customer_contracts;
  checked jsonb;
BEGIN
  IF source->>'status' IS DISTINCT FROM 'authorized' OR NOT EXISTS (
    SELECT FROM gridex_brp_changes.registry_grounds x WHERE x.company_id = c AND x.environment = env
      AND x.direction = 'both' AND x.valid_from <= p_at)
  THEN RETURN source; END IF;
  SELECT * INTO mp FROM public.metering_points WHERE id = point AND company_id = c FOR SHARE;
  SELECT * INTO agreement FROM public.customer_contracts WHERE company_id = c AND metering_point_id = point
    AND id = CASE WHEN period IS NULL THEN ct ELSE (SELECT s.contract_id FROM public.customer_supply_periods s
      WHERE s.company_id = c AND s.metering_point_id = point AND s.id = period FOR SHARE) END FOR SHARE;
  IF mp.id IS NULL OR agreement.id IS NULL OR mp.customer_id IS DISTINCT FROM agreement.customer_id
     OR mp.grid_owner_ediel_id IS DISTINCT FROM source->>'legalReceiverId' OR mp.grid_area_code IS DISTINCT FROM source->>'gridArea'
  THEN RETURN jsonb_build_object('status','held','missing',ARRAY['registered_brp_conflict']); END IF;
  checked := gridex_brp_changes.registered_brp_v1(c,env,mp.grid_owner_ediel_id,mp.grid_area_code,
    gridex_brp_changes.registered_point_direction_v1(mp,agreement),p_at);
  IF checked->>'status' IS DISTINCT FROM 'authorized' THEN RETURN checked; END IF;
  IF checked->>'brpEdielId' IS DISTINCT FROM source->>'brpEdielId' THEN
    RETURN jsonb_build_object('status','held','missing',ARRAY['registered_brp_conflict']);
  END IF;
  RETURN source;
END
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.match_national_source_v1(uuid,text,uuid,uuid,uuid,timestamptz,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- Äldre leveranser kan ha en självständig registerkälla för fält 262.
-- Vid sådan källa gäller dess spärrar även efter att bolaget anslutits.
-- För nya leveranser måste det redan godtagna meddelandets fält 262
-- motsvara den godkända registreringen. Vi ersätter aldrig ett fältvärde.
CREATE FUNCTION gridex_brp_changes.supply_registry_basis_v1(
  c uuid, env text, point uuid, period uuid, network text, grid text, brp text, p_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE
  dir text;
  evidence jsonb;
BEGIN
  IF EXISTS (SELECT FROM gridex_brp_changes.registry_grounds x WHERE x.company_id=c AND x.environment=env
      AND x.registration_id IS NULL AND x.grid_area_code=grid AND x.dso_ediel_id=network
      AND x.valid_from<=p_at AND (x.valid_to IS NULL OR x.valid_to>p_at))
     OR NOT EXISTS (SELECT FROM gridex_brp_changes.registry_grounds x WHERE x.company_id=c AND x.environment=env
       AND x.direction='both' AND x.valid_from<=p_at) THEN
    RETURN gridex_brp_sources.registry_basis_v1(c,env,network,grid,brp,p_at);
  END IF;
  SELECT gridex_brp_changes.registered_point_direction_v1(mp,ct) INTO dir
    FROM public.customer_supply_periods sp
    JOIN public.metering_points mp ON mp.id=sp.metering_point_id AND mp.company_id=sp.company_id AND mp.customer_id=sp.customer_id
    JOIN public.customer_contracts ct ON ct.id=sp.contract_id AND ct.company_id=sp.company_id
      AND ct.customer_id=sp.customer_id AND ct.metering_point_id=mp.id
    WHERE sp.id=period AND sp.company_id=c AND mp.id=point AND mp.grid_owner_ediel_id=network AND mp.grid_area_code=grid FOR SHARE;
  evidence := gridex_brp_changes.registered_brp_v1(c,env,network,grid,dir,p_at);
  IF evidence->>'status' IS DISTINCT FROM 'authorized' OR evidence->>'brpEdielId' IS DISTINCT FROM brp THEN RETURN NULL; END IF;
  RETURN evidence->'registryBasis';
END
$$;
REVOKE ALL ON FUNCTION gridex_brp_changes.supply_registry_basis_v1(uuid,text,uuid,uuid,text,text,text,timestamptz)
  FROM PUBLIC, anon, authenticated, service_role;

DO $sources$
DECLARE
  change record;
  definition text;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('gridex_brp_sources.candidate_v1(jsonb,timestamptz,uuid,text,uuid,uuid,uuid,timestamptz,jsonb,uuid)'::regprocedure,
     $a$registry:=gridex_brp_sources.registry_basis_v1(c,env,network,own->>'gridArea',brp,at);$a$,
     $b$registry:=gridex_brp_changes.supply_registry_basis_v1(c,env,point,(supply->>'periodId')::uuid,network,own->>'gridArea',brp,at);$b$),
    -- För ändringsärendet gäller fortfarande ursprunglig händelse, leverans,
    -- fysisk punkt, månadsskifte, anmälningstid och eventuellt myndighetsbeslut.
    ('gridex_brp_changes.context_before_supply_physical_scope_v1(uuid,uuid,uuid,boolean)'::regprocedure,
     $a$ PERFORM a.id FROM public.platform_market_actors a WHERE a.id IN(g.dso_actor_id,g.brp_actor_id)$a$,
     $b$ IF g.direction='both' OR EXISTS(SELECT FROM gridex_brp_changes.registry_grounds x
    WHERE x.company_id=c AND x.environment=e.environment AND x.direction='both' AND x.valid_from<=e.effective_at) THEN
   SELECT * INTO mp FROM public.metering_points WHERE id=e.metering_point_id AND company_id=c FOR SHARE;
   -- Ellagen 8 kap. 27 § / elmarknadslagen 11 kap. 16 §. Ett
   -- registrerat underlag ger i sig aldrig dispens från månadsskifte.
   IF notice IS TRUE AND e.effective_at AT TIME ZONE 'Etc/GMT-1' <>
      date_trunc('month',e.effective_at AT TIME ZONE 'Etc/GMT-1') AND
      coalesce(gridex_brp_changes.notice_exemption_v1(c,e.environment,e.metering_point_id,e.supply_period_id,
        e.supply_source_message_id,e.effective_at,now()),'') NOT IN ('brp_loss_restoration','late_z04_same_start','z04_supply_start') THEN
     RETURN jsonb_build_object('status','held','missing',ARRAY['one_calendar_month_notice_boundary']);
   END IF;
   IF gridex_brp_changes.match_national_source_v1(c,e.environment,e.metering_point_id,NULL,e.supply_period_id,e.effective_at,
      jsonb_build_object('status','authorized','legalReceiverId',mp.grid_owner_ediel_id,'gridArea',mp.grid_area_code,
        'brpEdielId',g.brp_ediel_id))->>'status' IS DISTINCT FROM 'authorized' THEN
     RETURN jsonb_build_object('status','held','missing',ARRAY['registered_brp_conflict']);
   END IF;
   IF g.direction='both' THEN
     g := gridex_brp_changes.national_ground_v1(g,mp.grid_area_code,e.effective_at);
     IF g.id IS NULL THEN RETURN jsonb_build_object('status','held','missing',ARRAY['registered_brp_market_registry_changed']); END IF;
   END IF;
 END IF;
 PERFORM a.id FROM public.platform_market_actors a WHERE a.id IN(g.dso_actor_id,g.brp_actor_id)$b$),
    ('gridex_brp_declaration_intake.scope_v1(uuid,text,uuid,uuid,text,text)'::regprocedure,
     $a$AND dso_ediel_id=point.grid_owner_ediel_id AND grid_area_code=point.grid_area_code FOR SHARE;IF g.id IS NULL OR g.direction IS NOT NULL AND g.direction IS DISTINCT FROM gridex_brp_changes.registered_point_direction_v1(point,contract) THEN RETURN NULL;END IF;$a$,
     $b$AND ((dso_ediel_id=point.grid_owner_ediel_id AND grid_area_code=point.grid_area_code) OR direction='both') FOR SHARE;
 IF g.direction='both' THEN
   g := gridex_brp_changes.registered_ground_v1(c,env,point.grid_area_code,
      gridex_brp_changes.registered_point_direction_v1(point,contract),at);
   IF g.id IS DISTINCT FROM ground OR g.dso_ediel_id IS DISTINCT FROM point.grid_owner_ediel_id THEN RETURN NULL; END IF;
 ELSIF g.id IS NULL OR g.direction IS NOT NULL AND g.direction IS DISTINCT FROM gridex_brp_changes.registered_point_direction_v1(point,contract) THEN RETURN NULL; END IF;$b$),
    ('gridex_brp_sources.require_source_v1(uuid,uuid,uuid,text,text,uuid,uuid,uuid,timestamptz,uuid)'::regprocedure,
     $a$RETURN answer;$a$,
     $b$RETURN gridex_brp_changes.match_national_source_v1(c,env,point,ct,period,p_at,answer);$b$),
    ('gridex_brp_sources.require_source_v1(uuid,uuid,uuid,text,text,uuid,uuid,uuid,timestamptz,uuid)'::regprocedure,
     $a$RETURN jsonb_build_object('status','authorized','sourceKind','signed_contract_brp_declaration'$a$,
     $b$answer := jsonb_build_object('status','authorized','sourceKind','signed_contract_brp_declaration'$b$),
    ('gridex_brp_sources.require_source_v1(uuid,uuid,uuid,text,text,uuid,uuid,uuid,timestamptz,uuid)'::regprocedure,
     $a$'registryBasis',registry);$a$,
     $b$'registryBasis',registry);
 RETURN gridex_brp_changes.match_national_source_v1(c,env,point,ct,period,p_at,answer);$b$)
  ) AS changes(routine,original,modified) LOOP
    definition := pg_get_functiondef(change.routine);
    IF array_length(string_to_array(definition,change.original),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'company_brp_unexpected_predecessor %',change.routine;
    END IF;
    EXECUTE replace(definition,change.original,change.modified);
  END LOOP;
END
$sources$;

-- Även inkommande S05 kan avse ett nytt område. Ingen leveranspunkt
-- följer med, så varje riktning måste ge samma avsändare under hela
-- perioden. Ett tidigare sparat svar berörs inte (area_series_state_v1).
CREATE OR REPLACE FUNCTION gridex_utilts_binding.s05_sender_registered_v1(
  p_company uuid, p_environment text, p_identity jsonb)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path = pg_catalog SET timezone = 'UTC' AS $$
DECLARE
  starts_at timestamptz := (p_identity->>'periodStart')::timestamptz;
  ends_at timestamptz := (p_identity->>'periodEnd')::timestamptz;
  grid text := p_identity->>'gridAreaId';
  basis jsonb;
  checked_at timestamptz;
  dir text;
BEGIN
  IF starts_at IS NULL OR ends_at IS NULL OR NOT isfinite(starts_at) OR NOT isfinite(ends_at)
     OR ends_at <= starts_at OR nullif(btrim(grid),'') IS NULL OR nullif(btrim(p_identity->>'sender'),'') IS NULL
  THEN RETURN false; END IF;
  IF EXISTS (SELECT FROM gridex_brp_changes.registry_grounds x WHERE x.company_id=p_company
      AND x.environment=p_environment AND x.direction='both' AND x.valid_from<ends_at) THEN
    -- Kontrollera första tidpunkten och alla gränser där valet kan ändras.
    -- Inga dygn skapas från datumen i ett inkommande meddelande.
    FOR checked_at IN
      WITH boundaries AS (
        SELECT starts_at AS t
        UNION SELECT d.t FROM gridex_brp_changes.registry_registrations p
          CROSS JOIN LATERAL (VALUES (p.valid_from),(p.valid_to)) d(t)
          WHERE p.company_id=p_company AND p.environment=p_environment AND (p.direction='both' OR p.grid_area_code=grid)
        UNION SELECT d.t::timestamp AT TIME ZONE 'Etc/GMT-1' FROM public.platform_grid_areas a
          CROSS JOIN LATERAL (VALUES (a.valid_from),(a.valid_to + 1)) d(t)
          WHERE a.grid_area_code=grid AND a.is_active
        UNION SELECT d.t::timestamp AT TIME ZONE 'Etc/GMT-1' FROM public.platform_actor_identifiers i
          CROSS JOIN LATERAL (VALUES (i.valid_from),(i.valid_to + 1)) d(t)
          WHERE lower(i.identifier_type) IN ('edielid','ediel_id') AND i.is_verified
            AND (i.identifier_value=p_identity->>'sender' OR EXISTS (
              SELECT FROM public.platform_grid_areas a JOIN public.platform_grid_owners o ON o.id=a.grid_owner_id
                WHERE a.grid_area_code=grid AND o.ediel_id=i.identifier_value))
      ) SELECT t FROM boundaries WHERE t>=starts_at AND t<ends_at
    LOOP
      FOREACH dir IN ARRAY ARRAY['consumption','production'] LOOP
        SELECT gridex_production_settings.read_registered_brp_v1(p_company,p_environment,g.dso_ediel_id,grid,dir,checked_at)
          INTO basis FROM gridex_brp_changes.registered_ground_v1(p_company,p_environment,grid,dir,checked_at) g;
        IF basis->>'status' IS DISTINCT FROM 'authorized' OR basis->>'brpEdielId' IS DISTINCT FROM p_identity->>'sender'
          THEN RETURN false; END IF;
      END LOOP;
    END LOOP;
    RETURN true;
  END IF;
  RETURN (
 WITH period AS (SELECT (p_identity->>'periodStart')::timestamptz a,(p_identity->>'periodEnd')::timestamptz z),
 area AS (SELECT g.brp_ediel_id,g.valid_from<=period.a AND (g.valid_to IS NULL OR g.valid_to>=period.z) whole
   FROM gridex_brp_changes.registry_grounds g, period
  WHERE g.company_id=p_company AND g.environment=p_environment AND g.grid_area_code=p_identity->>'gridAreaId'
   AND g.valid_from<period.z AND (g.valid_to IS NULL OR g.valid_to>period.a)
   AND NOT EXISTS(SELECT FROM gridex_brp_changes.revocations r WHERE r.target_kind='registry' AND r.target_id=g.id))
 SELECT CASE WHEN EXISTS(SELECT FROM area) THEN (SELECT bool_and(btrim(area.brp_ediel_id)=p_identity->>'sender') AND bool_or(area.whole) FROM area)
  ELSE EXISTS(SELECT FROM public.ediel_brp_settings b, period
   WHERE b.company_id=p_company AND b.environment=p_environment AND btrim(b.brp_ediel_id)=p_identity->>'sender'
    AND (b.is_active OR b.valid_to<current_date)
    AND (b.valid_from IS NULL OR b.valid_from<=(period.a AT TIME ZONE interval '1 hour')::date)
    AND (b.valid_to IS NULL OR b.valid_to>=((period.z-interval '1 minute') AT TIME ZONE interval '1 hour')::date)) END
  );
END
$$;
COMMIT;
